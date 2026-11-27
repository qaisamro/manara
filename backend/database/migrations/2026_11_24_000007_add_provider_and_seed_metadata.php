<?php
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::table('ai_requests', fn (Blueprint $table) => $table->string('model')->nullable());
        Schema::table('exam_versions', fn (Blueprint $table) => $table->string('selection_seed')->nullable());
    }
    public function down(): void
    {
        Schema::table('exam_versions', fn (Blueprint $table) => $table->dropColumn('selection_seed'));
        Schema::table('ai_requests', fn (Blueprint $table) => $table->dropColumn('model'));
    }
};

