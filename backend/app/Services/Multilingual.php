<?php

namespace App\Services;

/**
 * Shared language understanding for the tutor. It deliberately reuses
 * Learning::normalize()/searchTokens() so retrieval and extraction stay in sync.
 */
final class Multilingual
{
    /** Each group: canonical English/scientific terms first, then Arabic (fusha and dialect) aliases. */
    private const GROUPS = [
        ['photosynthesis', 'plants', 'light energy', 'chemical energy', 'convert',
            'التمثيل الضوئي', 'التمثيل الضوئى', 'النبتة', 'النبات', 'النباتات', 'ضو الشمس', 'ضوء الشمس',
            'الطاقة الكيميائية', 'طاقة', 'يحول', 'بيحول', 'بتحول', 'تحويل', 'الضوء'],
        ['software engineering', 'software',
            'هندسة البرمجيات', 'هندسة البرامج', 'تطوير البرمجيات', 'دورة حياة تطوير البرمجيات'],
        ['database', 'قواعد البيانات', 'قاعدة البيانات', 'قواعد بيانات'],
        ['select', 'read', 'retrieve', 'fetch', 'query', 'SELECT', 'استعلام', 'الاستعلام',
            'قراءة البيانات', 'يقرأ', 'تقرأ', 'جلب البيانات', 'استرجاع البيانات'],
        ['order by', 'sort results', 'sorting records', 'descending order', 'ترتيب الصفوف', 'ترتيب نتائج الاستعلام',
            'أرتب النتائج', 'أرتب البيانات', 'بترتب البيانات', 'النتائج مرتبة', 'من الأعلى علامة للأقل',
            'ترتيب تنازلي', 'ترتيب تصاعدي', 'فرز النتائج'],
        ['primary key', 'المفتاح الأساسي', 'مفتاح أساسي'],
        ['foreign key', 'المفتاح الخارجي', 'مفتاح خارجي'],
        ['sql', 'لغة الاستعلام', 'SQL'],
        ['table', 'tables', 'جدول', 'الجدول', 'الجداول'],
        ['transaction', 'commit', 'rollback', 'معاملة', 'المعاملات', 'الذرية'],
        ['api', 'واجهة برمجة التطبيقات', 'واجهة برمجة'],
        ['machine learning', 'تعلم الآلة', 'التعلم الآلي'],
        ['algorithm', 'خوارزمية', 'الخوارزمية', 'الخوارزميات'],
        ['function', 'دالة', 'الدالة', 'الدوال'],
        ['variable', 'متغير', 'المتغير', 'المتغيرات'],
        ['loop', 'حلقة', 'الحلقات', 'التكرار'],
        ['array', 'مصفوفة', 'المصفوفات'],
        ['compiler', 'مترجم', 'المترجم'],
        ['operating system', 'نظام التشغيل'],
        ['network', 'شبكة', 'الشبكات'],
        ['security', 'الأمان', 'الأمن'],
        ['requirements', 'المتطلبات', 'متطلبات البرمجيات'],
        ['design pattern', 'نمط التصميم', 'أنماط التصميم'],
    ];

    private const QUESTION_WORDS = [
        'كيف', 'هل', 'شو', 'شنو', 'وش', 'واش', 'ايش', 'إيش', 'إيه', 'ايه', 'ليش', 'لماذا', 'متى', 'اين', 'أين',
        'بالعربيه', 'بالعربية', 'العربيه', 'العربية', 'بالانجليزيه', 'بالإنجليزيه', 'بالانجليزي', 'بالإنجليزي',
        'بدي', 'بدّي', 'ابي', 'أبي', 'عايز', 'عاوز', 'ازاي', 'إزاي', 'معنى', 'يعني', 'المقصود', 'ممكن',
        'اشرح', 'أشرح', 'شرح', 'وضح', 'فسر', 'لخص', 'قارن', 'اعطيني', 'اعطي', 'عطني', 'باختصار', 'بالتفصيل',
        'اعرف', 'أعرف', 'عرف', 'افهم', 'أفهم', 'فهمت', 'أود', 'اود', 'ابغى', 'أبغى', 'معني',
        'what', 'how', 'why', 'when', 'where', 'who', 'which', 'explain', 'describe', 'tell', 'me', 'about',
        'please', 'does', 'do', 'is', 'are', 'was', 'were', 'the', 'a', 'an', 'in', 'of', 'to', 'for', 'from',
        'with', 'can', 'could', 'would', 'should', 'give', 'briefly', 'detail', 'step', 'steps', 'example',
        'summarize', 'compare', 'difference', 'between',
    ];

