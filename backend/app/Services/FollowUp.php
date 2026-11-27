<?php

namespace App\Services;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

final class FollowUp
{
    public function __invoke(Request $request, int $course, int $item): array
    {
        $record = DB::table('courses')->find($course);
        abort_unless($record, 404);
        $user = $request->user();
        abort_unless($user->role === 'admin' || ($user->role === 'teacher' && $record->teacher_id === $user->id), 403);
        $data = $request->validate(['question_id' => 'required|integer']);
        $row = DB::table('exam_attempts')->join('exam_versions', 'exam_versions.id', '=', 'exam_attempts.exam_version_id')
            ->join('exam_specs', 'exam_specs.id', '=', 'exam_versions.exam_spec_id')
            ->where(['exam_attempts.id' => $item, 'exam_specs.course_id' => $course])->whereNotNull('submitted')->first(['questions']);
        abort_unless($row, 404);
        $questions = array_column(json_decode($row->questions, true, 512, JSON_THROW_ON_ERROR), null, 'id');
        $question = $questions[$data['question_id']] ?? null;
        abort_unless($question && $question['kind'] === 'open', 404);
        $answer = DB::table('student_answers')->where(['exam_attempt_id' => $item, 'question_id' => $data['question_id']])->value('answer');
        abort_unless($answer, 422, 'يلزم وجود إجابة لتوليد المتابعة.');
        $source = DB::table('chunks')->where('id', $question['chunk_id'])->first();
        $evidence = Learning::retrieve($answer, [['text' => $question['quote']]]);
        $first = $evidence
            ? 'أي جزء من الاقتباس يدعم الفكرة التي استخدمتها في إجابتك؟ وضّح العلاقة.'
            : 'كيف تربط إجابتك بالقاعدة الواردة في الاقتباس المرجعي؟';

        return ['questions' => [$first, 'كيف تطبّق قاعدة «'.$question['topic'].'» في مثال آخر؟ اشرح سبب اختيارك.'],
            'quote' => $question['quote'], 'page' => $source?->page, 'chunk_id' => $question['chunk_id'], 'provider' => 'extractive'];
    }
}
