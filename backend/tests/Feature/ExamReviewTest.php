<?php

namespace Tests\Feature;

use App\Models\User;
use App\Services\ExamClock;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

final class ExamReviewTest extends TestCase
{
    use RefreshDatabase;

    public function test_only_participating_submitters_can_review_their_own_version_after_closure_when_teacher_enables_it(): void
    {
        $this->seed();
        $teacher = User::where('role', 'teacher')->firstOrFail();
        $student = User::where('email', 'student1@manara.test')->firstOrFail();
        $absent = User::where('email', 'student2@manara.test')->firstOrFail();
        $root = '/api/courses/1';
        $teacherReview = $root.'/exams/1/review';
        $versions = DB::table('exam_versions')->where('exam_spec_id', 1)->pluck('id', 'user_id');
        $version = $root.'/versions/'.$versions[$student->id];
        $absentVersion = $root.'/versions/'.$versions[$absent->id];

        Sanctum::actingAs($teacher);
        $this->getJson($teacherReview)->assertOk()->assertJsonPath('review_for_submitters', false);
        $this->getJson($teacherReview.'?version='.$versions[$student->id])->assertOk()->assertJsonStructure(['questions' => [['answer']]]);
        $this->postJson($root.'/exams/1/start')->assertOk();
        Sanctum::actingAs($student);
        $this->patchJson($teacherReview, ['review_for_submitters' => true])->assertForbidden();
        $this->getJson($version.'/review')->assertForbidden();
        $this->postJson($version.'/attempt', ['submit' => true])->assertOk()->assertJsonCount(0, 'questions')->assertJsonCount(0, 'answers');
        $this->getJson($version.'/review')->assertForbidden();

        Sanctum::actingAs($teacher);
        $this->patchJson($teacherReview, ['review_for_submitters' => true])->assertOk();
        Sanctum::actingAs($student);
        $this->getJson($version.'/review')->assertForbidden();
        $this->getJson($root.'/exams/availability')->assertOk()->assertJsonPath('0.review_available', false);

        DB::table('exam_attempts')->whereIn('exam_version_id', $versions)->update(['deadline' => time() - 1]);
        app(ExamClock::class)->expire(1);
        $this->getJson($version.'/review')->assertOk()->assertJsonStructure(['questions' => [['text', 'student_answer']]])
            ->assertJsonMissingPath('questions.0.answer');
        $this->getJson($absentVersion.'/review')->assertNotFound();
        $this->getJson($root.'/exams/availability')->assertOk()->assertJsonPath('0.review_available', true);
        Sanctum::actingAs($absent);
        $this->getJson($absentVersion.'/review')->assertForbidden();

        Sanctum::actingAs($teacher);
        $this->patchJson($teacherReview, ['review_for_submitters' => false])->assertOk();
        Sanctum::actingAs($student);
        $this->getJson($version.'/review')->assertForbidden();
        $this->postJson($version.'/attempt')->assertOk()->assertJsonCount(0, 'questions');
    }
}
