<?php

namespace App\Jobs;

use App\Services\StudyGenerator;
use DomainException;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Support\Facades\DB;
use Throwable;

final class GenerateStudy implements ShouldQueue
{
    use InteractsWithQueue;

    public int $tries = 2;
    public int $timeout = 360;

    public function __construct(public int $runId) {}

    public function handle(StudyGenerator $generator): void
    {
        $row = DB::table('generation_runs')->where('id',$this->runId);
        if (! $row->whereIn('status', $this->attempts() > 1 ? ['queued','running'] : ['queued'])->update(['status'=>'running','progress'=>15,'updated_at'=>now()])) {
            return;
        }
        $run = DB::table('generation_runs')->find($this->runId);
        try {
            $material = DB::table('materials')->whereNull('deleted_at')->find($run->material_id);
            if (! $material) {
                throw new DomainException('المادة غير متاحة.');
            }
            $generator->generate($material,$run->user_id,$run->offset,(bool)$run->fresh,
                function (int $progress) {
                    $running = DB::table('generation_runs')->where(['id' => $this->runId, 'status' => 'running']);
                    // MariaDB can report zero changed rows when the same progress is written in the same second.
                    if (! $running->update(['progress' => $progress, 'updated_at' => now()]) && ! $running->exists()) {
                        throw new DomainException('أُلغيت العملية.');
                    }
                }, (bool) $run->cloud_consent, (int) $run->target, function (array $result) {
                    DB::table('generation_runs')->where(['id'=>$this->runId,'status'=>'running'])->update([
                        'status'=>'completed','progress'=>100,'result'=>json_encode($result,JSON_THROW_ON_ERROR),'updated_at'=>now(),
                    ]);
                });
        } catch (Throwable $error) {
            $this->failed($error);
        }
    }

    public function failed(Throwable $error): void
    {
        DB::table('generation_runs')->where('id',$this->runId)->whereIn('status',['queued','running'])->update([
            'status'=>'failed','message'=>$error instanceof DomainException ? $error->getMessage() : 'تعذرت معالجة المهمة.',
            'updated_at'=>now(),
        ]);
    }
}

