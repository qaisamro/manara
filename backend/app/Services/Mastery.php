<?php

namespace App\Services;

use Illuminate\Support\Facades\DB;

final class Mastery
{
    private const DIFFICULTY = ['فهم' => 1.0, 'تطبيق' => 1.25, 'تحليل' => 1.5];

    public static function summarize(array $facts, int $now): array
    {
        usort($facts, fn ($a, $b) => [$a['at'], $a['sequence'] ?? 0] <=> [$b['at'], $b['sequence'] ?? 0]);
        $recent = array_column($facts, null, 'key');
        $weighted = $total = 0.0;
        foreach ($recent as $fact) {
            $weight = $fact['weight'] * (0.5 + 0.5 * pow(0.5, max(0, $now - $fact['at']) / (30 * 86400)));
            $total += $weight;
            $weighted += $weight * $fact['score'];
        }
        $percent = count($recent) >= 3 && $total ? (int) round(100 * $weighted / $total) : null;
        $right = count(array_filter($facts, fn ($fact) => $fact['score'] >= 1));
        $partial = count(array_filter($facts, fn ($fact) => $fact['score'] > 0 && $fact['score'] < 1));
        return [
            'percent' => $percent, 'state' => $percent === null ? 'insufficient'
                : ($percent >= 80 ? 'mastered' : ($percent >= 55 ? 'revision' : 'support')),
            'attempts' => count($facts), 'distinct' => count($recent), 'correct' => $right,
            'partial' => $partial, 'incorrect' => count($facts) - $right - $partial,
            'last_at' => $facts ? end($facts)['at'] : null,
        ];
    }

    public function evidence(int $course, ?int $student = null): array
    {
        $students = DB::table('enrollments')->where('course_id', $course)->select('user_id');
        $attempts = DB::table('exam_attempts as attempt')->join('exam_versions as version', 'version.id', '=', 'attempt.exam_version_id')
            ->join('exam_specs as spec', 'spec.id', '=', 'version.exam_spec_id')
            ->where('spec.course_id', $course)->where('attempt.released', true)->whereNotNull('attempt.submitted')
            ->whereIn('version.user_id', clone $students)->when($student, fn ($q) => $q->where('version.user_id', $student))
            ->orderBy('attempt.id')->get(['attempt.id', 'attempt.submitted', 'version.user_id', 'version.questions', 'spec.points', 'spec.question_timing']);
        $answers = DB::table('student_answers')->whereIn('exam_attempt_id', $attempts->pluck('id'))->get()->groupBy('exam_attempt_id');
        $facts = [];
        foreach ($attempts as $attempt) {
            $items = $answers->get($attempt->id, collect())->keyBy('question_id');
            $timing = json_decode($attempt->question_timing ?? 'null', true) ?: [];
            foreach (json_decode($attempt->questions, true) ?? [] as $question) {
                $row = $items->get($question['id']);
                $topic = $question['topic'] ?? null;
                if (!$row || trim($row->answer) === '' || !$topic || empty($question['text'])) continue;
                $open = $question['kind'] === 'open';
                if ($open && $row->manual_score === null) continue;
                $points = ExamClock::questionPoints($question, (int) $attempt->points, $timing);
                $score = $open ? min(1, $row->manual_score / max(1, $points)) : (float) ($row->answer === ($question['answer'] ?? null));
                $facts[$attempt->user_id][] = ['concept' => $topic, 'key' => 'q:'.hash_hmac('sha256', QuestionContent::key($question['text']), config('app.key')),
                    'at' => (int) $attempt->submitted, 'sequence' => (int) $attempt->id, 'weight' => self::DIFFICULTY[$question['level'] ?? ''] ?? 1.0, 'score' => $score];
            }
        }
        $practice = DB::table('practice_evidence')->where('course_id', $course)->whereIn('user_id', $students)
            ->when($student, fn ($q) => $q->where('user_id', $student))->orderBy('occurred_at')->orderBy('event')->get();
        foreach ($practice as $row) {
            $facts[$row->user_id][] = ['concept' => $row->concept, 'key' => 'p:'.$row->fingerprint,
                'event' => $row->event, 'at' => (int) $row->occurred_at, 'weight' => .75, 'score' => (int) $row->correct];
        }
        return $facts;
    }

    public function course(int $course, string $title, ?int $student): array
    {
        $now = time();
        $revision = (int) floor(microtime(true) * 1000);
        $materials = DB::table('materials')->where('course_id', $course)->whereNull('deleted_at')
            ->where('fingerprint', '!=', 'manual-exam')->when($student, fn ($q) => $q->where('published', true))
            ->orderBy('title')->get(['id', 'title', 'topic']);
        $packs = DB::table('study_packs')->where('course_id', $course)->where('published', true)
            ->whereIn('material_id', $materials->pluck('id'))->orderByDesc('id')->get(['id','material_id'])->groupBy('material_id');
        $concepts = [];
        foreach ($materials->groupBy('topic') as $topic => $list) {
            $concepts[] = ['name' => (string) $topic, 'materials' => $list->map(fn ($material) => [
                'id' => $material->id, 'title' => $material->title, 'pack' => $packs->get($material->id)?->first()?->id,
            ])->values()->all()];
        }
        $facts = $this->evidence($course, $student);
        $scope = ['course' => ['id' => $course, 'title' => $title], 'generated_at' => $now, 'revision' => $revision, 'concepts' => $concepts];
        if ($student !== null) {
            return $scope + ['facts' => $facts[$student] ?? []];
        }

        $students = DB::table('enrollments')->join('users', 'users.id', '=', 'enrollments.user_id')
            ->where('course_id', $course)->where('users.role', 'student')->orderBy('users.name')->orderBy('users.id')
            ->get(['users.id', 'users.name']);
        $averages = [];
        $rows = $students->map(function ($learner) use ($concepts, $facts, $now, &$averages) {
            $all = $facts[$learner->id] ?? [];
            $groups = collect($all)->groupBy('concept');
            $cells = [];
            foreach ($concepts as $concept) {
                $name = $concept['name'];
                $items = $groups->get($name, collect())->all();
                $cells[$name] = self::summarize($items, $now);
                if ($cells[$name]['percent'] !== null) $averages[] = $cells[$name]['percent'];
            }
            $earlier = $recent = [];
            foreach ($cells as $name => $cell) {
                $items = $groups->get($name, collect())->all();
                $previous = self::summarize(array_values(array_filter($items, fn ($event) => $event['at'] < $now - 30 * 86400)), $now - 30 * 86400);
                if ($previous['percent'] !== null && $cell['percent'] !== null && $cell['last_at'] >= $now - 30 * 86400) {
                    $earlier[] = $previous['percent'];
                    $recent[] = $cell['percent'];
                }
            }
            return ['id' => $learner->id, 'name' => $learner->name, 'cells' => $cells,
                'trend' => $earlier ? (int) round((array_sum($recent) - array_sum($earlier)) / count($earlier)) : null];
        })->all();

        return $scope + ['students' => $rows, 'overall' => $averages ? (int) round(array_sum($averages) / count($averages)) : null,
            'measured_cells' => count($averages)];
    }
}
