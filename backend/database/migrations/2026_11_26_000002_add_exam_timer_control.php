<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::table('exam_specs', function (Blueprint $t) {
            $t->boolean('is_active')->default(false)->after('minutes');
            $t->unsignedInteger('started_at')->nullable()->after('is_active');
        });
        Schema::table('exam_attempts', function (Blueprint $t) {
            $t->unsignedInteger('extended_minutes')->default(0)->after('deadline');
        });
    }

    public function down(): void
    {
        Schema::table('exam_specs', function (Blueprint $t) {
            $t->dropColumn(['is_active', 'started_at']);
        });
        Schema::table('exam_attempts', function (Blueprint $t) {
            $t->dropColumn(['extended_minutes']);
        });
    }
};
