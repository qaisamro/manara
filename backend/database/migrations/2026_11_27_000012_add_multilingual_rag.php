<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasColumn('chunks', 'section')) {
            Schema::table('chunks', fn (Blueprint $t) => $t->string('section', 200)->nullable()->after('page'));
        }
        if (! Schema::hasTable('chunk_embeddings')) {
            Schema::create('chunk_embeddings', function (Blueprint $t) {
                $t->id();
                $t->foreignId('chunk_id')->constrained()->cascadeOnDelete();
                $t->string('model', 100);
                $t->string('text_hash', 64);
                $t->json('vector');
                $t->timestamps();
                $t->unique(['chunk_id', 'model']);
                $t->index('text_hash');
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('chunk_embeddings');
        if (Schema::hasColumn('chunks', 'section')) {
            Schema::table('chunks', fn (Blueprint $t) => $t->dropColumn('section'));
        }
    }
};
