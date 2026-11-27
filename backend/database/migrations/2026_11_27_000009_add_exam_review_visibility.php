<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('exam_specs', fn (Blueprint $table) => $table->boolean('review_for_submitters')->default(false));
        Schema::table('exam_attempts', fn (Blueprint $table) => $table->boolean('review_participated')->default(false));
        DB::table('exam_attempts')->whereIn('id', DB::table('student_answers')->select('exam_attempt_id'))
            ->update(['review_participated' => true]);
    }

    public function down(): void
    {
        Schema::table('exam_attempts', fn (Blueprint $table) => $table->dropColumn('review_participated'));
        Schema::table('exam_specs', fn (Blueprint $table) => $table->dropColumn('review_for_submitters'));
    }
};
