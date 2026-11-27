<?php

namespace App\Http\Controllers;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpFoundation\StreamedResponse;
use Throwable;

trait CourseChatEndpoints
{
    private const CHAT_THREAD = '/^(?:main|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/D';

    private function chatSession(Request $request, int $course, string $thread, bool $create = false): ?object
    {
        abort_unless(preg_match(self::CHAT_THREAD, $thread), 422);
        $key = ['course_id' => $course, 'user_id' => $request->user()->id, 'thread_key' => $thread];
        if ($create) DB::table('chat_sessions')->insertOrIgnore($key);
        $session = DB::table('chat_sessions')->where($key)->first();
        abort_if($session?->deleted_at !== null, 404);
        return $session;
    }

    public function chatThreads(Request $request, int $course): array
    {
        $this->access($request, $course);
        $rows = DB::table('chat_sessions')->where(['course_id' => $course, 'user_id' => $request->user()->id])
            ->orderByDesc('id')->get(['thread_key', 'title', 'deleted_at'])->map(fn ($row) => [
                'id' => $row->thread_key, 'title' => $row->title, 'deleted' => $row->deleted_at !== null,
            ])->all();
        if (!in_array('main', array_column($rows, 'id'), true)) array_unshift($rows, ['id' => 'main', 'title' => null, 'deleted' => false]);
        return $rows;
    }

    public function saveChatThread(Request $request, int $course, string $thread): array
    {
        $this->access($request, $course);
        $data = $request->validate(['title' => 'required|string|max:120']);
        $session = $this->chatSession($request, $course, $thread, true);
        DB::table('chat_sessions')->where('id', $session->id)->whereNull('deleted_at')->update(['title' => $data['title']]);
        return ['id' => $thread, 'title' => $data['title'], 'deleted' => false];
    }

    public function deleteChatThread(Request $request, int $course, string $thread)
    {
        $this->access($request, $course);
        abort_unless(preg_match(self::CHAT_THREAD, $thread), 422);
        $key = ['course_id' => $course, 'user_id' => $request->user()->id, 'thread_key' => $thread];
        DB::transaction(function () use ($key) {
            DB::table('chat_sessions')->insertOrIgnore($key);
            $session = DB::table('chat_sessions')->where($key)->lockForUpdate()->first();
            DB::table('chat_sessions')->where('id', $session->id)->update(['deleted_at' => now(), 'title' => null]);
            DB::table('chat_messages')->where('chat_session_id', $session->id)->delete();
        });
        return response()->noContent();
    }

    public function chatHistory(Request $request, int $course)
    {
        $this->access($request, $course);
        $data = $request->validate(['thread' => ['sometimes', 'regex:'.self::CHAT_THREAD], 'before' => 'sometimes|integer|min:1']);
        $session = $this->chatSession($request, $course, $data['thread'] ?? 'main');
        if (!$session) return [];
        $allowed = $request->user()->role === 'student'
            ? $this->chatChunks($request, $course)->pluck('chunks.id')->flip() : null;
        return DB::table('chat_messages')->where('chat_session_id', $session->id)
            ->when(isset($data['before']), fn ($q) => $q->where('id', '<', $data['before']))
            ->latest('id')->limit(30)->get(['id','query','response','client_id','created_at','status'])
            ->reverse()->map(function ($row) use ($allowed, $data) {
                $reply = json_decode($row->response ?? 'null', true);
                if (!is_string($reply['reply'] ?? null) || !is_array($reply['sources'] ?? null)) {
                    if (!isset($data['thread']) || !$row->status) return null;
                    $reply = ['reply' => '', 'sources' => []];
                }
                foreach ($reply['sources'] as $source) {
                    if ($allowed !== null && !$allowed->has($source['id'] ?? -1)) return null;
                }
                return ['query' => $row->query, 'client_id' => $row->client_id,
                    'id' => $row->id, 'created_at' => $row->created_at,
                    'status' => $row->status] + $reply;
            })->filter()->values();
    }

    private function chatInput(Request $request, bool $stream): array
    {
        return $request->validate(['query' => 'required|string|max:600', 'attempt' => 'nullable|string|max:1000',
            'level' => 'sometimes|integer|min:1|max:3', 'cloud_consent' => 'sometimes|boolean',
            'learning_mode' => 'sometimes|in:guided,review', 'hint_step' => 'sometimes|integer|min:1|max:3',
            'tutor_concept' => 'sometimes|string|max:80', 'thread' => ['sometimes', 'regex:'.self::CHAT_THREAD],
            'client_id' => $stream ? 'required|uuid' : 'sometimes|uuid', 'run_id' => $stream ? 'required|uuid' : 'sometimes|uuid',
            'offline_practice' => 'sometimes|array|max:5', 'offline_practice.*' => 'required|string|size:64|regex:/^[a-f0-9]+$/']);
    }

    public function chat(Request $request, int $course): array
    {
        $this->access($request, $course);
        return $this->runChat($request, $course, $this->chatInput($request, false));
    }

