<?php
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('question_reviews', function (Blueprint $table) {
            $table->id();
            $table->foreignId('question_id')->constrained();
            $table->foreignId('user_id')->constrained();
            $table->string('status');
            $table->json('changes');
            $table->timestamp('created_at');
            $table->index(['question_id','created_at']);
        });
        Schema::create('flashcards', function (Blueprint $table) {
            $table->id();
            $table->foreignId('study_pack_id')->constrained();
            $table->foreignId('chunk_id')->constrained();
            $table->text('front');
            $table->text('back');
            $table->text('quote');
            $table->index('study_pack_id');
        });
        DB::table('study_packs')->orderBy('id')->chunkById(50,function ($packs) {
            foreach ($packs as $pack) {
                $content = json_decode($pack->content,true,512,JSON_THROW_ON_ERROR);
                foreach ($content['cards'] as $card) {
                    DB::table('flashcards')->insert(['study_pack_id'=>$pack->id]+array_intersect_key($card,array_flip(['front','back','quote','chunk_id'])));
                }
            }
        });
        DB::table('audit_logs')->whereIn('action',['question.reviewed','question.edited'])->orderBy('id')->chunkById(50,function ($logs) {
            foreach ($logs as $log) {
                $review = json_decode($log->details,true,512,JSON_THROW_ON_ERROR);
                if (!isset($review['after']['status'])) {
                    continue;
                }
                DB::table('question_reviews')->insert(['question_id'=>$log->item_id,'user_id'=>$log->user_id,'status'=>$review['after']['status'],'changes'=>$log->details,'created_at'=>$log->created_at]);
            }
        });
    }
    public function down(): void
    {
        Schema::dropIfExists('flashcards');
        Schema::dropIfExists('question_reviews');
    }
};

