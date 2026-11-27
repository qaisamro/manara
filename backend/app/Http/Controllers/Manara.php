<?php

namespace App\Http\Controllers;

use App\Models\Course;
use App\Models\QuestionReview;
use App\Models\User;
use App\Services\ExamClock;
use App\Services\ExamQuestionGenerator;
use App\Services\QuestionContent;
use App\Services\ProtectedPractice;
use App\Services\ExamDistribution;
use App\Services\GroundedTutor;
use App\Services\Learning;
use App\Services\MaterialReader;
use App\Services\StudyGenerator;
use DomainException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\Rule;

final class Manara extends Controller
{
    use CourseChatEndpoints;

    public function login(Request $r)
    {
        $data = $r->validate(['email' => 'required|email|max:255', 'password' => 'required|string|max:255', 'role' => 'required|in:admin,teacher,student']);
        $user = User::where('email', $data['email'])->first();
        abort_unless($user && Hash::check($data['password'], $user->password) && $user->role === $data['role'], 401, 'بيانات الدخول غير صحيحة لهذا الدور.');

        return ['token' => $user->createToken('manara', ['*'], now()->addHours(12))->plainTextToken];
    }

    public function logout(Request $r)
    {
        $r->user()->currentAccessToken()->delete();

        return response()->noContent();
    }

    public function me(Request $r)
    {
        return ['user' => $r->user(), 'courses' => $this->accessibleCourses($r)->get()];
    }

    private function accessibleCourses(Request $request)
    {
        $user = $request->user();
        return DB::table('courses')
            ->when($user->role === 'teacher', fn ($query) => $query->where('courses.teacher_id', $user->id))
            ->when($user->role === 'student', fn ($query) => $query->whereIn('courses.id',
                DB::table('enrollments')->where('user_id', $user->id)->select('course_id')));
    }

    public function saveOnboarding(Request $request)
    {
        $user = $request->user();
        abort_unless(in_array($user->role, ['teacher', 'student'], true), 403);
        $data = $request->validate(['status' => 'required|in:skipped,completed']);

        User::whereKey($user->id)->whereNull('onboarding_status')
            ->update(['onboarding_status' => $data['status']]);

        return ['status' => $user->refresh()->onboarding_status];
    }

    private function access(Request $r, int $course, bool $manage = false): object
    {
        $record = Course::find($course);
        abort_unless($record, 404);
        $user = $r->user();
        abort_unless($user->role === 'admin' || ($user->role === 'teacher' && $record->teacher_id === $user->id)
            || (! $manage && $user->role === 'student' && DB::table('enrollments')->where(['course_id' => $course, 'user_id' => $user->id])->exists()), 403);

        return $record;
    }

    private function chunks(int $course)
    {
        return DB::table('chunks')->join('materials', 'materials.id', '=', 'chunks.material_id')->where('materials.course_id', $course);
    }

    private function questions(int $course)
    {
        return $this->chunks($course)->whereNull('materials.deleted_at')->join('questions', 'questions.chunk_id', '=', 'chunks.id')->whereNull('questions.deleted_at');
    }

    private function audit(Request $r, int $course, int $item, string $action, array $details): void
    {
        DB::table('audit_logs')->insert(['course_id' => $course, 'user_id' => $r->user()->id, 'item_id' => $item, 'action' => $action, 'details' => json_encode($details, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR), 'created_at' => now()]);
    }

    public function course(Request $r, int $course)
    {
        $record = $this->access($r, $course);
        $manage = $r->user()->role !== 'student';
        if ($manage) {
            $this->activateDueSchedules($course);
        }

        return [
            'course' => $record,
            'materials' => $this->materials($r)->where('course_id', $course)->get($manage ? ['id', 'title', 'topic', 'pages'] : ['id', 'title', 'topic']),
            'packs' => DB::table('study_packs')->where('course_id', $course)
                ->whereIn('material_id', $this->materials($r)->where('course_id', $course)->select('id'))
                ->when(! $manage, fn ($q) => $q->where('published', true))->get(['id', 'material_id', 'updated_at', 'published']),
            'questions' => $manage ? $this->questions($course)
                ->select(['questions.*', 'chunks.text as source', 'chunks.page'])
                ->selectSub(QuestionReview::select('created_at')->whereColumn('question_id', 'questions.id')->latest('id')->limit(1), 'reviewed_at')
                ->get() : [],
            'stats' => $manage ? [
                'generated' => $this->questions($course)->whereNotNull('provider')->count(),
                'approved' => $this->questions($course)->where('status', 'approved')->count(),
                'rejected' => $this->questions($course)->where('status', 'rejected')->count(),
                'edited' => DB::table('audit_logs')->where(['course_id' => $course, 'action' => 'question.edited'])->distinct()->count('item_id'),
            ] : null,
            'audit' => $manage ? DB::table('audit_logs')->where('course_id', $course)->latest('id')->limit(100)->get() : [],
            'ai' => $manage ? DB::table('ai_requests')->where('course_id', $course)->latest('id')->limit(30)->get() : [],
            'exam_bank' => $manage ? ExamDistribution::availability($this->examBankGroups($course)) : [],
            'exam_recipient_count' => $manage ? $this->enrolledExamStudents($course)->count() : null,
            'exams' => $manage ? DB::table('exam_specs')->where('course_id', $course)->get(['id', 'title'])
                : $this->studentExamVersions($r, $course),
        ];
    }

    private function materials(Request $request)
    {
        return DB::table('materials')->whereNull('materials.deleted_at')
            ->when($request->user()->role === 'student', fn ($query) => $query->where('materials.published', true));
    }

    public function materialLibrary(Request $request)
    {
        $courses = $this->accessibleCourses($request)->join('users', 'users.id', '=', 'courses.teacher_id')
            ->select('courses.id', 'courses.title', 'courses.description', 'users.name as teacher')
            ->selectSub(DB::table('enrollments')->whereColumn('course_id', 'courses.id')->selectRaw('count(*)'), 'student_count')
            ->orderBy('courses.title')->get();
        $disk = Storage::disk('local');
        $packs = DB::table('study_packs')->whereIn('course_id', $courses->pluck('id'))
            ->when($request->user()->role === 'student', fn ($query) => $query->where('published', true))
            ->orderByDesc('id')->get(['id', 'material_id', 'published'])->groupBy('material_id');
        $materials = $this->materials($request)->whereIn('course_id', $courses->pluck('id'))
            ->orderByDesc('created_at')->orderByDesc('id')
            ->get(['id', 'course_id', 'title', 'topic', 'description', 'published', 'original_name', 'created_at', 'updated_at'])
            ->map(function ($row) use ($disk, $packs) {
                $path = "course-materials/$row->id/original";
                $row->published = (bool) $row->published;
                $row->attachment = $row->original_name && $disk->exists($path) ? $row->original_name : null;
                $row->size = $row->attachment ? $disk->size($path) : null;
                $row->packs = $packs->get($row->id, collect())->map(fn ($pack) => [
                    'id' => $pack->id, 'published' => (bool) $pack->published,
                ]);

                return $row;
            })->groupBy('course_id');

        return $courses->map(function ($course) use ($request, $materials) {
            if ($request->user()->role === 'student') {
                unset($course->student_count);
            }
            $course->materials = $materials->get($course->id, collect());

            return $course;
        });
    }

