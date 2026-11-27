import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BookOpen, Check, ChevronLeft, ChevronRight, Compass, Search } from "lucide-react";
import { api, type OnboardingStatus, type Profile } from "./data";
import { isExamLocked } from "./examLock";
import { groups, guideSteps, translated, type GuideLanguage, type GuideRole, type GuideStep } from "./guideContent";
import "./guide.css";

const copy = {
  guide: ["دليل المستخدم", "User guide"],
  intro: ["تعرّف على أدواتك في منارة، أو انتقل مباشرة إلى القسم الذي تحتاجه.", "Explore your tools in MANARA or jump straight to the section you need."],
  restart: ["إعادة الجولة", "Restart tour"],
  search: ["ابحث عن ميزة أو قسم", "Search features or sections"],
  empty: ["لا توجد نتائج مطابقة.", "No matching sections."],
  go: ["انتقل إلى القسم", "Go to section"],
  viewed: ["تمت المشاهدة", "Viewed"],
  skipped: ["تم تخطي الجولة", "Tour skipped"],
  completed: ["اكتملت الجولة", "Tour completed"],
  next: ["التالي", "Next"],
  previous: ["السابق", "Previous"],
  skip: ["تخطي الجولة", "Skip tour"],
  finish: ["إنهاء", "Finish"],
  saveError: ["تعذّر حفظ حالة الجولة. يمكنك إعادة المحاولة من دليل المستخدم.", "Your tour status could not be saved. You can retry from the user guide."],
  retry: ["إعادة محاولة الحفظ", "Retry save"],
} as const;

function visibleTarget(step: GuideStep, allowFallback: boolean): HTMLElement | null {
  const selectors = [`[data-guide-target="${step.target}"]`];
  const fallbackTargets: Record<string, string> = {
    "course-select": "dashboard", "course-edit": "dashboard", "material-list": "material-title",
    "pack-download": "library-title", "exam-reports": "exams-title", "exam-results": "exams-title",
  };
  if (fallbackTargets[step.target]) selectors.push(`[data-guide-target="${fallbackTargets[step.target]}"]`);
  if (allowFallback) selectors.push(`[data-guide-nav="${step.view}"]`);
  for (const selector of selectors) {
    for (const element of document.querySelectorAll<HTMLElement>(selector)) {
      if (element.getClientRects().length && getComputedStyle(element).visibility !== "hidden") return element;
    }
  }
  return null;
}

type Position = {
  spot: { top: number; left: number; width: number; height: number };
  card: { top: number; left: number };
};

function useSpotlight(step: GuideStep, ready: boolean, card: React.RefObject<HTMLElement | null>) {
  const [position, setPosition] = useState<Position | null>(null);
  useEffect(() => {
    if (!ready) return;
    const main = document.getElementById("main-content");
    let frame = 0;
    let scrolled: HTMLElement | null = null;
    const measure = () => {
      const target = visibleTarget(step, true);
      const panel = card.current;
      if (!target || !panel) {
        setPosition(null);
        return;
      }
      const viewport = { width: document.documentElement.clientWidth, height: window.innerHeight };
      let rect = target.getBoundingClientRect();
      if (target !== scrolled && (rect.top < 12 || rect.bottom > viewport.height - 20)) {
        scrolled = target;
        target.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
        rect = target.getBoundingClientRect();
      }
      const left = Math.max(5, rect.left - 5);
      const top = Math.max(5, rect.top - 5);
      const right = Math.min(viewport.width - 5, rect.right + 5);
      const bottom = Math.min(viewport.height - 5, rect.bottom + 5);
      if (right <= left || bottom <= top) {
        setPosition(null);
        return;
      }
      const { offsetWidth: width, offsetHeight: height } = panel;
      const gap = 15;
      const vertical = Math.min(Math.max(top, 12), Math.max(12, viewport.height - height - 12));
      const horizontal = Math.min(Math.max(left, 12), Math.max(12, viewport.width - width - 12));
      const fitsBelow = bottom + gap + height <= viewport.height - 12;
      const fitsAbove = top - gap - height >= 12;
      let placement: Position["card"];
      if (viewport.width > 700 && right + gap + width <= viewport.width - 12) {
        placement = { left: right + gap, top: vertical };
      } else if (viewport.width > 700 && left - gap - width >= 12) {
        placement = { left: left - gap - width, top: vertical };
      } else if (fitsBelow || fitsAbove) {
        placement = { left: horizontal, top: fitsBelow ? bottom + gap : top - gap - height };
      } else {
        placement = { left: horizontal, top: Math.max(12, viewport.height - height - 12) };
      }
      setPosition({ spot: { top, left, width: right - left, height: bottom - top }, card: placement });
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const changes = new MutationObserver(schedule);
    if (main) changes.observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ["open", "hidden"] });
    const resize = new ResizeObserver(schedule);
    if (card.current) resize.observe(card.current);
    if (main) resize.observe(main);
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      changes.disconnect();
      resize.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
    };
  }, [step, ready, card]);
  return ready ? position : null;
}

