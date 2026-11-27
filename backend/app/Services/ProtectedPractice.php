<?php

namespace App\Services;

use Illuminate\Support\Facades\DB;

final class ProtectedPractice
{
    public static function signature(string $text, int $course): array
    {
        $text = mb_strtolower($text);
        $text = preg_replace('/\p{M}/u', '', strtr($text, ['أ'=>'ا','إ'=>'ا','آ'=>'ا','ى'=>'ي','ة'=>'ه']));
        $text = preg_replace('/[^\p{L}\p{N}]+/u', ' ', $text);
        $words = preg_split('/\s+/u', trim($text), -1, PREG_SPLIT_NO_EMPTY);
        $ignored = explode(' ', 'a an the of in from on is are what how does do explain describe compare identify with and or for can which choose use show true false صح خطا اشرح وضح قارن عرف اختر اذكر ما ماذا كيف هل اي او في من الى علي على عن هو هي يكون التي الذي و ام');
        $concepts = ['reads'=>'read','reading'=>'read','retrieves'=>'read','retrieve'=>'read','fetch'=>'read','fetches'=>'read',
            'deletes'=>'delete','removes'=>'delete','remove'=>'delete','erase'=>'delete','updates'=>'update','modify'=>'update',
            'يقرأ'=>'قراءه','قراءه'=>'قراءه','يقرا'=>'قراءه','استرجاع'=>'قراءه','يسترجع'=>'قراءه','جلب'=>'قراءه',
            'يحذف'=>'حذف','ازاله'=>'حذف','يزيل'=>'حذف','يحدّث'=>'تحديث','يحدث'=>'تحديث','تعديل'=>'تحديث'];
        $tokens = [];
        foreach ($words as $word) {
            if (in_array($word, $ignored, true)) continue;
            $word = preg_replace('/^ال(?=.{3})/u', '', $word);
            $tokens[] = $concepts[$word] ?? preg_replace('/s$/', '', $word);
        }
        $tokens = array_values(array_unique(array_slice($tokens, 0, 16)));
        sort($tokens, SORT_STRING);
        $features = [];
        foreach ($tokens as $i => $left) {
            foreach (array_slice($tokens, $i + 1) as $right) {
                $features[] = substr(hash('sha256', "$course|$left|$right"), 0, 24);
            }
        }
        return ['digest' => hash('sha256', "$course|".trim($text)), 'pairs' => $features];
    }

    public function record(int $course, iterable $texts): void
    {
        $rows = $seen = [];
        foreach ($texts as $text) {
            if (!is_string($text) || trim($text) === '' || isset($seen[$text])) continue;
            $seen[$text] = true;
            $signature = self::signature($text, $course);
            $rows[$signature['digest']] = ['course_id' => $course, 'digest' => $signature['digest'],
                'features' => json_encode($signature['pairs'], JSON_THROW_ON_ERROR)];
        }
        $known = DB::table('protected_questions')->where('course_id', $course)->pluck('digest')->all();
        foreach (array_chunk(array_diff_key($rows, array_fill_keys($known, true)), 200) as $batch) {
            DB::table('protected_questions')->insertOrIgnore($batch);
        }
    }

    private function texts(int $course): iterable
    {
        yield from DB::table('questions')->join('chunks', 'chunks.id', '=', 'questions.chunk_id')
            ->join('materials', 'materials.id', '=', 'chunks.material_id')->where('materials.course_id', $course)
            ->pluck('questions.text');
        $reviews = DB::table('question_reviews')->join('questions', 'questions.id', '=', 'question_reviews.question_id')
            ->join('chunks', 'chunks.id', '=', 'questions.chunk_id')->join('materials', 'materials.id', '=', 'chunks.material_id')
            ->where('materials.course_id', $course)->pluck('question_reviews.changes');
        foreach ($reviews as $review) {
            $change = json_decode($review, true);
            foreach (['before', 'after'] as $side) {
                if (isset($change[$side]['text'])) yield $change[$side]['text'];
            }
        }
        $versions = DB::table('exam_versions')->join('exam_specs', 'exam_specs.id', '=', 'exam_versions.exam_spec_id')
            ->where('exam_specs.course_id', $course)->select(['exam_versions.id', 'questions'])->lazyById(100, 'exam_versions.id', 'id');
        foreach ($versions as $row) yield from array_column(json_decode($row->questions, true) ?? [], 'text');
    }