    public function material(Request $r, int $course, MaterialReader $reader)
    {
        $this->access($r, $course, true);
        $data = $r->validate([
            'title' => 'required|string|max:150', 'topic' => 'required|string|max:80',
            'description' => 'nullable|string|max:2000', 'published' => 'sometimes|boolean',
            'text' => 'required_without:file|nullable|string|max:150000',
            'file' => 'nullable|file|max:51200|extensions:pdf,txt|mimetypes:application/pdf,text/plain',
        ]);
        $file = $r->file('file');
        $filename = $file ? mb_substr(Learning::normalize(basename(str_replace('\\', '/', $file->getClientOriginalName()))), 0, 220) : null;
        $mime = $file?->getMimeType();
        if ($file) {
            $expected = strtolower($file->getClientOriginalExtension()) === 'pdf' ? 'application/pdf' : 'text/plain';
            abort_unless($mime === $expected, 422, 'نوع الملف لا يطابق امتداده.');
        }
        $stored = null;
        $disk = Storage::disk('local');

        try {
            $pages = $file ? ($mime === 'application/pdf' ? $reader->read($file->getRealPath()) : [$file->get()]) : [$data['text']];

            return DB::transaction(function () use ($course, $data, $pages, $filename, $file, $disk, &$stored) {
                $hash = $this->fingerprint($course, $pages);
                $id = DB::table('materials')->insertGetId([
                    'course_id' => $course, 'title' => $data['title'], 'topic' => $data['topic'],
                    'description' => $data['description'] ?? null, 'published' => $data['published'] ?? true,
                    'pages' => json_encode($pages, JSON_THROW_ON_ERROR), 'original_name' => $filename,
                    'fingerprint' => $hash, 'created_at' => now(), 'updated_at' => now(),
                ]);
                $this->storeChunks($id, $pages);
                if ($file) {
                    $stored = "course-materials/$id/original";
                    abort_unless($disk->putFileAs("course-materials/$id", $file, 'original'), 503, 'تعذّر حفظ الملف الأصلي. حاول مرة أخرى.');
                }

                return ['id' => $id, 'pages' => $pages, 'attachment' => $filename];
            });
        } catch (\Throwable $error) {
            if ($stored) {
                $disk->delete($stored);
            }
            if ($error instanceof DomainException) {
                abort(422, $error->getMessage());
            }
            if ($error instanceof \Illuminate\Database\UniqueConstraintViolationException) {
                abort(409, 'المادة موجودة بالفعل.');
            }
            throw $error;
        }
    }

    private function fingerprint(int $course, array $pages, ?int $exclude = null): string
    {
        abort_unless(mb_check_encoding($pages, 'UTF-8') && mb_strlen(implode('', $pages)) <= 150000, 422, 'النص غير صالح أو أكبر من الحد المسموح.');
        $hash = hash('sha256', Learning::normalize(implode(' ', $pages)));
        $duplicate = DB::table('materials')->where(['course_id' => $course, 'fingerprint' => $hash])->when($exclude, fn ($q) => $q->where('id', '!=', $exclude))->exists();
        abort_if($duplicate, 409, 'المادة موجودة بالفعل.');

        return $hash;
    }

    private function storeChunks(int $id, array $pages): void
    {
        $chunks = Learning::chunks($pages);
        abort_unless($chunks, 422, 'لا يوجد نص قابل للاستخدام.');
        DB::table('chunks')->insert(array_map(fn ($chunk) => $chunk + ['material_id' => $id], $chunks));
    }

    public function viewMaterial(Request $r, int $course, int $item)
    {
        $this->access($r, $course);
        $material = $this->materials($r)->where('course_id', $course)->find($item);
        abort_unless($material, 404);

        return [
            'pages' => json_decode($material->pages, true, 512, JSON_THROW_ON_ERROR),
            'attachment' => Storage::disk('local')->exists("course-materials/$item/original") ? $material->original_name : null,
        ];
    }

    public function downloadMaterial(Request $r, int $course, int $item)
    {
        $this->access($r, $course);
        $material = $this->materials($r)->where('course_id', $course)->find($item);
        $disk = Storage::disk('local');
        $path = "course-materials/$item/original";
        abort_unless($material && $material->original_name && $disk->exists($path), 404);

        if ($r->boolean('inline') && strtolower(pathinfo($material->original_name, PATHINFO_EXTENSION)) === 'pdf'
            && (new \finfo(FILEINFO_MIME_TYPE))->file($disk->path($path)) === 'application/pdf') {
            return $disk->response($path, $material->original_name, [
                'Content-Type' => 'application/pdf', 'X-Content-Type-Options' => 'nosniff',
            ]);
        }

        return $disk->download($path, $material->original_name, [
            'Content-Type' => 'application/octet-stream', 'X-Content-Type-Options' => 'nosniff',
        ]);
    }

    public function editMaterial(Request $r, int $course, int $item)
    {
        $this->access($r, $course, true);
        $material = $this->materials($r)->where('course_id', $course)->find($item);
        abort_unless($material, 404);
        $pageLimit = max(30, count(json_decode($material->pages, true, 512, JSON_THROW_ON_ERROR)));
        $data = $r->validate([
            'title' => 'sometimes|required|string|max:150', 'topic' => 'sometimes|required|string|max:80',
            'description' => 'sometimes|nullable|string|max:2000', 'published' => 'sometimes|boolean',
            'pages' => "sometimes|required|array|min:1|max:$pageLimit", 'pages.*' => 'nullable|string|max:150000',
        ]);

        return DB::transaction(function () use ($r, $course, $item, $data) {
            $material = $this->materials($r)->where('course_id', $course)->lockForUpdate()->find($item);
            abort_unless($material, 404);
            $updates = array_diff_key($data, ['pages' => true]);
            $pages = json_decode($material->pages, true, 512, JSON_THROW_ON_ERROR);
            if (isset($data['pages'])) {
                $pages = array_map(fn ($page) => $page ?? '', array_values($data['pages']));
                abort_if(DB::table('questions')->whereIn('chunk_id', DB::table('chunks')->where('material_id', $item)->select('id'))->exists()
                    || DB::table('study_packs')->where('material_id', $item)->exists()
                    || DB::table('generation_runs')->where('material_id', $item)->whereIn('status', ['queued', 'running'])->exists(),
                    409, 'أضف إصدارًا جديدًا للمادة أو انتظر انتهاء التوليد.');
                $updates['fingerprint'] = $this->fingerprint($course, $pages, $item);
                $updates['pages'] = json_encode($pages, JSON_THROW_ON_ERROR);
                DB::table('chunk_embeddings')->whereIn('chunk_id', DB::table('chunks')->where('material_id', $item)->select('id'))->delete();
                DB::table('chunks')->where('material_id', $item)->delete();
                $this->storeChunks($item, $pages);
            }
            DB::table('materials')->where('id', $item)->update($updates + ['updated_at' => now()]);
            $this->audit($r, $course, $item, 'material.edited', array_intersect_key($updates, ['published' => true]));

            return ['pages' => $pages];
        });
    }

