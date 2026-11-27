<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

final class ExamScheduleTest extends TestCase
{
    use RefreshDatabase;

    public function test_future_start_is_scheduled_then_activates_lazily_with_deadline_anchored_to_start(): void
    {
        $this->seed();
        $teacher = User::where('role', 'teacher')->firstOrFail();
        $student = User::where('email', 'student1@manara.test')->firstOrFail();
        $root = '/api/courses/1';
        $start = time() + 120;

        Sanctum::actingAs($teacher);
        $this->postJson($root.'/exams/1/start', ['start_at' => $start])
            ->assertOk()
            ->assertJsonPath('scheduled_start_at', $start);
        $this->assertDatabaseHas('exam_specs', ['id' => 1, 'is_active' => false, 'scheduled_start_at' => $start]);

        Sanctum::actingAs($student);
        $this->getJson($root.'/exams/availability')->assertOk()
            ->assertJsonPath('0.is_active', false)
            ->assertJsonPath('0.scheduled_start_at', $start);
        $this->postJson($root.'/versions/'.DB::table('exam_versions')->where('exam_spec_id', 1)->where('user_id', $student->id)->value('id').'/attempt')
            ->assertForbidden();

        // Simulate the scheduled time arriving; no cron runs on the host.
        $dueAt = time() - 1;
        DB::table('exam_specs')->where('id', 1)->update(['scheduled_start_at' => $dueAt]);
        $this->getJson($root.'/exams/availability')->assertOk()
            ->assertJsonPath('0.is_active', true)
            ->assertJsonPath('0.scheduled_start_at', null);

        $this->assertDatabaseHas('exam_specs', ['id' => 1, 'is_active' => true, 'scheduled_start_at' => null]);
        $spec = DB::table('exam_specs')->find(1);
        $versionId = DB::table('exam_versions')->where('exam_spec_id', 1)->where('user_id', $student->id)->value('id');
        $this->assertEqualsWithDelta($dueAt + $spec->minutes * 60, DB::table('exam_attempts')->where('exam_version_id', $versionId)->value('deadline'), 2);
        $this->postJson($root.'/versions/'.$versionId.'/attempt')->assertOk();
    }

    public function test_teacher_can_cancel_a_schedule_and_launch_manually(): void
    {
        $this->seed();
        $teacher = User::where('role', 'teacher')->firstOrFail();
        $root = '/api/courses/1';
        Sanctum::actingAs($teacher);

        $this->postJson($root.'/exams/1/start', ['start_at' => time() + 300])->assertOk();
        $this->postJson($root.'/exams/1/unschedule')->assertOk()->assertJsonPath('scheduled_start_at', null);
        $this->assertDatabaseHas('exam_specs', ['id' => 1, 'is_active' => false, 'scheduled_start_at' => null]);

        $this->postJson($root.'/exams/1/start')->assertOk()->assertJsonStructure(['started_at', 'deadline', 'students']);
        $this->assertDatabaseHas('exam_specs', ['id' => 1, 'is_active' => true, 'scheduled_start_at' => null]);
    }
}
