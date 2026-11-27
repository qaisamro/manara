import { useEffect, useState } from "react";
import { api } from "./data";

const names = ["groq", "gemini", "openrouter", "ollama"] as const;
const labels = { gemini: "Gemini", groq: "Groq", openrouter: "OpenRouter", ollama: "Ollama (محلي)" };
const emojis = { gemini: "✨", groq: "⚡", openrouter: "🌐", ollama: "🏠" };
type Provider = typeof names[number];
type Row = { model: string | null; configured: boolean; available: boolean | null; limit: number; today: number; free_account_confirmed: boolean };
type Embeddings = { provider: "none" | "ollama" | "gemini"; model: string | null; enabled: boolean; url: string | null; cached: number };
type SettingsData = {
  provider: Provider | "demo"; providers: Record<Provider,Row>; order: Provider[];
  provider_managed_by_environment?: boolean;
  embeddings: Embeddings; ollama_enabled: boolean; ollama_url: string;
  metrics: { provider:string; status:string; requests:number; tokens:number | null; average_ms:number | null }[];
  errors: {provider:string; error:string; created_at:string}[];
};
type Probe = { model:string; milliseconds:number; tokens:number | null; reply:string };
type EmbeddingProbe = { provider:string; model:string | null; dimensions:number };

export function AiSettings({run,note}: {run:(task:()=>Promise<void>)=>void;note:(text:string)=>void}) {
  const [data,setData] = useState<SettingsData>();
  const [probe,setProbe] = useState<Probe>();
  const [embeddingProbe,setEmbeddingProbe] = useState<EmbeddingProbe>();
  const [testing,setTesting] = useState(false);
  const [catalogs,setCatalogs] = useState<Partial<Record<Provider,{models:string[];checked_at:string}>>>({});
  const [fallback,setFallback] = useState("");
  const [selected,setSelected] = useState<Provider | "demo">("groq");
  const [openProvider,setOpenProvider] = useState<Provider | null>(null);
  const [ollamaEnabled,setOllamaEnabled] = useState(false);
  const [ollamaUrl,setOllamaUrl] = useState("http://127.0.0.1:11434");
  const [embeddingsProvider,setEmbeddingsProvider] = useState<Embeddings["provider"]>("none");
  const [embeddingsModel,setEmbeddingsModel] = useState("bge-m3");
  const refresh = async()=>{
    const next=await api<SettingsData>("/admin/settings");
    setData(next); setSelected(next.provider); setFallback(next.order.join(","));
    setOpenProvider(next.provider === "demo" ? null : next.provider);
    setOllamaUrl(next.ollama_url || "http://127.0.0.1:11434");
    setEmbeddingsProvider(next.embeddings.provider);
    setEmbeddingsModel(next.embeddings.model || "bge-m3");
    setOllamaEnabled(!!next.ollama_enabled);
  };
  useEffect(()=>{run(refresh)},[]);
  if (!data) return <div className="card skeleton" role="status">جارٍ إحضار حالة المزودين…</div>;

  return (
    <>
      <header className="admin-page-head">
        <h1>إعدادات الذكاء الاصطناعي</h1>
        <span className="admin-stat">المزود: {selected === "demo" ? " عرض (بدون AI)" : labels[selected]}</span>
      </header>

      <form className="ai-form" onSubmit={event=>{
        event.preventDefault();
        const form=event.currentTarget;
        const submitted = (event.nativeEvent as SubmitEvent).submitter;
        const provider = submitted instanceof HTMLButtonElement && submitted.name === "probe"
          ? submitted.value as Provider : undefined;
        const embeddingCheck = submitted instanceof HTMLButtonElement && submitted.name === "probe-embeddings";
        const values=new FormData(form);
        setTesting(true);
        setProbe(undefined);
        setEmbeddingProbe(undefined);
        run(async()=>{ try {
          await api("/admin/settings","PATCH",{
            provider:data.provider_managed_by_environment ? data.provider : values.get("provider"), order:fallback.split(",").map(s=>s.trim()).filter(Boolean),
            models:Object.fromEntries(names.filter(name=>name!=="openrouter").map(name=>[name,values.get(name+"-model")])),
            limits:Object.fromEntries(names.map(name=>[name,Number(values.get(name+"-limit")) || 30])),
            keys:Object.fromEntries(["gemini","groq"].map(name=>[name,values.get(name+"-key")])),
            free_accounts:{gemini:values.has("gemini-free"),groq:values.has("groq-free")},
            ollama_enabled:values.has("ollama-enabled"),
            ollama_url:String(values.get("ollama-url") || ""),
            embeddings_provider:values.get("embeddings-provider"),
            embeddings_model:values.get("embeddings-model") || null,
          });
          form.querySelectorAll<HTMLInputElement>("input[type=password]").forEach(field=>{field.value=""});
          await refresh();
          if (provider) {
            setProbe(await api<Probe>("/admin/ai/probe","POST",{provider}));
            note("تم حفظ الإعدادات ونجح الاتصال بالنموذج.");
          } else if (embeddingCheck) {
            setEmbeddingProbe(await api<EmbeddingProbe>("/admin/ai/embeddings","POST",{}));
            note("تم حفظ إعدادات البحث متعدد اللغات واختبار التضمينات.");
          } else {
            note("تم حفظ إعدادات المزودين.");
          }
        } finally {setTesting(false);}});
      }}>
        <section className="ai-section">
          <h2>المزود الأساسي</h2>
          <div className="ai-grid">
            <label>
              المزود
              <select name="provider" value={selected} disabled={data.provider_managed_by_environment} onChange={event=>setSelected(event.target.value as Provider | "demo")}>
                {names.map(name=><option key={name} value={name}>{labels[name]}</option>)}
                <option value="demo">العرض بالمحتوى المخزن (بدون AI)</option>
              </select>
            </label>
            <label>
              ترتيب البدائل (بفواصل)
              <input dir="ltr" disabled={data.provider_managed_by_environment} value={fallback} onChange={e=>setFallback(e.target.value)} placeholder="ollama,groq,gemini,openrouter" />
            </label>
          </div>
          <p className="ai-note">المزوّد المحلي لا يحتاج مفتاحًا ولا موافقة سحابية، ويجب تثبيته على الخادم الذي يشغّل Laravel. المفاتيح السحابية تُحفظ مشفّرة.</p>
        </section>

        <section className="ai-section">
          <h2>المزودون</h2>
          <div className="ai-providers">
            {names.map(name=>{
              const provider=data.providers[name];
              const ready = name === "ollama" ? provider.configured : provider.configured && provider.free_account_confirmed;
              const status = name === "ollama"
                ? (ready ? "مفعّل على الجهاز" : "غير مفعّل")
                : (ready ? "مهيأ للاختبار" : "غير مفعّل");
              const statusClass = ready ? "ai-status-ok" : "ai-status-off";
              const isOpen = openProvider === name;
              return (
                <details key={name} className="ai-provider-card" open={isOpen} onToggle={(e)=>{ if ((e.target as HTMLDetailsElement).open) setOpenProvider(name); }}>
                  <summary className="ai-provider-summary">
                    <span className="ai-provider-emoji">{emojis[name]}</span>
                    <span className="ai-provider-name">{labels[name]}</span>
                    <span className={"ai-status " + statusClass}>{status}</span>
                    <span className="ai-provider-meta">{name === "ollama" ? "محلي" : provider.today + " / " + provider.limit + " طلب اليوم"}</span>
                  </summary>
                  <div className="ai-provider-body">
                    {name === "ollama" && <>
                      <label className="check">
                        <input name="ollama-enabled" type="checkbox" checked={ollamaEnabled} onChange={event=>setOllamaEnabled(event.target.checked)} />
                        تفعيل التوليد المحلي عبر Ollama
                      </label>
                      <label>
                        عنوان Ollama
                        <input name="ollama-url" type="url" dir="ltr" value={ollamaUrl} onChange={event=>setOllamaUrl(event.target.value)} maxLength={200} required={ollamaEnabled} />
                      </label>
                      <input type="hidden" name="ollama-limit" value={provider.limit} />
                      <p className="ai-note">النماذج المحلية مثل qwen3:1.7b وgemma3 تدعم العربية والإنجليزية بدرجات متفاوتة. جودة النموذج المحلي تعتمد على حجمه.</p>
                    </>}
                    <div className="ai-grid">
                      <label>
                        اسم النموذج
                        <input name={name+"-model"} defaultValue={provider.model ?? ""} list={name+"-models"} dir="ltr" readOnly={name === "openrouter"} />
                      </label>
                      {name !== "ollama" && <label>
                        حد الطلبات اليومي
                        <input type="number" name={name+"-limit"} min={1} max={200} defaultValue={provider.limit} required />
                      </label>}
                    </div>
                    {name === "openrouter" && <p className="ai-note">مفتاح OpenRouter ومعرّف النموذج يُضبطان في بيئة الخادم.</p>}
                    {name !== "ollama" && name !== "openrouter" && <>
                      <label>
                        مفتاح API لـ {labels[name]}
                        <input name={name+"-key"} type="password" autoComplete="new-password" maxLength={300} dir="ltr" onInput={event=>{
                          const confirmation = event.currentTarget.form?.elements.namedItem(name+"-free");
                          if (confirmation instanceof HTMLInputElement) confirmation.checked = false;
                        }} />
                      </label>
                      {(name==="gemini"||name==="groq")&&<label className="check">
                        <input name={name+"-free"} type="checkbox" defaultChecked={provider.free_account_confirmed} />
                        أؤكد أن هذا المفتاح تابع لحساب على الخطة المجانية
                      </label>}
                    </>}
                    <datalist id={name+"-models"}>{catalogs[name]?.models.map(model=><option key={model} value={model} />)}</datalist>
                    <div className="ai-row">
                      <button type="button" className="admin-btn admin-btn-edit" onClick={()=>run(async()=>{
                        const catalog=await api<{models:string[];checked_at:string}>("/admin/ai/catalog?provider="+name);
                        setCatalogs(previous=>({...previous,[name]:catalog}));
                      })}>{name === "ollama" ? "جلب النماذج المحلية" : "جلب النماذج المجانية المتاحة"}</button>
                      {catalogs[name] && <span className="ai-note">{catalogs[name]?.models.join("، ") || "لم يُرجع المزود نموذجًا يطابق شروط التشغيل الحالية."}</span>}
                    </div>
                    <div className="ai-row">
                      <button className="secondary" type="submit" name="probe" value={name} disabled={testing}>
                        {testing ? "جارٍ الاختبار…" : "حفظ واختبار " + labels[name]}
                      </button>
                    </div>
                  </div>
                </details>
              );
            })}
          </div>
        </section>

        <section className="ai-section">
          <h2>البحث الدلالي متعدد اللغات</h2>
          <div className="ai-grid">
            <label>
              مزوّد التضمينات
              <select name="embeddings-provider" value={embeddingsProvider} onChange={event=>setEmbeddingsProvider(event.target.value as Embeddings["provider"])}>
                <option value="none">معطّل · بحث نصي فقط</option>
                <option value="ollama">Ollama محلي</option>
                <option value="gemini">Gemini سحابي</option>
              </select>
            </label>
            <label>
              نموذج التضمينات
              <input name="embeddings-model" dir="ltr" list="embedding-models" value={embeddingsModel} onChange={event=>setEmbeddingsModel(event.target.value)} />
              <datalist id="embedding-models">
                {(catalogs.ollama?.models ?? ["bge-m3", "multilingual-e5-large"]).map(model=><option key={model} value={model} />)}
              </datalist>
            </label>
          </div>
          <p className="ai-note">الافتراضي معطّل، فيبقى البحث النصي متاحًا دون اتصال. نماذج مثل bge-m3 وmultilingual-e5-large تجد المعنى بين العربية والإنجليزية. تُخزَّن المتجهات مرة واحدة لكل مقطع ويُحدَّث التخزين عند تعديل المادة.</p>
          <div className="ai-row">
            <button className="secondary" type="submit" name="probe-embeddings" disabled={testing}>
              {testing ? "جارٍ الاختبار…" : "حفظ واختبار التضمينات"}
            </button>
            <span className="ai-note">{data.embeddings.cached} مقطعًا مخزنًا · {embeddingsProvider === "none" ? "البحث الدلالي معطّل" : "البحث الهجين مفعّل"}</span>
          </div>
        </section>

        <div className="ai-form-actions">
          <button className="admin-primary" disabled={testing}>{testing ? "جارٍ…" : "حفظ الإعدادات"}</button>
        </div>
      </form>

      {probe&&<section className="admin-card ai-probe">
        <h2>نتيجة اختبار النموذج</h2>
        <p><strong>{probe.model}</strong> · {probe.milliseconds} ms · {probe.tokens ?? "—"} رمز</p>
        <p className="ai-reply">{probe.reply}</p>
      </section>}

      {embeddingProbe&&<section className="admin-card ai-probe">
        <h2>نتيجة اختبار التضمينات</h2>
        <p><strong>{embeddingProbe.provider}</strong> · {embeddingProbe.model ?? "—"} · {embeddingProbe.dimensions} بُعد</p>
      </section>}

      <section className="admin-card">
        <h2>الاستهلاك وسجل الأخطاء</h2>
        <p className="ai-note">الفوترة السحابية مرتبطة بخطة الحساب المُصرّح بها. الطلبات المحلية لا تُحتسب هنا.</p>
        {!data.metrics.length&&<p className="admin-empty">لا توجد طلبات مسجّلة.</p>}
        {data.metrics.map(row=><p key={row.provider+row.status}>{row.provider} · {row.status} · {row.requests} طلب · {row.tokens ?? "—"} رمز · {row.average_ms===null?"—":Math.round(row.average_ms)} ms</p>)}
        {data.errors.map((row,i)=><p key={i}>{row.created_at} · {row.provider} · {row.error}</p>)}
        <button className="admin-btn admin-btn-reset" onClick={()=>run(async()=>{await api("/admin/ai/cache","DELETE");note("أُبطلت الردود المخزنة ومخزن التضمينات.");})}>إبطال الذاكرة المؤقتة</button>
      </section>
    </>
  );
}