    private const DIALECT_MARKERS = [
        'شو', 'شنو', 'وش', 'واش', 'إيش', 'ايش', 'هاي', 'هيك', 'هون', 'ليش', 'بدي', 'بدّي', 'أبغى', 'ابي',
        'أبي', 'بتحب', 'بيحول', 'بتحول', 'بيشتغل', 'بتشتغل', 'بيعمل', 'بتعمل', 'عايز', 'عاوز', 'ازاي',
        'إزاي', 'كمان', 'يعني', 'أحكي', 'احكي', 'شنية', 'أمبو', 'ايمبو',
    ];

    public static function language(string $query): string
    {
        if (preg_match('/(?:بالإنجليزية|بالانجليزية|بالإنجليزي|بالانجليزي|\b(?:answer|reply|explain|respond)\s+in\s+English\b)/iu', $query)) return 'en';
        if (preg_match('/(?:بالعربية|بالعربي|\b(?:answer|reply|explain|respond)\s+in\s+Arabic\b)/iu', $query)) return 'ar';
        return match (true) {
            (bool) preg_match('/[\p{Arabic}؟]/u', $query) => 'ar',
            (bool) preg_match('/\p{Hebrew}/u', $query) => 'he',
            (bool) preg_match('/\p{Cyrillic}/u', $query) => 'ru',
            (bool) preg_match('/\p{Devanagari}/u', $query) => 'hi',
            (bool) preg_match('/[\p{Hiragana}\p{Katakana}]/u', $query) => 'ja',
            (bool) preg_match('/\p{Han}/u', $query) => 'zh',
            (bool) preg_match('/\p{Hangul}/u', $query) => 'ko',
            (bool) preg_match('/\b(?:bonjour|salut|quelle|pourquoi|comment|est-ce|merci|thé|où)\b/iu', $query) => 'fr',
            (bool) preg_match('/\b(?:hola|qué|como|por qué|gracias|dónde)\b/iu', $query) => 'es',
            (bool) preg_match('/\b(?:merhaba|nasıl|neden|teşekkür)\b/iu', $query) => 'tr',
            (bool) preg_match('/\b(?:hallo|was|warum|wie|danke)\b/iu', $query) => 'de',
            default => 'en',
        };
    }

    public static function dialect(string $query): bool
    {
        $normalized = self::fold($query);
        foreach (self::DIALECT_MARKERS as $marker) {
            if (str_contains($normalized, self::fold($marker))) {
                return true;
            }
        }

        return false;
    }

    public static function detail(string $query): string
    {
        return match (true) {
            (bool) preg_match('/(?:باختصار|اختصر|بشكل\s+مختصر|مختصرا|مختصرًا|بسرعة|دون\s+تفصيل|in brief|briefly|short answer|keep it short|tl;?dr)/iu', $query) => 'brief',
            (bool) preg_match('/(?:خطوة\s+بخطوة|خطوات|بالترتيب|step\s+by\s+step|walk me through|numbered steps)/iu', $query) => 'steps',
            (bool) preg_match('/(?:مثال|أمثلة|امثلة|اعطيني\s+مثال|عطني\s+مثال|give\s+me\s+(?:an\s+)?example|for example)/iu', $query) => 'example',
            (bool) preg_match('/(?:قارن|مقارنة|الفرق\s+بين|compare|versus|\bvs\.?\b|difference between)/iu', $query) => 'compare',
            (bool) preg_match('/(?:كأني\s+مبتدئ|كمبتدئ|مبتدئ|بسيط|مبسط|ابطئ|like i.m new|for beginners|in simple terms|simplify)/iu', $query) => 'beginner',
            (bool) preg_match('/(?:لخص|ملخص|خلاصة|أهم\s+النقاط|summarize|summary|key points|main points)/iu', $query) => 'summary',
            (bool) preg_match('/(?:بالتفصيل|تفصيل|شرح\s+مفصل|اشرح\s+بالتفصيل|in detail|elaborate|comprehensive|thorough)/iu', $query) => 'detailed',
            default => 'normal',
        };
    }

