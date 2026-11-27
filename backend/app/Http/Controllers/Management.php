<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Services\ExamClock;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Storage;

final class Management extends Controller
{
    private function admin(Request $r): void
    {
        abort_unless($r->user()->role === 'admin', 403);
    }

    public function users(Request $r)
    {
        $this->admin($r);
        if ($r->isMethod('post')) {
            $data = $r->validate(['name' => 'required|string|max:100', 'email' => 'required|email|max:255|unique:users', 'password' => 'required|string|min:12|max:255', 'role' => 'required|in:teacher,student']);
            $data['password'] = Hash::make($data['password']);

            return User::forceCreate($data);
        }

        return User::orderBy('id')->get(['id', 'name', 'email', 'role']);
    }

    public function courses(Request $r)
    {
        $this->admin($r);
        if ($r->isMethod('get')) {
            $courses = DB::table('courses')
                ->leftJoin('users', 'users.id', '=', 'courses.teacher_id')
                ->leftJoin('materials', 'materials.course_id', '=', 'courses.id')
                ->select('courses.id', 'courses.title', 'courses.description', 'courses.teacher_id', DB::raw('COUNT(DISTINCT materials.id) as materials_count'))
                ->groupBy('courses.id', 'courses.title', 'courses.description', 'courses.teacher_id')
                ->orderBy('courses.id')
                ->get();
            foreach ($courses as $c) {
                $c->teacher = DB::table('users')->where('id', $c->teacher_id)->value('name');
                $c->students = DB::table('enrollments')->where('course_id', $c->id)->pluck('user_id')->all();
            }
            return $courses;
        }
        $data = $r->validate(['title' => 'required|string|max:150', 'description' => 'required|string|max:1000', 'teacher_id' => 'required|integer', 'students' => 'present|array|max:100', 'students.*' => 'required|integer|distinct']);
        abort_unless(User::where(['id' => $data['teacher_id'], 'role' => 'teacher'])->exists(), 422, 'اختر مدرسًا.');
        abort_unless(User::where('role', 'student')->whereIn('id', $data['students'])->count() === count($data['students']), 422, 'قائمة الطلاب غير صالحة.');

        return DB::transaction(function () use ($data) {
            $id = DB::table('courses')->insertGetId(array_diff_key($data, ['students' => true]));
            DB::table('enrollments')->insert(array_map(fn ($student) => ['course_id' => $id, 'user_id' => $student], $data['students']));

            return ['id' => $id];
        });
    }

    public function deleteUser(Request $r, int $item)
    {
        $this->admin($r);
        $user = User::whereIn('role', ['teacher', 'student'])->findOrFail($item);
        DB::transaction(function () use ($user) {
            DB::table('enrollments')->where('user_id', $user->id)->delete();
            $user->tokens()->delete();
            $user->delete();
        });
        return ['deleted' => $item];
    }

