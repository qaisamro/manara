<?php

namespace App\Http\Controllers;

use App\Services\Learning;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

final class Competition
{
    public function __invoke(Request $request): array
    {
        abort_unless($request->user()->role === 'admin', 403);
        if ($request->isMethod('patch')) {
            $input = $request->validate(['enabled'=>'required|boolean']);
            DB::table('manara_settings')->updateOrInsert(['key'=>'competition_mode'], ['value'=>$input['enabled'] ? '1' : '0']);
        }
        $enabled = DB::table('manara_settings')->where('key','competition_mode')->value('value') === '1';
        if (! $enabled) {
            return ['enabled'=>false];
        }
        $snapshot = json_decode(file_get_contents(database_path('demo/competition.json')), true, 32, JSON_THROW_ON_ERROR);
        return [
            'enabled'=>true,
            'snapshot'=>$snapshot,
            'citation_demo'=>array_map(fn ($quote) => ['quote'=>$quote,'valid'=>Learning::verifies($quote,$snapshot['questions'][0]['source'])],
                [$snapshot['questions'][0]['quote'], 'تُلغى كل معاملات البيانات عند قراءة أي صف.']),
            'accounts'=>DB::table('users')->where(function ($query) {
                $query->where(['email'=>'teacher@manara.test','role'=>'teacher'])
                    ->orWhere(['email'=>'student1@manara.test','role'=>'student']);
            })->pluck('role')->all(),
            'requests'=>DB::table('ai_requests')->whereIn('provider', \App\Services\AiProviderManager::PROVIDERS)->selectRaw('status, count(*) as total')
                ->groupBy('status')->pluck('total','status'),
            'rejections'=>DB::table('audit_logs')->whereIn('action',['question.auto_rejected','generation.candidate_rejected'])->count(),
        ];
    }
}
