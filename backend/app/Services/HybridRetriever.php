<?php

namespace App\Services;

use Throwable;

/**
 * Hybrid lexical + semantic retrieval with a local reranking stage.
 * Lexical search is always available; semantic scores are added when embeddings
 * (local Ollama or explicitly configured cloud) are enabled.
 */
final class HybridRetriever
{
    public function __construct(private EmbeddingManager $embeddings) {}

    public function retrieve(string $query, array $chunks, int $limit = 8, bool $cloudConsent = false): array
    {
        if (! $chunks || $limit < 1) {
            return [];
        }
        $expanded = Multilingual::expandQuery($query);
        $lexical = Learning::scores(trim($query.' '.$expanded), $chunks);
        $maxLexical = max(array_merge([0.0001], array_values($lexical)));
        $semantic = $this->semantic($query, $chunks, $lexical, $cloudConsent);
        $maxSemantic = $semantic ? max(array_merge([0.0001], array_values($semantic))) : 0.0;
        $evidence = Multilingual::evidenceTerms($query);
        $queryTokens = Learning::searchTokens($query);

        $ranked = [];
        foreach ($chunks as $index => $chunk) {
            $lexicalScore = max(0.0, (float) ($lexical[$index] ?? 0)) / $maxLexical;
            $semanticScore = $semantic ? max(0.0, (float) ($semantic[$index] ?? 0)) / $maxSemantic : 0.0;
            $score = $semantic ? 0.45 * $lexicalScore + 0.55 * $semanticScore : $lexicalScore;
            if ($score <= 0.0) {
                continue;
            }
            $score += $this->rerank($chunk, $evidence, $queryTokens);
            $ranked[] = ['chunk' => $chunk, 'score' => $score, 'index' => $index];
        }
        if (! $ranked) {
            return [];
        }
        usort($ranked, static fn (array $a, array $b) => $b['score'] <=> $a['score'] ?: $a['index'] <=> $b['index']);

        return array_map(static fn (array $row) => $row['chunk'] + ['score' => round($row['score'], 4)],
            $this->diversify($ranked, $limit));
    }

    private function semantic(string $query, array $chunks, array $lexical, bool $cloudConsent): array
    {
        if (! $this->embeddings->enabled() || ($this->embeddings->provider() !== 'ollama' && ! $cloudConsent)) {
            return [];
        }
        try {
            $queryVector = $this->embeddings->embed([$query], 'RETRIEVAL_QUERY')[0] ?? null;
            if (! $queryVector) {
                return [];
            }
            $ranked = $lexical;
            arsort($ranked, SORT_NUMERIC);
            $candidates = array_intersect_key($chunks, array_slice(array_filter($ranked), 0, 48, true));
            $stride = max(1, (int) ceil(count($chunks) / 48));
            foreach (array_values($chunks) as $position => $chunk) {
                if ($position % $stride === 0) {
                    $candidates['sample-'.$chunk['id']] = $chunk;
                }
            }
            $vectors = $this->embeddings->vectorsFor(array_values(array_column($candidates, null, 'id')));
            $scores = [];
            foreach ($chunks as $index => $chunk) {
                $vector = $vectors[(int) $chunk['id']] ?? null;
                if ($vector !== null) {
                    $scores[$index] = max(0.0, $this->embeddings->similarity($queryVector, $vector));
                }
            }

            return $scores;
        } catch (Throwable) {
            // Offline-first: an unreachable embedding service must not break lexical RAG.
            return [];
        }
    }

    /** Local reranker: concept coverage, typo tolerance, heading and file metadata. */
    private function rerank(array $chunk, array $evidence, array $queryTokens): float
    {
        $tokens = array_unique(Learning::searchTokens((string) $chunk['text']));
        $bonus = 0.0;
        if ($evidence) {
            $covered = 0;
            foreach ($evidence as $term) {
                if (in_array($term, $tokens, true)) {
                    $covered++;
                    continue;
                }
                if (preg_match('/^[a-z0-9]{4,}$/i', $term)) {
                    foreach ($tokens as $token) {
                        if (abs(strlen($token) - strlen($term)) <= 2 && levenshtein($term, $token) <= 2) {
                            $bonus += 0.02;
                            break;
                        }
                    }
                }
            }
            $bonus += 0.12 * $covered / count($evidence);
        }
        $section = array_unique(Learning::searchTokens((string) ($chunk['section'] ?? '')));
        if ($section && array_intersect($section, $queryTokens)) {
            $bonus += 0.06;
        }
        $metadata = Learning::searchTokens(implode(' ', array_filter([
            $chunk['title'] ?? null, $chunk['topic'] ?? null, $chunk['filename'] ?? null,
        ])));
        if ($metadata && array_intersect($metadata, $queryTokens)) {
            $bonus += 0.05;
        }

        return min(0.2, $bonus);
    }

    /** Prefer evidence from several files without discarding strong single-file matches. */
    private function diversify(array $ranked, int $limit): array
    {
        $cap = max(1, (int) ceil($limit / 2));
        $selected = [];
        $perFile = [];
        foreach ($ranked as $row) {
            $file = (string) ($row['chunk']['material_id'] ?? $row['chunk']['id'] ?? 'chunk');
            if (($perFile[$file] ?? 0) >= $cap) {
                continue;
            }
            $selected[] = $row;
            $perFile[$file] = ($perFile[$file] ?? 0) + 1;
            if (count($selected) === $limit) {
                return $selected;
            }
        }
        foreach ($ranked as $row) {
            if (in_array($row, $selected, true)) {
                continue;
            }
            $selected[] = $row;
            if (count($selected) === $limit) {
                break;
            }
        }

        return $selected;
    }
}
