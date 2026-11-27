<?php

namespace App\Services;

use DomainException;
use Illuminate\Http\Client\Response;

final class ProviderStream
{
    public static function read(Response $response, string $provider, callable $delta, int $timeout = 45): array
    {
        $body = $response->toPsrResponse()->getBody();
        $pending = $raw = '';
        $usage = null;
        $complete = false;
        $deadline = microtime(true) + $timeout;
        try {
            while (!$body->eof()) {
                if (microtime(true) >= $deadline) throw new DomainException('provider_stream_timeout');
                try {
                    $chunk = $body->read(2048);
                } catch (\RuntimeException) {
                    throw new DomainException('provider_stream_timeout');
                }
                if ($chunk === false || ($chunk === '' && !$body->eof())) throw new DomainException('provider_stream_timeout');
                $delta($raw);
                $pending .= $chunk;
                if (strlen($pending) > 1048576) throw new DomainException('provider_stream_line_too_large');
                while (($newline = strpos($pending, "\n")) !== false) {
                    self::line(substr($pending, 0, $newline), $provider, $raw, $usage, $complete, $delta);
                    $pending = substr($pending, $newline + 1);
                }
            }
            if ($pending !== '') self::line($pending, $provider, $raw, $usage, $complete, $delta);
        } finally {
            $body->close();
        }
        if (!$complete) throw new DomainException('provider_stream_incomplete');
        return [$raw, $usage];
    }

    private static function line(string $line, string $provider, string &$raw, ?int &$usage, bool &$complete, callable $delta): void
    {
        $line = trim($line);
        if (!$line) return;
        if (!str_starts_with($line, 'data:')) return;
        $line = trim(substr($line, 5));
        if ($line === '[DONE]') { $complete = true; return; }
        $packet = json_decode($line, true, 32, JSON_THROW_ON_ERROR);
        if (! is_array($packet) || isset($packet['error']) || ($packet['choices'][0]['finish_reason'] ?? null) === 'error') {
            throw new DomainException('provider_stream_error');
        }
        $text = match ($provider) {
            'gemini' => implode('', array_column($packet['candidates'][0]['content']['parts'] ?? [], 'text')),
            'ollama' => $packet['message']['content'] ?? '',
            default => $packet['choices'][0]['delta']['content'] ?? '',
        };
        $usage = $packet['usageMetadata']['totalTokenCount'] ?? $packet['usage']['total_tokens']
            ?? ($provider === 'ollama' ? ($packet['eval_count'] ?? null) : null) ?? $usage;
        $complete = $complete || match ($provider) {
            'gemini' => ($packet['candidates'][0]['finishReason'] ?? null) === 'STOP',
            'ollama' => (bool) ($packet['done'] ?? false),
            default => ($packet['choices'][0]['finish_reason'] ?? null) === 'stop',
        };
        if (!is_string($text)) throw new DomainException('invalid_provider_delta');
        if ($text !== '') {
            $raw .= $text;
            if (strlen($raw) > 32000) throw new DomainException('provider_stream_too_large');
            $delta($raw);
        } else {
            $delta($raw);
        }
    }
}
