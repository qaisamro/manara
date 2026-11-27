<?php

namespace App\Services;

use DomainException;

final class ExamDistribution
{
    public const KINDS = ['open' => 'إنشائي', 'true_false' => 'صح وخطأ', 'mcq' => 'اختيار من متعدد'];
    public const LEVELS = ['فهم', 'تطبيق', 'تحليل'];

    public static function groups(iterable $bank): array
    {
        $groups = array_fill_keys(array_keys(self::KINDS), array_fill_keys(self::LEVELS, []));
        $seen = [];
        foreach ($bank as $row) {
            $question = (array) $row;
            if (! isset($groups[$question['kind']][$question['level']]) || $question['status'] !== 'approved') {
                continue;
            }
            $key = QuestionContent::key($question['text']);
            if ($key === '' || isset($seen[$key])) {
                continue;
            }
            $seen[$key] = true;
            $groups[$question['kind']][$question['level']][] = $question;
        }

        return $groups;
    }

    public static function availability(array $groups): array
    {
        return array_map(fn ($levels) => array_sum(array_map('count', $levels)), $groups);
    }

    public static function plan(array $groups, array $requested): array
    {
        $available = self::availability($groups);
        $plan = [];
        foreach (self::KINDS as $kind => $label) {
            $count = (int) ($requested[$kind] ?? 0);
            if ($count > $available[$kind]) {
                throw new DomainException("لا يكفي بنك الأسئلة لنوع $label. المطلوب: {$count}، المتاح: {$available[$kind]}.");
            }
            $limits = array_map('count', $groups[$kind]);
            $levels = array_fill_keys(array_keys($limits), 0);
            for ($i = 0; $i < $count; $i++) {
                $chosen = null;
                $priority = -1;
                foreach ($limits as $level => $capacity) {
                    $weight = $capacity / ($levels[$level] + 1);
                    if ($levels[$level] < $capacity && $weight > $priority) {
                        $chosen = $level;
                        $priority = $weight;
                    }
                }
                $levels[$chosen]++;
            }
            $plan[$kind] = $levels;
        }

        return $plan;
    }

    public static function prepare(array $groups, array $data): array
    {
        $counts = $data['kind_counts'];
        $wanted = array_fill_keys($data['question_ids'] ?? [], true);
        $required = [];
        $pools = array_fill_keys(array_keys(self::KINDS), []);
        foreach ($groups as $kind => $levels) {
            foreach ($levels as $level => $questions) {
                if (isset($data['difficulty']) && $data['difficulty'] !== $level) {
                    continue;
                }
                foreach ($questions as $question) {
                    $question['points'] = (int) ($question['points'] ?? $data['points']);
                    $id = $question['id'];
                    if (isset($wanted[$id])) {
                        $required[] = $question;
                        $counts[$kind] = ($counts[$kind] ?? 0) - 1;
                        unset($wanted[$id]);
                    } else {
                        $key = $level.'|'.$question['points'];
                        $pools[$kind][$key][] = $question;
                    }
                }
            }
            ksort($pools[$kind]);
        }
        if ($wanted || min($counts) < 0) {
            throw new DomainException('بعض الأسئلة المحددة غير معتمدة، مكررة، أو لا تطابق العدد والصعوبة.');
        }
        $plan = self::plan($pools, $counts);
        $difficulty = [];
        foreach ($plan as $kind => $buckets) {
            if (isset($data['kind_counts'][$kind])) {
                $difficulty[$kind] = array_fill_keys(self::LEVELS, 0);
                foreach ($buckets as $key => $count) {
                    $difficulty[$kind][explode('|', $key)[0]] += $count;
                }
            }
        }
        foreach ($required as $question) {
            $difficulty[$question['kind']][$question['level']]++;
        }
        return [$pools, $plan, $required, $difficulty];
    }

    public static function versions(array $groups, array $plan, iterable $students, string $seed, array $required = []): iterable
    {
        $sets = $orders = $previous = [];
        foreach ($students as $student) {
            $bestScore = null;
            for ($attempt = 0; $attempt < 24; $attempt++) {
                $selectionSeed = "$seed|$student|$attempt";
                $version = self::candidate($groups, $plan, $selectionSeed, $required);
                $order = implode(',', array_column($version, 'id'));
                $ids = array_values(array_diff(array_column($version, 'id'), array_column($required, 'id')));
                sort($ids);
                $set = implode(',', $ids);
                $overlaps = array_map(fn ($old) => count(array_intersect($ids, $old)), $previous);
                $score = [isset($sets[$set]), isset($orders[$order]), max([0, ...$overlaps]), array_sum($overlaps)];
                if ($bestScore === null || $score < $bestScore) {
                    $best = [$selectionSeed, $version, $ids, $set, $order];
                    $bestScore = $score;
                }
                if ($score === [false, false, 0, 0]) {
                    break;
                }
            }
            [$selectionSeed, $version, $ids, $set, $order] = $best;
            $sets[$set] = $orders[$order] = true;
            $previous[] = $ids;

            yield $student => [$selectionSeed, $version];
        }
    }

    private static function candidate(array $groups, array $plan, string $seed, array $required): array
    {
        $selected = [];
        foreach ($plan as $kind => $levels) {
            foreach ($levels as $level => $count) {
                if (! $count) {
                    continue;
                }
                $pool = $groups[$kind][$level];
                $rank = array_map(fn ($item) => hash('sha256', "$seed|".$item['id']), $pool);
                asort($rank, SORT_STRING);
                foreach (array_slice(array_keys($rank), 0, $count) as $index) {
                    $item = $pool[$index];
                    $selected[] = $item;
                }
            }
        }

        return Learning::order(array_map(function ($item) use ($seed) {
            $item['options'] = Learning::order($item['options'], "$seed|".$item['id']);
            return $item;
        }, [...$selected, ...$required]), "$seed|questions");
    }
}