    public static function instruction(string $detail, string $language = 'ar'): string
    {
        $arabic = $language === 'ar';
        return match ($detail) {
            'brief' => $arabic ? 'أجب باختصار شديد: جملة أو جملتان أو نقاط قليلة، دون مقدمة طويلة.'
                : 'Answer very briefly: one or two sentences or a few bullets, with no long introduction.',
            'detailed' => $arabic ? 'قدّم شرحًا شاملًا ومنظمًا بعناوين ونقاط وأمثلة مدعومة بالمادة. لا تختصر الإجابة.'
                : 'Give a thorough, structured explanation with headings, bullets and supported examples. Do not shorten the answer.',
            'steps' => $arabic ? 'اشرح خطوة بخطوة بترقيم واضح، وبيّن ما يحدث في كل خطوة.'
                : 'Explain step by step with clear numbering and what happens at each step.',
            'example' => $arabic ? 'قدّم مثالًا واضحًا أو أكثر من المادة، مع ربط كل مثال بالمفهوم.'
                : 'Give one or more clear examples from the material and connect each to the concept.',
            'beginner' => $arabic ? 'بسّط المفهوم بلغة سهلة كأن الطالب مبتدئ، وعرّف المصطلحات قبل استخدامها.'
                : 'Simplify the concept for a beginner, defining terms before using them.',
            'compare' => $arabic ? 'قارن بين العناصر المطلوبة في جدول أو نقاط، ووضّح أوجه الشبه والاختلاف.'
                : 'Compare the requested items in a table or bullets, showing similarities and differences.',
            'summary' => $arabic ? 'لخّص أهم النقاط المستندة إلى المادة في قائمة قصيرة، دون إضافات خارجية.'
                : 'Summarize the key points supported by the material in a short list, without outside additions.',
            default => '',
        };
    }

    /** Groups whose aliases appear in the question. */
    public static function groupsFor(string $query): array
    {
        $folded = self::fold($query);
        $matched = [];
        foreach (self::GROUPS as $group) {
            $hits = 0;
            $distinct = false;
            foreach ($group as $alias) {
                $key = self::fold($alias);
                if ($key === '' || ! str_contains($folded, $key)) {
                    continue;
                }
                $hits++;
                $distinct = $distinct || mb_strlen($key) >= 6;
            }
            if ($distinct || $hits >= 2) {
                $matched[] = $group;
            }
        }

        return $matched;
    }

    /** Canonical English/scientific terms for lexical and citation verification. */
    public static function canonicalTerms(array $groups): array
    {
        $terms = [];
        foreach ($groups as $group) {
            foreach ($group as $alias) {
                if (! preg_match('/^[\x20-\x7E]+$/', $alias)) {
                    continue;
                }
                foreach (Learning::searchTokens($alias) as $term) {
                    $terms[strtolower($term)] = true;
                }
            }
        }

        return array_keys($terms);
    }

    /**
     * Terms that must be supported by a quoted passage: canonical concepts plus
     * content words that are not part of any recognised concept group.
     */
    public static function evidenceTerms(string $query): array
    {
        $groups = self::groupsFor($query);
        $covered = [];
        foreach ($groups as $group) {
            foreach ($group as $alias) {
                foreach (Learning::searchTokens($alias) as $token) {
                    $covered[$token] = true;
                }
            }
        }
        $unmatched = array_values(array_filter(Learning::searchTokens($query), function (string $token) use ($covered) {
            if (isset($covered[$token]) || in_array($token, self::QUESTION_WORDS, true)) {
                return false;
            }
            // Arabic clitics (لـ، بـ، كـ، فـ) attach to content words in questions.
            $bare = preg_replace('/^[لبكف]/u', '', $token) ?? $token;

            return ! isset($covered[$bare]) && ! in_array($bare, self::QUESTION_WORDS, true);
        }));
        $terms = array_merge(self::canonicalTerms($groups), $unmatched);

        return array_values(array_unique(array_filter($terms, fn ($term) => mb_strlen($term) > 1)));
    }

    /** Extra search terms appended to the query for lexical/hybrid retrieval. */
    public static function expandQuery(string $query): string
    {
        $terms = array_filter(self::canonicalTerms(self::groupsFor($query)),
            fn (string $term) => mb_strlen($term) >= 3 || in_array($term, ['sql', 'api', 'ml', 'os'], true));

        return implode(' ', $terms);
    }

    private static function fold(string $text): string
    {
        $text = mb_strtolower(Learning::normalize($text));

        return trim(preg_replace('/[^\p{L}\p{N}_]+/u', ' ', $text) ?? $text);
    }
}