    public function deleteMaterial(Request $r, int $course, int $item)
    {
        $this->access($r, $course, true);
        DB::transaction(function () use ($r, $course, $item) {
            $material = $this->materials($r)->where('course_id', $course)->lockForUpdate()->find($item);
            abort_unless($material, 404);
            // Preserve source references used by existing exams and generated packs.
            DB::table('materials')->where('id', $item)->update([
                'deleted_at' => now(),
                'fingerprint' => hash('sha256', "archived:$item:$material->fingerprint"),
            ]);
            $this->audit($r, $course, $item, 'material.deleted', []);
        });

        return response()->noContent();
    }

    public function generate(Request $r, int $course, int $item, StudyGenerator $generator)
    {
        $this->access($r, $course, true);
        $data = $r->validate(['offset'=>'sometimes|integer|min:0|max:1000','cloud_consent'=>'sometimes|boolean']);
        $material = $this->materials($r)->where('course_id', $course)->find($item);
        abort_unless($material, 404);
        try {
            return $generator->generate($material, $r->user()->id, (int)($data['offset'] ?? 0), cloudConsent: (bool) ($data['cloud_consent'] ?? false));
        } catch (DomainException $e) {
            abort(422, $e->getMessage());
        }
    }

    public function reviewBatch(Request $r, int $course)
    {
        $this->access($r, $course, true);
        $data = $r->validate(['ids' => 'required|array|min:1|max:30', 'ids.*' => 'required|integer|distinct',
            'status' => 'required|in:approved,rejected', 'reason' => 'required_if:status,rejected|nullable|string|max:1000']);
        DB::transaction(function () use ($r, $course, $data) {
            $review = Request::create('/', 'PATCH', array_diff_key($data, ['ids' => true]));
            $review->setUserResolver($r->getUserResolver());
            foreach ($data['ids'] as $id) {
                $this->review($review, $course, $id);
            }
        });

        return ['reviewed' => count($data['ids'])];
    }

    public function review(Request $r, int $course, int $item)
    {
        $this->access($r, $course, true);
        $data = $r->validate(['status' => ['required', Rule::in(['draft', 'approved', 'rejected'])], 'kind' => 'sometimes|required|in:mcq,true_false,open', 'options' => 'sometimes|array|max:10', 'options.*' => 'required|string|max:500|distinct:strict', 'points' => 'sometimes|nullable|integer|min:1|max:100', 'text' => 'sometimes|required|string|max:2000', 'answer' => 'sometimes|required|string|max:2000', 'topic' => 'sometimes|required|string|max:80', 'level' => ['sometimes', Rule::in(['فهم', 'تطبيق', 'تحليل'])], 'reason' => 'required_if:status,rejected|nullable|string|max:1000']);
        DB::transaction(function () use ($r, $course, $item, $data) {
            $old = $this->questions($course)->where('questions.id', $item)->lockForUpdate()->first(['questions.*', 'chunks.text as source']);
            abort_unless($old, 404);
            $changes = array_diff_key($data, ['reason' => true]);
            $kind = $changes['kind'] ?? $old->kind;
            $options = array_values($changes['options'] ?? json_decode($old->options, true));
            $answer = $changes['answer'] ?? $old->answer;
            if ($kind === 'open') {
                $options = [];
            } elseif ($changes['status'] === 'approved' || isset($changes['kind']) || array_key_exists('options', $changes)) {
                abort_unless(QuestionContent::validOptions($kind, $options, $answer), 422, 'تحقق من عدد الخيارات ومن وجود الإجابة الصحيحة بينها.');
            }
            if ($changes['status'] === 'approved') {
                abort_unless(Learning::verifies($old->quote, $old->source)
                    || (! $old->ai_generated && $old->status === 'approved' && $old->source === ''), 422, 'الاقتباس غير موجود في المصدر.');
            }
            if (array_key_exists('options', $changes) || isset($changes['kind'])) {
                $changes['options'] = json_encode($options, JSON_THROW_ON_ERROR);
            }
            DB::table('questions')->where('id', $item)->update($changes);
            if ($old->status === 'approved' || $changes['status'] === 'approved') {
                app(ProtectedPractice::class)->record($course, [$old->text, $changes['text'] ?? $old->text]);
            }
            $edits = array_diff_assoc(array_diff_key($changes, ['status' => true]), (array) $old);
            $detail = ['before' => array_intersect_key((array) $old, $changes), 'after' => $data];
            QuestionReview::create([
                'question_id' => $item,
                'user_id' => $r->user()->id,
                'status' => $data['status'],
                'changes' => $detail,
                'created_at' => now(),
            ]);
            $this->audit($r, $course, $item, $edits ? 'question.edited' : 'question.reviewed', $detail);
        });

        return ['status' => $data['status']];
    }

    public function deleteQuestion(Request $r, int $course, int $item)
    {
        $this->access($r, $course, true);
        DB::transaction(function () use ($r, $course, $item) {
            abort_unless($this->questions($course)->where('questions.id', $item)->exists(), 404);
            $row = $this->questions($course)->where('questions.id', $item)->first(['questions.text','questions.status']);
            if ($row?->status === 'approved') app(ProtectedPractice::class)->record($course, [$row->text]);
            $deleted = DB::table('questions')->where('id', $item)->whereNull('deleted_at')->update(['deleted_at' => now()]);
            abort_unless($deleted, 404);
            $this->audit($r, $course, $item, 'question.deleted', []);
        });

        return response()->noContent();
    }

    private function activeExamDeadline(Request $r, int $course): ?int
    {
        if ($r->user()->role !== 'student') return null;
        $deadline = DB::table('exam_attempts')->join('exam_versions', 'exam_versions.id', '=', 'exam_attempts.exam_version_id')
            ->join('exam_specs', 'exam_specs.id', '=', 'exam_versions.exam_spec_id')
            ->where('exam_versions.user_id', $r->user()->id)->where('exam_specs.course_id', $course)
            ->whereNull('submitted')->where('deadline', '>', time())->max('deadline');
        return $deadline === null ? null : (int) $deadline;
    }

    private function chatChunks(Request $r, int $course)
    {
        return $this->chunks($course)->whereIn('materials.id', $this->materials($r)->where('course_id', $course)->select('id'))->orderBy('chunks.id')
            ->select(['chunks.id', 'chunks.text', 'chunks.page', 'chunks.section', 'materials.title', 'materials.topic', 'materials.id as material_id', 'materials.original_name as filename']);
    }

    public function mastery(Request $r, int $course): array
    {
        $record = $this->access($r, $course);
        $role = $r->user()->role;
        abort_unless(in_array($role, ['teacher', 'student'], true), 403);

        return app(\App\Services\Mastery::class)->course($course, $record->title, $role === 'student' ? $r->user()->id : null);
    }

    public function offlineStudy(Request $r, int $course): array
    {
        $record = $this->access($r, $course);
        $student = $r->user()->role === 'student';
        $deadline = $this->activeExamDeadline($r, $course);
        return ['deadline' => $deadline, 'chunks' => $deadline ? [] : $this->chatChunks($r, $course)->limit(1500)->get(),
            'registry' => $student ? app(ProtectedPractice::class)->offlineRegistry($course) : [],
            'mastery' => $student ? app(\App\Services\Mastery::class)->course($course, $record->title, $r->user()->id) : null];
    }

