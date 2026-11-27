import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Bot, CircleUserRound, Plus, RotateCcw, Send, Settings2, Square, Pencil, Trash2 } from "lucide-react";
import { api, offlineStudyRecord, saveOfflineStudyRecord, type LocalPack } from "./data";
import { cacheMastery, cachedMastery, summarize } from "./mastery-data";
import { localReply, type Reply, type Snapshot, type Tutor } from "./course-chat";
import { changeThread, mainThread, mergeMessages, messageKey, persistHistory, readMessages, readThreads, syncOtherCourseChats,
  syncThreads, writeMessage, type ChatMessage, type Thread } from "./course-chat-store";
import { streamChat } from "./chat-stream";
import { ChatMarkdown } from "./chat-markdown";
import "./course-chat.css";


function timeLabel(stamp?: string) {
  if (!stamp) return "";
  const date = new Date(stamp.includes("T") ? stamp : stamp.replace(" ", "T") + "Z");
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date);
}

export function CourseChat({ course, owner, title, online, packs, student, conceptPrompt, practicePrompt, visible = true }: {
  course: number; owner: number; title: string; online: boolean; packs: LocalPack[]; student: boolean; conceptPrompt?: string; practicePrompt?: boolean; visible?: boolean;
}) {
  const [language, setLanguage] = useState<"ar" | "en">("ar");
  const t = (arabic: string, english: string) => language === "ar" ? arabic : english;
  const threadTitle = (item: Thread) => item.title || (item.id === "main" ? t("المحادثة السابقة", "Previous conversation") : t("محادثة جديدة", "New conversation"));
  const base = "/courses/" + course;
  const sourceKey = owner + ":" + course + ":sources";
  const prepared = useRef<Snapshot | undefined>(undefined);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [threads, setThreads] = useState<Thread[]>([mainThread]);
  const [thread, setThread] = useState("main");
  const threadRef = useRef(thread);
  threadRef.current = thread;
  const [editing, setEditing] = useState<"new" | "rename" | "delete">();
  const editingBusy = useRef(false);
  const [editTitle, setEditTitle] = useState("");
  const [historyReady, setHistoryReady] = useState(false);
  const [canPage, setCanPage] = useState(false);
  const [paging, setPaging] = useState(false);
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<"guided" | "review">("review");
  const [attempt, setAttempt] = useState("");
  const [reviewTopic, setReviewTopic] = useState<string>();
  const [priority, setPriority] = useState("");
  const [consent, setConsent] = useState(false);
  const [notice, setNotice] = useState("");
  const [sync, setSync] = useState(0);
  const [working, setWorking] = useState<string>();
  const [draft, setDraft] = useState("");
  const active = useRef<{ id: string; run: string; controller: AbortController; row: ChatMessage } | undefined>(undefined);
  const log = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const restoreHeight = useRef<number | undefined>(undefined);
  const latest = useRef<ChatMessage[]>([]);
  const selected = threads.find((item) => item.id === thread && !item.deleted);

  function display(rows: ChatMessage[]) {
    latest.current = rows;
    setMessages(rows);
  }

  useEffect(() => () => active.current?.controller.abort(), []);
  useEffect(() => {
    if (!conceptPrompt) return;
    setMode("review");
    setReviewTopic(conceptPrompt);
    setQuery((practicePrompt ? "أنشئ أسئلة تدريب عن " : "راجع معي مفهوم ") + conceptPrompt);
  }, [conceptPrompt, practicePrompt]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const local = await offlineStudyRecord<Snapshot>(sourceKey);
        if (alive && local) { prepared.current = local.value; setSnapshot(local.value); }
        if (!online) return;
        const { mastery, ...fresh } = await api<Snapshot>(base + "/offline-study");
        if (!alive) return;
        if (mastery) await cacheMastery(owner, course, mastery).catch(() => {});
        if (!alive) return;
        prepared.current = fresh;
        setSnapshot(fresh);
        await saveOfflineStudyRecord(sourceKey, fresh);
      } catch { /* The previous verified snapshot is still usable. */ }
    })();
    return () => { alive = false; };
  }, [base, owner, course, online, sourceKey]);

  useEffect(() => {
    if (!visible || !student) return;
    let current = true;
    void cachedMastery(owner, course).then(({ data }) => {
      const facts = data?.facts ?? [];
      const needs = (data?.concepts ?? []).map((entry) => ({
        name: entry.name, result: summarize(facts.filter((item) => item.concept === entry.name), Date.now() / 1000),
      })).filter(({ result }) => ["support", "revision"].includes(result.state))
        .sort((a, b) => a.result.percent! - b.result.percent!);
      if (current) setPriority(needs[0]?.name ?? "");
    }).catch(() => {});
    return () => { current = false; };
  }, [visible, owner, course, student]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const local = await readThreads(owner, course);
        if (!alive) return;
        setThreads(local);
        const saved = sessionStorage.getItem(sourceKey + ":selected");
        if (saved && local.some((item) => item.id === saved && !item.deleted)) setThread(saved);
        if (online) {
          const remote = await syncThreads(owner, course);
          if (!alive) return;
          setThreads(remote);
          setThread((current) => remote.some((item) => item.id === current && !item.deleted)
            ? current : remote.find((item) => !item.deleted)?.id ?? "");
        } else if (!local.some((item) => !item.deleted)) {
          setThread("");
        }
      } catch { if (alive && online) setNotice("تعذّرت مزامنة قائمة المحادثات."); }
    })();
    return () => { alive = false; };
  }, [owner, course, online, sourceKey]);

  useEffect(() => {
    if (!thread) { display([]); setHistoryReady(true); return; }
    let alive = true;
    setHistoryReady(false);
    setCanPage(false);
    follow.current = true;
    void (async () => {
      try {
        const local = await readMessages(owner, course, thread);
        if (!alive) return;
        const recovered = local.map((row) => row.status === "sending" && row.client_id !== active.current?.id
          ? { ...row, status: "failed" as const, error: "توقّف الطلب قبل اكتماله." } : row);
        display(recovered);
        if (online) {
          const server = await api<ChatMessage[]>(base + "/chat?thread=" + thread);
          if (!alive) return;
          display(mergeMessages(latest.current, server));
          setCanPage(server.length === 30);
          await persistHistory(owner, course, thread, server);
        }
      } catch { if (alive && online) setNotice("تعذّر تحديث سجل المحادثة."); }
      finally { if (alive) setHistoryReady(true); }
    })();
    return () => { alive = false; };
  }, [owner, course, base, thread, online]);

  useEffect(() => {
    if (!online || working) return;
    let alive = true;
    const refresh = async () => {
      try {
        await syncOtherCourseChats(owner, [course], () => !alive || !!active.current);
        if (!alive) return;
        const stored = thread ? await readMessages(owner, course, thread) : [];
        // Stopped and failed rows can coexist with synced server rows.
        if (alive && stored.length) display(mergeMessages(latest.current, stored));
      } catch { if (alive) setNotice("الرسائل المحلية محفوظة وستُعاد مزامنتها."); }
    };
    if (historyReady) void refresh();
    const timer = window.setInterval(() => void refresh(), 45000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [owner, course, thread, online, sync, working, historyReady]);

  useLayoutEffect(() => {
    const viewport = log.current;
    if (!viewport || !visible) return;
    if (restoreHeight.current !== undefined) {
      viewport.scrollTop += viewport.scrollHeight - restoreHeight.current;
      restoreHeight.current = undefined;
    } else if (follow.current) {
      viewport.scrollTop = viewport.scrollHeight;
    }
  }, [messages, draft, visible]);

  useLayoutEffect(() => {
    const viewport = log.current;
    if (!viewport || !visible) return;
    const resize = new ResizeObserver(() => {
      if (follow.current) viewport.scrollTop = viewport.scrollHeight;
    });
    resize.observe(viewport);
    return () => resize.disconnect();
  }, [visible]);

  function commit(row: ChatMessage, threadId = thread) {
    display(mergeMessages(latest.current.filter((item) => messageKey(item) !== messageKey(row)), [row]));
    return writeMessage(owner, course, threadId, row).catch(() => setNotice("تعذّر حفظ الرسالة على هذا الجهاز."));
  }

  function selectThread(id: string) {
    sessionStorage.setItem(sourceKey + ":selected", id);
    if (id !== threadRef.current) {
      setHistoryReady(false);
      display([]);
    }
    setThread(id);
    setEditing(undefined);
  }

  async function applyThreadChange() {
    const label = editTitle.trim();
    if (editingBusy.current || !editing || (editing !== "delete" && !label)) return;
    editingBusy.current = true;
    const id = editing === "new" ? crypto.randomUUID() : thread;
    try {
      const local = await changeThread(owner, course, id, editing === "delete" ? null : label, editing === "delete");
      setThreads(local);
      selectThread(editing === "delete" ? local.find((entry) => !entry.deleted)?.id ?? "" : id);
      if (online) setThreads(await syncThreads(owner, course));
    } catch { setNotice("تعذّر تحديث المحادثة. أي تغييرات حُفظت محليًا ستتم مزامنتها لاحقًا."); }
    finally { editingBusy.current = false; }
  }

  async function older() {
    const before = messages.find((row) => row.id)?.id;
    if (!before || paging) return;
    setPaging(true);
    try {
      const rows = await api<ChatMessage[]>(base + "/chat?thread=" + thread + "&before=" + before);
      if (threadRef.current !== thread) return;
      follow.current = false;
      restoreHeight.current = log.current?.scrollHeight;
      display(mergeMessages(latest.current, rows));
      setCanPage(rows.length === 30);
    } catch { setNotice("تعذّر تحميل الرسائل السابقة."); }
    finally { setPaging(false); }
  }

  function send(input: string, context: Tutor, previous?: ChatMessage) {
    const text = input.trim();
    if (!text || !historyReady || active.current || !selected) return;
    const id = previous?.client_id ?? crypto.randomUUID();
    const run = crypto.randomUUID();
    const controller = new AbortController();
    const prior = [...latest.current].reverse().find((row) => row.status === "sent" || (!row.status && row.reply));
    const row: ChatMessage = { ...context, query: text, client_id: id, id: previous?.id,
      created_at: previous?.created_at ?? new Date().toISOString(), status: "sending", sources: [], reply: "" };
    const request = { id, run, controller, row };
    active.current = request;
    setWorking(id);
    setNotice("");
    setDraft("");
    setQuery("");
    setAttempt("");
    setReviewTopic(undefined);
    setConsent(false);
    follow.current = true;
    const saved = commit(row);
    void (async () => {
      try {
        await saved;
        let result: Reply;
        let pending = !online;
        const append = (chunk: string) => { if (active.current === request) setDraft((value) => value + chunk); };
        try {
          if (pending) throw new TypeError("offline");
          result = await streamChat<Reply>(base, { thread, query: text, ...context, cloud_consent: consent, client_id: id, run_id: run },
            controller.signal, (kind, value) => {
              if (active.current !== request) return;
              if (kind === "delta" && typeof value.text === "string") append(value.text);
              if (kind === "reset") setDraft("");
              if (kind === "ack") {
                row.id = value.id;
                row.created_at = value.created_at;
                void commit({ ...row });
              }
            });
        } catch (error) {
          if (controller.signal.aborted || (!(error instanceof TypeError) && navigator.onLine)) throw error;
          pending = true;
          setDraft("");
          const cached = student ? await cachedMastery(owner, course).catch(() => null) : null;
          result = await localReply(text, course, prepared.current, packs, student, context, cached?.data?.facts ?? [],
            { signal: controller.signal, delta: append, previous: prior?.query });
        }
        controller.signal.throwIfAborted();
        const failedLocal = pending && !result.sources.length && !result.practice?.length && result.mode !== "blocked" && !result.hint;
        await commit({ ...row, ...result, answered_at: result.answered_at ?? new Date().toISOString(), pending, status: failedLocal || result.mode === "provider_unavailable" ? "failed" : "sent",
          error: failedLocal ? "لم يُعثر على إجابة محلية مدعومة. يمكنك إعادة المحاولة." : undefined });
      } catch (error) {
        await commit({ ...row, status: controller.signal.aborted ? "stopped" : "failed",
          error: controller.signal.aborted ? undefined : error instanceof Error ? error.message : "تعذّر إكمال الرد." });
      } finally {
        if (active.current === request) {
          active.current = undefined;
          setWorking(undefined);
          setDraft("");
        }
      }
    })();
  }

  function stop() {
    const request = active.current;
    if (!request) return;
    request.controller.abort();
    if (online) void api(base + "/chat/stop", "POST", { thread, client_id: request.id, run_id: request.run }).catch(() => {});
  }

  const recommend = (topic: string, practice: boolean) => {
    setMode("review"); setReviewTopic(topic); setQuery((practice ? "أنشئ أسئلة تدريب عن " : "راجع معي مفهوم ") + topic);
  };

  return <>
    <section className="card course-chat" dir={language === "ar" ? "rtl" : "ltr"} lang={language}>
      <div className="course-chat-heading"><Bot size={24} aria-hidden="true" />
        <h1 data-guide-target="course-chat">{t("محادثة مساق", "Course conversation")} {title}</h1>
        <button type="button" className="secondary" onClick={() => setLanguage(language === "ar" ? "en" : "ar")}>{t("English", "العربية")}</button>
      </div>
      <header className="course-chat-toolbar">
        <label><span className="course-chat-sr">{t("المحادثة", "Conversation")}</span><select value={selected?.id ?? ""} disabled={!!working} onChange={(event) => selectThread(event.target.value)}>
          {!selected && <option value="">{t("اختر محادثة", "Choose a conversation")}</option>}
          {threads.filter((item) => !item.deleted).map((item) => <option key={item.id} value={item.id}>{threadTitle(item)}</option>)}
        </select></label>
        <div className="actions">
          <button type="button" className="secondary course-chat-new" aria-label={t("محادثة جديدة", "New conversation")} title={t("محادثة جديدة", "New conversation")} disabled={!!working} onClick={() => { setEditing("new"); setEditTitle(""); }}><Plus size={16} /> <span>{t("محادثة جديدة", "New conversation")}</span></button>
          <button type="button" className="secondary" aria-label={t("إعادة التسمية", "Rename")} title={t("إعادة التسمية", "Rename")} disabled={!!working || !selected} onClick={() => { setEditing("rename"); setEditTitle(selected ? threadTitle(selected) : ""); }}><Pencil size={17} /></button>
          <button type="button" className="secondary" aria-label={t("حذف المحادثة", "Delete conversation")} title={t("حذف المحادثة", "Delete conversation")} disabled={!!working || !selected} onClick={() => setEditing("delete")}><Trash2 size={17} /></button>
        </div>
      </header>
      {editing && <form className="course-chat-thread-edit" onSubmit={(event) => { event.preventDefault(); void applyThreadChange(); }}>
        {editing === "delete" ? <p>{t("حذف هذه المحادثة ورسائلها؟", "Delete this conversation and its messages?")}</p>
          : <label>{t("اسم المحادثة", "Conversation name")}<input dir="auto" required maxLength={120} value={editTitle} onChange={(event) => setEditTitle(event.target.value)} /></label>}
        <div className="actions"><button>{editing === "delete" ? t("تأكيد الحذف", "Confirm deletion") : t("حفظ المحادثة", "Save conversation")}</button>
          <button type="button" className="secondary" onClick={() => setEditing(undefined)}>{t("إلغاء", "Cancel")}</button></div>
      </form>}
      {!online && <p role="status">{t("دون اتصال", "Offline")} · {t("البحث في المواد المحفوظة متاح", "Search in saved materials is available")}</p>}
      {!online && !snapshot?.chunks.length && !packs.length && <p>{t("لا توجد مواد محفوظة لهذا المساق على الجهاز.", "No course materials are saved on this device.")}</p>}
      {notice && <p role="status">{notice}</p>}
      <div ref={log} className="chat-log course-chat-log" role="log" aria-label={t("المحادثة التعليمية", "Course chat")} onScroll={(event) => {
        const node = event.currentTarget;
        follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 70;
      }}>
        {online && (messages.some((row) => row.pending) || threads.some((item) => item.dirty)) &&
          <button type="button" className="secondary" onClick={() => { setNotice(""); setSync((value) => value + 1); }}>{t("مزامنة المحادثة الآن", "Sync conversation")}</button>}
        {canPage && online && <button type="button" className="secondary" onClick={() => void older()} disabled={paging}>{t("تحميل الرسائل السابقة", "Load earlier messages")}</button>}
        {historyReady && !messages.length && <p className="course-chat-empty">{t("اسأل عن مواد المساق أو اطلب أسئلة تدريب.", "Ask about the course materials or request practice questions.")}</p>}
        {messages.map((row, i) => {
          const generating = !!working && working === row.client_id;
          return <article key={messageKey(row)} className="course-chat-turn">
            <div className="course-chat-line outgoing"><CircleUserRound size={22} aria-hidden="true" />
              <div className="bubble user-bubble"><div dir="auto">{row.query}</div>
                <footer><time>{timeLabel(row.created_at)}</time><span>{generating ? (row.id ? t("تم الإرسال", "Sent") : t("جارٍ الإرسال", "Sending")) :
                  row.status === "failed" ? t("فشل الإرسال", "Failed") : row.status === "stopped" ? t("توقّف التوليد", "Stopped") : row.pending ? t("بانتظار المزامنة", "Awaiting sync") : t("تم الإرسال", "Sent")}</span></footer>
                {row.pending && row.status === "failed" && <small>{t("بانتظار المزامنة", "Awaiting sync")}</small>}
                {!generating && ["failed", "stopped", "sending"].includes(row.status ?? "") && <button type="button" className="secondary"
                  disabled={!!working} onClick={() => send(row.query, { learning_mode: row.learning_mode, attempt: row.attempt,
                    hint_step: row.hint_step, tutor_concept: row.tutor_concept }, row)}><RotateCcw size={15} /> {t("إعادة المحاولة", "Retry")}</button>}
              </div>
            </div>
            {(row.reply || generating || row.error) && <div className="course-chat-line incoming"><Bot size={22} aria-hidden="true" />
              <div className="bubble">
                <strong className="course-chat-speaker">{t("مساعد منارة", "MANARA tutor")}</strong>
                {!generating && row.mode === "extractive" && <small>{t("مقتطف من مواد المساق", "Retrieved from course materials")}</small>}
                {generating && !draft ? <span role="status" className="typing">{t("AI يكتب...", "AI is writing...")}</span> : <ChatMarkdown text={generating ? draft : row.reply} />}
                {row.error && <small role="status">{row.error}</small>}
                {row.sources.map((source, n) => <small key={n} dir="auto">{source.filename || source.title}
                  {source.section && <> · {source.section}</>}
                  {source.page > 0 && t(" · الصفحة ", " · Page ") + source.page}{source.quote && <blockquote>{source.quote}</blockquote>}</small>)}
                {!!row.practice?.length && <ol>{row.practice.map((question) => <li key={question.digest} dir="auto">{question.text}
                  <small> · {question.title}</small></li>)}</ol>}
                {student && row.hint && i === messages.length - 1 && <div className="actions">
                  {row.hint < 3 && <button type="button" className="secondary" disabled={!!working} onClick={() =>
                    send(row.query, { learning_mode: "guided", hint_step: row.hint! + 1, tutor_concept: row.tutor_concept })}>{t("تلميح آخر", "Another hint")}</button>}
                  <button type="button" className="secondary" disabled={!!working} onClick={() => {
                    setMode("guided"); setQuery(row.query); setReviewTopic(row.tutor_concept);
                    requestAnimationFrame(() => document.getElementById("tutor-attempt")?.focus());
                  }}>{t("أكتب محاولتي", "Write my attempt")}</button>
                  <button type="button" className="secondary" disabled={!!working} onClick={() =>
                    send(row.query, { learning_mode: "review", tutor_concept: row.tutor_concept })}>{t("عرض الحل", "Show solution")}</button>
                </div>}
                {row.reconciled && <small>{t("تمت مراجعة أسئلة التدريب بعد المزامنة", "Practice questions reviewed after sync")}</small>}
                {!generating && row.reply && <footer><time>{timeLabel(row.answered_at ?? row.created_at)}</time></footer>}
              </div>
            </div>}
          </article>;
        })}
      </div>
      <form className="course-chat-composer" onSubmit={(event) => {
        event.preventDefault();
        send(query, { learning_mode: student ? mode : undefined, tutor_concept: reviewTopic,
          attempt: student && mode === "guided" ? attempt.trim() || undefined : undefined });
      }}>
        {priority && <div className="actions"><strong dir="auto">{priority}</strong>
          <button type="button" className="secondary" onClick={() => recommend(priority, false)}>{t("مراجعة المفهوم", "Review this concept")}</button>
          <button type="button" className="secondary" onClick={() => recommend(priority, true)}>{t("تدريب قصير", "Short practice")}</button></div>}
        {student && mode === "guided" && <label>{t("محاولتك (اختياري)", "Your attempt (optional)")}
          <textarea id="tutor-attempt" dir="auto" rows={2} value={attempt} onChange={(event) => setAttempt(event.target.value)} maxLength={1000} /></label>}
        <div className="course-chat-input-row"><div className="course-chat-entry">
          <label><span className="course-chat-sr">{t("سؤالك", "Your question")}</span><textarea dir="auto" rows={2} value={query} onChange={(event) => { setQuery(event.target.value); setReviewTopic(undefined); }}
            onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }}
            maxLength={600} placeholder={t("اسأل عن محتوى المساق...", "Ask about the course...")} required /></label>
          {working ? <button type="button" className="secondary" onClick={stop}><Square size={16} /> {t("إيقاف التوليد", "Stop generating")}</button>
            : <button disabled={!historyReady || !selected}><Send size={16} /> {t("إرسال السؤال", "Send question")}</button>}
        </div>
        {(student || online) && <details className="course-chat-options">
          <summary aria-label={t("خيارات المساعد", "Tutor options")}><Settings2 size={17} aria-hidden="true" /> <span>{t("خيارات المساعد", "Tutor options")}</span></summary>
          <div className="course-chat-options-panel">
          {student && <fieldset className="tutor-modes"><legend>{t("وضع المساعد", "Tutor mode")}</legend>
            <label className="check"><input type="radio" name="learning-mode" checked={mode === "guided"} onChange={() => setMode("guided")} /> {t("تعلّم موجّه · Guided learning", "Guided learning")}</label>
            <label className="check"><input type="radio" name="learning-mode" checked={mode === "review"} onChange={() => setMode("review")} /> {t("مراجعة · Review", "Review")}</label>
          </fieldset>}
          {online && <><label className="check"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} /> {t("أوافق على استخدام مزوّد سحابي لهذه الرسالة وسياقها", "Allow a cloud provider for this message and its conversation context")}</label>
            <small>{t("المزوّد المحلي المفعّل على الخادم لا يحتاج إلى هذه الموافقة ولا يرسل البيانات إلى الخارج.", "An enabled local provider needs no consent and does not send data off the server.")}</small></>}
          </div>
        </details>}</div>
      </form>
    </section>
  </>;
}
