<?php
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::table('users', fn (Blueprint $t) => $t->string('role')->default('student'));
        Schema::create('courses', function (Blueprint $t) {
            $t->id(); $t->foreignId('teacher_id')->constrained('users'); $t->string('title'); $t->text('description');
        });
        Schema::create('enrollments', function (Blueprint $t) {
            $t->foreignId('course_id')->constrained(); $t->foreignId('user_id')->constrained(); $t->primary(['course_id','user_id']);
        });
        Schema::create('materials', function (Blueprint $t) {
            $t->id(); $t->foreignId('course_id')->constrained(); $t->string('title'); $t->string('topic'); $t->json('pages');
            $t->string('fingerprint'); $t->unique(['course_id','fingerprint']); $t->timestamps();
        });
        Schema::create('chunks', function (Blueprint $t) {
            $t->id(); $t->foreignId('material_id')->constrained(); $t->unsignedInteger('page'); $t->text('text');
        });
        Schema::create('questions', function (Blueprint $t) {
            $t->id(); $t->foreignId('chunk_id')->constrained(); $t->string('topic'); $t->string('level');
            $t->string('kind'); $t->text('text'); $t->text('objective'); $t->text('answer'); $t->json('options');
            $t->text('explanation'); $t->text('misconception'); $t->text('quote');
            $t->string('status')->index(); $t->boolean('ai_generated'); $t->boolean('demo')->default(false); $t->string('provider')->nullable();
        });
        Schema::create('audit_logs', function (Blueprint $t) {
            $t->id(); $t->foreignId('course_id')->constrained(); $t->foreignId('user_id')->constrained();
            $t->string('action'); $t->unsignedBigInteger('item_id'); $t->json('details'); $t->timestamp('created_at');
        });
        Schema::create('exam_specs', function (Blueprint $t) {
            $t->id(); $t->foreignId('course_id')->constrained(); $t->string('title'); $t->json('counts'); $t->unsignedInteger('minutes'); $t->unsignedInteger('points'); $t->string('seed');
        });
        Schema::create('exam_versions', function (Blueprint $t) {
            $t->id(); $t->foreignId('exam_spec_id')->constrained(); $t->foreignId('user_id')->constrained(); $t->json('questions'); $t->unique(['exam_spec_id','user_id']);
        });
        Schema::create('exam_attempts', function (Blueprint $t) {
            $t->id(); $t->foreignId('exam_version_id')->unique()->constrained(); $t->unsignedBigInteger('deadline');
            $t->unsignedBigInteger('submitted')->nullable(); $t->unsignedInteger('score')->nullable(); $t->boolean('released')->default(false);
        });
        Schema::create('student_answers', function (Blueprint $t) {
            $t->foreignId('exam_attempt_id')->constrained(); $t->foreignId('question_id')->constrained(); $t->text('answer'); $t->unsignedInteger('manual_score')->nullable(); $t->primary(['exam_attempt_id','question_id']);
        });
        Schema::create('study_packs', function (Blueprint $t) {
            $t->id(); $t->foreignId('course_id')->constrained(); $t->foreignId('material_id')->constrained(); $t->json('content'); $t->timestamps();
        });
        Schema::create('offline_progress', function (Blueprint $t) {
            $t->foreignId('user_id')->constrained(); $t->foreignId('study_pack_id')->constrained(); $t->string('event'); $t->timestamp('created_at'); $t->primary(['user_id','study_pack_id','event']);
        });
        Schema::create('ai_requests', function (Blueprint $t) {
            $t->id(); $t->foreignId('course_id')->constrained(); $t->string('provider'); $t->string('status'); $t->text('error')->nullable(); $t->unsignedInteger('tokens')->nullable(); $t->timestamp('created_at');
        });
    }
    public function down(): void
    {
        foreach (['ai_requests','offline_progress','study_packs','student_answers','exam_attempts','exam_versions','exam_specs','audit_logs','questions','chunks','materials','enrollments','courses'] as $table) {
            Schema::dropIfExists($table);
        }
        Schema::table('users', fn (Blueprint $t) => $t->dropColumn('role'));
    }
};