function LanguagePicker({ language, change }: { language: GuideLanguage; change: (language: GuideLanguage) => void }) {
  return (
    <div className="guide-language" role="group" aria-label={language === "ar" ? "لغة الدليل" : "Guide language"}>
      <button type="button" lang="ar" aria-pressed={language === "ar"} onClick={() => change("ar")}>العربية</button>
      <button type="button" lang="en" aria-pressed={language === "en"} onClick={() => change("en")}>English</button>
    </div>
  );
}

type TourProps = {
  steps: GuideStep[];
  index: number;
  ready: boolean;
  language: GuideLanguage;
  change: (language: GuideLanguage) => void;
  move: (index: number) => void;
  finish: (status: OnboardingStatus) => void;
};

function Tour({ steps, index, ready, language, change, move, finish }: TourProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const card = useRef<HTMLElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const step = steps[index];
  const position = useSpotlight(step, ready, card);
  const last = index === steps.length - 1;
  const percent = Math.round((index + 1) / steps.length * 100);
  const progress = language === "ar" ? `الخطوة ${index + 1} من ${steps.length}` : `Step ${index + 1} of ${steps.length}`;
  const t = (text: Parameters<typeof translated>[0]) => translated(text, language);
  const NextArrow = language === "ar" ? ChevronLeft : ChevronRight;
  const BackArrow = language === "ar" ? ChevronRight : ChevronLeft;

  useEffect(() => {
    const current = dialog.current;
    current?.showModal();
    return () => { current?.close(); };
  }, []);
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, [index]);

  return createPortal(
    <dialog ref={dialog} className="guide-tour" dir={language === "ar" ? "rtl" : "ltr"} lang={language}
      aria-labelledby="guide-tour-title" aria-describedby="guide-tour-description"
      onCancel={(event) => { event.preventDefault(); finish("skipped"); }}>
      {position && <div className="guide-spotlight" aria-hidden="true" style={position.spot} />}
      {!position && <div className="guide-dimmer" aria-hidden="true" />}
      <section ref={card} className="guide-tour-card" style={position?.card}>
        <div className="guide-tour-top">
          <div className="guide-icon"><step.icon size={23} aria-hidden="true" /></div>
          <LanguagePicker language={language} change={change} />
        </div>
        <div className="guide-progress-caption">
          <span>{progress}</span><b dir="ltr">{percent}%</b>
        </div>
        <progress max={steps.length} value={index + 1} aria-label={progress} />
        <div className="guide-step-copy" key={step.id}>
          <h2 ref={title} id="guide-tour-title" tabIndex={-1}>{t(step.title)}</h2>
          <p id="guide-tour-description">{t(step.description)}</p>
        </div>
        <div className="guide-controls">
          <button type="button" className="guide-quiet" onClick={() => finish("skipped")}>{t(copy.skip)}</button>
          <div className="guide-step-buttons">
            <button type="button" className="guide-secondary" disabled={!index} onClick={() => move(index - 1)}>
              <BackArrow size={16} aria-hidden="true" />{t(copy.previous)}
            </button>
            <button type="button" className="guide-primary" onClick={() => last ? finish("completed") : move(index + 1)}>
              {t(last ? copy.finish : copy.next)}
              {last ? <Check size={16} aria-hidden="true" /> : <NextArrow size={16} aria-hidden="true" />}
            </button>
          </div>
        </div>
      </section>
    </dialog>, document.body,
  );
}

type GuideProps = {
  role: GuideRole;
  status?: OnboardingStatus | null;
  view: string;
  ready: boolean;
  canStart: boolean;
  go: (view: string) => void;
};

