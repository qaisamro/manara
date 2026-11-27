<?php

namespace App\Http\Controllers;

use App\Services\AiProviderManager;
use DomainException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Throwable;

final class AiManagement
{
    public function __construct(private AiProviderManager $manager) {}

    public function settings(Request $request)
    {
        abort_unless($request->user()->role==='admin',403);
        if ($request->isMethod('patch')) {
            $keys = ['gemini','groq'];
            $input = $request->validate([
                'provider'=>['required',Rule::in(['demo',...AiProviderManager::PROVIDERS])],
                'order'=>'sometimes|array|max:4','order.*'=>['distinct',Rule::in(AiProviderManager::PROVIDERS)],
                'models'=>'sometimes|array:gemini,groq,ollama','models.*'=>'nullable|string|max:100|regex:/^[a-zA-Z0-9.:_\/-]+$/D',
                'keys'=>'sometimes|array:gemini,groq','keys.*'=>'nullable|string|max:300',
                'free_accounts'=>'sometimes|array:gemini,groq','free_accounts.*'=>'required|boolean',
                'limits'=>'sometimes|array:gemini,groq,openrouter,ollama','limits.*'=>'required|integer|min:1|max:200',
                'ollama_enabled'=>'sometimes|boolean',
                'ollama_url'=>'sometimes|url|max:200',
                'embeddings_provider'=>'sometimes|in:none,ollama,gemini',
                'embeddings_model'=>'sometimes|nullable|string|max:100|regex:/^[a-zA-Z0-9.:_\/-]+$/D',
            ]);
            DB::transaction(function () use ($input,$keys) {
                $this->save('provider',$input['provider']);
                if (isset($input['order'])) {
                    $this->save('ai_order',json_encode($input['order'],JSON_THROW_ON_ERROR));
                }
                foreach ($input['models']??[] as $provider=>$model) {
                    $this->save('model_'.$provider,$model ?: config('manara.'.$provider.'_model'));
                }
                foreach ($input['limits']??[] as $provider=>$limit) {
                    $this->save('limit_'.$provider,(string)$limit);
                }
                foreach ($keys as $provider) {
                    if (!empty($input['keys'][$provider])) {
                        $this->save('key_'.$provider,Crypt::encryptString($input['keys'][$provider]));
                        if (in_array($provider, ['gemini', 'groq'], true)) {
                            $this->save('free_account_'.$provider, '0');
                        }
                    }
                }
                foreach ($input['free_accounts'] ?? [] as $provider => $confirmed) {
                    $this->save('free_account_'.$provider, $confirmed ? '1' : '0');
                }
                if (array_key_exists('ollama_enabled', $input)) {
                    $this->save('ollama_enabled', $input['ollama_enabled'] ? '1' : '0');
                }
                if (isset($input['ollama_url'])) {
                    $this->save('ollama_url', $input['ollama_url']);
                }
                if (isset($input['embeddings_provider'])) {
                    $this->save('embeddings_provider', $input['embeddings_provider']);
                }
                if (array_key_exists('embeddings_model', $input)) {
                    $this->save('embeddings_model', $input['embeddings_model'] ?: config('manara.embedding_model'));
                }
            });
            return ['provider'=>$input['provider']];
        }
        $providers=[];
        foreach (AiProviderManager::PROVIDERS as $provider) {
            $model=$this->manager->model($provider);
            $providers[$provider]=['model'=>$model,'configured'=>$this->manager->configured($provider),
                'limit'=>(int)(DB::table('manara_settings')->where('key','limit_'.$provider)->value('value')??config('manara.daily_limit')),
                'today'=>(int) cache()->get('manara-ai:'.$provider.':'.now()->format('Y-m-d'),0),
                'free_account_confirmed'=>$this->manager->freeAccountConfirmed($provider)];
        }
        $metrics=DB::table('ai_requests')->selectRaw('provider,status,count(*) as requests,sum(tokens) as tokens,avg(milliseconds) as average_ms')->groupBy('provider','status')->get();
        $order = $this->manager->order();
        return ['provider'=>$order[0] ?? 'demo', 'providers'=>$providers,'order'=>$order,'metrics'=>$metrics,
            'provider_managed_by_environment'=>config('manara.provider') === 'openrouter' && ! config('manara.force_demo'),
            'embeddings'=>app(\App\Services\EmbeddingManager::class)->status(),
            'ollama_enabled'=>$this->manager->localEnabled(),
            'ollama_url'=>$this->manager->baseUrl(),
            'errors'=>DB::table('ai_requests')->where('status','error')->latest('id')->limit(20)->get(['provider','error','created_at'])];
    }

