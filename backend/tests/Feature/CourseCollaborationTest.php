<?php

namespace Tests\Feature;

use App\Models\User;
use App\Services\ProtectedPractice;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

final class CourseCollaborationTest extends TestCase
{
    use RefreshDatabase;

    public function json($method, $uri, array $data = [], array $headers = [], $options = 0)
    {
        $this->app['auth']->forgetGuards();
        return parent::json($method, $uri, $data, $headers, $options);
    }

    private function account(string $alias): array
    {
        return ['Authorization' => 'Bearer '.User::where('email', $alias.'@manara.test')->firstOrFail()->createToken('test')->plainTextToken];
    }

    public function test_course_feed_submissions_are_isolated_and_files_are_private(): void
    {
        $this->seed();
        Storage::fake('local');
        $teacher = $this->account('teacher');
        $student = $this->account('student1');
        $other = $this->account('student2');
        $outsider = ['Authorization' => 'Bearer '.User::factory()->create(['role' => 'teacher'])->createToken('test')->plainTextToken];
        $root = '/api/courses/1';
        $feed = $root.'/communication';
        $work = ['kind' => 'assignment', 'title' => 'Reference worksheet', 'body' => 'Read the file and submit your work.'];
        $this->getJson($feed, $outsider)->assertForbidden();
        $this->postJson($feed, $work, $student)->assertForbidden();
        $this->getJson($feed, $teacher)->assertOk()->assertJsonCount(5, 'students');
        $this->getJson($feed, $student)->assertOk()->assertJsonCount(0, 'students');
        $id = $this->json('POST', $feed, $work + [
            'file' => UploadedFile::fake()->createWithContent('reference.txt', 'Course reference.'),
        ], $teacher)->assertOk()->json('id');
        $this->getJson("$feed/$id/attachment", $outsider)->assertForbidden();
        $this->getJson("$feed/$id/attachment", $student)->assertOk()->assertDownload('reference.txt');
        $this->postJson("$feed/$id/replies", ['body' => 'A question about the worksheet'], $student)->assertOk();
        $this->postJson("$feed/$id/submission", [], $student)->assertUnprocessable();
        $this->json('POST', "$feed/$id/submission", [
            'body' => 'Student answer', 'file' => UploadedFile::fake()->createWithContent('work.txt', 'Private submission.'),
        ], $student)->assertOk();
        $submission = $this->getJson($feed, $teacher)->assertOk()->assertJsonCount(1, 'posts.0.replies')
            ->assertJsonPath('posts.0.submissions.0.body', 'Student answer')->json('posts.0.submissions.0.id');
        $this->getJson($feed, $other)->assertOk()->assertJsonCount(0, 'posts.0.submissions');
        $result = $root.'/submissions/'.$submission;
        $this->getJson($result.'/attachment', $other)->assertNotFound();
        $this->getJson($result.'/attachment', $student)->assertOk()->assertDownload('work.txt');
        $this->patchJson($result, ['grade' => 90, 'feedback' => 'Try a different join'], $other)->assertForbidden();
        $this->patchJson($result, ['grade' => 90, 'feedback' => 'Try a different join'], $teacher)->assertOk();
        $this->getJson($feed, $student)->assertOk()->assertJsonPath('posts.0.submissions.0.grade', 90)
            ->assertJsonPath('posts.0.submissions.0.feedback', 'Try a different join');
        DB::table('enrollments')->where(['course_id' => 1, 'user_id' => 3])->delete();
        $this->getJson($feed, $student)->assertForbidden();
        $this->getJson($feed, $teacher)->assertOk()->assertJsonCount(0, 'posts.0.submissions');
    }

    public function test_practice_registry_protects_paraphrases_and_resynchronizes_without_exposing_questions(): void
    {
        $this->seed();
        $teacher = $this->account('teacher');
        $student = $this->account('student1');
        $root = '/api/courses/1';
        $passage = 'A storage journal records database changes before they are saved.';
        $alternative = 'A cache temporarily preserves frequently accessed values in computer memory.';
        $protected = 'Explain storage journal records database changes before they are saved?';
        DB::table('chunks')->where('id', 1)->update(['text' => $passage.' '.$alternative]);
        $this->assertTrue(ProtectedPractice::matches(ProtectedPractice::signature('Which command fetches customer records from database tables?', 1), [
            ProtectedPractice::signature('Explain which command reads database tables for customer records.', 1),
        ]));
        $before = $this->getJson($root.'/offline-study', $student)->assertOk()->json();
        $digest = ProtectedPractice::signature($passage, 1)['digest'];
        $this->assertNotContains($digest, array_column($before['registry'], 'digest'));
        $this->postJson($root.'/exams', [
            'title' => 'Private teacher exam', 'minutes' => 10, 'points' => 2, 'students' => 1,
            'questions' => [['text' => $protected, 'kind' => 'open', 'answer' => 'Secret marking key']],
        ], $teacher)->assertOk();
        $index = $this->getJson($root.'/offline-study', $student)->assertOk()
            ->assertJsonMissing(['text' => $protected])->assertJsonMissing(['answer' => 'Secret marking key'])->json('registry');
        $this->assertNotEmpty($index);
        $this->assertSame(['digest', 'sketch'], array_keys($index[0]));
        $payload = ['query' => 'Create a practice exam', 'client_id' => (string) \Illuminate\Support\Str::uuid(),
            'offline_practice' => [$digest]];
        $practice = $this->postJson($root.'/chat', $payload, $student)->assertOk()->json('practice');
        $this->assertNotEmpty($practice);
        $this->assertNotContains($digest, array_column($practice, 'digest'));
        $this->assertStringNotContainsString('storage journal', implode(' ', array_column($practice, 'text')));
        $this->postJson($root.'/chat', $payload, $student)->assertOk()->assertJsonPath('practice', $practice);
        $this->assertDatabaseCount('chat_messages', 1);
        $this->getJson($root.'/chat', $student)->assertOk()->assertJsonPath('0.client_id', $payload['client_id']);
        $this->getJson($root.'/chat', $this->account('student2'))->assertOk()->assertJsonCount(0);
    }
}
