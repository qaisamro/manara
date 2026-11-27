<?php

namespace App\Services;

use DomainException;
use Normalizer;

final class Learning
{
    public static function normalize(string $value): string
    {
        if (class_exists(Normalizer::class)) {
            $value = Normalizer::normalize($value, Normalizer::FORM_KC) ?: $value;
        }
        $value = preg_replace('/[\p{Cf}\x{0640}]/u', '', $value);

        return trim(preg_replace('/\s+/u', ' ', $value));
    }

    public static function chunks(array $pages): array
    {
        $chunks = [];
        foreach ($pages as $page => $text) {
            $normalized = self::normalize($text);
            $paragraphs = self::paragraphs((string) $text);
            if (count($paragraphs) < 2) {
                // Plain uninterrupted text: keep the established even-size chunking.
                $words = preg_split('/\s+/u', $normalized, -1, PREG_SPLIT_NO_EMPTY);
                if (! $words) {
                    continue;
                }
                $size = (int) ceil(count($words) / ceil(count($words) / 500));
                foreach (array_chunk($words, $size) as $part) {
                    $chunks[] = ['page' => $page + 1, 'text' => implode(' ', $part), 'section' => null];
                }
                continue;
            }
            $group = [];
            $section = null;
            $flush = static function () use (&$group, &$chunks, &$section, $page): void {
                if (! $group['words']) {
                    return;
                }
                $chunks[] = ['page' => $page + 1, 'text' => implode(' ', $group['words']), 'section' => $group['section']];
                $group = ['words' => [], 'section' => $section];
            };
            $group = ['words' => [], 'section' => null];
            foreach ($paragraphs as $paragraph) {
                $words = preg_split('/\s+/u', $paragraph['text'], -1, PREG_SPLIT_NO_EMPTY) ?: [];
                if (! $words) {
                    continue;
                }
                if ($paragraph['section'] !== null && $paragraph['section'] !== $section) {
                    $flush();
                    $section = $paragraph['section'];
                    $group['section'] = $section;
                }
                // A heading is always kept with the paragraph that follows it.
                if (count($group['words']) + count($words) > 520 && $group['words']) {
                    $flush();
                }
                $group['words'] = array_merge($group['words'], $words);
            }
            $flush();
        }

        return $chunks;
    }

    /** Split structured text into heading-aware paragraphs. */
    private static function paragraphs(string $text): array
    {
        $lines = preg_split('/\R+/u', $text, -1, PREG_SPLIT_NO_EMPTY) ?: [];
        $paragraphs = [];
        $buffer = [];
        $section = null;
        $add = static function () use (&$paragraphs, &$buffer, &$section): void {
            if ($buffer) {
                $paragraphs[] = ['section' => $section, 'text' => implode(' ', $buffer)];
                $buffer = [];
            }
        };
        foreach ($lines as $line) {
            $line = trim(self::normalize($line));
            if ($line === '') {
                $add();
                continue;
            }
            if (self::heading($line)) {
                $add();
                $section = mb_substr($line, 0, 200);
                continue;
            }
            $buffer[] = $line;
        }
        $add();

        return $paragraphs;
    }

    private static function heading(string $line): bool
    {
        if (mb_strlen($line) > 120 || preg_match('/[.!؟?،,;:]$/u', $line)) {
            return str_ends_with($line, ':') && mb_strlen($line) <= 120;
        }

        return (bool) preg_match('/^(?:\d+(?:\.\d+)*[.)]?\s+|الفصل\b|المبحث\b|المطلب\b|الخلاصة\b|المراجع\b|Chapter\b|Section\b|Introduction\b|Summary\b|References\b|第)/iu', $line)
            || (bool) preg_match('/^[A-Z][A-Z0-9 ,\-_]{2,}$/D', $line);
    }

    public static function verifies(string $quote, string $source): bool
    {
        $quote = self::normalize($quote);

        return $quote !== '' && str_contains(self::normalize($source), $quote);
    }

    public static function similarity(string $first, string $second): float
    {
        $left = array_unique(self::searchTokens($first));
        $right = array_unique(self::searchTokens($second));
        return count(array_intersect($left,$right)) / max(1,count(array_unique([...$left,...$right])));
    }

    public static function searchTokens(string $text): array
    {
        $text = mb_strtolower(self::normalize($text));
        $text = strtr(preg_replace('/\p{Mn}/u', '', $text), ['أ' => 'ا', 'إ' => 'ا', 'آ' => 'ا', 'ى' => 'ي', 'ؤ'=>'و', 'ئ'=>'ي']);
        $words = preg_split('/[^\p{L}\p{N}_]+/u', $text, -1, PREG_SPLIT_NO_EMPTY);
        $skip = ['كيف', 'هل', 'شو', 'ايش', 'اشرح', 'شرح', 'ما', 'هو', 'هي', 'من', 'عن', 'في', 'الفرق', 'بين', 'اعطني', 'الحل', 'فورا', 'the', 'how', 'what', 'is', 'a', 'of'];

        return array_values(array_diff($words, $skip));
    }

    /** BM25-like scores keyed by the original chunk index. */
    public static function scores(string $query, array $chunks): array
    {
        if (! $chunks) {
            return [];
        }
        $documents = array_map(fn ($chunk) => self::searchTokens($chunk['text']), $chunks);
        $average = max(1, array_sum(array_map('count', $documents)) / count($documents));
        $scores = array_fill_keys(array_keys($chunks), 0.0);
        foreach (array_unique(self::searchTokens($query)) as $term) {
            $frequency = array_map(fn ($doc) => count(array_keys($doc, $term, true)), $documents);
            $matches = count(array_filter($frequency));
            $idf = log(1 + (count($documents) - $matches + 0.5) / ($matches + 0.5));
            foreach ($frequency as $key => $count) {
                $scores[$key] += $idf * $count * 2.2 / ($count + 1.2 * (0.25 + 0.75 * count($documents[$key]) / $average));
            }
        }

        return $scores;
    }

    public static function retrieve(string $query, array $chunks, int $limit = 3): array
    {
        if (! $chunks) {
            return [];
        }
        $scores = self::scores($query, $chunks);
        arsort($scores, SORT_NUMERIC);
        $matches = array_slice(array_filter($scores), 0, $limit, true);

        return array_map(fn ($key) => $chunks[$key], array_keys($matches));
    }

    public static function order(array $items, string $seed): array
    {
        usort($items, fn ($a, $b) => strcmp(hash('sha256', $seed.'|'.json_encode($a)), hash('sha256', $seed.'|'.json_encode($b))));

        return $items;
    }

    public static function version(array $bank, array $counts, string $seed): array
    {
        $selected = [];
        foreach ($counts as $topic => $levels) {
            foreach ($levels as $level => $count) {
                $pool = array_filter($bank, fn ($item) => $item['topic'] === $topic && $item['level'] === $level && $item['status'] === 'approved');
                if (count($pool) < $count) {
                    throw new DomainException("بنك الأسئلة غير كافٍ: $topic / $level");
                }
                foreach (array_slice(self::order($pool, "$seed|$topic|$level"), 0, $count) as $item) {
                    $item['options'] = self::order($item['options'], "$seed|".$item['id']);
                    $selected[] = $item;
                }
            }
        }

        return self::order($selected, "$seed|questions");
    }

    public static function overlap(array $a, array $b): array
    {
        $common = count(array_intersect($a, $b));
        $union = count(array_unique(array_merge($a, $b)));

        return ['common' => $common, 'jaccard' => $common / max(1, $union), 'shared' => $common / max(1, min(count($a), count($b)))];
    }
}
