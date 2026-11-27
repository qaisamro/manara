<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;

final class Course extends Model
{
    protected $guarded = ['id'];

    public $timestamps = false;

    public function teacher(): BelongsTo
    {
        return $this->belongsTo(User::class, 'teacher_id');
    }

    public function students(): BelongsToMany
    {
        return $this->belongsToMany(User::class, 'enrollments');
    }

    public function materials(): HasMany
    {
        return $this->hasMany(Material::class);
    }

    public function exams(): HasMany
    {
        return $this->hasMany(ExamSpec::class);
    }
}