    private function chatReply(Request $r, int $course, array $data, ?callable $emit = null, ?callable $cancel = null): array
    {
        $arabic = (bool) preg_match('/\p{Arabic}/u', $data['query']);
        if ($this->activeExamDeadline($r, $course)) {
            return ['reply' => $arabic ? 'المساعد غير متاح أثناء محاولة امتحان نشطة.' : 'Course chat is unavailable during an active exam.', 'sources' => [], 'mode' => 'blocked'];
        }
        $chunks = $this->chatChunks($r, $course)->get()->map(fn ($row) => (array) $row)->all();
        if (isset($data['tutor_concept'])) {
            $chunks = array_values(array_filter($chunks, fn ($chunk) => $chunk['topic'] === $data['tutor_concept']));
        }
        $asksForInstructions = preg_match('/تعليمات|موعد|متى|شو طلب|ما طلب|\b(?:instructions|deadline|when|requirements)\b/iu', $data['query']);
        if ($r->user()->role === 'student' && ! $asksForInstructions && ProtectedPractice::requested($data['query'])) {
            $protection = app(ProtectedPractice::class);
            $questions = $protection->practice($course, $data['query'], $chunks, $protection->registry($course), $data['offline_practice'] ?? []);
            return ['reply' => $questions ? ($arabic ? 'أسئلة تدريب من مواد المساق' : 'Practice questions from the course materials')
                : ($arabic ? 'لا تتوفر مادة كافية لإعداد أسئلة تدريب جديدة.' : 'There is insufficient material for new practice questions.'),
                'sources' => [], 'practice' => $questions];
        }
        $guided = $r->user()->role === 'student' && ($data['learning_mode'] ?? null) === 'guided';
        if ($guided && trim($data['attempt'] ?? '') === '') {
            $facts = app(\App\Services\Mastery::class)->evidence($course, $r->user()->id);
            return \App\Services\SocraticTutor::hint($data['query'], $chunks, $facts[$r->user()->id] ?? [], (int) ($data['hint_step'] ?? 1));
        }

        return app(GroundedTutor::class)->answer($course, $r->user()->id, $data, $chunks, $emit, $cancel);
    }

    public function pack(Request $r, int $course, int $item)
    {
        $this->access($r, $course);
        $pack = DB::table('study_packs')->where('course_id', $course)->find($item);
        abort_unless($pack && ($pack->published || $r->user()->role !== 'student')
            && $this->materials($r)->where('course_id', $course)->where('id', $pack->material_id)->exists(), 404);

        $content = \App\Models\StudyPack::ensurePractice(json_decode($pack->content, true, 512, JSON_THROW_ON_ERROR));

        return ['id' => $item, 'content' => $content, 'updated_at' => $pack->updated_at];
    }

    public function publishPack(Request $r, int $course, int $item)
    {
        $this->access($r, $course, true);
        DB::transaction(function () use ($r, $course, $item) {
            $updated = DB::table('study_packs')->where(['id' => $item, 'course_id' => $course, 'published' => false])
                ->whereIn('material_id', $this->materials($r)->where('course_id', $course)->select('id'))->update(['published' => true, 'updated_at' => now()]);
            abort_unless($updated, 404);
            $this->audit($r, $course, $item, 'pack.published', []);
        });

        return ['published' => true];
    }

    public function progress(Request $r, int $course, int $item)
    {
        $pack = $this->pack($r, $course, $item);
        $data = $r->validate(['events' => 'required_without:practice|array|max:200', 'events.*' => 'required|uuid',
            'practice' => 'sometimes|array|max:100', 'practice.*.id' => 'required|uuid|distinct',
            'practice.*.fingerprint' => 'required|string|size:64|regex:/^[a-f0-9]+$/',
            'practice.*.answer' => 'required|string|max:3000', 'practice.*.at' => 'required|integer|min:1']);
        $accepted = $unavailable = [];
        if (!empty($data['practice'])) {
            abort_unless($r->user()->role === 'student', 403);
            $questions = [];
            foreach ($pack['content']['practice'] ?? [] as $question) {
                $questions[hash('sha256', $question['text'])] = $question;
            }
            $topic = DB::table('study_packs')->join('materials', 'materials.id', '=', 'study_packs.material_id')
                ->where('study_packs.id', $item)->value('materials.topic');
            foreach ($data['practice'] as $row) {
                $question = $questions[$row['fingerprint']] ?? null;
                if (!$question || !in_array($row['answer'], $question['options'], true)) {
                    $unavailable[] = $row['id'];
                    continue;
                }
                DB::table('practice_evidence')->insertOrIgnore(['event' => $row['id'], 'user_id' => $r->user()->id,
                    'course_id' => $course, 'pack_id' => $item, 'concept' => $topic, 'fingerprint' => $row['fingerprint'],
                    'correct' => trim($row['answer']) === trim($question['answer']), 'occurred_at' => min(time(), max(time() - 365 * 86400, $row['at']))]);
                if (DB::table('practice_evidence')->where(['event' => $row['id'], 'user_id' => $r->user()->id, 'pack_id' => $item])->exists()) {
                    $accepted[] = $row['id'];
                } else {
                    $unavailable[] = $row['id'];
                }
            }
        }
        foreach ($data['events'] ?? [] as $event) {
            DB::table('offline_progress')->insertOrIgnore(['user_id' => $r->user()->id, 'study_pack_id' => $item, 'event' => $event, 'created_at' => now()]);
        }

        return ['synced' => count($data['events'] ?? []), 'accepted' => $accepted, 'unavailable' => $unavailable];
    }

    private function examBankGroups(int $course): array
    {
        $bank = $this->questions($course)->where('status', 'approved')
            ->where('materials.fingerprint', '!=', 'manual-exam')->orderBy('questions.id')
            ->get(['questions.id', 'questions.topic', 'questions.level', 'questions.kind', 'questions.text',
                'questions.answer', 'questions.options', 'questions.status', 'questions.points']);
        foreach ($bank as $row) {
            $row->options = json_decode($row->options, true, 512, JSON_THROW_ON_ERROR);
        }

        return ExamDistribution::groups($bank);
    }

    /** يفعّل الجدولة تلقائياً عند قراءة أي حالة مرتبطة بالاختبارات. */
    private function activateDueSchedules(int $course): void
    {
        $now = time();
        DB::table('exam_specs')->where('course_id', $course)
            ->where('is_active', false)
            ->whereNotNull('scheduled_start_at')
            ->where('scheduled_start_at', '<=', $now)
            ->orderBy('id')
            ->pluck('id')
            ->each(function ($id) use ($course) {
                $startAt = (int) DB::table('exam_specs')->where('id', $id)->value('scheduled_start_at');
                $this->launchExam($course, (int) $id, $startAt);
            });
    }

    private function studentExamVersions(Request $r, int $course)
    {
        $this->activateDueSchedules($course);

        return DB::table('exam_versions')->join('exam_specs', 'exam_specs.id', '=', 'exam_versions.exam_spec_id')
            ->where(['exam_specs.course_id' => $course, 'exam_versions.user_id' => $r->user()->id])
            ->leftJoin('exam_attempts', 'exam_attempts.exam_version_id', '=', 'exam_versions.id')
            ->get(['exam_versions.id', 'exam_versions.exam_spec_id', 'exam_specs.course_id', 'exam_specs.title', 'exam_specs.is_active', 'exam_specs.scheduled_start_at',
                'exam_specs.review_for_submitters', 'exam_attempts.submitted', 'exam_attempts.released', 'exam_attempts.score', 'exam_attempts.review_participated',
                DB::raw('CASE WHEN exam_specs.oral_settings IS NULL THEN 0 ELSE 1 END AS has_oral')])
            ->map(fn ($row) => [
                'id' => $row->id, 'title' => $row->title, 'is_active' => (bool) $row->is_active && ! $row->submitted,
                'scheduled_start_at' => $row->scheduled_start_at ? (int) $row->scheduled_start_at : null,
                'submitted' => (bool) $row->submitted, 'score' => $row->released ? $row->score : null,
                'oral_ready' => (bool) ($row->has_oral && $row->submitted),
                'review_available' => $row->submitted && $row->review_participated && ExamReview::available($row),
            ]);
    }

