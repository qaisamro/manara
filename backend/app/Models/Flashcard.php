<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

final class Flashcard extends Model
{
    protected $guarded = ['id'];

    public $timestamps = false;

    public function pack(): BelongsTo
    {
        return $this->belongsTo(StudyPack::class, 'study_pack_id');
    }

    public function chunk(): BelongsTo
    {
        return $this->belongsTo(Chunk::class);
    }
}

