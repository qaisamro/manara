<?php

namespace App\Services;

use DomainException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;

final class AiProviderManager
{
    public const PROVIDERS = ['groq', 'gemini', 'openrouter', 'ollama'];

    public function order(): array
    {
        $settings = DB::table('manara_settings')->pluck('value', 'key');
        $preferred = $settings['provider'] ?? config('manara.provider');
        if (! config('manara.force_demo') && (config('manara.provider') === 'openrouter' || $preferred === 'openrouter')) {
            return ['openrouter'];
        }
        if (config('manara.force_demo') || $preferred === 'demo') {
            return [];
        }
        $fallback = json_decode($settings['ai_order'] ?? json_encode(self::PROVIDERS), true);
        $fallback = is_array($fallback) ? array_values(array_intersect($fallback, self::PROVIDERS)) : [];
        if (! in_array($preferred, self::PROVIDERS, true)) {
            $preferred = config('manara.provider');
            $fallback = $fallback ?: self::PROVIDERS;
        }
        return array_values(array_unique(array_intersect([$preferred, ...$fallback], self::PROVIDERS)));
    }

    public function model(string $provider): ?string
    {
        if ($provider === 'openrouter') {
            return trim((string) config('manara.openrouter_model')) ?: null;
        }
        return DB::table('manara_settings')->where('key', 'model_'.$provider)->value('value')
            ?: config('manara.'.$provider.'_model');
    }

    public function catalog(string $provider): array
    {
        if ($provider === 'ollama') {
            try {
                $models = $this->client(8)->get($this->baseUrl().'/api/tags')->throw()->json('models') ?? [];
            } catch (\Illuminate\Http\Client\ConnectionException) {
                throw new DomainException('تعذّر الاتصال بـ Ollama على هذا الجهاز.');
            }

            return array_values(array_column($models, 'name'));
        }
        $key = $this->credential($provider);
        if ($provider !== 'openrouter' && ! $key) {
            throw new DomainException('احفظ المفتاح أولاً لقراءة كتالوج المزود.');
        }
        $client = $this->client(8);
        if ($provider === 'gemini') {
            $models = $client->withHeaders(['x-goog-api-key'=>$key])
                ->get('https://generativelanguage.googleapis.com/v1beta/models', ['pageSize'=>1000])->throw()->json('models') ?? [];
            $names = array_map(fn ($model) => substr($model['name'], 7), array_filter($models,
                fn ($model) => in_array('generateContent', $model['supportedGenerationMethods'] ?? [], true)));
        } elseif ($provider === 'groq') {
            $names = array_column($client->withToken($key)->get('https://api.groq.com/openai/v1/models')
                ->throw()->json('data') ?? [], 'id');
        } else {
            $models = $client->get('https://openrouter.ai/api/v1/models')->throw()->json('data') ?? [];
            $names = array_column(array_filter($models, fn ($model) =>
                (str_ends_with($model['id'] ?? '', ':free') || ($model['id'] ?? '') === 'openrouter/free')
                && isset($model['pricing']['prompt'], $model['pricing']['completion'])
                && (float) $model['pricing']['prompt'] === 0.0 && (float) $model['pricing']['completion'] === 0.0), 'id');
            sort($names);
            return $names;
        }
        return array_values(array_intersect(config('manara.'.$provider.'_free_models', []), $names));
    }

    public function cacheEpoch(): string
    {
        return DB::table('manara_settings')->where('key','ai_cache_epoch')->value('value')??'initial';
    }

    private function credential(string $provider): ?string
    {
        if ($provider === 'openrouter') {
            return trim((string) config('manara.openrouter_key')) ?: null;
        }
        $secret=DB::table('manara_settings')->where('key','key_'.$provider)->value('value');
        return $secret ? \Illuminate\Support\Facades\Crypt::decryptString($secret) : config('manara.'.$provider.'_key');
    }

    public function configured(string $provider): bool
    {
        $model = $this->model($provider);
        if (! $model) {
            return false;
        }
        return match ($provider) {
            'gemini' => (bool) $this->credential('gemini') && in_array($model, config('manara.gemini_free_models'), true),
            'groq' => (bool) $this->credential('groq') && in_array($model, config('manara.groq_free_models'), true),
            'openrouter' => $this->openRouterConfigurationError() === null,
            'ollama' => $this->localEnabled() && (bool) $model,
            default => false,
        };
    }

    public function baseUrl(): string
    {
        return rtrim((string) (DB::table('manara_settings')->where('key', 'ollama_url')->value('value')
            ?: config('manara.ollama_url', 'http://127.0.0.1:11434')), '/');
    }

    public function localEnabled(): bool
    {
        $saved = DB::table('manara_settings')->where('key', 'ollama_enabled')->value('value');

        return $saved === null ? (bool) config('manara.ollama_enabled', false) : $saved === '1';
    }