    public function examAvailability(Request $r, int $course)
    {
        $this->access($r, $course);
        abort_unless($r->user()->role === 'student', 403);

        return $this->studentExamVersions($r, $course);
    }

    private function examBuilderRules(): array
    {
        return [
            'difficulty' => ['sometimes', Rule::in(ExamDistribution::LEVELS), 'required_with:question_ids'],
            'question_ids' => 'sometimes|array|max:100',
            'question_ids.*' => 'required|integer|min:1|distinct',
            'preview_token' => 'sometimes|string|max:2048',
        ];
    }

    private function enrolledExamStudents(int $course)
    {
        return DB::table('enrollments')->join('users', 'users.id', '=', 'enrollments.user_id')
            ->where(['enrollments.course_id' => $course, 'users.role' => 'student']);
    }

    private function examRecipients(int $course, int $count)
    {
        $students = $this->enrolledExamStudents($course)->orderBy('user_id')->limit($count)->pluck('user_id');
        abort_if($students->isEmpty(), 422, 'لا يوجد طلاب مسجّلون في المساق. سجّل طالبًا قبل إنشاء الاختبار.');
        abort_if($students->count() !== $count, 422, "المطلوب {$count} طلاب، والمسجّلون في المساق {$students->count()} فقط. عدّل عدد المستلمين.");

        return $students;
    }

    private function previewFingerprint(int $course, int $actor, array $data, array $students, array $plan): string
    {
        unset($data['send_now'], $data['preview_token']);
        ksort($data);

        return hash('sha256', serialize([$course, $actor, $data, $students, $plan]));
    }

    public function previewExam(Request $r, int $course)
    {
        $this->access($r, $course, true);
        $data = $r->validate([
            'title' => 'required|string|max:150', 'minutes' => 'required|integer|min:1|max:180',
            'seconds_per_question' => 'sometimes|integer|min:1|max:300', 'points' => 'required|integer|min:1|max:100',
            'students' => 'required|integer|min:1|max:100', 'kind_counts' => 'required|array:open,true_false,mcq',
            'kind_counts.*' => 'required|integer|min:0|max:100',
        ] + $this->examBuilderRules());
        abort_unless(array_sum($data['kind_counts']) >= 1 && array_sum($data['kind_counts']) <= 100, 422, 'عدد الأسئلة يجب أن يكون بين 1 و100.');
        $students = $this->examRecipients($course, (int) $data['students']);
        $groups = $this->examBankGroups($course);
        $available = ExamDistribution::availability($groups);
        if (isset($data['difficulty'])) {
            foreach ($groups as $kind => $levels) {
                $available[$kind] = count($levels[$data['difficulty']]);
            }
        }
        $missing = [];
        foreach (ExamDistribution::KINDS as $kind => $label) {
            $missing[$kind] = max(0, ($data['kind_counts'][$kind] ?? 0) - $available[$kind]);
        }
        if (array_sum($missing)) {
            return ['available' => $available, 'missing' => $missing, 'questions' => []];
        }
        try {
            $plan = ExamDistribution::prepare($groups, $data);
        } catch (DomainException $e) {
            abort(422, $e->getMessage());
        }
        [$pools, $counts, $required] = $plan;
        $seed = bin2hex(random_bytes(16));
        $first = ExamDistribution::versions($pools, $counts, $students->take(1), $seed, $required)->current();
        $stamp = Crypt::encryptString(json_encode([
            'seed' => $seed, 'until' => time() + 1800,
            'fingerprint' => $this->previewFingerprint($course, $r->user()->id, $data, $students->all(), $plan),
        ], JSON_THROW_ON_ERROR));

        return ['available' => $available, 'missing' => $missing, 'questions' => $first[1],
            'points' => array_sum(array_column($first[1], 'points')), 'token' => $stamp];
    }

    public function generateExam(Request $r, int $course, ExamQuestionGenerator $generator)
    {
        $this->access($r, $course, true);
        $data = $r->validate(['kind' => ['required', Rule::in(array_keys(ExamDistribution::KINDS))],
            'level' => ['required', Rule::in(ExamDistribution::LEVELS)], 'points' => 'required|integer|min:1|max:100',
            'count' => 'required|integer|min:1|max:4', 'offset' => 'sometimes|integer|min:0|max:400',
            'cloud_consent' => 'sometimes|boolean']);
        try {
            return $generator->generate($course, $r->user()->id, $data);
        } catch (DomainException $e) {
            abort(422, $e->getMessage());
        }
    }

