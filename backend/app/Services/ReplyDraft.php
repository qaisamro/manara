<?php

namespace App\Services;

final class ReplyDraft
{
    public static function citations(string $buffer): ?array
    {
        if (!preg_match('~"citations"\s*:\s*(\[(?:[^"\]]|"(?:[^"\\\\]|\\\\.)*")*\])~s', $buffer, $match)) return null;
        $citations = json_decode($match[1], true);
        return is_array($citations) ? $citations : null;
    }

    public static function text(string $buffer): ?string
    {
        if (!preg_match('~"reply"\s*:\s*("(?:[^"\\\\]|\\\\.)*)~s', $buffer, $match)) {
            return null;
        }
        $prefix = json_decode($match[1].'"', true);
        return is_string($prefix) ? $prefix : null;
    }
}
