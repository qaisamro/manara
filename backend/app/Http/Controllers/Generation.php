<?php

namespace App\Http\Controllers;

use App\Jobs\GenerateStudy;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;

final class Generation
{
    public function plan(Request $request, int $course): array
    {
        $record = DB::table('courses')->find($course);
        abort_unless($record, 404);
        $user = $request->user();
        abort_unless($user->role === 'admin' || ($user->role === 'teacher' && $record->teacher_id === $user->id), 403);
        return DB::table('materials')->join('chunks', 'chunks.material_id', '=', 'materials.id')
            ->where('materials.course_id', $course)->whereNull('materials.deleted_at')->where('materials.fingerprint', '!=', 'manual-exam')
            ->groupBy('materials.id', 'materials.title')->orderBy('materials.id')
            ->get(['materials.id', 'materials.title', DB::raw('COUNT(chunks.id) AS passages')])->all();
    }

    private function material(Request $request,int $course,int $item): void
    {
        $record = DB::table('materials')->join('courses','courses.id','=','materials.course_id')
            ->where('materials.id',$item)->whereNull('materials.deleted_at')->where('courses.id',$course)->first(['teacher_id']);
        abort_unless($record,404);
        $user = $request->user();
        abort_unless($user->role==='admin'||($user->role==='teacher' && $record->teacher_id===$user->id),403);
    }

    public function start(Request $request,int $course,int $item)
    {
        $this->material($request,$course,$item);
        $data=$request->validate(['offset'=>'sometimes|integer|min:0','fresh'=>'sometimes|boolean','target'=>'sometimes|integer|min:1|max:12','cloud_consent'=>'sometimes|boolean']);
        $options = ['offset'=>(int) ($data['offset'] ?? 0), 'target'=>(int) ($data['target'] ?? 2),
            'cloud_consent'=>(bool) ($data['cloud_consent'] ?? false), 'fresh'=>(bool) ($data['fresh'] ?? false)];
        return cache()->lock('manara:generation:'.$item, 10)->block(3, fn () =>
            DB::transaction(function () use ($request,$item,$options) {
                abort_unless(DB::table('materials')->where('id', $item)->whereNull('deleted_at')->lockForUpdate()->first(), 404);
                $active = DB::table('generation_runs')->where('material_id',$item)
                    ->whereIn('status',['queued','running'])->first();
                if ($active) {
                    $same = $active->user_id === $request->user()->id &&
                        (int) $active->offset === $options['offset'] && (int) $active->target === $options['target'] &&
                        (bool) $active->cloud_consent === $options['cloud_consent'] && (bool) $active->fresh === $options['fresh'];
                    if ($same) {
                        return response()->json(['id'=>$active->id,'status'=>$active->status,'progress'=>$active->progress],202);
                    }
                    $stale = now()->diffInSeconds($active->updated_at, true) > 420;
                    abort_unless($stale && DB::table('generation_runs')
                        ->where(['id'=>$active->id, 'status'=>$active->status, 'updated_at'=>$active->updated_at])
                        ->update(['status'=>'failed', 'message'=>'انتهت مهلة المهمة السابقة.', 'updated_at'=>now()]),
                        409, 'توجد عملية توليد قيد التنفيذ لهذه المادة.');
                }
                $id = DB::table('generation_runs')->insertGetId($options + [
                    'material_id'=>$item,'user_id'=>$request->user()->id,'status'=>'queued','created_at'=>now(),'updated_at'=>now(),
                ]);
                Queue::connection('database')->push(new GenerateStudy($id));
                return response()->json(['id'=>$id,'status'=>'queued','progress'=>0],202);
            })
        );
    }

    public function process(Request $request, int $course, int $item, int $run)
    {
        $this->material($request, $course, $item);
        $record = DB::table('generation_runs')->where(['material_id' => $item, 'id' => $run])->first();
        abort_unless($record, 404);
        abort_unless($record->user_id === $request->user()->id || $request->user()->role === 'admin', 403);
        if ($record->status === 'running' && now()->diffInSeconds($record->updated_at, true) > 420) {
            DB::table('generation_runs')->where(['id' => $run, 'status' => 'running', 'updated_at' => $record->updated_at])
                ->update(['status' => 'queued', 'updated_at' => now()]);
        }
        app()->call([new GenerateStudy($run), 'handle']);
        return $this->status($request, $course, $item, $run);
    }

    public function status(Request $request,int $course,int $item,int $run)
    {
        $this->material($request,$course,$item);
        $query=DB::table('generation_runs')->where(['material_id'=>$item,'id'=>$run]);
        $record=$query->first();
        abort_unless($record,404);
        if ($request->isMethod('delete')) {
            $query->whereIn('status',['queued','running'])->where('progress','<',85)->update(['status'=>'cancelled','updated_at'=>now()]);
            $record=DB::table('generation_runs')->find($run);
        }
        return ['id'=>$run,'status'=>$record->status,'progress'=>$record->progress,'message'=>$record->message,
            'result'=>$record->result ? json_decode($record->result,true,512,JSON_THROW_ON_ERROR) : null];
    }
}