    public function streamChat(Request $request, int $course): StreamedResponse
    {
        $this->access($request, $course);
        $data = $this->chatInput($request, true);
        return response()->stream(function () use ($request, $course, $data) {
            @ini_set('zlib.output_compression', 'Off');
            @set_time_limit(0);
            $previous = ignore_user_abort(true);
            if (!app()->runningUnitTests()) {
                while (ob_get_level() > 0 && @ob_end_flush()) {}
            }
            $emit = static function (string $event, array $payload): void {
                echo 'event: '.$event."\n".'data: '.json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR)."\n\n";
                flush();
            };
            try {
                $emit('working', []);
                $reply = $this->runChat($request, $course, $data, $emit);
                $emit('done', $reply);
            } catch (Throwable $error) {
                if (!connection_aborted()) {
                    $status = $error instanceof \Symfony\Component\HttpKernel\Exception\HttpExceptionInterface ? $error->getStatusCode() : 500;
                    $emit('failure', ['status' => $status, 'message' => $status === 409 ? 'توقّف الطلب أو يجري تنفيذه في نافذة أخرى.' : 'تعذّر إكمال الرد. يمكنك إعادة المحاولة.']);
                }
            } finally {
                ignore_user_abort($previous);
            }
        }, 200, ['Content-Type' => 'text/event-stream; charset=UTF-8', 'Cache-Control' => 'no-store, no-transform', 'X-Accel-Buffering' => 'no']);
    }

    private function runChat(Request $request, int $course, array $data, ?callable $emit = null): array
    {
        $thread = $data['thread'] ?? 'main';
        $session = $this->chatSession($request, $course, $thread, true);
        $client = $data['client_id'] ?? (string) \Illuminate\Support\Str::uuid();
        $run = $data['run_id'] ?? (string) \Illuminate\Support\Str::uuid();
        $lock = cache()->lock('course-chat:'.$session->id.':'.$client, 600, $run);
        abort_unless($lock->get(), 409);
        $key = ['chat_session_id' => $session->id, 'client_id' => $client];
        try {
            $message = DB::transaction(function () use ($session, $key, $run, $data) {
                $active = DB::table('chat_sessions')->where('id', $session->id)->lockForUpdate()->first();
                abort_if(!$active || $active->deleted_at !== null, 404);
                DB::table('chat_messages')->insertOrIgnore($key + ['query' => $data['query'], 'response' => 'null', 'created_at' => now()]);
                $row = DB::table('chat_messages')->where($key)->first();
                abort_unless($row && $row->query === $data['query'], 409);
                if (json_decode($row->response, true) === null) {
                    DB::table('chat_messages')->where($key)->update(['run_id' => $run, 'status' => 'sending']);
                }
                return $row;
            });
            if ($emit) $emit('ack', ['id' => $message->id, 'created_at' => $message->created_at]);
            $saved = json_decode($message->response, true, 512, JSON_THROW_ON_ERROR);
            if (is_array($saved)) {
                if ($this->activeExamDeadline($request, $course)) return $this->chatReply($request, $course, $data);
                return $saved;
            }

            $lastCheck = 0.0;
            $cancel = function (bool $force = false) use ($key, $run, $emit, &$lastCheck): void {
                abort_if($emit && connection_aborted(), 409);
                $now = microtime(true);
                if (!$force && $now - $lastCheck < .3) return;
                $lastCheck = $now;
                abort_unless(DB::table('chat_messages')->where($key + ['run_id' => $run, 'status' => 'sending'])->exists(), 409);
            };
            $cancel(true);
            $reply = $this->chatReply($request, $course, $data, $emit, $cancel);
            $cancel(true);
            $reply['answered_at'] = now()->toIso8601String();
            $retryable = ($reply['mode'] ?? null) === 'provider_unavailable';
            $updated = DB::table('chat_messages')->where($key + ['run_id' => $run, 'status' => 'sending'])
                ->update(['response' => $retryable ? 'null' : json_encode($reply, JSON_THROW_ON_ERROR), 'status' => $retryable ? 'failed' : 'sent']);
            abort_unless($updated, 409);
            return $reply;
        } catch (Throwable $error) {
            DB::table('chat_messages')->where($key + ['run_id' => $run, 'status' => 'sending'])
                ->update(['status' => $emit && connection_aborted() ? 'stopped' : 'failed']);
            throw $error;
        } finally {
            $lock->release();
        }
    }

    public function stopChat(Request $request, int $course): array
    {
        $this->access($request, $course);
        $data = $request->validate(['thread' => ['required', 'regex:'.self::CHAT_THREAD],
            'client_id' => 'required|uuid', 'run_id' => 'required|uuid']);
        $session = $this->chatSession($request, $course, $data['thread']);
        $changed = $session ? DB::table('chat_messages')->where(['chat_session_id' => $session->id,
            'client_id' => $data['client_id'], 'run_id' => $data['run_id'], 'status' => 'sending'])->update(['status' => 'stopped']) : 0;
        if ($changed) cache()->restoreLock('course-chat:'.$session->id.':'.$data['client_id'], $data['run_id'])->release();
        return ['stopped' => (bool) $changed];
    }
}
