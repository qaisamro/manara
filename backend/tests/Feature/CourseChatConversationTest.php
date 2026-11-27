<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

final class CourseChatConversationTest extends TestCase
{
    use RefreshDatabase;

    public function test_arabic_questions_with_english_sql_keywords_find_evidence_without_a_model(): void
    {
        $this->seed();
        $source = 'The ORDER BY clause sorts the rows returned by the query.';
        DB::table('chunks')->where('id', 1)->update(['text' => $source]);
        Sanctum::actingAs(User::where('role', 'student')->firstOrFail());
        $path = '/api/courses/1/chat';
        foreach (['ما هي ORDER BY ?', 'شنو ORDER BY؟', 'شو يعني ORDER BY؟', 'واش ORDER BY؟'] as $question) {
            $this->postJson($path, ['query' => $question])->assertOk()->assertJsonPath('sources.0.quote', $source)
                ->assertJsonPath('mode', 'extractive');
        }
        $this->postJson($path, ['query' => 'What is ORDER BY?'])->assertOk()->assertJsonPath('reply', $source);
        $this->postJson($path, ['query' => 'ما تاريخ ORDER BY؟'])->assertOk()->assertJsonCount(0, 'sources');
    }

    public function test_arabic_dialects_retrieve_english_evidence_and_the_provider_answers_in_arabic(): void
    {
        $this->seed();
        $source = 'Software engineering is a systematic approach to developing and maintaining software.';
        DB::table('chunks')->where('id', 1)->update(['text' => $source]);
        Sanctum::actingAs(User::where('role', 'student')->firstOrFail());
        $path = '/api/courses/1/chat';
        foreach (['ما هي هندسة البرمجيات؟', 'شو يعني هندسة البرمجيات؟', 'عايز أعرف إيه هندسة البرمجيات', 'واش هندسة البرمجيات؟', 'وش هندسة البرمجيات؟'] as $question) {
            $this->postJson($path, ['query' => $question])->assertOk()->assertJsonPath('sources.0.quote', $source);
        }
        $this->postJson($path, ['query' => 'ما تاريخ هندسة البرمجيات؟'])->assertOk()->assertJsonCount(0, 'sources');
        $this->postJson($path, ['query' => 'What is software engineering?'])->assertOk()->assertJsonPath('reply', $source);

        config(['manara.provider' => 'groq', 'manara.groq_key' => 'test-key', 'manara.free_account_groq' => true]);
        $arabic = 'هندسة البرمجيات نهج منهجي لتطوير البرمجيات وصيانتها.';
        Http::fake(['api.groq.com/*' => Http::response(['choices' => [['message' => ['content' => json_encode([
            'reply' => $arabic, 'language' => 'ar', 'citations' => [['id' => 1, 'quote' => $source]],
        ])]]]])]);
        $this->postJson($path, ['query' => 'شنو هندسة البرمجيات؟', 'cloud_consent' => true])->assertOk()
            ->assertJsonPath('reply', $arabic)->assertJsonPath('sources.0.quote', $source);
        Http::assertSentCount(1);
    }

    public function test_course_overview_and_short_followups_work_without_a_provider(): void
    {
        $this->seed();
        DB::table('courses')->where('id', 1)->update(['title' => 'SWE2', 'description' => 'وصف المساق المسجل']);
        DB::table('materials')->where('id', 1)->update(['topic' => 'تصميم البرمجيات']);
        DB::table('materials')->where('id', 2)->update(['topic' => 'موضوع غير منشور', 'published' => false]);
        Sanctum::actingAs(User::where('role', 'student')->firstOrFail());
        $path = '/api/courses/1/chat';

        $this->postJson($path, ['query' => '؟'])->assertOk()->assertJsonFragment(['reply' => 'ما الموضوع الذي تريد أن أشرحه لك؟ اذكر مصطلحًا أو اسم ملف من المساق.']);
        $this->postJson($path, ['query' => 'اشرح لي'])->assertOk()->assertJsonFragment(['reply' => 'أكيد. أي موضوع في المساق تريد أن أشرحه؟ اكتب اسم الموضوع أو الملف لنبدأ.']);
        $overview = $this->postJson($path, ['query' => 'مساق SWE2 ما هو ؟'])->assertOk()->assertJsonPath('mode', 'course_overview')->json('reply');
        $this->assertStringContainsString('وصف المساق المسجل', $overview);
        $this->assertStringNotContainsString('موضوع غير منشور', $overview);
        $follow = $this->postJson($path, ['query' => 'اشرح لي'])->assertOk()->assertJsonPath('mode', 'course_overview')->json('reply');
        $this->assertStringContainsString('تصميم البرمجيات', $follow);
        $this->postJson($path, ['query' => 'What is SWE2?'])->assertOk()->assertJsonPath('mode', 'course_overview');
        $this->postJson($path, ['query' => 'مساق DB2 ما هو؟'])->assertOk()->assertJsonPath('reply', 'هذه المعلومة غير متوفرة بالمادة');
    }
}