export function Guide({ role, status, view, ready, canStart, go }: GuideProps) {
  const [language, setLanguage] = useState<GuideLanguage>("ar");
  const [index, setIndex] = useState<number | null>(null);
  const [saved, setSaved] = useState(status);
  const [failed, setFailed] = useState<OnboardingStatus | null>(null);
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState("");
  const [viewed, setViewed] = useState<string[]>([]);
  const [destination, setDestination] = useState<GuideStep | null>(null);
  const autoStarted = useRef(false);
  const restarted = useRef(false);
  const steps = guideSteps[role];
  const t = (text: Parameters<typeof translated>[0]) => translated(text, language);

  useEffect(() => {
    if (!canStart || !ready || saved !== null || autoStarted.current || isExamLocked()) return;
    autoStarted.current = true;
    go("overview");
    setViewed(["overview"]);
    setIndex(0);
  }, [canStart, ready, saved, go]);

  useEffect(() => {
    if (!destination || view !== destination.view || !ready) return;
    const frame = requestAnimationFrame(() => {
      const element = visibleTarget(destination, false) ?? document.getElementById("main-content");
      element?.scrollIntoView({ block: "nearest" });
      document.getElementById("main-content")?.focus({ preventScroll: true });
      setDestination(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [view, ready, destination]);

  const visit = (step: GuideStep) => setViewed((all) => all.includes(step.id) ? all : [...all, step.id]);
  const move = (next: number) => {
    const step = steps[next];
    visit(step);
    setIndex(next);
    if (step.view !== view) go(step.view);
  };
  const save = async (result: OnboardingStatus) => {
    if (saved || saving) return;
    setSaving(true);
    setFailed(null);
    const token = sessionStorage.getItem("manara-token");
    try {
      const response = await api<{ status: OnboardingStatus }>("/me/onboarding", "PUT", { status: result }, true);
      setSaved(response.status);
      if (token && token === sessionStorage.getItem("manara-token")) {
        try {
          const cached: Profile | null = JSON.parse(sessionStorage.getItem("manara-profile") ?? "null");
          if (cached) {
            cached.user.onboarding_status = response.status;
            sessionStorage.setItem("manara-profile", JSON.stringify(cached));
          }
        } catch { /* The database already saved the status. */ }
      }
    } catch {
      setFailed(result);
    } finally {
      setSaving(false);
    }
  };
  const finish = (result: OnboardingStatus) => {
    setIndex(null);
    if (restarted.current) {
      restarted.current = false;
      go("guide");
      requestAnimationFrame(() => document.getElementById("guide-restart")?.focus());
    }
    void save(result);
  };

  const search = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase();
  const terms = search(query.trim()).split(/\s+/);
  const filtered = steps.filter((step) =>
    terms.every((term) => search([...step.title, ...step.description, ...groups[step.group]].join(" ")).includes(term)),
  );

  return (
    <>
      {failed && <p className="guide-save-error" role="alert" dir={language === "ar" ? "rtl" : "ltr"}>{t(copy.saveError)}</p>}
      {view === "guide" && (
        <section className="guide-center" lang={language} dir={language === "ar" ? "rtl" : "ltr"} aria-labelledby="guide-heading">
          <div className="guide-hero">
            <div className="guide-hero-copy">
              <div className="guide-icon"><BookOpen size={24} aria-hidden="true" /></div>
              <h1 id="guide-heading">{t(copy.guide)}</h1>
              <p>{t(copy.intro)}</p>
            </div>
            <div className="guide-hero-actions">
              <LanguagePicker language={language} change={setLanguage} />
              <button type="button" id="guide-restart" className="guide-primary" onClick={() => {
                restarted.current = true;
                autoStarted.current = true;
                move(0);
              }}><Compass size={18} aria-hidden="true" />{t(copy.restart)}</button>
              {saved && <span className="guide-status"><Check size={15} aria-hidden="true" />{t(copy[saved])}</span>}
              {failed && <button type="button" className="guide-secondary" disabled={saving} onClick={() => void save(failed)}>{t(copy.retry)}</button>}
            </div>
          </div>
          <label className="guide-search">
            <Search size={20} aria-hidden="true" />
            <input type="search" placeholder={t(copy.search)} aria-label={t(copy.search)} value={query}
              onChange={(event) => setQuery(event.target.value)} />
          </label>
          {!filtered.length && <p className="guide-no-results" role="status">{t(copy.empty)}</p>}
          {(Object.keys(groups) as GuideStep["group"][]).map((group) => {
            const cards = filtered.filter((step) => step.group === group);
            if (!cards.length) return null;
            return (
              <section key={group} className="guide-group">
                <h2>{t(groups[group])}</h2>
                <div className="guide-grid">
                  {cards.map((step) => (
                    <article key={step.id} className="guide-section-card">
                      <div className="guide-card-top">
                        <div className="guide-icon"><step.icon size={21} aria-hidden="true" /></div>
                        {viewed.includes(step.id) && <span className="guide-viewed"><Check size={14} aria-hidden="true" />{t(copy.viewed)}</span>}
                      </div>
                      <h3>{t(step.title)}</h3>
                      <p>{t(step.description)}</p>
                      <button type="button" className="guide-deeplink" onClick={() => {
                        visit(step);
                        setDestination(step);
                        go(step.view);
                      }}>{t(copy.go)}{language === "ar" ? <ChevronLeft size={17} aria-hidden="true" /> : <ChevronRight size={17} aria-hidden="true" />}</button>
                    </article>
                  ))}
                </div>
              </section>
            );
          })}
        </section>
      )}
      {index !== null && (
        <Tour steps={steps} index={index} ready={steps[index].view === view} language={language}
          change={setLanguage} move={move} finish={finish} />
      )}
    </>
  );
}
