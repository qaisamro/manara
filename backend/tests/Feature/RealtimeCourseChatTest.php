<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

final class RealtimeCourseChatTest extends TestCase
{
    use RefreshDatabase;

    public function json($method, $uri, array $data = [], array $headers = [], $options = 0)
    {
        $this->app['auth']->forgetGuards();
        return parent::json($method, $uri, $data, $headers, $options);
    }

    private function student(string $name = 'student1'): array
    {
        return ['Authorization' => 'Bearer '.User::where('email', $name.'@manara.test')->firstOrFail()->createToken('test')->plainTextToken];
    }

    private function streamFixture(array $parts): string
    {
        return implode("\n", array_map(fn ($part) => 'data: '.json_encode(['choices' => [['delta' => ['content' => $part]]]], JSON_THROW_ON_ERROR), $parts))
            ."\ndata: [DONE]\n";
    }

    public function test_cloud_transports_decode_their_sse_formats(): void
    {
        foreach (['gemini', 'groq', 'openrouter'] as $provider) {
            $packet = fn ($text, $complete) => $provider === 'gemini'
                ? ['candidates' => [['content' => ['parts' => [['text' => $text]]], 'finishReason' => $complete ? 'STOP' : null]]]
                : ['choices' => [['delta' => ['content' => $text], 'finish_reason' => $complete ? 'stop' : null]]];
            $sse = ": heartbeat\r\n\r\n".'data: '.json_encode($packet('first', false))."\r\n\r\n"
                .'data: '.json_encode($packet(' second', true))."\r\n\r\n";
            if ($provider !== 'gemini') $sse .= "data: [DONE]\n\n";
            $response = new \Illuminate\Http\Client\Response(new \GuzzleHttp\Psr7\Response(200, ['Content-Type' => 'text/event-stream'], $sse));
            $received = [];
            [$text] = \App\Services\ProviderStream::read($response, $provider, function ($chunk) use (&$received) {
                if ($chunk !== '') $received[] = $chunk;
            });
            $this->assertSame('first second', $text);
            $this->assertContains('first', $received);
        }
    }

    public function test_streams_provider_fragments_keeps_context_per_thread_and_replays_without_duplicates(): void
    {
        $this->seed();
        config(['manara.provider' => 'groq', 'manara.groq_key' => 'test-key', 'manara.free_account_groq' => true]);
        $headers = $this->student();
        $base = '/api/courses/1/chat';
        $thread = (string) Str::uuid();
        $first = (string) Str::uuid();
        $this->putJson("$base/threads/$thread", ['title' => 'Database study'], $headers)->assertOk();
        $quote = 'تقرأ SELECT البيانات من جدول.';
        $prefix = '{"citations":[{"id":1,"quote":'.json_encode($quote, JSON_UNESCAPED_UNICODE).'}],"language":"ar","reply":"';
        $input = [];
        Http::fake(['*' => function (Request $request) use ($prefix, &$input) {
            $this->assertTrue($request['stream']);
            $input[] = json_decode($request['messages'][1]['content'], true, 512, JSON_THROW_ON_ERROR);
            return Http::response($this->streamFixture([$prefix.'تقرأ SELECT ', 'البيانات من جدول."}']), 200, ['Content-Type' => 'text/event-stream']);
        }]);
        $payload = ['query' => 'كيف يعمل SELECT؟', 'cloud_consent' => true, 'thread' => $thread, 'client_id' => $first, 'run_id' => (string) Str::uuid()];
        $stream = $this->postJson("$base/stream", $payload, $headers)->assertOk()->streamedContent();
        $this->assertStringContainsString('event: ack', $stream);
        $this->assertSame(2, substr_count($stream, 'event: delta'));
        $this->assertLessThan(strpos($stream, 'event: done'), strpos($stream, 'event: delta'));
        $this->getJson("$base?thread=$thread", $headers)->assertOk()->assertJsonPath('0.reply', $quote)
            ->assertJsonPath('0.status', 'sent')->assertJsonPath('0.client_id', $first);
        $this->postJson("$base/stream", $payload, $headers)->assertOk()->streamedContent();
        $this->assertDatabaseCount('chat_messages', 1);
        $this->postJson("$base/stream", ['query' => 'اشرح SELECT', 'client_id' => (string) Str::uuid()] + $payload, $headers)
            ->assertOk()->streamedContent();
        $this->assertSame($quote, $input[1]['prior_questions'][0]['reply']);
        $this->postJson("$base/stream", ['thread' => 'main', 'client_id' => (string) Str::uuid()] + $payload, $headers)
            ->assertOk()->streamedContent();
        $this->assertSame([], $input[2]['prior_questions']);
        $this->getJson("$base?thread=$thread", $this->student('student2'))->assertOk()->assertJsonCount(0);
        $this->putJson("$base/threads/$thread", ['title' => 'Renamed'], $headers)->assertOk();
        $this->getJson("$base/threads", $headers)->assertOk()->assertJsonFragment(['id' => $thread, 'title' => 'Renamed']);
        $this->deleteJson("$base/threads/$thread", [], $headers)->assertNoContent();
        $this->getJson("$base?thread=$thread", $headers)->assertNotFound();
        $this->postJson($base, $payload, $headers)->assertNotFound();
        $this->assertDatabaseCount('chat_messages', 1);
    }