    public function registry(int $course): array
    {
        $this->record($course, $this->texts($course));
        return DB::table('protected_questions')->where('course_id', $course)->orderBy('digest')->get()
            ->map(fn ($row) => ['digest' => $row->digest, 'pairs' => json_decode($row->features, true)])->all();
    }

    public function offlineRegistry(int $course): array
    {
        return array_map(function ($entry) {
            $pairs = $entry['pairs'];
            $sketch = null;
            if (count($pairs) >= 3) {
                $counts = array_fill(0, 96, 0);
                foreach ($pairs as $hash) {
                    foreach (str_split($hash) as $index => $hex) {
                        for ($bit = 0; $bit < 4; $bit++) {
                            $counts[$index * 4 + $bit] += (hexdec($hex) >> $bit) & 1;
                        }
                    }
                }
                $half = count($pairs) / 2;
                $sketch = implode('', array_map(fn ($part) => dechex(array_sum(array_map(
                    fn ($digit, $bit) => $digit > $half ? 1 << $bit : 0, $part, [0,1,2,3]
                ))), array_chunk($counts, 4)));
            }
            return ['digest' => $entry['digest'], 'sketch' => $sketch];
        }, $this->registry($course));
    }

    public static function matches(array $signature, array $registry): bool
    {
        foreach ($registry as $entry) {
            if (hash_equals($entry['digest'], $signature['digest'])) return true;
            $shared = count(array_intersect($entry['pairs'], $signature['pairs']));
            $smaller = min(count($entry['pairs']), count($signature['pairs']));
            if ($shared >= 3 && $shared >= $smaller * .7) return true;
        }
        return false;
    }

    public static function requested(string $query): bool
    {
        return (bool) preg_match('/(?:اختبار|امتحان|اسئله تدريب|اسئلة تدريب|أسئلة تدريب|(?:ولّد|ولد|انشئ|أنشئ|اعطني|اعطيني|سوّي|سوي).{0,25}(?:اسئلة|أسئلة)|\bquiz\b|practice (?:exam|test|questions)|(?:generate|create|make|give).{0,35}(?:exam|test|questions))/iu', $query);
    }

    public function practice(int $course, string $query, array $chunks, array $registry, array $prior = []): array
    {
        $questions = [];
        $seen = [];
        $pool = [];
        $wanted = array_fill_keys($prior, true);
        $ordered = [...Learning::retrieve($query, $chunks), ...$chunks];
        foreach ($ordered as $chunk) {
            foreach (preg_split('/(?<=[.!؟])\s+|\R/u', $chunk['text']) as $line) {
                $line = trim($line);
                if (mb_strlen($line) < 32 || mb_strlen($line) > 235) continue;
                $digest = self::signature($line, $course);
                if (isset($seen[$digest['digest']]) || self::matches($digest, $registry)) continue;
                $seen[$digest['digest']] = true;
                if (!preg_match('/\b[A-Z][A-Z0-9_]{2,}\b|[\p{L}]{5,}/u', $line, $term, PREG_OFFSET_CAPTURE)) continue;
                [$value, $start] = $term[0];
                $text = substr_replace($line, '____', $start, strlen($value));
                if (self::matches(self::signature($text, $course), $registry)) continue;
                $id = $digest['digest'];
                if (count($pool) >= 200 && !isset($wanted[$id])) continue;
                unset($wanted[$id]);
                $pool[$id] = ['text' => $text, 'digest' => $id, 'title' => $chunk['title'], 'page' => $chunk['page']];
                if (!$prior && count($pool) === 5) break 2;
                if (count($pool) >= 200 && !$wanted) break 2;
            }
        }
        $pool = array_intersect_key($pool, array_fill_keys($prior, true)) + $pool;
        foreach ($pool as $id => $row) {
            $questions[] = $row;
            if (count($questions) === 5) break;
        }
        return $questions;
    }


}
