<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('exam_specs', function (Blueprint $table) {
            $table->json('oral_settings')->nullable();
            $table->json('oral_pool')->nullable();
        });
        Schema::create('oral_interviews', function (Blueprint $table) {
            $table->id();
            $table->foreignId('exam_attempt_id')->unique()->constrained()->cascadeOnDelete();
            $table->json('settings');
            $table->json('questions');
            $table->unsignedSmallInteger('position')->default(0);
            $table->unsignedBigInteger('question_started_at');
        });
        Schema::create('oral_responses', function (Blueprint $table) {
            $table->id();
            $table->foreignId('oral_interview_id')->constrained()->cascadeOnDelete();
            $table->unsignedSmallInteger('position');
            $table->text('transcript');
            $table->unsignedSmallInteger('seconds');
            $table->boolean('late');
            $table->unsignedInteger('score')->nullable();
            $table->text('feedback')->nullable();
            $table->boolean('manual')->default(false);
            $table->unique(['oral_interview_id', 'position']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('oral_responses');
        Schema::dropIfExists('oral_interviews');
        Schema::table('exam_specs', fn (Blueprint $table) => $table->dropColumn(['oral_settings', 'oral_pool']));
    }
};

