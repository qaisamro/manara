<?php

namespace App\Services;

final class SocraticTutor
{
    public static function hint(string $query, array $chunks, array $facts, int $step): array
    {
        $arabic = (bool) preg_match('/\p{Arabic}/u', $query);
        $terms = preg_replace('/(?<!\p{L})(?:help|please|solve|homework|explain|about|can|you|ساعدني|اشرح|شو|شنو|إيش|يعني|كيف|حل|الواجب)(?!\p{L})/iu', ' ', $query);
        $hits = Learning::retrieve($terms, $chunks);
        if (!$hits) {
            return ['reply' => $arabic ? 'لم أجد مصدرًا في المساق لهذا السؤال. اذكر اسم المفهوم أو جزءًا من المسألة.'
                : 'I couldn’t find a course source for this question. Name the concept or quote part of the problem.', 'sources' => []];
        }
        $concept = $hits[0]['topic'];
        $evidence = array_values(array_filter($facts, fn ($fact) => $fact['concept'] === $concept));
        $state = Mastery::summarize($evidence, time())['state'];
        $active = min($step, 3);
        $hints = self::prompts($concept, $state, $arabic);
        if (preg_match('/(?:الفرق|مقارن|\bcompare\b|\bdifference\b)/iu', $query)) {
            $hints[0] = $arabic ? 'ركّز على ما يميّز الحالتين. جرّب المقارنة باستخدام المدخلات أولًا، ثم توقّع أثر كل حالة على النتيجة.'
                : 'Focus on what distinguishes the two cases. Compare their inputs first, then predict how each case changes the result.';
        }
        return ['reply' => ($arabic ? "المفهوم الذي سنراجعه هو $concept. " : "The relevant course concept is $concept. ")
            .$hints[$active - 1], 'sources' => array_map(fn ($source) => array_diff_key($source, ['text' => true, 'topic' => true]), array_slice($hits, 0, 1)),
            'hint' => $active, 'concept' => $concept];
    }

    private static function prompts(string $concept, string $state, bool $arabic): array
    {
        if ($arabic) {
            return [
                match ($state) {
                    'support', 'revision' => 'ابدأ بخطوة صغيرة. حدّد معلومة واحدة معطاة في المسألة، ثم اكتب المطلوب بجملة قصيرة.',
                    'mastered' => "فكّر في شرطٍ يجعل تطبيق $concept مناسبًا هنا. ما الذي سيتغيّر لو لم يتحقق هذا الشرط؟",
                    default => 'فرّق بين المعطيات والمطلوب. أيّ معلومة من المعطيات تعتقد أنها ستحدد خطوتك الأولى؟',
                },
                "ارجع إلى الجزء المرتبط بـ«{$concept}» في المصدر المشار إليه. اختر قاعدة واحدة واشرح كيف تنطبق على أحد المعطيات.",
                'جرّب القاعدة على حالة أبسط من المسألة. اكتب النتيجة التي تتوقعها وسببها، ثم أرسل محاولتك لنراجعها.',
            ];
        }
        return [
            match ($state) {
                'support', 'revision' => 'Take one small step. Identify one fact you were given, then write what the problem asks in a short sentence.',
                'mastered' => "Name a condition that makes $concept applicable. What changes if that condition fails?",
                default => 'Separate the given facts from the goal. Which fact would guide your first step?',
            },
            "Find the section on $concept in the cited course material. Pick one rule and explain how it applies to one given fact.",
            'Try that rule on a simpler version of the problem. Write what you expect and why, then send your attempt for feedback.',
        ];
    }
}