    public function createExam(Request $r, int $course)
    {
        $this->access($r, $course, true);
        $data = $r->validate(['title' => 'required|string|max:150', 'minutes' => 'required|integer|min:1|max:180', 'seconds_per_question' => 'sometimes|integer|min:1|max:300', 'points' => 'required|integer|min:1|max:100', 'question_timing' => 'sometimes|array',
            'kind_counts' => 'sometimes|required|array:open,true_false,mcq|prohibits:counts,questions,question_timing',
            'kind_counts.*' => 'required|integer|min:0|max:100', 'send_now' => 'sometimes|boolean', 'start_at' => 'sometimes|integer|min:1',
            'students' => 'required|integer|min:1|max:100', 'counts' => 'sometimes|array|max:20', 'counts.*' => 'sometimes|array|max:3', 'counts.*.*' => 'sometimes|integer|min:0|max:50', 'questions' => 'sometimes|array|min:1|max:100', 'questions.*.text' => 'required_with:questions|string|max:2000', 'questions.*.kind' => 'required_with:questions|in:open,mcq,true_false', 'questions.*.options' => 'sometimes|array|max:10', 'questions.*.options.*' => 'string|max:500', 'questions.*.answer' => 'nullable|string|max:2000', 'questions.*.points' => 'sometimes|integer|min:1|max:100', 'questions.*.seconds' => 'sometimes|integer|min:1|max:300'] + $this->examBuilderRules());
        $students = $this->examRecipients($course, (int) $data['students']);
        $oral = $r->validate(['oral' => 'sometimes|array:enabled,count,seconds,level,kinds,points'] + OralExam::rules('oral.', 'required_with:oral'))['oral'] ?? null;
        abort_if($oral && $r->user()->role !== 'teacher', 403);
        $manual = isset($data['questions']) && is_array($data['questions']);
        $byKind = isset($data['kind_counts']);
        abort_if(! $byKind && ! $manual && ($data['send_now'] ?? false), 422, 'الإرسال المباشر متاح بعد المعاينة أو في الاختبار اليدوي.');
        abort_if(! $byKind && array_intersect_key($data, $this->examBuilderRules()), 422);
        abort_if((isset($data['difficulty']) || isset($data['question_ids'])) && empty($data['preview_token']), 422, 'عاين الاختبار أولًا.');
        $preview = null;
        if (isset($data['preview_token'])) {
            abort_unless($data['send_now'] ?? false, 422);
            try {
                $preview = json_decode(Crypt::decryptString($data['preview_token']), true, 512, JSON_THROW_ON_ERROR);
            } catch (\Illuminate\Contracts\Encryption\DecryptException | \JsonException) {
                abort(422, 'المعاينة غير صالحة. أعد المعاينة.');
            }
            abort_if($preview['until'] < time(), 422, 'انتهت صلاحية المعاينة. أعد المعاينة.');
        }
        if ($byKind) {
            $total = array_sum($data['kind_counts']);
            abort_unless($total >= 1 && $total <= 100, 422, 'عدد الأسئلة يجب أن يكون بين 1 و100.');
        } elseif (! $manual) {
            $counts = $data['counts'] ?? [];
            $total = 0;
            foreach ($counts as $topic => $levels) {
                abort_if(mb_strlen((string) $topic) > 80 || array_diff(array_keys($levels), ['فهم', 'تطبيق', 'تحليل']), 422, 'توزيع غير صالح.');
                $total += array_sum($levels);
            }
            abort_unless($total >= 1 && $total <= 100, 422, 'عدد الأسئلة يجب أن يكون بين 1 و100.');
        }
        try {
            return DB::transaction(function () use ($r, $course, $data, $students, $manual, $byKind, $preview, $oral) {
                $settings = $manual ? [] : ($data['counts'] ?? []);
                $seed = $preview['seed'] ?? bin2hex(random_bytes(16));
                if ($byKind) {
                    if ($preview) {
                        DB::table('courses')->where('id', $course)->lockForUpdate()->first();
                    }
                    try {
                        $prepared = ExamDistribution::prepare($this->examBankGroups($course), $data);
                    } catch (DomainException $e) {
                        abort($preview ? 409 : 422, $e->getMessage());
                    }
                    if ($preview) {
                        $fingerprint = $this->previewFingerprint($course, $r->user()->id, $data, $students->all(), $prepared);
                        abort_unless(hash_equals($preview['fingerprint'], $fingerprint), 409, 'تغيّر البنك أو إعدادات الاختبار. أعد المعاينة.');
                        $existing = DB::table('exam_specs')->where(['course_id' => $course, 'seed' => $seed])->first();
                        if ($existing) {
                            return ['id' => $existing->id, 'students' => $students->count()];
                        }
                    }
                    [$groups, $plan, $required, $difficulty] = $prepared;
                    $settings = ['mode' => 'by_type', 'difficulty' => $difficulty];
                }
                $id = DB::table('exam_specs')->insertGetId(['course_id' => $course, 'title' => $data['title'], 'minutes' => $data['minutes'], 'seconds_per_question' => $data['seconds_per_question'] ?? 0, 'points' => $data['points'], 'question_timing' => isset($data['question_timing']) ? json_encode($data['question_timing'], JSON_THROW_ON_ERROR) : null, 'counts' => json_encode($settings, JSON_THROW_ON_ERROR), 'seed' => $seed, 'is_active' => false, 'started_at' => null, 'manual_questions' => $manual ? json_encode($data['questions'], JSON_THROW_ON_ERROR) : null]);
                if ($byKind) {
                    foreach (ExamDistribution::versions($groups, $plan, $students, $seed, $required) as $student => [$selectionSeed, $version]) {
                        DB::table('exam_versions')->insert([
                            'exam_spec_id' => $id, 'user_id' => $student, 'selection_seed' => $selectionSeed,
                            'questions' => json_encode($version, JSON_THROW_ON_ERROR),
                        ]);
                    }
                } elseif ($manual) {
                    // Ensure a dummy material+chunk exists for storing manual questions
                    $materialId = DB::table('materials')->where(['course_id' => $course, 'fingerprint' => 'manual-exam'])->value('id');
                    if (! $materialId) {
                        $materialId = DB::table('materials')->insertGetId(['course_id' => $course, 'title' => 'امتحان يدوي', 'topic' => 'امتحان', 'pages' => json_encode([''], JSON_THROW_ON_ERROR), 'fingerprint' => 'manual-exam', 'created_at' => now(), 'updated_at' => now()]);
                    }
                    $chunkId = DB::table('chunks')->where('material_id', $materialId)->value('id');
                    if (! $chunkId) {
                        $chunkId = DB::table('chunks')->insertGetId(['material_id' => $materialId, 'page' => 1, 'text' => '']);
                    }
                    // Insert each unique question into questions table (real ids)
                    $questionIds = [];
                    foreach ($data['questions'] as $q) {
                        $options = $q['options'] ?? ($q['kind'] === 'true_false' ? ['صح', 'خطأ'] : []);
                        $qid = DB::table('questions')->insertGetId(['chunk_id' => $chunkId, 'topic' => 'امتحان', 'level' => 'فهم', 'kind' => $q['kind'], 'text' => $q['text'], 'objective' => '', 'answer' => $q['answer'] ?? '', 'options' => json_encode(array_values($options), JSON_THROW_ON_ERROR), 'explanation' => '', 'misconception' => '', 'quote' => '', 'status' => 'approved', 'ai_generated' => false, 'demo' => false, 'provider' => null]);
                        $questionIds[] = $qid;
                    }
                    // map original -> real id
                    foreach ($data['questions'] as $i => $q) {
                        $data['questions'][$i]['id'] = $questionIds[$i];
                    }
                    foreach ($students as $student) {
                        $questions = array_values($data['questions']);
                        $rng = crc32($seed . '|' . $student);
                        mt_srand($rng);
                        shuffle($questions);
                        mt_srand();
                        foreach ($questions as &$q) {
                            $q['points'] = $q['points'] ?? $data['points'];
                            $q['seconds'] = $q['seconds'] ?? ($data['seconds_per_question'] ?? 0);
                            if (empty($q['options'])) {
                                $q['options'] = $q['kind'] === 'true_false' ? ['صح', 'خطأ'] : [];
                            }
                        }
                        unset($q);
                        DB::table('exam_versions')->insert(['exam_spec_id' => $id, 'user_id' => $student, 'selection_seed' => $seed . '|' . $student, 'questions' => json_encode($questions, JSON_THROW_ON_ERROR)]);
                    }
                } else {
                    $bank = $this->questions($course)->where('status', 'approved')->get(['questions.*'])->map(function ($row) {
                        $question = (array) $row;
                        $question['options'] = json_decode($question['options'], true);
                        return $question;
                    })->all();
                    $counts = $data['counts'];
                    $used = [];
                    foreach ($students as $student) {
                        for ($retry = 0; $retry < 80; $retry++) {
                            $selectionSeed = "$seed|$student|$retry";
                            $version = Learning::version($bank, $counts, $selectionSeed);
                            $ids = array_column($version, 'id');
                            sort($ids);
                            $signature = implode(',', $ids);
                            if (! isset($used[$signature])) {
                                break;
                            }
                        }
                        if (isset($used[$signature])) {
                            throw new DomainException('بنك الأسئلة لا يكفي لتوليد مجموعات مختلفة لجميع الطلاب.');
                        }
                        $used[$signature] = true;
                        DB::table('exam_versions')->insert(['exam_spec_id' => $id, 'user_id' => $student, 'selection_seed' => $selectionSeed, 'questions' => json_encode($version, JSON_THROW_ON_ERROR)]);
                    }
                }
                if ($oral) {
                    OralExam::configure($id, $course, $oral);
                }
                $examTexts = DB::table('exam_versions')->where('exam_spec_id', $id)->pluck('questions')
                    ->flatMap(fn ($version) => array_column(json_decode($version, true, 512, JSON_THROW_ON_ERROR), 'text'));
                app(ProtectedPractice::class)->record($course, $examTexts);
                $this->audit($r, $course, $id, 'exam.created', ['versions' => $students->count(), 'manual' => $manual, 'by_type' => $byKind]);

                if (($data['start_at'] ?? 0) > time()) {
                    DB::table('exam_specs')->where('id', $id)->update(['scheduled_start_at' => (int) $data['start_at'], 'started_at' => null, 'is_active' => false]);
                    $this->audit($r, $course, $id, 'exam.scheduled', ['start_at' => (int) $data['start_at']]);
                    return ['id' => $id, 'scheduled_start_at' => (int) $data['start_at']];
                }

                return ['id' => $id] + (($data['send_now'] ?? false) ? $this->startExam($r, $course, $id) : []);
            });
        } catch (DomainException $e) {
            abort(422, $e->getMessage());
        }
    }

