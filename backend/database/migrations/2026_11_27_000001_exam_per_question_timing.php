<?php
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;
return new class extends Migration {
    public function up(): void
    {
        Schema::table('exam_specs', fn (Blueprint $t) => $t->json('question_timing')->nullable());
    }
    public function down(): void
    {
        Schema::table('exam_specs', fn (Blueprint $t) => $t->dropColumn('question_timing'));
    }
};
