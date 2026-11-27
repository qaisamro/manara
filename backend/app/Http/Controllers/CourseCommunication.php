<?php

namespace App\Http\Controllers;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\ValidationException;

final class CourseCommunication extends Controller
{
    private function access(Request $request, int $course, ?string $required = null): bool
    {
        $record = DB::table('courses')->find($course);
        abort_unless($record, 404);
        $user = $request->user();
        $teacher = $user->role === 'teacher' && (int) $record->teacher_id === (int) $user->id;
        $student = $user->role === 'student' && DB::table('enrollments')
            ->where(['course_id' => $course, 'user_id' => $user->id])->exists();
        abort_unless(match ($required) { 'teacher' => $teacher, 'student' => $student, default => $teacher || $student }, 403);
        return $teacher;
    }

    private function post(int $course, int $id): object
    {
        $post = DB::table('course_posts')->where('course_id', $course)->find($id);
        abort_unless($post, 404);
        return $post;
    }

    private function enrolled(int $course)
    {
        return DB::table('enrollments')->join('users', 'users.id', '=', 'enrollments.user_id')
            ->where(['course_id' => $course, 'users.role' => 'student']);
    }

    public function index(Request $request, int $course): array
    {
        $teacher = $this->access($request, $course);
        $students = $teacher ? $this->enrolled($course)->orderBy('users.name')->get(['users.id', 'users.name']) : [];
        $posts = DB::table('course_posts')->where('course_id', $course)->latest('id')
            ->paginate(20, ['id', 'kind', 'title', 'body', 'filename', 'created_at']);
        $ids = $posts->getCollection()->pluck('id');
        $replies = DB::table('course_replies')->leftJoin('users', 'users.id', '=', 'course_replies.author_id')
            ->whereIn('post_id', $ids)->orderBy('course_replies.id')->get(['course_replies.id', 'post_id', 'users.name', 'body'])->groupBy('post_id');
        $submissions = DB::table('course_submissions')->whereIn('post_id', $ids)
            ->whereIn('student_id', $this->enrolled($course)->select('enrollments.user_id'))
            ->when(!$teacher, fn ($q) => $q->where('student_id', $request->user()->id))
            ->get(['id', 'post_id', 'student_id', 'body', 'filename', 'feedback', 'grade'])->groupBy('post_id');
        return ['students' => $students, 'pages' => $posts->lastPage(), 'posts' => $posts->getCollection()->map(fn ($post) => (array) $post + [
            'replies' => $replies[$post->id] ?? [], 'submissions' => $submissions[$post->id] ?? [],
        ])];
    }

    private function file(Request $request): array
    {
        $file = $request->file('file');
        if (!$file) {
            return [];
        }
        $path = $file->store('course-communication', 'local');
        abort_unless($path, 503);
        return ['attachment' => $path, 'filename' => $file->getClientOriginalName()];
    }

    public function create(Request $request, int $course): array
    {
        $this->access($request, $course, 'teacher');
        $data = $request->validate([
            'kind' => 'required|in:note,announcement,message,assignment', 'title' => 'required|string|max:150',
            'body' => 'required|string|max:10000', 'file' => 'nullable|file|max:20480',
        ]);
        $file = $this->file($request);
        try {
            return ['id' => DB::table('course_posts')->insertGetId(array_intersect_key($data, array_flip(['kind', 'title', 'body']))
                + $file + ['course_id' => $course, 'author_id' => $request->user()->id, 'created_at' => now(), 'updated_at' => now()])];
        } catch (\Throwable $error) {
            if ($file) Storage::disk('local')->delete($file['attachment']);
            throw $error;
        }
    }

    public function reply(Request $request, int $course, int $item): array
    {
        $this->access($request, $course);
        $this->post($course, $item);
        $data = $request->validate(['body' => 'required|string|max:4000']);
        return ['id' => DB::table('course_replies')->insertGetId($data + [
            'post_id' => $item, 'author_id' => $request->user()->id, 'created_at' => now(), 'updated_at' => now(),
        ])];
    }

    public function submit(Request $request, int $course, int $item): array
    {
        $this->access($request, $course, 'student');
        abort_unless($this->post($course, $item)->kind === 'assignment', 404);
        $data = $request->validate(['body' => 'nullable|string|max:10000', 'file' => 'nullable|file|max:20480']);
        $file = $this->file($request);
        try {
            $oldFile = DB::transaction(function () use ($request, $item, $data, $file) {
                DB::table('course_posts')->where('id', $item)->lockForUpdate()->first();
                $key = ['post_id' => $item, 'student_id' => $request->user()->id];
                $old = DB::table('course_submissions')->where($key)->first();
                $body = $data['body'] ?? null;
                if (!$body && !$file && !$old?->attachment) {
                    throw ValidationException::withMessages(['body' => 'أدخل إجابة أو أرفق ملفًا.']);
                }
                DB::table('course_submissions')->updateOrInsert($key, $file + [
                    'body' => $body, 'feedback' => null, 'grade' => null, 'updated_at' => now(),
                    'created_at' => $old?->created_at ?? now(),
                ]);
                return $file ? $old?->attachment : null;
            });
        } catch (\Throwable $error) {
            if ($file) Storage::disk('local')->delete($file['attachment']);
            throw $error;
        }
        if ($oldFile) Storage::disk('local')->delete($oldFile);
        return ['saved' => true];
    }

    private function submission(Request $request, int $course, int $id, ?string $role = null): object
    {
        $teacher = $this->access($request, $course, $role);
        $row = DB::table('course_submissions')->join('course_posts', 'course_posts.id', '=', 'course_submissions.post_id')
            ->where('course_posts.course_id', $course)->where('course_submissions.id', $id)
            ->when(!$teacher, fn ($q) => $q->where('student_id', $request->user()->id))
            ->first(['course_submissions.*']);
        abort_unless($row && $this->enrolled($course)->where('users.id', $row->student_id)->exists(), 404);
        return $row;
    }

    public function grade(Request $request, int $course, int $item): array
    {
        $this->submission($request, $course, $item, 'teacher');
        $data = $request->validate(['grade' => 'present|nullable|integer|min:0|max:100', 'feedback' => 'present|nullable|string|max:5000']);
        DB::table('course_submissions')->where('id', $item)->update($data + ['updated_at' => now()]);
        return ['saved' => true];
    }

    public function attachment(Request $request, int $course, int $item)
    {
        $this->access($request, $course);
        return $this->download($this->post($course, $item));
    }

    public function submissionAttachment(Request $request, int $course, int $item)
    {
        return $this->download($this->submission($request, $course, $item));
    }

    private function download(object $row)
    {
        abort_unless($row->attachment && Storage::disk('local')->exists($row->attachment), 404);
        return Storage::disk('local')->download($row->attachment, $row->filename, ['Content-Type' => 'application/octet-stream', 'X-Content-Type-Options' => 'nosniff']);
    }
}
