<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

final class MultilingualRagTest extends TestCase
{
    use RefreshDatabase;

    private const PHOTOSYNTHESIS = 'Photosynthesis is the process by which plants convert light energy into chemical energy.';

    private function student(): void
    {
        Sanctum::actingAs(User::where('role', 'student')->firstOrFail());
    }

    public function test_sql_paraphrases_and_follow_up_use_the_same_english_source(): void
    {
        $this->seed();
        $this->student();
        $quote = 'ORDER BY is used to sort the result set of a SQL query in ascending or descending order.';
        DB::table('chunks')->where('id', 1)->update(['text' => $quote]);
        config(['manara.provider' => 'groq', 'manara.groq_key' => 'test-key', 'manara.free_account_groq' => true]);
        $inputs = [];
        Http::fake(['api.groq.com/*' => function ($request) use (&$inputs, $quote) {
            $input = json_decode($request['messages'][1]['content'], true);
            $inputs[] = $input;
            $this->assertContains(1, array_column($input['source_data'], 'id'));
            $answer = $input['detected_language'] === 'en' ? 'ORDER BY sorts query results.' : 'ترتّب ORDER BY نتائج الاستعلام.';
            if ($input['detail_level'] === 'example') {
                $answer .= "\n\n```sql\nSELECT * FROM students ORDER BY grade DESC;\n```";
            }
            return Http::response($this->cloud($answer, $input['detected_language'], [['id' => 1, 'quote' => $quote]]));
        }]);
        $path = '/api/courses/1/chat';
        foreach (['ما هو ORDER BY؟', 'كيف بقدر أرتب النتائج بقاعدة البيانات؟', 'كيف أخلي الطلاب يطلعوا من الأعلى علامة للأقل؟'] as $query) {
            $this->postJson($path, ['query' => $query, 'cloud_consent' => true])->assertOk()
                ->assertJsonPath('reply', 'ترتّب ORDER BY نتائج الاستعلام.')->assertJsonPath('sources.0.quote', $quote);
        }
        $this->postJson($path, ['query' => 'اعطيني مثال.', 'cloud_consent' => true])->assertOk()->assertJsonPath('sources.0.quote', $quote);
        $this->assertSame('كيف أخلي الطلاب يطلعوا من الأعلى علامة للأقل؟', $inputs[3]['resolved_question']);
        $this->assertSame('example', $inputs[3]['detail_level']);
        $this->postJson($path, ['query' => 'What does ORDER BY do?', 'cloud_consent' => true])->assertOk()
            ->assertJsonPath('reply', 'ORDER BY sorts query results.');
    }

    public function test_general_explanation_has_no_course_citation_and_retains_the_topic_for_examples(): void
    {
        $this->seed();
        $this->student();
        DB::table('materials')->update(['published' => false]);
        config(['manara.provider' => 'groq', 'manara.groq_key' => 'test-key', 'manara.free_account_groq' => true]);
        $inputs = [];
        Http::fake(['api.groq.com/*' => function ($request) use (&$inputs) {
            $inputs[] = json_decode($request['messages'][1]['content'], true);
            return Http::response(['choices' => [['message' => ['content' => json_encode([
                'scope' => 'educational_concept', 'reply' => 'تسمح API لتطبيقين بتبادل الطلبات والبيانات وفق واجهة محددة.',
            ])]]]]);
        }]);
        $path = '/api/courses/1/chat';
        $this->postJson($path, ['query' => 'ما هي API؟'])->assertOk()->assertJsonCount(0, 'sources');
        Http::assertNothingSent();
        $this->postJson($path, ['query' => 'ما هي API؟', 'cloud_consent' => true])->assertOk()
            ->assertJsonPath('mode', 'general')->assertJsonCount(0, 'sources');
        $this->postJson($path, ['query' => 'اعطيني مثال.', 'cloud_consent' => true])->assertOk()->assertJsonPath('mode', 'general');
        $this->assertSame('ما هي API؟', $inputs[1]['resolved_question']);
        $this->assertArrayNotHasKey('source_data', $inputs[0]);
        $this->postJson($path, ['query' => 'ما هي تعليمات الامتحان التي حددها المدرس؟', 'cloud_consent' => true])
            ->assertOk()->assertJsonCount(0, 'sources');
        Http::assertSentCount(2);
    }