    public function freeAccountConfirmed(string $provider): bool
    {
        if (! in_array($provider, ['gemini', 'groq'], true)) {
            return true;
        }

        $saved = DB::table('manara_settings')->where('key', 'free_account_'.$provider)->value('value');

        return $saved === null ? (bool) config('manara.free_account_'.$provider) : $saved === '1';
    }

    public function call(string $provider, string $system, array $data, array $schema, int $tokens = 1800, bool $cloudConsent = false, int $context = 4096, ?callable $stream = null): array
    {
        if ($provider === 'ollama') {
            return $this->callLocal($system, $data, $schema, $tokens, $context, $stream);
        }
        if (! $cloudConsent) {
            throw new DomainException('يتطلب إرسال البيانات إلى مزوّد سحابي موافقة صريحة.');
        }
        if ($provider === 'openrouter' && ($reason = $this->openRouterConfigurationError())) {
            throw new DomainException($reason);
        }
        if (! in_array($provider, self::PROVIDERS, true) || ! $this->configured($provider)) {
            throw new DomainException('المزوّد غير مهيأ أو النموذج غير مسموح.');
        }
        if (! $this->freeAccountConfirmed($provider)) {
            // An API key does not indicate the billing tier of these two services.
            throw new DomainException('لم يؤكّد المشغّل أن حساب المزود مجاني.');
        }
        $limit = (int) (DB::table('manara_settings')->where('key','limit_'.$provider)->value('value') ?? config('manara.daily_limit'));
        $key = 'manara-ai:'.$provider.':'.now()->format('Y-m-d');
        $reserved = cache()->lock($key.':lock', 5)->block(2, function () use ($key, $limit) {
            $count = (int) cache()->get($key, 0);
            if ($count >= $limit) {
                return false;
            }
            cache()->put($key, $count + 1, now()->addDays(2));
            return true;
        });
        if (! $reserved) {
            throw new DomainException('بلغ المزود حد الاستخدام اليومي.');
        }

        $model = $this->model($provider);
        $input = json_encode($data, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
        $timeout = $provider === 'openrouter' ? max(1, min(120, (int) config('manara.openrouter_timeout'))) : 25;
        $client = $this->client($timeout);
        $started = hrtime(true);
        if ($stream) $client = $client->withOptions(['stream' => true, 'read_timeout' => 20]);
        if ($provider === 'openrouter') {
            [$raw, $usage] = $this->callOpenRouter($system, $input, $schema, $tokens, $timeout, $stream);
        } elseif ($provider === 'gemini') {
            $response = $client->withHeaders(['x-goog-api-key' => $this->credential('gemini')])
                ->post('https://generativelanguage.googleapis.com/v1beta/models/'.rawurlencode($model).($stream ? ':streamGenerateContent?alt=sse' : ':generateContent'), [
                    'systemInstruction' => ['parts' => [['text' => $system]]],
                    'contents' => [['parts' => [['text' => $input]]]],
                    'generationConfig' => ['responseMimeType'=>'application/json','responseJsonSchema'=>$schema,'maxOutputTokens'=>$tokens,
                        'thinkingConfig'=>str_starts_with($model, 'gemini-3.') ? ['thinkingLevel'=>'MINIMAL'] : ['thinkingBudget'=>0]],
                ])->throw();
            if (!$stream) {
                $raw = $response->json('candidates.0.content.parts.0.text');
                $usage = $response->json('usageMetadata.totalTokenCount');
            }
        } else {
            $response = $client->withToken($this->credential($provider))->post('https://api.groq.com/openai/v1/chat/completions', [
                'model' => $model, 'max_tokens' => $tokens,
                ...($stream ? ['stream' => true] : []),
                'messages' => [['role'=>'system','content'=>$system],['role'=>'user','content'=>$input]],
                'response_format' => ['type'=>'json_schema','json_schema'=>['name'=>'manara','schema'=>$schema,'strict'=>true]],
                'reasoning_effort'=>'low',
            ])->throw();
            if (!$stream) {
                $raw = $response->json('choices.0.message.content');
                $usage = $response->json('usage.total_tokens');
            }
        }
        if ($stream && $provider !== 'openrouter') [$raw, $usage] = ProviderStream::read($response, $provider, $stream);
        try {
            $parsed = json_decode((string) $raw, true, 32, JSON_THROW_ON_ERROR);
        } catch (\JsonException $error) {
            if ($provider === 'openrouter') throw new DomainException('openrouter_invalid_response');
            throw $error;
        }
        if (! is_array($parsed)) {
            throw new DomainException('استجابة JSON غير صالحة.');
        }
        return ['data'=>$parsed, 'model'=>$model, 'tokens'=>$usage===null ? null : (int) $usage,
            'milliseconds'=>(int) ((hrtime(true)-$started)/1e6), 'provider'=>$provider, 'timing'=>[]];
    }

    public function openRouterConfigurationError(): ?string
    {
        if (! $this->credential('openrouter')) return 'openrouter_missing_key';
        if (! $this->model('openrouter')) return 'openrouter_missing_model';
        $url = parse_url((string) config('manara.openrouter_base_url'));
        if (($url['scheme'] ?? null) !== 'https' || ($url['host'] ?? null) !== 'openrouter.ai'
            || rtrim($url['path'] ?? '', '/') !== '/api/v1' || array_intersect_key($url, array_flip(['user', 'pass', 'query', 'fragment', 'port']))) {
            return 'openrouter_invalid_url';
        }
        return null;
    }

    private function callOpenRouter(string $system, string $input, array $schema, int $tokens, int $timeout, ?callable $stream): array
    {
        $payload = [
            'model' => $this->model('openrouter'),
            'max_tokens' => max(1, min($tokens, (int) config('manara.openrouter_max_output_tokens'))),
            'stream' => $stream !== null,
            'messages' => [
                ['role' => 'system', 'content' => $system."\nReturn one JSON object only. Use this schema and preserve the listed field order: ".json_encode($schema, JSON_THROW_ON_ERROR)],
                ['role' => 'user', 'content' => $input],
            ],
        ];
        $format = config('manara.openrouter_structured_outputs') ? [
            'response_format' => ['type' => 'json_schema', 'json_schema' => ['name' => 'manara', 'schema' => $schema, 'strict' => true]],
            'provider' => ['require_parameters' => true],
        ] : [];
        $client = $this->client($timeout)->withToken($this->credential('openrouter'))->withOptions([
            'allow_redirects' => false, 'stream' => $stream !== null, 'read_timeout' => $timeout,
        ])->accept($stream ? 'text/event-stream' : 'application/json');
        $url = rtrim(config('manara.openrouter_base_url'), '/').'/chat/completions';
        try {
            $response = $client->post($url, $payload + $format);
            if ($format && in_array($response->status(), [400, 404, 422], true)) {
                $response->toPsrResponse()->getBody()->close();
                $response = $client->post($url, $payload);
            }
        } catch (\Illuminate\Http\Client\ConnectionException) {
            throw new DomainException('openrouter_connection');
        }
        if (! $response->successful()) {
            $response->toPsrResponse()->getBody()->close();
            throw new DomainException(match ($response->status()) {
                401, 403 => 'openrouter_auth',
                402 => 'openrouter_credits',
                429 => 'openrouter_rate_limit',
                404, 503 => 'openrouter_model_unavailable',
                400, 422 => 'openrouter_unsupported_request',
                408, 504 => 'openrouter_timeout',
                default => 'openrouter_unavailable',
            });
        }
        try {
            [$raw, $usage] = $stream ? ProviderStream::read($response, 'openrouter', $stream, $timeout)
                : [$response->json('choices.0.message.content'), $response->json('usage.total_tokens')];
        } catch (\JsonException) {
            throw new DomainException('openrouter_invalid_response');
        }
        if (! is_string($raw) || trim($raw) === '') {
            throw new DomainException('openrouter_empty_response');
        }
        $raw = trim($raw);
        if (preg_match('/^\x60{3}(?:json)?\s*(\{.*\})\s*\x60{3}$/is', $raw, $wrapped)) {
            $raw = $wrapped[1];
        }
        return [$raw, $usage];
    }

    private function callLocal(string $system, array $data, array $schema, int $tokens, int $context, ?callable $stream): array
    {
        $model = $this->model('ollama');
        if (! $this->configured('ollama')) {
            throw new DomainException('المزوّد المحلي غير مفعّل أو النموذج غير محدد.');
        }
        $started = hrtime(true);
        $client = Http::connectTimeout(3)->timeout($stream ? 90 : 45)->withoutRedirecting()->acceptJson();
        $payload = [
            'model' => $model,
            'messages' => [['role' => 'system', 'content' => $system],
                ['role' => 'user', 'content' => json_encode($data, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR)]],
            'format' => $schema,
            'stream' => (bool) $stream,
            'think' => false,
            'options' => ['num_predict' => $tokens, 'num_ctx' => $context, 'temperature' => 0.2],
        ];
        $response = $client->post($this->baseUrl().'/api/chat', $payload)->throw();
        $raw = $stream ? null : $response->json('message.content');
        $usage = $stream ? null : $response->json('eval_count');
        if ($stream) {
            [$raw, $usage] = ProviderStream::read($response, 'ollama', $stream);
        }
        $parsed = json_decode((string) $raw, true, 32, JSON_THROW_ON_ERROR);
        if (! is_array($parsed)) {
            throw new DomainException('استجابة JSON غير صالحة.');
        }

        return ['data' => $parsed, 'model' => $model,
            'tokens' => $usage === null ? null : (int) $usage,
            'milliseconds' => (int) ((hrtime(true) - $started) / 1e6),
            'provider' => 'ollama', 'timing' => []];
    }

    private function client(int $timeout)
    {
        return Http::connectTimeout(3)->timeout($timeout)->withoutRedirecting()->acceptJson();
    }

}
