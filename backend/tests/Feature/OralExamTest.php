<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

final class OralExamTest extends TestCase
{
    use RefreshDatabase;

    public function test_written_submission_unlocks_a_private_resumable_interview_with_separate_grades(): void
    {
        $this->seed();
        $teacher = User::where('email', 'teacher@manara.test')->firstOrFail();
        $student = User::where('email', 'student1@manara.test')->firstOrFail();
        $other = User::where('email', 'student2@manara.test')->firstOrFail();
        Sanctum::actingAs($teacher);
        $root = '/api/courses/1';
        $settings = ['enabled' => true, 'count' => 2, 'seconds' => 45, 'level' => 'تحليل', 'kinds' => ['open'], 'points' => 16];
        $exam = $this->postJson($root.'/exams', [
            'title' => 'اختبار شفوي', 'minutes' => 10, 'points' => 1, 'students' => 1,
            'questions' => [['text' => 'Written question', 'kind' => 'open', 'answer' => 'Written answer']],
            'oral' => $settings,
        ])->assertSuccessful()->json('id');
        $examRoot = $root.'/exams/'.$exam;
        $this->getJson($examRoot.'/oral-settings')->assertOk()->assertJsonPath('settings.count', 2);
        $this->patchJson($examRoot.'/oral-settings', [...$settings, 'level' => 'فهم'])->assertUnprocessable();
        $this->postJson($examRoot.'/start')->assertOk();
        $this->patchJson($examRoot.'/oral-settings', $settings)->assertConflict();

        $version = DB::table('exam_versions')->where('exam_spec_id', $exam)->where('user_id', $student->id)->value('id');
        $endpoint = $root.'/versions/'.$version;
        Sanctum::actingAs($other);
        $this->postJson($endpoint.'/oral')->assertNotFound();
        Sanctum::actingAs($student);
        $this->getJson($examRoot.'/oral-report')->assertForbidden();
        $this->postJson($endpoint.'/oral')->assertConflict();
        $this->postJson($endpoint.'/attempt', ['submit' => true])->assertOk()->assertJsonPath('oral_ready', true);
        $first = $this->postJson($endpoint.'/oral')->assertOk()->assertJsonPath('position', 0)
            ->assertJsonMissingPath('question.answer')->assertJsonMissingPath('question.explanation')->json();
        self::assertGreaterThan(40, $first['remaining']);
        self::assertSame($first['question'], $this->postJson($endpoint.'/oral')->assertOk()->json('question'));

        config(['manara.provider' => 'groq', 'manara.groq_key' => 'test-key', 'manara.free_account_groq' => true, 'manara.daily_limit' => 50]);
        Http::fake(['api.groq.com/*' => Http::response(['choices' => [['message' => ['content' => '{"percent":50,"feedback":"Partial understanding"}']]]])]);
        $second = $this->postJson($endpoint.'/oral', ['position' => 0, 'transcript' => 'My partial answer', 'cloud_consent' => true])
            ->assertOk()->assertJsonPath('position', 1)->json();
        self::assertNotSame($first['question']['text'], $second['question']['text']);
        $this->postJson($endpoint.'/oral', ['position' => 0, 'transcript' => 'Duplicate'])->assertOk()->assertJsonPath('position', 1);
        DB::table('oral_interviews')->update(['question_started_at' => time() - 60]);
        $this->postJson($endpoint.'/oral')->assertOk()->assertJsonPath('remaining', 0);
        $this->postJson($endpoint.'/oral', ['position' => 1, 'transcript' => 'Answer recovered offline'])
            ->assertOk()->assertJsonPath('complete', true);
        $this->postJson($endpoint.'/oral')->assertOk()->assertJsonPath('complete', true)->assertJsonPath('question', null);
        self::assertSame(1, DB::table('oral_interviews')->count());

        $this->postJson($endpoint.'/oral-grade', ['position' => 0])->assertNoContent();
        $this->postJson($endpoint.'/oral-grade', ['position' => 1])->assertNoContent();
        Http::assertSentCount(1);
        Sanctum::actingAs($teacher);
        $report = $this->getJson($examRoot.'/oral-report')->assertOk()
            ->assertJsonPath('0.responses.0.transcript', 'My partial answer')
            ->assertJsonPath('0.responses.1.late', true)
            ->assertJsonPath('0.responses.1.transcript', 'Answer recovered offline')
            ->assertJsonPath('0.total', null);
        $firstId = $report->json('0.responses.0.id');
        $secondId = $report->json('0.responses.1.id');
        $this->getJson($examRoot.'/oral-report')->assertOk()->assertJsonPath('0.partial', 1);
        $this->patchJson($examRoot.'/oral-report/'.$firstId, ['score' => 25])->assertOk();
        $this->patchJson($examRoot.'/oral-report/'.$secondId, ['score' => 100])->assertOk();
        $this->getJson($examRoot.'/oral-report')->assertOk()->assertJsonPath('0.total', 10)->assertJsonPath('0.correct', 1);
        self::assertSame(0, (int) DB::table('exam_attempts')->where('exam_version_id', $version)->value('score'));
    }
}