    public function deleteCourse(Request $r, int $item)
    {
        $this->admin($r);
        $files = DB::transaction(function () use ($item) {
            abort_unless(DB::table('courses')->lockForUpdate()->find($item), 404);

            $materials = DB::table('materials')->where('course_id', $item);
            $chunks = DB::table('chunks')->whereIn('material_id', (clone $materials)->select('id'));
            $questions = DB::table('questions')->whereIn('chunk_id', (clone $chunks)->select('id'));
            $packs = DB::table('study_packs')->where('course_id', $item);
            $exams = DB::table('exam_specs')->where('course_id', $item);
            $versions = DB::table('exam_versions')->whereIn('exam_spec_id', (clone $exams)->select('id'));
            $attempts = DB::table('exam_attempts')->whereIn('exam_version_id', (clone $versions)->select('id'));
            $chats = DB::table('chat_sessions')->where('course_id', $item);
            $posts = DB::table('course_posts')->where('course_id', $item);
            $submissions = DB::table('course_submissions')->whereIn('post_id', (clone $posts)->select('id'));

            $files = (clone $materials)->pluck('id')->map(fn ($id) => "course-materials/$id/original")
                ->merge((clone $posts)->pluck('attachment'))
                ->merge($submissions->pluck('attachment'))->filter()->unique()->values();

            DB::table('student_answers')->whereIn('exam_attempt_id', (clone $attempts)->select('id'))->delete();
            $attempts->delete(); // Oral interviews and their responses cascade.
            $versions->delete();
            $exams->delete();
            DB::table('question_reviews')->whereIn('question_id', (clone $questions)->select('id'))->delete();
            $questions->delete();
            DB::table('offline_progress')->whereIn('study_pack_id', (clone $packs)->select('id'))->delete();
            DB::table('flashcards')->whereIn('study_pack_id', (clone $packs)->select('id'))->delete();
            $packs->delete();
            DB::table('generation_runs')->whereIn('material_id', (clone $materials)->select('id'))->delete();
            $chunks->delete();
            DB::table('materials')->where('course_id', $item)->delete();
            DB::table('chat_messages')->whereIn('chat_session_id', (clone $chats)->select('id'))->delete();
            $chats->delete();
            DB::table('ai_requests')->where('course_id', $item)->delete();
            DB::table('audit_logs')->where('course_id', $item)->delete();
            DB::table('enrollments')->where('course_id', $item)->delete();
            // Communication, practice evidence, and the protected-question index cascade.
            DB::table('courses')->where('id', $item)->delete();

            return $files;
        });

        $disk = Storage::disk('local');
        foreach ($files as $file) {
            if (! preg_match('~^(?:course-materials/[0-9]+/original|course-communication/[A-Za-z0-9._-]+)$~D', $file)) {
                continue;
            }
            try {
                if (! $disk->delete($file)) {
                    Log::warning('Could not remove a deleted course file.', ['course_id' => $item, 'path' => $file]);
                }
            } catch (\Throwable $error) {
                report($error);
            }
        }
        return ['deleted' => $item];
    }

    public function editUser(Request $r, int $item)
    {
        $this->admin($r);
        $user = User::whereIn('role', ['teacher', 'student'])->findOrFail($item);
        $data = $r->validate([
            'name' => 'required|string|max:100',
            'email' => ['required','email','max:255',\Illuminate\Validation\Rule::unique('users')->ignore($user->id)],
            'password' => 'nullable|string|min:12|max:255',
        ]);
        return DB::transaction(function () use ($user, $data) {
            $password = $data['password'] ?? null;
            $user->forceFill(array_diff_key($data, ['password' => true]));
            if ($password !== null) {
                $user->password = Hash::make($password);
                $user->tokens()->delete();
            }
            $user->save();
            return $user;
        });
    }

    public function editCourse(Request $r, int $course)
    {
        $this->manage($r, $course);
        $data = $r->validate([
            'title' => 'sometimes|required|string|max:150',
            'description' => 'sometimes|required|string|max:1000',
            'teacher_id' => 'sometimes|required|integer',
            'students' => 'sometimes|array|max:200',
            'students.*' => 'integer|distinct',
        ]);
        if (isset($data['teacher_id'])) {
            abort_unless(User::where(['id' => $data['teacher_id'], 'role' => 'teacher'])->exists(), 422, 'اختر مدرسًا.');
        }
        if (isset($data['students'])) {
            abort_unless(User::where('role', 'student')->whereIn('id', $data['students'])->count() === count($data['students']), 422, 'قائمة الطلاب غير صالحة.');
        }
        DB::transaction(function () use ($course, $data) {
            $courseData = array_intersect_key($data, array_flip(['title', 'description', 'teacher_id']));
            if ($courseData) {
                DB::table('courses')->where('id', $course)->update($courseData);
            }
            if (isset($data['students'])) {
                DB::table('enrollments')->where('course_id', $course)->delete();
                if ($data['students']) {
                    DB::table('enrollments')->insert(array_map(fn ($s) => ['course_id' => $course, 'user_id' => $s], $data['students']));
                }
            }
        });
        return DB::table('courses')->find($course);
    }