    public function test_dropped_generation_can_be_retried_and_unverified_text_is_never_streamed(): void
    {
        $this->seed();
        config(['manara.provider' => 'groq', 'manara.groq_key' => 'test-key', 'manara.free_account_groq' => true]);
        $headers = $this->student();
        $path = '/api/courses/1/chat';
        $id = (string) Str::uuid();
        $payload = ['query' => 'كيف يعمل SELECT؟', 'cloud_consent' => true, 'thread' => 'main', 'client_id' => $id, 'run_id' => (string) Str::uuid()];
        Http::fake(['*' => fn () => Http::response($this->streamFixture([
            '{"citations":[{"id":1,"quote":"unverified source"}],"language":"en","reply":"unverified claim"}',
        ]), 200)]);
        $stream = $this->postJson("$path/stream", $payload, $headers)->assertOk()->streamedContent();
        $this->assertStringNotContainsString('unverified claim', $stream);
        $this->assertStringContainsString('event: reset', $stream);
        $this->assertStringContainsString('event: done', $stream);
        $session = DB::table('chat_sessions')->value('id');
        $other = (string) Str::uuid();
        DB::table('chat_messages')->insert(['chat_session_id' => $session,'client_id' => $other,'query' => $payload['query'],
            'run_id' => $payload['run_id'], 'status' => 'sending', 'response' => 'null', 'created_at' => now()]);
        $stop = ['client_id' => $other, 'run_id' => $payload['run_id'], 'thread' => 'main'];
        $this->postJson("$path/stop", $stop, $this->student('student2'))->assertOk()->assertJsonPath('stopped', false);
        $this->postJson("$path/stop", $stop, $headers)->assertOk()->assertJsonPath('stopped', true);
        $this->getJson("$path?thread=main", $headers)->assertOk()->assertJsonPath('1.status', 'stopped');
        $this->postJson("$path/stream", ['client_id' => $other, 'run_id' => (string) Str::uuid()] + $payload, $headers)->assertOk()->streamedContent();
        $this->assertDatabaseCount('chat_messages', 2);
        $this->assertDatabaseHas('chat_messages', ['client_id' => $other, 'status' => 'sent']);
    }

    public function test_history_pages_keep_their_order_and_scope(): void
    {
        $this->seed();
        $headers = $this->student();
        $base = '/api/courses/1/chat';
        $this->putJson($base.'/threads/main', ['title' => 'Long conversation'], $headers)->assertOk();
        $session = DB::table('chat_sessions')->value('id');
        for ($index = 1; $index <= 32; $index++) {
            DB::table('chat_messages')->insert(['chat_session_id' => $session, 'query' => "Question $index",
                'response' => json_encode(['reply' => 'Response', 'sources' => []]), 'status' => 'sent', 'created_at' => now()]);
        }
        $page = $this->getJson($base.'?thread=main', $headers)->assertOk()->assertJsonCount(30)->assertJsonPath('0.query', 'Question 3');
        $this->getJson($base.'?thread=main&before='.$page->json('0.id'), $headers)->assertOk()->assertJsonCount(2)
            ->assertJsonPath('0.query', 'Question 1')->assertJsonPath('1.query', 'Question 2');
        $this->getJson($base.'?thread=main', $this->student('student2'))->assertOk()->assertJsonCount(0);
    }
}
