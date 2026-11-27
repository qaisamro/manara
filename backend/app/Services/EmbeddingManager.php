<?php

namespace App\Services;

use DomainException;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Throwable;

/**
 * Multilingual embeddings with a local-first design.
 * Vectors are cached in chunk_embeddings so course material is embedded once per model.
 */
final class EmbeddingManager
{
    private const MAX_BATCH = 24;

    public function provider(): string
    {
        $value = DB::table('manara_settings')->where('key', 'embeddings_provider')->value('value')
            ?: config('manara.embedding_provider', 'none');

        return in_array($value, ['none', 'ollama', 'gemini'], true) ? $value : 'none';
    }

    public function model(): ?string
    {
        return DB::table('manara_settings')->where('key', 'embeddings_model')->value('value')
            ?: config('manara.embedding_model');
    }

    public function url(): string
    {
        return rtrim((string) (DB::table('manara_settings')->where('key', 'ollama_url')->value('value')
            ?: config('manara.ollama_url', 'http://127.0.0.1:11434')), '/');
    }

    public function enabled(): bool
    {
        return $this->provider() !== 'none' && (bool) $this->model();
    }

    public function status(): array
    {
        return ['provider' => $this->provider(), 'model' => $this->model(),
            'enabled' => $this->enabled(), 'url' => $this->provider() === 'ollama' ? $this->url() : null,
            'cached' => (int) DB::table('chunk_embeddings')->count()];
    }

    /** @return array<int,array<int,float>> vectors keyed like the input array */
    public function embed(array $texts, string $task = 'RETRIEVAL_DOCUMENT'): array
    {
        $texts = array_values(array_filter($texts, fn ($text) => is_string($text) && trim($text) !== ''));
        if (! $texts) {
            return [];
        }
        if (! $this->enabled()) {
            throw new DomainException('embeddings_not_configured');
        }

        $vectors = [];
        foreach (array_chunk($texts, self::MAX_BATCH) as $batch) {
            $raw = $this->provider() === 'ollama' ? $this->ollama($batch) : $this->gemini($batch, $task);
            if (count($raw) !== count($batch)) {
                throw new DomainException('embeddings_invalid_response');
            }
            foreach ($raw as $index => $vector) {
                $normalised = $this->unit($vector);
                if ($normalised === null) {
                    throw new DomainException('embeddings_invalid_vector');
                }
                $vectors[] = $normalised;
            }
        }

        return $vectors;
    }

    /** @return array<int,array<int,float>> keyed by chunk id */
    public function vectorsFor(array $chunks, int $limit = 400): array
    {
        if (! $this->enabled() || ! $chunks) {
            return [];
        }
        $chunks = array_slice($chunks, 0, $limit);
        $model = (string) $this->model();
        $hashes = [];
        foreach ($chunks as $chunk) {
            $hashes[(int) $chunk['id']] = hash('sha256', $model.'|'.$chunk['text']);
        }
        $cached = DB::table('chunk_embeddings')->where('model', $model)
            ->whereIn('chunk_id', array_keys($hashes))
            ->get(['chunk_id', 'text_hash', 'vector'])->keyBy('chunk_id');
        $missing = [];
        foreach ($chunks as $chunk) {
            $id = (int) $chunk['id'];
            $row = $cached->get($id);
            if (! $row || $row->text_hash !== $hashes[$id]) {
                $missing[$id] = $chunk['text'];
            }
        }
        if ($missing) {
            $vectors = $this->embed(array_values($missing));
            $ids = array_keys($missing);
            foreach ($vectors as $index => $vector) {
                $id = $ids[$index];
                DB::table('chunk_embeddings')->updateOrInsert(['chunk_id' => $id, 'model' => $model], [
                    'text_hash' => $hashes[$id],
                    'vector' => json_encode($vector, JSON_THROW_ON_ERROR),
                    'updated_at' => now(),
                ]);
            }
        }
        $fresh = DB::table('chunk_embeddings')->where('model', $model)
            ->whereIn('chunk_id', array_keys($hashes))
            ->get(['chunk_id', 'text_hash', 'vector'])->keyBy('chunk_id');
        $result = [];
        foreach ($hashes as $id => $hash) {
            $row = $fresh->get($id);
            if ($row && $row->text_hash === $hash) {
                $vector = json_decode((string) $row->vector, true);
                if (is_array($vector)) {
                    $result[$id] = $vector;
                }
            }
        }

        return $result;
    }

