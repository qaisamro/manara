<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('exam_specs', fn (Blueprint $t) => $t->unsignedBigInteger('scheduled_start_at')->nullable()->after('started_at'));
    }

    public function down(): void
    {
        Schema::table('exam_specs', fn (Blueprint $t) => $t->dropColumn('scheduled_start_at'));
    }
};