    private function setting(string $key, string $value): void
    {
        DB::table('manara_settings')->updateOrInsert(['key' => $key], ['value' => $value]);
    }

    private function cloud(string $reply, string $language = 'ar', array $citations = [['id' => 1, 'quote' => self::PHOTOSYNTHESIS]]): array
    {
        return ['choices' => [['message' => ['content' => json_encode([
            'reply' => $reply, 'language' => $language, 'citations' => $citations,
        ], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR)]]]];
    }

    public function test_palestinian_dialect_retrieves_an_english_passage_by_meaning(): void
    {
        $this->seed();
        $this->student();
        DB::table('chunks')->where('id', 1)->update(['text' => self::PHOTOSYNTHESIS]);

        $this->postJson('/api/courses/1/chat', ['query' => 'كيف النبتة بتحول ضو الشمس لطاقة؟'])
            ->assertOk()->assertJsonPath('mode', 'extractive')
            ->assertJsonPath('sources.0.id', 1)
            ->assertJsonPath('sources.0.quote', self::PHOTOSYNTHESIS);
    }

    public function test_mixed_terms_are_understood_but_unrelated_questions_stay_unanswered(): void
    {
        $this->seed();
        $this->student();
        DB::table('chunks')->where('id', 1)->update(['text' => self::PHOTOSYNTHESIS]);

        $this->postJson('/api/courses/1/chat', ['query' => 'ما معنى photosynthesis بالعربية؟'])
            ->assertOk()->assertJsonPath('sources.0.id', 1);
        $this->postJson('/api/courses/1/chat', ['query' => 'كيف النبتة بتحول ضو الشمس لطاقة؟'])
            ->assertOk()->assertJsonPath('sources.0.id', 1);
        $this->postJson('/api/courses/1/chat', ['query' => 'ما تاريخ التمثيل الضوئي؟'])
            ->assertOk()->assertJsonCount(0, 'sources');
    }

    public function test_detail_level_changes_the_prompt_and_answer_length(): void
    {
        $this->seed();
        $this->student();
        DB::table('chunks')->where('id', 1)->update(['text' => self::PHOTOSYNTHESIS]);
        config(['manara.provider' => 'groq', 'manara.groq_key' => 'test-key', 'manara.free_account_groq' => true]);
        $prompts = [];
        Http::fake(['api.groq.com/*' => function ($request) use (&$prompts) {
            $prompts[] = ['system' => $request['messages'][0]['content'],
                'input' => json_decode($request['messages'][1]['content'], true),
                'max' => $request['response_format']['json_schema']['schema']['properties']['reply']['maxLength']];

            return Http::response($this->cloud('شرح مختصر.', 'ar'));
        }]);
        $path = '/api/courses/1/chat';

        $this->postJson($path, ['query' => 'باختصار، ما المقصود بالتمثيل الضوئي؟', 'cloud_consent' => true])->assertOk();
        $this->postJson($path, ['query' => 'اشرح بالتفصيل التمثيل الضوئي', 'cloud_consent' => true])->assertOk();

        $this->assertCount(2, $prompts);
        $this->assertSame('brief', $prompts[0]['input']['detail_level']);
        $this->assertSame('detailed', $prompts[1]['input']['detail_level']);
        $this->assertStringContainsString('باختصار شديد', $prompts[0]['system']);
        $this->assertStringContainsString('شرحًا شاملًا', $prompts[1]['system']);
        $this->assertSame(450, $prompts[0]['max']);
        $this->assertSame(2400, $prompts[1]['max']);
    }

    public function test_follow_up_uses_previous_answer_and_asking_about_source_metadata(): void
    {
        $this->seed();
        $this->student();
        DB::table('chunks')->where('id', 1)->update([
            'text' => self::PHOTOSYNTHESIS, 'section' => 'Fundamentals', 'page' => 7,
        ]);
        config(['manara.provider' => 'groq', 'manara.groq_key' => 'test-key', 'manara.free_account_groq' => true]);
        $inputs = [];
        Http::fake(['api.groq.com/*' => function ($request) use (&$inputs) {
            $inputs[] = json_decode($request['messages'][1]['content'], true);

            return Http::response($this->cloud('النباتات تحوّل الطاقة الضوئية إلى طاقة كيميائية.', 'ar'));
        }]);
        $path = '/api/courses/1/chat';

        $first = $this->postJson($path, ['query' => 'كيف النبتة بتحول ضو الشمس لطاقة؟', 'cloud_consent' => true])->assertOk();
        $this->assertSame('Fundamentals', $first->json('sources.0.section'));
        $this->assertSame(7, $first->json('sources.0.page'));
        $this->postJson($path, ['query' => 'اعطيني مثال عليها', 'cloud_consent' => true])->assertOk();

        $this->assertCount(2, $inputs);
        $this->assertStringContainsString('النباتات تحوّل', $inputs[1]['prior_answer']);
        $this->assertSame('كيف النبتة بتحول ضو الشمس لطاقة؟', $inputs[1]['prior_questions'][0]['question']);
        $this->assertSame('example', $inputs[1]['detail_level']);
    }

