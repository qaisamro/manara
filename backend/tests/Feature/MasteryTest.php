<?php

namespace Tests\Feature;

use App\Models\User;
use App\Services\Mastery;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

final class MasteryTest extends TestCase
{
    use RefreshDatabase;

    public function json($method, $uri, array $data = [], array $headers = [], $options = 0)
    {
        $this->app['auth']->forgetGuards();
        return parent::json($method, $uri, $data, $headers, $options);
    }

    private function account(string $name): array
    {
        return ['Authorization' => 'Bearer '.User::where('email', $name.'@manara.test')->firstOrFail()->createToken('test')->plainTextToken];
    }

    public function test_class_map_distinguishes_strong_weak_and_insufficient_and_keeps_data_scoped(): void
    {
        $this->seed();
        $bank = DB::table('questions')->where('topic', 'الاستعلام')->where('kind', 'mcq')->limit(3)->get();
        $questions = $bank->map(fn ($item) => ['id' => $item->id, 'kind' => 'mcq', 'level' => 'فهم',
            'topic' => $item->topic, 'text' => $item->text, 'answer' => $item->answer])->all();
        for ($index = 1; $index <= 3; $index++) {
            $student = User::where('email', "student$index@manara.test")->firstOrFail();
            $version = DB::table('exam_versions')->where('user_id', $student->id)->first();
            DB::table('exam_versions')->where('id', $version->id)->update(['questions' => json_encode($questions)]);
            $attempt = DB::table('exam_attempts')->insertGetId(['exam_version_id' => $version->id,
                'deadline' => time(), 'submitted' => time(), 'score' => 0, 'released' => $index !== 3]);
            foreach ($questions as $item) {
                DB::table('student_answers')->insert(['exam_attempt_id' => $attempt, 'question_id' => $item['id'],
                    'answer' => $index === 2 ? 'private wrong answer' : $item['answer']]);
            }
        }

        $teacher = $this->account('teacher');
        $route = '/api/courses/1/mastery';
        $this->getJson($route, $teacher)->assertOk()
            ->assertJsonPath('students.0.cells.الاستعلام.state', 'mastered')
            ->assertJsonPath('students.1.cells.الاستعلام.state', 'support')
            ->assertJsonPath('students.2.cells.الاستعلام.state', 'insufficient')
            ->assertJsonPath('overall', 50)->assertJsonPath('measured_cells', 2)->assertJsonMissingPath('facts')
            ->assertDontSee('private wrong answer');
        $student1 = $this->account('student1');
        $this->getJson($route.'?student_id=4', $student1)->assertOk()->assertJsonCount(3, 'facts')->assertJsonMissingPath('students')
            ->assertJsonMissingPath('facts.0.answer')->assertDontSee('private wrong answer');
        $this->getJson($route, $this->account('student3'))->assertOk()->assertJsonCount(0, 'facts');
        $outsider = User::factory()->create(['role' => 'teacher'])->createToken('test');
        $this->getJson($route, ['Authorization' => 'Bearer '.$outsider->plainTextToken])->assertForbidden();
        $this->getJson($route, $this->account('admin'))->assertForbidden();
        $this->getJson('/api/courses/1/offline-study', $student1)->assertOk()->assertJsonCount(3, 'mastery.facts');
    }

    public function test_repeated_questions_do_not_establish_mastery(): void
    {
        $now = time();
        $old = ['key' => 'one', 'score' => 1, 'weight' => 1.25, 'at' => $now - 500];
        $repeated = [...array_fill(0, 7, $old), ['key' => 'one', 'score' => 0, 'weight' => 1.25, 'at' => $now]];
        $this->assertNull(Mastery::summarize($repeated, $now)['percent']);
        $this->assertSame(8, Mastery::summarize($repeated, $now)['attempts']);
        $facts = [...$repeated, ['key' => 'two', 'score' => .5, 'weight' => 1, 'at' => $now],
            ['key' => 'three', 'score' => 1, 'weight' => 1, 'at' => $now]];
        $result = Mastery::summarize($facts, $now);
        $this->assertSame(46, $result['percent']);
        $this->assertSame(1, $result['partial']);
        $this->assertSame(3, $result['distinct']);
    }

    public function test_guided_hints_progress_without_spoilers_and_review_reuses_course_sources(): void
    {
        $this->seed();
        config(['manara.provider' => 'demo']);
        $student = $this->account('student1');
        $path = '/api/courses/1/chat';
        $data = ['query' => 'كيف يعمل SELECT؟', 'learning_mode' => 'guided'];
        $first = $this->postJson($path, $data, $student)->assertOk()->assertJsonPath('hint', 1)
            ->assertJsonMissingPath('sources.0.quote')->json('reply');
        $second = $this->postJson($path, $data + ['hint_step' => 2], $student)->assertOk()->assertJsonPath('hint', 2)->json('reply');
        $this->assertNotSame($first, $second);
        $this->postJson($path, ['learning_mode' => 'review'] + $data, $student)->assertOk()->assertJsonStructure(['sources' => [['quote']]]);
        $this->postJson($path, ['attempt' => 'SELECT', ...$data], $student)->assertOk()->assertJsonMissingPath('hint')
            ->assertJsonStructure(['sources' => [['quote']]]);
        $topic = ['query' => 'راجع معي مفهوم الاستعلام', 'tutor_concept' => 'الاستعلام', 'learning_mode' => 'review'];
        $this->postJson($path, $topic, $student)->assertOk()->assertJsonStructure(['sources' => [['quote']]]);
        $this->postJson($path, ['tutor_concept' => 'مساق آخر'] + $topic, $student)->assertOk()->assertJsonCount(0, 'sources');
    }

    public function test_offline_events_are_scored_by_the_server_and_retries_are_idempotent(): void
    {
        $this->seed();
        $student = $this->account('student1');
        $pack = $this->getJson('/api/courses/1/packs/1', $student)->assertOk()->json('content.practice.0');
        $event = (string) Str::uuid();
        $wrong = array_values(array_diff($pack['options'], [$pack['answer']]))[0];
        $row = ['id' => $event, 'fingerprint' => hash('sha256', $pack['text']), 'answer' => $wrong, 'at' => time() - 600, 'correct' => true];
        $stale = ['id' => (string) Str::uuid(), 'fingerprint' => str_repeat('a', 64)] + $row;
        $path = '/api/courses/1/packs/1/progress';
        foreach (range(1, 2) as $retry) {
            $this->postJson($path, ['practice' => [$row, $stale]], $student)->assertOk()
                ->assertJsonPath('accepted.0', $event)->assertJsonPath('unavailable.0', $stale['id']);
        }
        $this->assertDatabaseCount('practice_evidence', 1);
        $this->getJson('/api/courses/1/mastery', $student)->assertOk()->assertJsonPath('facts.0.score', 0)
            ->assertJsonPath('facts.0.event', $event)->assertJsonMissingPath('facts.0.answer');
        $this->getJson('/api/courses/1/mastery', $this->account('student2'))->assertOk()->assertJsonCount(0, 'facts');
    }
}
