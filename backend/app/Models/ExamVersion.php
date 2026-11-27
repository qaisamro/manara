<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasOne;

final class ExamVersion extends Model
{
    protected $guarded = ['id'];

    public $timestamps = false;

    protected function casts(): array
    {
        return ['questions' => 'array'];
    }

    public function exam(): BelongsTo
    {
        return $this->belongsTo(ExamSpec::class, 'exam_spec_id');
    }

    public function student(): BelongsTo
    {
        return $this->belongsTo(User::class, 'user_id');
    }

    public function attempt(): HasOne
    {
        return $this->hasOne(ExamAttempt::class);
    }
}