    public function test_multilingual_embeddings_retrieve_a_chunk_without_shared_words_and_are_cached(): void
    {
        $this->seed();
        $this->student();
        DB::table('chunks')->where('id', 1)->update(['text' => self::PHOTOSYNTHESIS]);
        $this->setting('embeddings_provider', 'ollama');
        $this->setting('embeddings_model', 'bge-m3');
        $this->setting('ollama_url', 'http://ollama.test');
        config(['manara.provider' => 'groq', 'manara.groq_key' => 'test-key', 'manara.free_account_groq' => true]);
        Http::fake([
            'ollama.test/api/embed' => function ($request) {
                $vectors = array_map(static function ($text) {
                    $text = mb_strtolower((string) $text);

                    return str_contains($text, 'سؤال بلا') || str_contains($text, 'photosynthesis')
                        ? [1.0, 0.0] : [0.0, 1.0];
                }, $request['input']);

                return Http::response(['embeddings' => $vectors]);
            },
            'api.groq.com/*' => Http::response($this->cloud('تم العثور على المعلومة.', 'ar', [
                ['id' => 1, 'quote' => self::PHOTOSYNTHESIS],
            ])),
        ]);

        $this->postJson('/api/courses/1/chat', [
            'query' => 'سؤال بلا كلمات مشتركة', 'cloud_consent' => true,
        ])->assertOk()->assertJsonPath('sources.0.id', 1);

        $this->assertDatabaseCount('chunk_embeddings', DB::table('chunks')->count());
        Http::assertSent(fn ($request) => str_contains($request->url(), 'ollama.test/api/embed'));
    }

    public function test_local_ollama_answers_without_cloud_consent(): void
    {
        $this->seed();
        $this->student();
        DB::table('chunks')->where('id', 1)->update(['text' => self::PHOTOSYNTHESIS]);
        $this->setting('provider', 'ollama');
        $this->setting('ollama_enabled', '1');
        $this->setting('model_ollama', 'qwen3:1.7b');
        $this->setting('ollama_url', 'http://ollama.test');
        Http::fake([
            'ollama.test/api/chat' => Http::response(['message' => ['content' => json_encode([
                'reply' => 'التمثيل الضوئي هو تحويل ضوء الشمس إلى طاقة كيميائية.',
                'language' => 'ar', 'citations' => [['id' => 1, 'quote' => self::PHOTOSYNTHESIS]],
            ], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR)], 'eval_count' => 42]),
        ]);

        $this->postJson('/api/courses/1/chat', ['query' => 'كيف النبتة بتحول ضو الشمس لطاقة؟'])
            ->assertOk()->assertJsonPath('mode', 'live')->assertJsonPath('provider', 'ollama')
            ->assertJsonPath('sources.0.id', 1);
        Http::assertSent(fn ($request) => str_contains($request->url(), 'ollama.test/api/chat')
            && $request['stream'] === false);
    }

    public function test_heading_aware_chunking_keeps_sections_together(): void
    {
        $chunks = \App\Services\Learning::chunks([
            "Chapter 1\nPhotosynthesis converts light into chemical energy.\nPlants store this energy.\n\n2. Details\nMore details about chlorophyll follow here.",
        ]);
        $this->assertNotEmpty($chunks);
        $this->assertTrue(collect($chunks)->contains(fn ($chunk) => ($chunk['section'] ?? null) === 'Chapter 1'));
        $this->assertTrue(collect($chunks)->contains(fn ($chunk) => ($chunk['section'] ?? null) === '2. Details'));
    }
}
