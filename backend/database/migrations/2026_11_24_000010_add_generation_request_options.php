<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::table('generation_runs', function (Blueprint $table) {
            $table->unsignedTinyInteger('target')->default(2);
            $table->boolean('cloud_consent')->default(false);
        });
    }

    public function down(): void
    {
        Schema::table('generation_runs', fn (Blueprint $table) => $table->dropColumn(['target','cloud_consent']));
    }
};
