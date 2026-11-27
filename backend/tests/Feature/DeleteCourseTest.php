<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

final class DeleteCourseTest extends TestCase
{
    use RefreshDatabase;

    public function test_admin_can_delete_a_populated_course_without_touching_another_course(): void
    {
        $this->seed();
        $teacher = User::where('role', 'teacher')->firstOrFail();
        $admin = User::where('role', 'admin')->firstOrFail();
        $student = User::where('role', 'student')->firstOrFail();
        Storage::fake('local');
        Storage::disk('local')->put('course-materials/1/original', 'Course one');
        Storage::disk('local')->put('course-communication/sample.txt', 'Assignment');
        $post = DB::table('course_posts')->insertGetId(['course_id' => 1, 'author_id' => $teacher->id,
            'kind' => 'assignment', 'title' => 'Assignment', 'body' => 'Prompt', 'attachment' => 'course-communication/sample.txt']);
        DB::table('course_submissions')->insert(['post_id' => $post, 'student_id' => $student->id, 'body' => 'Answer']);
        $other = DB::table('courses')->insertGetId(['teacher_id' => $teacher->id, 'title' => 'Another course', 'description' => 'Keep']);
        $material = (array) DB::table('materials')->find(1);
        unset($material['id']);
        $material['course_id'] = $other;
        $material['fingerprint'] = str_repeat('b', 64);
        $otherMaterial = DB::table('materials')->insertGetId($material);
        Storage::disk('local')->put("course-materials/$otherMaterial/original", 'Other course');

        Sanctum::actingAs($teacher);
        $this->deleteJson('/api/admin/courses/1')->assertForbidden();
        Sanctum::actingAs($admin);
        $this->deleteJson('/api/admin/courses/1')->assertOk()->assertJsonPath('deleted', 1);
        $this->deleteJson('/api/admin/courses/1')->assertNotFound();

        foreach (['courses', 'exam_versions', 'exam_specs', 'chunks', 'questions', 'flashcards',
            'study_packs', 'course_posts', 'course_submissions', 'enrollments', 'protected_questions'] as $table) {
            if ($table === 'courses') {
                $this->assertDatabaseMissing($table, ['id' => 1]);
            } else {
                $this->assertDatabaseCount($table, 0);
            }
        }
        $this->assertDatabaseHas('materials', ['id' => $otherMaterial, 'course_id' => $other]);
        Storage::disk('local')->assertMissing(['course-materials/1/original', 'course-communication/sample.txt']);
        Storage::disk('local')->assertExists("course-materials/$otherMaterial/original");
    }
}
