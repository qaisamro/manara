<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

final class StudyPack extends Model
{
    protected $fillable = ['course_id', 'material_id', 'content', 'published'];

    protected function casts(): array
    {
        return ['content' => 'array', 'published' => 'boolean'];
    }

    public function material(): BelongsTo
    {
        return $this->belongsTo(Material::class);
    }

    public function flashcards(): HasMany
    {
        return $this->hasMany(Flashcard::class);
    }

    public static function record(int $course, int $material, array $content, bool $published): self
    {
        $content = self::ensurePractice($content);
        $pack = self::create(['course_id'=>$course,'material_id'=>$material,'content'=>$content,'published'=>$published]);
        $pack->flashcards()->createMany(array_map(
            fn (array $card) => array_intersect_key($card, array_flip(['front','back','quote','chunk_id'])),
            $content['cards'],
        ));
        return $pack;
    }

    public static function ensurePractice(array $content): array
    {
        $quote = $content['cards'][0]['quote'] ?? null;
        if (empty($content['practice']) && is_string($quote) && $quote !== '') {
            $content['practice'] = [[
                'text' => 'هل ترد العبارة الآتية في المادة؟ «'.$quote.'»',
                'answer' => 'صح',
                'options' => ['صح', 'خطأ'],
                'explanation' => 'وردت العبارة في المقطع المرجعي للحزمة.',
            ]];
        }

        return $content;
    }
}

