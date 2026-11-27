<?php

namespace App\Http\Controllers;

use App\Jobs\GradeOralResponse;
use App\Services\AiProviderManager;
use App\Services\ProtectedPractice;
use App\Services\QuestionContent;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

final class OralExam extends Controller
{
    public static function rules(string $prefix = '', string $required = 'required'): array
    {
        return [
            $prefix.'enabled' => $required.'|boolean', $prefix.'count' => $required.'|integer|min:1|max:20',
            $prefix.'seconds' => $required.'|integer|min:15|max:600', $prefix.'level' => $required.'|in:فهم,تطبيق,تحليل',
            $prefix.'kinds' => $required.'|array|min:1|max:3', $prefix.'kinds.*' => 'required|distinct|in:open,mcq,true_false',
            $prefix.'points' => $required.'|integer|min:1|max:100',
        ];
    }

    private function teacher(Request $request, int $course, int $exam)
    {
        abort_unless($request->user()->role === 'teacher' && DB::table('courses')
            ->where(['id' => $course, 'teacher_id' => $request->user()->id])->exists(), 403);

        return DB::table('exam_specs')->where(['id' => $exam, 'course_id' => $course]);
    }

    public function settings(Request $request, int $course, int $item)
    {
        $exam = $this->teacher($request, $course, $item);
        abort_unless($exam->exists(), 404);
        if ($request->isMethod('get')) {
            return ['settings' => json_decode($exam->value('oral_settings') ?? 'null', true)];
        }
        $data = $request->validate(self::rules());

        return DB::transaction(function () use ($exam, $data, $course) {
            $record = $exam->lockForUpdate()->first();
            abort_unless($record, 404);
            // Freeze the interview configuration once the written exam has been opened or attempted.
            abort_if($record->started_at || DB::table('exam_attempts')->join('exam_versions', 'exam_versions.id', '=', 'exam_attempts.exam_version_id')
                ->where('exam_versions.exam_spec_id', $record->id)->exists(), 409, 'تُضبط المقابلة قبل بدء الاختبار التحريري.');
            self::configure($record->id, $course, $data);
            return ['settings' => $data['enabled'] ? $data : null];
        });
    }

    public static function configure(int $exam, int $course, array $data): void
    {
        $pool = null;
        if ($data['enabled']) {
            $pool = DB::table('questions')->join('chunks', 'chunks.id', '=', 'questions.chunk_id')
                ->join('materials', 'materials.id', '=', 'chunks.material_id')->where('materials.course_id', $course)
                ->where('materials.fingerprint', '!=', 'manual-exam')->whereNull('materials.deleted_at')
                ->whereNull('questions.deleted_at')->where('questions.status', 'approved')->where('questions.level', $data['level'])
                ->whereIn('questions.kind', $data['kinds'])->whereNotNull('questions.answer')
                ->get(['questions.text', 'questions.answer', 'questions.kind', 'questions.options', 'questions.objective', 'questions.explanation'])
                ->filter(fn ($row) => trim($row->answer) !== '')
                ->unique(fn ($row) => QuestionContent::key($row->text))->values();
            abort_if($pool->count() < $data['count'], 422, 'عدد الأسئلة المعتمدة المطابقة في بنك المساق غير كافٍ.');
            app(ProtectedPractice::class)->record($course, $pool->pluck('text'));
        }
        DB::table('exam_specs')->where(['id' => $exam, 'course_id' => $course])->update([
            'oral_settings' => $data['enabled'] ? json_encode($data, JSON_THROW_ON_ERROR) : null,
            'oral_pool' => $pool?->toJson(JSON_THROW_ON_ERROR),
        ]);
    }

    public function student(Request $request, int $course, int $item)
    {
        $user = $request->user();
        abort_unless($user->role === 'student' && DB::table('enrollments')
            ->where(['course_id' => $course, 'user_id' => $user->id])->exists(), 403);
        $version = DB::table('exam_versions')->join('exam_specs', 'exam_specs.id', '=', 'exam_versions.exam_spec_id')
            ->where(['exam_versions.id' => $item, 'course_id' => $course, 'user_id' => $user->id])
            ->first(['exam_specs.oral_settings', 'exam_specs.oral_pool']);
        abort_unless($version, 404);
        if (! $version->oral_settings) {
            return ['enabled' => false];
        }
        $data = $request->validate(['position' => 'sometimes|integer|min:0|max:19', 'transcript' => 'nullable|string|max:4000', 'cloud_consent' => 'sometimes|boolean']);
        return DB::transaction(function () use ($item, $version, $data) {
            $attempt = DB::table('exam_attempts')->where('exam_version_id', $item)->lockForUpdate()->first();
            abort_unless($attempt?->submitted, 409, 'سلّم الاختبار التحريري أولًا.');
            $now = time();
            $interview = DB::table('oral_interviews')->where('exam_attempt_id', $attempt->id)->lockForUpdate()->first();
            if (! $interview) {
                $settings = json_decode($version->oral_settings, true, 512, JSON_THROW_ON_ERROR);
                $questions = collect(json_decode($version->oral_pool, true, 512, JSON_THROW_ON_ERROR))
                    ->shuffle()->take($settings['count'])->values()->map(function ($question) {
                        $options = json_decode($question['options'] ?? '[]', true) ?: [];
                        shuffle($options);
                        $question['options'] = $options;

                        return $question;
                    });
                DB::table('oral_interviews')->insertOrIgnore([
                    'exam_attempt_id' => $attempt->id, 'question_started_at' => $now, 'settings' => $version->oral_settings,
                    'questions' => $questions->toJson(JSON_THROW_ON_ERROR),
                ]);
                $interview = DB::table('oral_interviews')->where('exam_attempt_id', $attempt->id)->lockForUpdate()->first();
            }
            $questions = json_decode($interview->questions, true, 512, JSON_THROW_ON_ERROR);
            $settings = json_decode($interview->settings, true, 512, JSON_THROW_ON_ERROR);
            $position = (int) $interview->position;
            $start = (int) $interview->question_started_at;
            if (isset($data['position']) && (int) $data['position'] === $position && isset($questions[$position])) {
                $transcript = trim($data['transcript'] ?? '');
                $late = $now > $start + $settings['seconds'] + 3 && $transcript !== '';
                DB::table('oral_responses')->insert([
                    'oral_interview_id' => $interview->id, 'position' => $position, 'transcript' => $transcript,
                    'seconds' => min($settings['seconds'], max(0, $now - $start)), 'late' => $late,
                    'score' => $transcript === '' ? 0 : null, 'cloud_consent' => $data['cloud_consent'] ?? false,
                ]);
                $start = $now;
                DB::table('oral_interviews')->where('id', $interview->id)
                    ->update(['position' => ++$position, 'question_started_at' => $start]);
            }
            $question = $questions[$position] ?? null;

            return [
                'enabled' => true, 'complete' => $question === null, 'position' => $position, 'count' => count($questions),
                'remaining' => max(0, $start + $settings['seconds'] - $now),
                'question' => $question ? ['text' => $question['text'], 'options' => $question['options']] : null,
            ];
        });
    }

