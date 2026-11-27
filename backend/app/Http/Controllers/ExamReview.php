<?php

namespace App\Http\Controllers;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

final class ExamReview extends Controller
{
    private static function versions(int $exam)
    {
        return DB::table('exam_versions')->where('exam_spec_id', $exam);
    }

    public static function available(object $exam): bool
    {
        return (bool) $exam->review_for_submitters && ! self::versions($exam->exam_spec_id)
            ->join('exam_attempts', 'exam_attempts.exam_version_id', '=', 'exam_versions.id')
            ->whereIn('exam_versions.user_id', DB::table('enrollments')->where('course_id', $exam->course_id)->select('user_id'))
            ->whereNull('exam_attempts.submitted')->where('exam_attempts.deadline', '>', time())->exists();
    }

    public function teacher(Request $request, int $course, int $item)
    {
        abort_unless($request->user()->role === 'teacher' && DB::table('courses')
            ->where(['id' => $course, 'teacher_id' => $request->user()->id])->exists(), 403);
        $exam = DB::table('exam_specs')->where(['id' => $item, 'course_id' => $course]);
        $spec = $exam->first(['title', 'review_for_submitters']);
        abort_unless($spec, 404);

        if ($request->isMethod('patch')) {
            $data = $request->validate(['review_for_submitters' => 'required|boolean']);
            $exam->update($data);
            return $data;
        }

        $data = $request->validate(['version' => 'sometimes|integer|min:1']);
        $versions = self::versions($item)->join('users', 'users.id', '=', 'exam_versions.user_id')
            ->orderBy('users.name')->get(['exam_versions.id', 'users.name']);
        $version = isset($data['version']) ? self::versions($item)->where('id', $data['version'])->first(['questions']) : null;
        abort_if(isset($data['version']) && ! $version, 404);
        return ['title' => $spec->title, 'review_for_submitters' => (bool) $spec->review_for_submitters,
            'versions' => $versions, 'questions' => $version ? json_decode($version->questions, true, 512, JSON_THROW_ON_ERROR) : []];
    }

    public function student(Request $request, int $course, int $item)
    {
        $user = $request->user();
        abort_unless($user->role === 'student' && DB::table('enrollments')
            ->where(['course_id' => $course, 'user_id' => $user->id])->exists(), 403);
        $version = DB::table('exam_versions')->join('exam_specs', 'exam_specs.id', '=', 'exam_versions.exam_spec_id')
            ->join('exam_attempts', 'exam_attempts.exam_version_id', '=', 'exam_versions.id')
            ->where(['exam_versions.id' => $item, 'exam_versions.user_id' => $user->id, 'exam_specs.course_id' => $course])
            ->first(['exam_specs.title', 'exam_versions.questions', 'exam_versions.exam_spec_id', 'exam_specs.course_id',
                'exam_specs.review_for_submitters', 'exam_attempts.id', 'exam_attempts.submitted', 'exam_attempts.review_participated']);
        abort_unless($version, 404);
        abort_unless($version->submitted && $version->review_participated && self::available($version), 403, 'مراجعة هذا الاختبار غير متاحة.');
        $answers = DB::table('student_answers')->where('exam_attempt_id', $version->id)->pluck('answer', 'question_id');
        $questions = array_map(fn ($question) => array_intersect_key($question, array_flip(['id', 'text', 'kind', 'options']))
            + ['student_answer' => $answers[$question['id']] ?? null], json_decode($version->questions, true, 512, JSON_THROW_ON_ERROR));
        return ['title' => $version->title, 'questions' => $questions];
    }
}
