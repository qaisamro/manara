<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

final class CourseGenerationTest extends TestCase
{
    use RefreshDatabase;

    public function test_course_plan_covers_all_material_passages_and_a_queued_run_can_finish_without_a_worker(): void
    {
        $this->seed();
        $teacher = User::where('role', 'teacher')->firstOrFail();
        $student = User::where('role', 'student')->firstOrFail();
        $course = '/api/courses/1';
        Sanctum::actingAs($student);
        $this->getJson($course.'/generation-plan')->assertForbidden();

        Sanctum::actingAs($teacher);
        $first = DB::table('chunks')->where('material_id', 1)->first();
        foreach (range(2, 6) as $page) {
            DB::table('chunks')->insert(['material_id' => 1, 'page' => $page, 'text' => $first->text]);
        }
        $this->getJson($course.'/generation-plan')->assertOk()->assertJsonPath('0.id', 1)
            ->assertJsonPath('0.passages', 6)->assertJsonCount(DB::table('materials')->count());
        Queue::fake();
        $path = $course.'/materials/1/generation';
        $id = $this->postJson($path, ['offset' => 4])->assertAccepted()->assertJsonPath('status', 'queued')->json('id');
        $response = $this->postJson("$path/$id/process")->assertOk()->assertJsonPath('progress', 100)
            ->assertJsonPath('status', 'completed')->json();
        $this->postJson("$path/$id/process")->assertOk()->assertExactJson($response);
    }

    public function test_extractive_fallback_saves_source_verified_drafts_when_the_provider_is_unavailable(): void
    {
        $this->seed();
        config(['manara.provider' => 'groq', 'manara.groq_key' => null]);
        $quote = 'A software architecture describes the components and their interactions within a system.';
        DB::table('chunks')->where('material_id', 1)->update(['text' => $quote]);
        $material = DB::table('materials')->find(1);
        $teacher = User::where('role', 'teacher')->firstOrFail();
        $result = app(\App\Services\StudyGenerator::class)->generate($material, $teacher->id, cloudConsent: true, target: 10);
        self::assertSame('extractive', $result['provider']);
        self::assertSame(1, $result['drafts']);
        $question = DB::table('questions')->where(['status' => 'draft', 'provider' => 'extractive'])->first();
        self::assertSame($quote, $question->quote);
        self::assertStringContainsString($question->answer, $quote);
        self::assertStringContainsString('____', $question->text);
    }

    public function test_a_requested_single_draft_is_enforced_in_generation(): void
    {
        $this->seed();
        config(['manara.provider' => 'groq']);
        DB::table('chunks')->where('material_id', 1)->update(['text' =>
            'A software architecture describes the components and their interactions within a system. '
            .'The architectural design separates responsibilities and defines interfaces between modules.']);
        $teacher = User::where('role', 'teacher')->firstOrFail();
        Sanctum::actingAs($teacher);
        Queue::fake();
        $path = '/api/courses/1/materials/1/generation';
        $id = $this->postJson($path, ['target' => 1])->assertAccepted()->json('id');
        $this->postJson("$path/$id/process")->assertOk()->assertJsonPath('result.drafts', 1);
        $this->assertDatabaseCount('generation_runs', 1);
        self::assertSame(1, DB::table('questions')->where('status', 'draft')->count());
    }
}