    public function catalog(Request $request)
    {
        abort_unless($request->user()->role === 'admin', 403);
        $data = $request->validate(['provider'=>['required',Rule::in(AiProviderManager::PROVIDERS)]]);
        try {
            return ['models'=>$this->manager->catalog($data['provider']), 'checked_at'=>now()->toIso8601String()];
        } catch (\Illuminate\Http\Client\RequestException $error) {
            $status = $error->response->status();
            return response()->json(['message'=>in_array($status, [400,401,403], true)
                ? 'رفض المزود المفتاح أو صلاحياته.' : 'تعذر قراءة قائمة النماذج من المزود.'], 422);
        } catch (DomainException $error) {
            return response()->json(['message'=>$error->getMessage()], 422);
        } catch (Throwable) {
            return response()->json(['message'=>'تعذر الاتصال بكتالوج المزود.'], 503);
        }
    }

    public function probe(Request $request)
    {
        abort_unless($request->user()->role==='admin',403);
        $data=$request->validate(['provider'=>['required',Rule::in(AiProviderManager::PROVIDERS)]]);
        try {
            $result=$this->manager->call($data['provider'],'Return a brief Arabic greeting in the JSON field greeting.',[],
                ['type'=>'object','additionalProperties'=>false,'required'=>['greeting'],'properties'=>['greeting'=>['type'=>'string']]],256,true);
            $greeting = $result['data']['greeting'] ?? null;
            if (! is_string($greeting) || trim($greeting) === '') {
                return response()->json(['message'=>'اتصل التطبيق بالمزود، لكن استجابة النموذج لم تطابق الصيغة المطلوبة.'],422);
            }
            return ['ok'=>true,'model'=>$result['model'],'milliseconds'=>$result['milliseconds'],'tokens'=>$result['tokens'],'reply'=>$greeting];
        } catch (\Illuminate\Http\Client\RequestException $error) {
            $response = $error->response;
            $invalidKey = in_array('API_KEY_INVALID', array_column((array) $response->json('error.details'), 'reason'), true);
            $message = match ($invalidKey ? 401 : $response->status()) {
                401, 403 => 'رفض المزود المفتاح أو صلاحية الوصول إلى النموذج.',
                402 => 'يتطلب الحساب أو النموذج رصيدًا لدى المزود. اختر نموذجًا مجانيًا.',
                429 => 'بلغ الحساب حد الطلبات لدى المزود. جرّب بعد تجدد الحصة.',
                400, 404 => 'تحقق من اسم النموذج ومن دعمه للاستجابات المنظمة.',
                default => 'تعذر الحصول على رد من المزود.',
            };
            return response()->json(['message'=>$message],422);
        } catch (\DomainException $error) {
            $message = $data['provider'] === 'openrouter'
                ? \App\Services\GroundedTutor::providerNotice($error->getMessage(), true)
                : $error->getMessage();
            return response()->json(['message'=>$message],422);
        } catch (Throwable $error) {
            return response()->json(['message'=>'تعذر اختبار المزود · '.class_basename($error)],422);
        }
    }

    public function probeEmbeddings(Request $request)
    {
        abort_unless($request->user()->role==='admin',403);
        try {
            return app(\App\Services\EmbeddingManager::class)->probe();
        } catch (DomainException $error) {
            return response()->json(['message'=>$error->getMessage()],422);
        } catch (Throwable) {
            return response()->json(['message'=>'تعذّر الاتصال بخدمة التضمينات.'],503);
        }
    }

    public function resetCache(Request $request)
    {
        abort_unless($request->user()->role==='admin',403);
        $this->save('ai_cache_epoch',bin2hex(random_bytes(12)));
        app(\App\Services\EmbeddingManager::class)->clear();
        return response()->noContent();
    }

    private function save(string $key,string $value): void
    {
        DB::table('manara_settings')->updateOrInsert(['key'=>$key],['value'=>$value]);
    }
}

