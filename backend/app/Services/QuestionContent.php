<?php

namespace App\Services;

final class QuestionContent
{
    public static function validOptions(string $kind, array $options, string $answer): bool
    {
        $normalized = array_map(fn ($option) => mb_strtolower(Learning::normalize($option)), $options);
        $count = count($options);

        return ($kind === 'true_false' ? $count === 2 : $count >= 2)
            && count(array_unique($normalized)) === $count
            && in_array($answer, $options, true);
    }

    public static function key(string $text): string
    {
        return trim(preg_replace('/[^\p{L}\p{N}\p{S}]+/u', ' ', mb_strtolower(Learning::normalize($text))));
    }
}
