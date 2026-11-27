<?php

namespace Tests\Feature;

use App\Models\User;
use App\Services\AiProviderManager;
use DomainException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

final class OpenRouterIntegrationTest extends TestCase
{
    use RefreshDatabase;

    private const ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';

    private const SCHEMA = ['type' => 'object', 'properties' => ['reply' => ['type' => 'string']]];

    protected function setUp(): void
    {
        parent::setUp();
        config([
            'manara.provider' => 'openrouter', 'manara.force_demo' => false, 'manara.openrouter_key' => 'test-only-key',
            'manara.openrouter_model' => 'test/educational-model', 'manara.openrouter_max_output_tokens' => 900,
        ]);
        Http::preventStrayRequests();
    }

    public function test_environment_controls_provider_model_and_request_without_sending_unsupported_options(): void
    {
        DB::table('manara_settings')->insert([['key' => 'provider', 'value' => 'ollama'], ['key' => 'model_openrouter', 'value' => 'old/model']]);
        $manager = app(AiProviderManager::class);
        self::assertSame(['openrouter'], $manager->order());
        Http::fake([self::ENDPOINT => Http::response(['choices' => [['message' => ['content' => '{"reply":"SQL sorts results."}']]]])]);
        $result = $manager->call('openrouter', 'Explain', ['question' => 'What is ORDER BY in SQL?'], self::SCHEMA, 1400, true);
        self::assertSame('SQL sorts results.', $result['data']['reply']);
        Http::assertSent(fn ($request) => $request->url() === self::ENDPOINT
            && $request->hasHeader('Authorization', 'Bearer test-only-key')
            && $request['model'] === 'test/educational-model' && $request['max_tokens'] === 900
            && $request['stream'] === false && ! isset($request['response_format']));
    }

    public function test_missing_configuration_and_provider_failures_are_sanitized(): void
    {
        $manager = app(AiProviderManager::class);
        config(['manara.openrouter_key' => null]);
        self::assertSame('openrouter_missing_key', $manager->openRouterConfigurationError());
        config(['manara.openrouter_key' => 'test-only-key', 'manara.openrouter_model' => null]);
        self::assertSame('openrouter_missing_model', $manager->openRouterConfigurationError());
        config(['manara.openrouter_model' => 'test/educational-model']);
        Http::fake([self::ENDPOINT => Http::sequence()->pushStatus(401)->pushStatus(402)->pushStatus(429)
            ->pushStatus(404)->pushStatus(504)->push(['choices' => []])->pushFailedConnection()]);
        foreach (['openrouter_auth', 'openrouter_credits', 'openrouter_rate_limit', 'openrouter_model_unavailable',
            'openrouter_timeout', 'openrouter_empty_response', 'openrouter_connection'] as $reason) {
            try {
                $manager->call('openrouter', 'Read', [], self::SCHEMA, cloudConsent: true);
                self::fail('The failing request unexpectedly succeeded.');
            } catch (DomainException $error) {
                self::assertSame($reason, $error->getMessage());
                self::assertNull($error->getPrevious());
            }
        }
    }

    public function test_unsupported_structured_output_retries_the_same_model_without_that_option(): void
    {
        config(['manara.openrouter_structured_outputs' => true]);
        Http::fake([self::ENDPOINT => Http::sequence()->pushStatus(400)
            ->push(['choices' => [['message' => ['content' => '{"reply":"ok"}']]]])]);
        app(AiProviderManager::class)->call('openrouter', 'Explain', [], self::SCHEMA, cloudConsent: true);
        $requests = Http::recorded()->map(fn ($pair) => $pair[0]);
        self::assertSame('json_schema', $requests[0]['response_format']['type']);
        self::assertFalse(isset($requests[1]['response_format']));
        self::assertSame($requests[0]['model'], $requests[1]['model']);
        self::assertSame($requests[0]->url(), $requests[1]->url());
    }

    public function test_unconfigured_openrouter_keeps_course_retrieval_available_without_another_provider(): void
    {
        $this->seed();
        config(['manara.openrouter_key' => null, 'manara.ollama_enabled' => true]);
        $quote = 'ORDER BY sorts the rows returned by a SQL query.';
        DB::table('chunks')->where('id', 1)->update(['text' => $quote]);
        Sanctum::actingAs(User::where('role', 'student')->firstOrFail());
        Http::fake();
        $this->postJson('/api/courses/1/chat', ['query' => 'What is ORDER BY?', 'cloud_consent' => true])
            ->assertOk()->assertJsonPath('mode', 'extractive')->assertJsonPath('sources.0.quote', $quote)
            ->assertJsonFragment(['reply' => "The OpenRouter key is not configured on the server.\n\n".$quote]);
        Http::assertNothingSent();
    }

    public function test_chat_streams_and_saves_a_verified_course_answer_and_preserves_an_interrupted_question(): void
    {
        $this->seed();
        $quote = 'ORDER BY sorts the rows returned by a SQL query.';
        DB::table('chunks')->where('id', 1)->update(['text' => $quote]);
        Sanctum::actingAs(User::where('role', 'student')->firstOrFail());
        $parts = [
            '{"citations":'.json_encode([['id' => 1, 'quote' => $quote]]).',"language":"en","reply":"ORDER BY ',
            'sorts query results."}',
        ];
        $sse = implode("\n\n", array_map(fn ($part) => 'data: '.json_encode(['choices' => [['delta' => ['content' => $part]]]]), $parts));
        $calls = 0;
        Http::fake([self::ENDPOINT => function ($request) use ($sse, &$calls) {
            $this->assertTrue($request['stream']);
            $input = json_decode($request['messages'][1]['content'], true);
            $this->assertContains(1, array_column($input['source_data'], 'id'));
            return Http::response($sse.(++$calls === 1 ? "\n\ndata: [DONE]\n\n" : "\n\n"), 200, ['Content-Type' => 'text/event-stream']);
        }]);
        $path = '/api/courses/1/chat';
        $question = 'What is ORDER BY in SQL?';
        $payload = fn () => ['query' => $question, 'cloud_consent' => true, 'client_id' => (string) Str::uuid(), 'run_id' => (string) Str::uuid()];
        $stream = $this->postJson($path.'/stream', $payload())->assertOk()->streamedContent();
        self::assertStringContainsString('event: delta', $stream);
        self::assertStringContainsString('event: done', $stream);
        self::assertStringNotContainsString('test-only-key', $stream);
        $this->getJson($path)->assertOk()->assertJsonPath('0.reply', 'ORDER BY sorts query results.')
            ->assertJsonPath('0.sources.0.quote', $quote);
        $this->postJson($path.'/stream', $payload())->assertOk()->streamedContent();
        $this->assertDatabaseHas('chat_messages', ['query' => $question]);
        self::assertSame(2, DB::table('chat_messages')->count());
    }
}
