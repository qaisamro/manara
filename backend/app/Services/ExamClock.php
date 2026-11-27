<?php

namespace App\Services;

use Illuminate\Support\Facades\DB;

final class ExamClock
{
    public static function questionPoints(array $question, int $default, array $timing = []): int
    {
        return (int) ($question['points'] ?? $timing[$question['kind']]['points'] ?? $default);
    }

    public function submit(object $attempt, array $questions, int $points, int $now, array $timing = []): void
    {
        $saved = DB::table('student_answers')->where('exam_attempt_id', $attempt->id)->pluck('answer', 'question_id');
        $earned = 0;
        foreach ($questions as $question) {
            if ($question['kind'] !== 'open' && ($saved[$question['id']] ?? null) === $question['answer']) {
                $earned += self::questionPoints($question, $points, $timing);
            }
        }
        DB::table('exam_attempts')->where('id', $attempt->id)->whereNull('submitted')
            ->update(['submitted' => min($now, $attempt->deadline), 'score' => $earned]);
    }

    public function expire(?int $exam = null): int
    {
        $now = time();

        return DB::transaction(function () use ($now, $exam) {
            $attempts = DB::table('exam_attempts')->join('exam_versions', 'exam_versions.id', '=', 'exam_attempts.exam_version_id')
                ->join('exam_specs', 'exam_specs.id', '=', 'exam_versions.exam_spec_id')->whereNull('submitted')->where('deadline', '<=', $now)
                ->when($exam, fn ($query) => $query->where('exam_spec_id', $exam))
                ->get(['exam_attempts.id', 'exam_attempts.deadline', 'questions', 'points', 'question_timing']);
            foreach ($attempts as $attempt) {
                $this->submit($attempt, json_decode($attempt->questions, true, 512, JSON_THROW_ON_ERROR), $attempt->points, $now, json_decode($attempt->question_timing ?? 'null', true) ?: []);
            }

            return $attempts->count();
        });
    }
}
