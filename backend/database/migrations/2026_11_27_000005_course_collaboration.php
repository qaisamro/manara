<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('course_posts', function (Blueprint $t) {
            $t->id(); $t->foreignId('course_id')->constrained()->cascadeOnDelete();
            $t->unsignedBigInteger('author_id'); $t->string('kind', 20); $t->string('title'); $t->text('body');
            $t->string('attachment')->nullable(); $t->string('filename')->nullable(); $t->timestamps();
        });
        Schema::create('course_replies', function (Blueprint $t) {
            $t->id(); $t->foreignId('post_id')->constrained('course_posts')->cascadeOnDelete();
            $t->unsignedBigInteger('author_id'); $t->text('body'); $t->timestamps();
        });
        Schema::create('course_submissions', function (Blueprint $t) {
            $t->id(); $t->foreignId('post_id')->constrained('course_posts')->cascadeOnDelete();
            $t->unsignedBigInteger('student_id'); $t->text('body')->nullable();
            $t->string('attachment')->nullable(); $t->string('filename')->nullable();
            $t->text('feedback')->nullable(); $t->unsignedTinyInteger('grade')->nullable();
            $t->timestamps(); $t->unique(['post_id', 'student_id']);
        });
        Schema::create('protected_questions', function (Blueprint $t) {
            $t->foreignId('course_id')->constrained()->cascadeOnDelete();
            $t->string('digest', 64); $t->json('features');
            $t->primary(['course_id', 'digest']);
        });
        Schema::table('chat_messages', function (Blueprint $t) {
            $t->uuid('client_id')->nullable();
            $t->unique(['chat_session_id', 'client_id']);
        });
    }

    public function down(): void
    {
        Schema::table('chat_messages', function (Blueprint $t) {
            $t->dropUnique(['chat_session_id', 'client_id']); $t->dropColumn('client_id');
        });
        foreach (['protected_questions', 'course_submissions', 'course_replies', 'course_posts'] as $table) {
            Schema::dropIfExists($table);
        }
    }
};
