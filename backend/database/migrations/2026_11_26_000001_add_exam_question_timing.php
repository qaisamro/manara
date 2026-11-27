<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::table('exam_specs', fn (Blueprint $t) => $t->unsignedInteger('seconds_per_question')->default(0));
    }

    public function down(): void
    {
        Schema::table('exam_specs', fn (Blueprint $t) => $t->dropColumn('seconds_per_question'));
    }
};