    public function similarity(array $first, array $second): float
    {
        $a = $this->unit($first);
        $b = $this->unit($second);
        if ($a === null || $b === null || count($a) !== count($b)) {
            return 0.0;
        }
        $dot = 0.0;
        foreach ($a as $index => $value) {
            $dot += $value * $b[$index];
        }

        return max(-1.0, min(1.0, $dot));
    }

    public function clear(): void
    {
        DB::table('chunk_embeddings')->truncate();
    }

    public function probe(string $task = 'RETRIEVAL_QUERY'): array
    {
        $vector = $this->embed(['MANARA multilingual embedding check'], $task)[0] ?? null;

        return ['provider' => $this->provider(), 'model' => $this->model(),
            'dimensions' => $vector === null ? 0 : count($vector)];
    }

    private function ollama(array $texts): array
    {
        try {
            $response = Http::connectTimeout(2)->timeout(45)->withoutRedirecting()->acceptJson()
                ->post($this->url().'/api/embed', ['model' => $this->model(), 'input' => $texts]);
        } catch (ConnectionException $error) {
            throw new DomainException('ollama_unavailable');
        }
        if ($response->successful()) {
            $embeddings = $response->json('embeddings');

            return is_array($embeddings) ? array_values($embeddings) : [];
        }
        // Older Ollama releases only expose /api/embeddings for a single input.
        $vectors = [];
        foreach ($texts as $text) {
            $single = Http::connectTimeout(2)->timeout(30)->withoutRedirecting()->acceptJson()
                ->post($this->url().'/api/embeddings', ['model' => $this->model(), 'prompt' => $text]);
            $vector = $single->successful() ? $single->json('embedding') : null;
            if (! is_array($vector)) {
                throw new DomainException('ollama_embedding_failed');
            }
            $vectors[] = $vector;
        }

        return $vectors;
    }

    private function gemini(array $texts, string $task): array
    {
        $key = DB::table('manara_settings')->where('key', 'key_gemini')->value('value');
        $key = $key ? \Illuminate\Support\Facades\Crypt::decryptString($key) : config('manara.gemini_key');
        if (! $key) {
            throw new DomainException('gemini_key_missing');
        }
        $model = $this->model();
        $vectors = [];
        foreach ($texts as $text) {
            $response = Http::connectTimeout(3)->timeout(30)->withoutRedirecting()->acceptJson()
                ->withHeaders(['x-goog-api-key' => $key])
                ->post('https://generativelanguage.googleapis.com/v1beta/models/'.rawurlencode((string) $model).':embedContent', [
                    'model' => 'models/'.$model,
                    'content' => ['parts' => [['text' => $text]]],
                    'taskType' => $task,
                ]);
            $vector = $response->successful() ? $response->json('embedding.values') : null;
            if (! is_array($vector)) {
                throw new DomainException('gemini_embedding_failed');
            }
            $vectors[] = $vector;
        }

        return $vectors;
    }

    private function unit(mixed $vector): ?array
    {
        if (! is_array($vector) || ! $vector) {
            return null;
        }
        $values = [];
        $sum = 0.0;
        foreach ($vector as $value) {
            if (! is_numeric($value)) {
                return null;
            }
            $number = (float) $value;
            $values[] = $number;
            $sum += $number * $number;
        }
        if ($sum <= 0.0) {
            return null;
        }
        $length = sqrt($sum);
        foreach ($values as $index => $value) {
            $values[$index] = $value / $length;
        }

        return $values;
    }
}
