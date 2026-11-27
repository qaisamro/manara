<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('chat_sessions', function (Blueprint $table) {
            $table->string('thread_key', 36)->default('main');
            $table->string('title', 120)->nullable();
            $table->softDeletes();
            $table->unique(['course_id', 'user_id', 'thread_key'], 'chat_course_user_thread_unique');
        });
        Schema::table('chat_sessions', fn (Blueprint $table) => $table->dropUnique(['course_id', 'user_id']));
        Schema::table('chat_messages', function (Blueprint $table) {
            $table->string('status', 16)->nullable();
            $table->uuid('run_id')->nullable();
        });
    }

    public function down(): void
    {
        // Preserve all conversations by refusing destructive rollback once additional threads exist.
        if (\Illuminate\Support\Facades\DB::table('chat_sessions')->where('thread_key', '!=', 'main')->exists()) {
            throw new RuntimeException('Export additional conversations before rolling back.');
        }
        Schema::table('chat_messages', fn (Blueprint $table) => $table->dropColumn(['status', 'run_id']));
        Schema::table('chat_sessions', fn (Blueprint $table) => $table->unique(['course_id', 'user_id']));
        Schema::table('chat_sessions', function (Blueprint $table) {
            $table->dropUnique('chat_course_user_thread_unique');
            $table->dropColumn(['thread_key', 'title', 'deleted_at']);
        });
    }
};
