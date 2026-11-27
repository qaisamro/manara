<?php

return [
    'force_demo' => env('MANARA_FORCE_DEMO', false),
    'provider' => env('MANARA_AI_PROVIDER', 'openrouter'),
    'gemini_key' => env('GEMINI_API_KEY'),
    'gemini_model' => env('GEMINI_MODEL') ?: 'gemini-3.5-flash-lite',
    'gemini_free_models' => ['gemini-3.5-flash-lite','gemini-3.1-flash-lite','gemini-2.5-flash-lite'],
    'free_account_gemini' => env('GEMINI_FREE_ACCOUNT', false),
    'groq_key' => env('GROQ_API_KEY'),
    'groq_model' => env('GROQ_MODEL') ?: 'openai/gpt-oss-20b',
    'groq_free_models' => ['openai/gpt-oss-20b','openai/gpt-oss-120b'],
    'free_account_groq' => env('GROQ_FREE_ACCOUNT', false),
    'openrouter_key' => env('OPENROUTER_API_KEY'),
    'openrouter_model' => env('OPENROUTER_MODEL'),
    'openrouter_base_url' => env('OPENROUTER_BASE_URL') ?: 'https://openrouter.ai/api/v1',
    'openrouter_timeout' => (int) env('OPENROUTER_TIMEOUT', 45),
    'openrouter_max_output_tokens' => (int) env('OPENROUTER_MAX_OUTPUT_TOKENS', 1800),
    'openrouter_structured_outputs' => env('OPENROUTER_STRUCTURED_OUTPUTS', false),
    'daily_limit' => env('MANARA_AI_DAILY_LIMIT', 30),
    // Local generation/embeddings (Ollama). Nothing here is required for cloud-only use.
    'ollama_url' => env('OLLAMA_URL', 'http://127.0.0.1:11434'),
    'ollama_model' => env('OLLAMA_MODEL') ?: 'qwen3:1.7b',
    'ollama_enabled' => env('MANARA_OLLAMA_ENABLED', false),
    'embedding_provider' => env('MANARA_EMBEDDINGS_PROVIDER', 'none'),
    'embedding_model' => env('MANARA_EMBEDDINGS_MODEL') ?: 'bge-m3',
];