    public function analytics(Request $r, int $course, int $item)
    {
        $this->access($r, $course, true);
        $spec = DB::table('exam_specs')->where('course_id', $course)->find($item);
        abort_unless($spec, 404);
        $topics = DB::table('materials')->where('course_id', $course)->distinct()->pluck('topic')->all();
        $versions = [];
        $pairs = [];
        $expected = json_decode($spec->counts, true);
        foreach (DB::table('exam_versions')->where('exam_spec_id', $item)->orderBy('id')->get() as $row) {
            $questions = json_decode($row->questions, true);
            $ids = array_column($questions, 'id');
            $matrix = $kinds = [];
            foreach ($questions as $question) {
                $topic = $question['topic'] ?? 'امتحان';
                $level = $question['level'] ?? 'فهم';
                $kind = $question['kind'];
                $matrix[$topic][$level] = ($matrix[$topic][$level] ?? 0) + 1;
                $kinds[$kind][$level] = ($kinds[$kind][$level] ?? 0) + 1;
            }
            $byKind = ($expected['mode'] ?? null) === 'by_type';
            $distribution = $byKind ? $expected['difficulty'] : $expected;
            $actual = $byKind ? $kinds : $matrix;
            $delta = 0;
            foreach ($distribution as $group => $counts) {
                foreach ($counts as $level => $count) {
                    $delta += abs($count - ($actual[$group][$level] ?? 0));
                }
            }
            foreach ($versions as $version) {
                $pairs[] = ['a' => $version['id'], 'b' => $row->id] + Learning::overlap($version['ids'], $ids);
            }
            $coveredTopics = array_intersect(array_keys($matrix), $topics);
            $versions[] = ['id' => $row->id, 'ids' => $ids, 'matrix' => $matrix, 'coverage' => count($coveredTopics) / max(1, count($topics)), 'deviation' => $delta];
        }

        return ['versions' => $versions, 'pairs' => $pairs, 'jaccard' => array_sum(array_column($pairs, 'jaccard')) / max(1, count($pairs)), 'shared' => array_sum(array_column($pairs, 'shared')) / max(1, count($pairs))];
    }

    public function attempt(Request $r, int $course, int $item)
    {
        $this->access($r, $course);
        abort_unless($r->user()->role === 'student', 403);
        $this->activateDueSchedules($course);
        $version = DB::table('exam_versions')->join('exam_specs', 'exam_specs.id', '=', 'exam_versions.exam_spec_id')
            ->where(['exam_versions.id' => $item, 'course_id' => $course, 'user_id' => $r->user()->id])->first(['questions', 'minutes', 'seconds_per_question', 'points', 'question_timing', 'is_active', 'started_at', 'scheduled_start_at', DB::raw('CASE WHEN oral_settings IS NULL THEN 0 ELSE 1 END AS has_oral')]);
        abort_unless($version, 404);
        abort_unless($version->is_active, 403, $version->scheduled_start_at ? 'الامتحان مجدول للبدء في الوقت الذي حدده المدرّس.' : 'الامتحان غير مفتوح حالياً، يرجى الانتظار حتى يبدأ المدرس العداد.');
        $data = $r->validate(['question_id' => 'required_with:answer|integer', 'answer' => 'required_with:question_id|nullable|string|max:3000', 'submit' => 'sometimes|boolean', 'answers' => 'sometimes|array|max:100', 'answers.*' => 'nullable|string|max:3000']);
        $questions = array_column(json_decode($version->questions, true), null, 'id');
        $timing = json_decode($version->question_timing ?? 'null', true) ?: [];
        $defaultSeconds = (int) $version->seconds_per_question;
        $defaultPoints = (int) $version->points;
        foreach ($questions as &$question) {
            if (! isset($question['seconds'])) {
                $typeTiming = $timing[$question['kind']] ?? [];
                $question['seconds'] = (int) ($typeTiming['seconds'] ?? $defaultSeconds);
            }
            $question['points'] = ExamClock::questionPoints($question, $defaultPoints, $timing);
        }
        unset($question);

        return DB::transaction(function () use ($item, $version, $data, $questions) {
            $now = time();
            $baseDeadline = ($version->started_at ?: $now) + $version->minutes * 60;
            DB::table('exam_attempts')->insertOrIgnore(['exam_version_id' => $item, 'deadline' => $baseDeadline]);
            $attempt = DB::table('exam_attempts')->where('exam_version_id', $item)->lockForUpdate()->first();
            $answers = DB::table('student_answers')->where('exam_attempt_id', $attempt->id);
            if (! $attempt->submitted && $now < $attempt->deadline) {
                if (! $attempt->review_participated) {
                    DB::table('exam_attempts')->where('id', $attempt->id)->update(['review_participated' => true]);
                }
                $changes = $data['answers'] ?? [];
                if (isset($data['question_id'])) {
                    abort_unless(isset($data['answer']), 422, 'أدخل إجابة.');
                    $changes[$data['question_id']] = $data['answer'];
                }
                foreach ($changes as $id => $answer) {
                    $question = $questions[$id] ?? null;
                    abort_unless($question, 422, 'السؤال غير موجود في هذه النسخة.');
                    if ($answer === null) {
                        DB::table('student_answers')->where(['exam_attempt_id' => $attempt->id, 'question_id' => $id])->delete();

                        continue;
                    }
                    abort_if($question['kind'] !== 'open' && ! in_array($answer, $question['options'], true), 422, 'الخيار غير صالح.');
                    DB::table('student_answers')->upsert([['exam_attempt_id' => $attempt->id, 'question_id' => $id, 'answer' => $answer]], ['exam_attempt_id', 'question_id'], ['answer']);
                }
            }
            $saved = $answers->pluck('answer','question_id');
            if (! $attempt->submitted && ($now >= $attempt->deadline || ($data['submit'] ?? false))) {
                app(ExamClock::class)->submit($attempt,$questions,$version->points,$now);
                $attempt = DB::table('exam_attempts')->find($attempt->id);
            }

            return ['deadline' => $attempt->deadline, 'server_time' => $now, 'seconds_per_question' => (int) $version->seconds_per_question, 'points' => (int) $version->points, 'submitted' => $attempt->submitted, 'oral_ready' => (bool) ($version->has_oral && $attempt->submitted), 'score' => $attempt->released ? $attempt->score : null, 'answers' => $attempt->submitted ? (object) [] : $saved,
                'questions' => $attempt->submitted ? [] : array_values(array_map(fn ($q) => array_intersect_key($q, array_flip(['id', 'text', 'kind', 'options', 'seconds', 'points'])),$questions))];
        });
    }

