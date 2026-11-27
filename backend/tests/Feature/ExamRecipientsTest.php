<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

final class ExamRecipientsTest extends TestCase
{
    use RefreshDatabase;

    public function test_teacher_receives_the_course_limit_and_a_specific_message_when_exceeding_it(): void
    {
        $this->seed();
        $teacher = User::where('role', 'teacher')->firstOrFail();
        Sanctum::actingAs($teacher);
        $enrollments = DB::table('enrollments')->where('course_id', 1);
        $removed = (clone $enrollments)->orderByDesc('user_id')->limit(2)->pluck('user_id');
        $enrollments->whereIn('user_id', $removed)->delete();

        $course = '/api/courses/1';
        $this->getJson($course)->assertOk()->assertJsonPath('exam_recipient_count', 3);
        $payload = ['title' => 'Three students', 'minutes' => 10, 'points' => 2, 'students' => 5,
            'questions' => [['text' => 'Explain SELECT', 'kind' => 'open', 'answer' => 'Read rows']]];
        $this->postJson($course.'/exams', $payload)->assertUnprocessable()
            ->assertJsonPath('message', 'المطلوب 5 طلاب، والمسجّلون في المساق 3 فقط. عدّل عدد المستلمين.');
        $exam = $this->postJson($course.'/exams', [...$payload, 'students' => 3])->assertOk()->json('id');
        self::assertSame(3, DB::table('exam_versions')->where('exam_spec_id', $exam)->count());

        Sanctum::actingAs(User::where('role', 'student')->orderBy('id')->firstOrFail());
        $this->getJson($course)->assertOk()->assertJsonPath('exam_recipient_count', null);
    }
}