    private function manage(Request $r, int $course): void
    {
        $record = DB::table('courses')->find($course);
        abort_unless($record, 404);
        abort_unless($r->user()->role === 'admin' || ($r->user()->role === 'teacher' && $record->teacher_id === $r->user()->id), 403);
    }

    private function attempts(int $course)
    {
        return DB::table('exam_attempts')->join('exam_versions', 'exam_versions.id', '=', 'exam_attempts.exam_version_id')
            ->join('exam_specs', 'exam_specs.id', '=', 'exam_versions.exam_spec_id')->where('exam_specs.course_id', $course)
            ->whereNotNull('exam_attempts.submitted');
    }

    public function results(Request $r, int $course, int $item)
    {
        $this->manage($r, $course);
        abort_unless(DB::table('exam_specs')->where('course_id', $course)->find($item), 404);
        app(ExamClock::class)->expire($item);

        return $this->attempts($course)->where('exam_spec_id', $item)->get(['exam_attempts.*', 'points', 'questions', 'question_timing'])->map(function ($attempt) {
            $saved = DB::table('student_answers')->where('exam_attempt_id', $attempt->id)->pluck('answer', 'question_id');
            $timing = json_decode($attempt->question_timing ?? 'null', true) ?: [];
            $open = array_values(array_filter(json_decode($attempt->questions, true), fn ($q) => $q['kind'] === 'open'));

            return ['id' => $attempt->id, 'submitted' => $attempt->submitted, 'released' => (bool) $attempt->released, 'points' => $attempt->points,
                'open' => array_map(fn ($q) => ['id' => $q['id'], 'text' => $q['text'], 'answer' => $saved[$q['id']] ?? '', 'points' => ExamClock::questionPoints($q, $attempt->points, $timing)], $open)];
        });
    }

    public function release(Request $r, int $course, int $item)
    {
        $this->manage($r, $course);
        $data = $r->validate(['grades' => 'present|array', 'grades.*' => 'required|integer|min:0|max:100']);
        DB::transaction(function () use ($r, $course, $item, $data) {
            $attempt = $this->attempts($course)->where('exam_attempts.id', $item)->first(['exam_attempts.*', 'points', 'questions', 'question_timing']);
            abort_unless($attempt, 404);
            abort_if($attempt->released, 409, 'النتيجة معتمدة بالفعل.');
            $open = array_column(array_filter(json_decode($attempt->questions, true), fn ($q) => $q['kind'] === 'open'), null, 'id');
            $timing = json_decode($attempt->question_timing ?? 'null', true) ?: [];
            $grades = $data['grades'];
            abort_if(array_diff_key($open, $grades) || array_diff_key($grades, $open), 422, 'قيّم جميع الأسئلة المفتوحة.');
            foreach ($grades as $id => $grade) {
                abort_if($grade > ExamClock::questionPoints($open[$id], $attempt->points, $timing), 422, 'الدرجة تتجاوز درجة السؤال.');
                DB::table('student_answers')->insertOrIgnore(['exam_attempt_id' => $item, 'question_id' => $id, 'answer' => '']);
                DB::table('student_answers')->where(['exam_attempt_id' => $item, 'question_id' => $id])->update(['manual_score' => $grade]);
            }
            DB::table('exam_attempts')->where('id', $item)->where('released', false)->update(['score' => $attempt->score + array_sum($grades), 'released' => true]);
            DB::table('audit_logs')->insert(['course_id' => $course, 'user_id' => $r->user()->id, 'item_id' => $item, 'action' => 'exam.result_released', 'details' => '{}', 'created_at' => now()]);
        });

        return ['released' => true];
    }
}
