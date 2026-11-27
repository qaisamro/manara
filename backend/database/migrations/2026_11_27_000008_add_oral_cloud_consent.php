<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('oral_responses', fn (Blueprint $table) => $table->boolean('cloud_consent')->default(false));
    }

    public function down(): void
    {
        Schema::table('oral_responses', fn (Blueprint $table) => $table->dropColumn('cloud_consent'));
    }
};