    public function gradeStudentAnswer(Request $request, int $course, int $item)
    {
        $user = $request->user();
        abort_unless($user->role === 'student' && DB::table('enrollments')
            ->where(['course_id' => $course, 'user_id' => $user->id])->exists(), 403);
        $data = $request->validate(['position' => 'required|integer|min:0|max:19']);
        $response = DB::table('oral_responses')->join('oral_interviews', 'oral_interviews.id', '=', 'oral_responses.oral_interview_id')
            ->join('exam_attempts', 'exam_attempts.id', '=', 'oral_interviews.exam_attempt_id')
            ->join('exam_versions', 'exam_versions.id', '=', 'exam_attempts.exam_version_id')
            ->join('exam_specs', 'exam_specs.id', '=', 'exam_versions.exam_spec_id')
            ->where(['exam_versions.id' => $item, 'exam_versions.user_id' => $user->id, 'exam_specs.course_id' => $course,
                'oral_responses.position' => $data['position']])->value('oral_responses.id');
        abort_unless($response, 404);
        cache()->lock('oral-grade:'.$response, 120)->get(fn () => (new GradeOralResponse($response))->handle(app(AiProviderManager::class)));
        return response()->noContent();
    }

    private function interviews(int $exam)
    {
        return DB::table('oral_interviews')->join('exam_attempts', 'exam_attempts.id', '=', 'oral_interviews.exam_attempt_id')
            ->join('exam_versions', 'exam_versions.id', '=', 'exam_attempts.exam_version_id')
            ->join('users', 'users.id', '=', 'exam_versions.user_id')->where('exam_versions.exam_spec_id', $exam);
    }

    public function report(Request $request, int $course, int $item)
    {
        abort_unless($this->teacher($request, $course, $item)->exists(), 404);
        return $this->interviews($item)->get(['oral_interviews.*', 'users.name'])->map(function ($interview) {
            $questions = json_decode($interview->questions, true, 512, JSON_THROW_ON_ERROR);
            $settings = json_decode($interview->settings, true, 512, JSON_THROW_ON_ERROR);
            $responses = DB::table('oral_responses')->where('oral_interview_id', $interview->id)->orderBy('position')->get();
            $unit = $settings['points'] / count($questions);
            $pending = $responses->whereNull('score')->count();
            $complete = $interview->position >= count($questions);
            return [
                'name' => $interview->name, 'id' => $interview->id, 'complete' => $complete,
                'maximum' => $settings['points'], 'total' => $complete && ! $pending ? round($responses->sum('score') * $unit / 100, 2) : null,
                'correct' => $responses->where('score', 100)->count(),
                'partial' => $responses->filter(fn ($row) => $row->score > 0 && $row->score < 100)->count(),
                'wrong' => $responses->filter(fn ($row) => $row->score !== null && (int) $row->score === 0)->count(),
                'pending' => $pending, 'seconds' => $responses->sum('seconds'),
                'responses' => $responses->map(fn ($row) => [
                    'id' => $row->id, 'text' => $questions[$row->position]['text'], 'transcript' => $row->transcript,
                    'score' => $row->score, 'points' => $row->score === null ? null : round($row->score * $unit / 100, 2),
                    'maximum' => round($unit, 2), 'seconds' => $row->seconds, 'feedback' => $row->feedback, 'late' => (bool) $row->late,
                ]),
            ];
        });
    }

    public function review(Request $request, int $course, int $item, int $response)
    {
        abort_unless($this->teacher($request, $course, $item)->exists(), 404);
        $data = $request->validate(['score' => 'required|integer|min:0|max:100']);
        $owned = $this->interviews($item)->select('oral_interviews.id');
        $changed = DB::table('oral_responses')->where('id', $response)->whereIn('oral_interview_id', $owned)
            ->update(['score' => $data['score'], 'manual' => true, 'feedback' => null]);
        abort_unless($changed || DB::table('oral_responses')->where('id', $response)->whereIn('oral_interview_id', $owned)->exists(), 404);
        return ['saved' => true];
    }
}
