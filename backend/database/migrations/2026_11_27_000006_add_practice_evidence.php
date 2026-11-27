<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('practice_evidence', function (Blueprint $table) {
            $table->uuid('event')->primary();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->foreignId('course_id')->constrained()->cascadeOnDelete();
            $table->unsignedBigInteger('pack_id');
            $table->string('concept', 80);
            $table->string('fingerprint', 64);
            $table->boolean('correct');
            $table->unsignedBigInteger('occurred_at');
            $table->index(['course_id', 'user_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('practice_evidence');
    }
};