    private function launchExam(int $course, int $item, int $startAt, ?Request $r = null): array
    {
        return DB::transaction(function () use ($course, $item, $startAt, $r) {
            $spec = DB::table('exam_specs')->where('course_id', $course)->lockForUpdate()->find($item);
            abort_unless($spec, 404);
            $versions = DB::table('exam_versions')->where('exam_spec_id', $item)
                ->whereIn('user_id', DB::table('enrollments')->where('course_id', $course)->select('user_id'))->pluck('id');
            if ($spec->is_active) {
                return ['started_at' => $spec->started_at, 'deadline' => DB::table('exam_attempts')->whereIn('exam_version_id', $versions)->min('deadline'), 'students' => $versions->count(), 'already_active' => true];
            }
            $deadline = $startAt + $spec->minutes * 60;
            DB::table('exam_specs')->where('id', $item)->update(['is_active' => true, 'started_at' => $startAt, 'scheduled_start_at' => null]);
            foreach ($versions as $version) {
                DB::table('exam_attempts')->insertOrIgnore(['exam_version_id' => $version, 'deadline' => $deadline]);
            }
            DB::table('exam_attempts')->whereIn('exam_version_id', $versions)->update(['deadline' => $deadline]);
            if ($r) {
                $this->audit($r, $course, $item, 'exam.started', ['minutes' => $spec->minutes, 'start_at' => $startAt]);
            }

            return ['started_at' => $startAt, 'deadline' => $deadline, 'students' => $versions->count()];
        });
    }

    public function startExam(Request $r, int $course, int $item)
    {
        $this->access($r, $course, true);
        $data = $r->validate(['start_at' => 'sometimes|integer|min:1']);
        $startAt = (int) ($data['start_at'] ?? time());
        if ($startAt > time()) {
            $spec = DB::table('exam_specs')->where('course_id', $course)->find($item);
            abort_unless($spec, 404);
            abort_if($spec->is_active, 422, 'العداد يعمل بالفعل لهذا الامتحان.');
            DB::table('exam_specs')->where('id', $item)->update(['scheduled_start_at' => $startAt, 'started_at' => null, 'is_active' => false]);
            $this->audit($r, $course, $item, 'exam.scheduled', ['start_at' => $startAt]);
            return ['scheduled_start_at' => $startAt, 'students' => DB::table('exam_versions')->where('exam_spec_id', $item)->count()];
        }

        return $this->launchExam($course, $item, $startAt, $r);
    }

    public function unscheduleExam(Request $r, int $course, int $item)
    {
        $this->access($r, $course, true);
        $spec = DB::table('exam_specs')->where('course_id', $course)->find($item);
        abort_unless($spec, 404);
        abort_if($spec->is_active, 422, 'العداد يعمل بالفعل لهذا الامتحان.');
        DB::table('exam_specs')->where('id', $item)->update(['scheduled_start_at' => null]);
        $this->audit($r, $course, $item, 'exam.unscheduled', []);
        return ['scheduled_start_at' => null];
    }

    public function stopExam(Request $r, int $course, int $item)
    {
        $this->access($r, $course, true);
        $spec = DB::table('exam_specs')->where('course_id', $course)->find($item);
        abort_unless($spec, 404);
        abort_unless($spec->is_active, 422, 'العداد غير عامل لهذا الامتحان.');
        DB::table('exam_specs')->where('id', $item)->update(['is_active' => false, 'scheduled_start_at' => null]);
        $this->audit($r, $course, $item, 'exam.stopped', []);
        return ['stopped_at' => time()];
    }

    public function extendExamTime(Request $r, int $course, int $item)
    {
        $this->access($r, $course, true);
        $spec = DB::table('exam_specs')->where('course_id', $course)->find($item);
        abort_unless($spec, 404);
        $data = $r->validate(['student_id' => 'sometimes|integer|exists:users,id', 'minutes' => 'required|integer|min:1|max:180']);
        $added = $data['minutes'] * 60;
        $now = time();
        if (isset($data['student_id'])) {
            $version = DB::table('exam_versions')->where(['exam_spec_id' => $item, 'user_id' => $data['student_id']])->first();
            abort_unless($version, 404, 'الطالب ليس لديه نسخة من هذا الامتحان.');
            $attempt = DB::table('exam_attempts')->where('exam_version_id', $version->id)->first();
            abort_unless($attempt, 404, 'لا توجد محاولة لهذا الطالب.');
            $newDeadline = max($now, $attempt->deadline) + $added;
            DB::table('exam_attempts')->where('id', $attempt->id)->update(['deadline' => $newDeadline, 'extended_minutes' => ($attempt->extended_minutes ?? 0) + $data['minutes']]);
            $this->audit($r, $course, $item, 'exam.extended_student', ['student_id' => $data['student_id'], 'minutes' => $data['minutes']]);
            return ['student_id' => $data['student_id'], 'added_minutes' => $data['minutes'], 'new_deadline' => $newDeadline];
        }
        $versions = DB::table('exam_versions')->where('exam_spec_id', $item)->get();
        $count = 0;
        foreach ($versions as $version) {
            $attempt = DB::table('exam_attempts')->where('exam_version_id', $version->id)->first();
            if (!$attempt) continue;
            $newDeadline = max($now, $attempt->deadline) + $added;
            DB::table('exam_attempts')->where('id', $attempt->id)->update(['deadline' => $newDeadline, 'extended_minutes' => ($attempt->extended_minutes ?? 0) + $data['minutes']]);
            $count++;
        }
        $this->audit($r, $course, $item, 'exam.extended_all', ['minutes' => $data['minutes'], 'students' => $count]);
        return ['added_minutes' => $data['minutes'], 'students' => $count];
    }

    public function examTimerStatus(Request $r, int $course, int $item)
    {
        $this->access($r, $course, true);
        $this->activateDueSchedules($course);
        $spec = DB::table('exam_specs')->where('course_id', $course)->find($item);
        abort_unless($spec, 404);
        $now = time();
        $remaining = $spec->is_active && $spec->started_at ? max(0, ($spec->started_at + $spec->minutes * 60) - $now) : 0;
        $students = [];
        foreach (DB::table('exam_versions')->join('exam_attempts', 'exam_attempts.exam_version_id', '=', 'exam_versions.id')->where('exam_versions.exam_spec_id', $item)->get() as $row) {
            $students[] = ['student_id' => $row->user_id, 'deadline' => $row->deadline, 'submitted' => $row->submitted, 'extended_minutes' => $row->extended_minutes];
        }
        return ['is_active' => (bool) $spec->is_active, 'started_at' => $spec->started_at, 'scheduled_start_at' => $spec->scheduled_start_at ? (int) $spec->scheduled_start_at : null, 'minutes' => $spec->minutes, 'remaining_seconds' => $remaining, 'server_time' => $now, 'students' => $students];
    }
}




