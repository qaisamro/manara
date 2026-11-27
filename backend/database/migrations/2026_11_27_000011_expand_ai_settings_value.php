<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('manara_settings', fn (Blueprint $table) => $table->text('value')->change());
    }

    public function down(): void
    {
        if (DB::table('manara_settings')->whereRaw('LENGTH(value) > ?', [255])->exists()) {
            throw new RuntimeException('Cannot shrink settings without truncating stored values.');
        }

        Schema::table('manara_settings', fn (Blueprint $table) => $table->string('value')->change());
    }
};
