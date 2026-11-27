<?php
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::table('ai_requests',fn (Blueprint $t)=>$t->unsignedInteger('milliseconds')->nullable());
        Schema::create('generation_runs',function (Blueprint $t) {
            $t->id();
            $t->foreignId('material_id')->constrained();
            $t->foreignId('user_id')->constrained();
            $t->string('status')->index();
            $t->unsignedInteger('progress')->default(0);
            $t->unsignedInteger('offset')->default(0);
            $t->boolean('fresh')->default(false);
            $t->text('message')->nullable();
            $t->json('result')->nullable();
            $t->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('generation_runs');
        Schema::table('ai_requests',fn (Blueprint $t)=>$t->dropColumn('milliseconds'));
    }
};

