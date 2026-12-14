"use client";

import { useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { importedOptionIsCorrect } from "../../imported-answers";
import { normalizedAnswer, resolveChoiceAnswers, quizKind, quizAnswerIsCorrect } from "../../quiz-answers";
import ThemePicker from "../../components/ThemePicker";
import StudyFigures from "../../components/StudyFigures";
import AnswerExplanation, { type ExplanationCard } from "../../components/AnswerExplanation";
import { choiceLabel } from "../../choice-labels";
import { applyTheme, DEFAULT_THEME, GUEST_THEME_STORAGE_KEY, normalizeTheme, readInitialTheme, THEME_STORAGE_KEY, SESSION_STORAGE_KEY, type Theme } from "../../community/themes";
import { communityApi } from "../../community/api";
import type { Bootstrap, Profile } from "../../community/types";
import { ArrowUpRight, BookOpen, Check, ChevronLeft, ChevronRight, CircleHelp, ExternalLink, Maximize2, Minimize2, RotateCcw, Share2 } from "lucide-react";

type SharedCard = ExplanationCard & { practice_repeat?: boolean; question: string; answer: string; options?: string[]; option_labels?: string[]; correct_answer?: string; correct_answers?: string[]; source_refs?: string[]; imported?: boolean; answer_origin?: "provided" | "inferred"; images?: string[]; image_labels?: string[]; image_captions?: string[]; quiz_type?: "multiple_choice" | "checkbox" | "identification" | "matching"; matching_prompts?: string[]; matching_options?: string[]; matching_pairs?: { prompt: string; answer: string }[] };
type SharedSet = { title: string; type: string; items: SharedCard[]; sources?: { title: string; url: string }[] };
type AnswerState = { selected: string | null; selectedMany: string[]; matches: Record<string, string>; revealed: boolean };
const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "").replace(/\/$/, "");
const emptyAnswer = (): AnswerState => ({ selected: null, selectedMany: [], matches: {}, revealed: false });
const typeNames: Record<string, string> = { flashcards: "Flashcards", multiple_choice: "Multiple choice", checkbox: "Select all that apply", identification: "Identification", same_as_source: "Same type as the questionnaire" };

export default function SharedStudySetPage() {
  const params = useParams<{ token: string }>();
  const token = params.token;
  const [studySet, setStudySet] = useState<SharedSet | null>(null);
  const [error, setError] = useState("");
  const [canRetryLoad, setCanRetryLoad] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [index, setIndex] = useState(0);
  const [responses, setResponses] = useState<AnswerState[]>([]);
  const [theme, setTheme] = useState<Theme>(DEFAULT_THEME);
  const [themeError, setThemeError] = useState("");
  const themeChanged = useRef(false);
  const themeProfile = useRef<Profile | null>(null);
  const themeSaveQueue = useRef<Promise<void>>(Promise.resolve());
  const [fullscreen, setFullscreen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const quizPanel = useRef<HTMLElement>(null);

  useEffect(() => {
    let saved = DEFAULT_THEME;
    try { saved = readInitialTheme(localStorage); } catch { /* Device storage is optional. */ }
    setTheme(applyTheme(saved));
    let alive = true;
    try {
      const session = localStorage.getItem(SESSION_STORAGE_KEY);
      if (session && API_BASE) void communityApi<Bootstrap>(session, "/bootstrap").then(data => {
        if (!alive) return;
        themeProfile.current = data.profile;
        if (data.profile?.theme && !themeChanged.current) {
          const accountTheme = applyTheme(data.profile.theme);
          setTheme(accountTheme);
          try { localStorage.setItem(THEME_STORAGE_KEY, accountTheme); } catch { /* Optional device preference. */ }
        }
      }).catch(() => {});
    } catch { /* Public study links also work without account storage. */ }
    const onFullscreen = () => setFullscreen(document.fullscreenElement === quizPanel.current);
    document.addEventListener("fullscreenchange", onFullscreen);
    return () => { alive = false; document.removeEventListener("fullscreenchange", onFullscreen); };
  }, []);

  useEffect(() => {
    if (!focusMode) return;
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement as HTMLElement | null;
    document.body.style.overflow = "hidden";
    quizPanel.current?.focus();
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFocusMode(false);
      if (event.key === "Tab") {
        const controls = Array.from(quizPanel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]') || []);
        const first = controls[0], last = controls[controls.length - 1];
        if (!first) return;
        if (event.shiftKey && (document.activeElement === first || document.activeElement === quizPanel.current)) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && (document.activeElement === last || document.activeElement === quizPanel.current)) { event.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener("keydown", close);
    return () => { document.body.style.overflow = previousOverflow; window.removeEventListener("keydown", close); previousFocus?.focus(); };
  }, [focusMode]);

  useEffect(() => {
    setStudySet(null); setError(""); setCanRetryLoad(false); setIndex(0); setResponses([]);
    if (!token || !API_BASE) { setError("This share link is unavailable."); return; }
    const controller = new AbortController();
    fetch(`${API_BASE}/api/shared/${encodeURIComponent(token)}`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok && response.status !== 404) setCanRetryLoad(true);
        if (!response.ok) throw new Error(response.status === 404 ? "This link is invalid or the owner turned it off." : "The shared set could not be loaded. Please try again.");
        const data: SharedSet = await response.json();
        if (!Array.isArray(data.items) || !data.items.length) throw new Error("This shared set has no available questions. Ask its owner to share it again.");
        const defaults = Array.from({ length: data.items.length }, emptyAnswer);
        try {
          const saved = JSON.parse(sessionStorage.getItem(`dawnstudy_shared_progress_v1:${token}`) || "null");
          if (Array.isArray(saved)) {
            for (let item = 0; item < Math.min(saved.length, defaults.length); item += 1) {
              const responseState = saved[item];
              if (responseState && typeof responseState === "object") {
                const kind = quizKind(data.items[item], data.type);
                const written = kind === "identification" || (["multiple_choice", "checkbox"].includes(kind) && !data.items[item].options?.length);
                defaults[item] = {
                  selected: typeof responseState.selected === "string" ? responseState.selected : null,
                  selectedMany: Array.isArray(responseState.selectedMany) ? responseState.selectedMany.filter((answer: unknown) => typeof answer === "string") : [],
                  matches: responseState.matches && typeof responseState.matches === "object" && !Array.isArray(responseState.matches) ? responseState.matches : {},
                  revealed: Boolean(responseState.revealed) && (!written || (typeof responseState.selected === "string" && Boolean(responseState.selected.trim()))),
                };
              }
            }
          }
        } catch { /* A damaged saved session starts a fresh quiz. */ }
        setResponses(defaults);
        setStudySet(data);
      })
      .catch((caught) => {
        if (controller.signal.aborted) return;
        if (caught instanceof TypeError || caught instanceof SyntaxError) {
          setCanRetryLoad(true);
          setError("The study service is temporarily unavailable. It may be waking up. Try again shortly.");
        } else setError(caught instanceof Error ? caught.message : "The shared set could not be loaded.");
      });
    return () => controller.abort();
  }, [token, loadAttempt]);

  function updateCurrentResponse(next: AnswerState) {
    const updated = responses.map((response, responseIndex) => responseIndex === index ? next : response);
    setResponses(updated);
    try { sessionStorage.setItem(`dawnstudy_shared_progress_v1:${token}`, JSON.stringify(updated)); }
    catch { /* The quiz still works when browser storage is unavailable. */ }
  }

  function restartQuiz() {
    if (!studySet) return;
    setIndex(0);
    setResponses(Array.from({ length: studySet.items.length }, emptyAnswer));
    try { sessionStorage.removeItem(`dawnstudy_shared_progress_v1:${token}`); }
    catch { /* Restarting the visible quiz does not depend on browser storage. */ }
  }

  function changeTheme(value: Theme) {
    themeChanged.current = true;
    const next = applyTheme(normalizeTheme(value));
    setTheme(next);
    setThemeError("");
    let session: string | null = null;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
      session = localStorage.getItem(SESSION_STORAGE_KEY);
      if (!session) localStorage.setItem(GUEST_THEME_STORAGE_KEY, next);
    } catch { /* The theme still changes when storage is unavailable. */ }
    if (session && API_BASE) {
      const token = session;
      themeSaveQueue.current = themeSaveQueue.current.then(async () => {
        const profile = themeProfile.current || (await communityApi<Bootstrap>(token, "/bootstrap")).profile;
        if (profile?.onboarded) themeProfile.current = await communityApi<Profile>(token, "/profile", { ...profile, theme: next }, "PUT");
      }).catch(() => { setThemeError("Theme updated on this device. Your account preference could not be saved."); });
    }
  }

  async function toggleFullscreen() {
    if (focusMode) { setFocusMode(false); return; }
    if (document.fullscreenElement === quizPanel.current) { await document.exitFullscreen(); return; }
    try {
      if (!quizPanel.current?.requestFullscreen) { setFocusMode(true); return; }
      await quizPanel.current.requestFullscreen();
    } catch { setFocusMode(true); }
  }

  function responseIsCorrect(item: SharedCard, saved: AnswerState | undefined) {
    if (!saved?.revealed || !studySet) return false;
    const kind = quizKind(item, studySet.type);
    return quizAnswerIsCorrect(item, studySet.type, kind === "matching" ? saved.matches : kind === "checkbox" && item.options?.length ? saved.selectedMany : saved.selected);
  }

  function scoreable(item: SharedCard) {
    if (!studySet) return false;
    return ["multiple_choice", "checkbox", "identification", "matching"].includes(quizKind(item, studySet.type));
  }

  const card = studySet?.items[index];
  const response = responses[index] || emptyAnswer();
  const cardType = card && studySet ? quizKind(card, studySet.type) : undefined;
  const choiceMode = cardType === "multiple_choice" || cardType === "checkbox";
  const rawExpectedAnswer = String(card?.correct_answer || card?.answer || "");
  const resolvedExpectedAnswers = resolveChoiceAnswers(rawExpectedAnswer, card?.options || []);
  const expectedAnswer = card?.imported ? rawExpectedAnswer : resolvedExpectedAnswers.length ? resolvedExpectedAnswers.join(" | ") : rawExpectedAnswer;
  const expectedAnswers = (resolvedExpectedAnswers.length ? resolvedExpectedAnswers : rawExpectedAnswer.split("|")).map(normalizedAnswer).filter(Boolean);
  const isCorrect = (option: string) => card?.imported ? importedOptionIsCorrect(card, option) : expectedAnswers.includes(normalizedAnswer(option));
  const checkboxMode = cardType === "checkbox";
  const identificationMode = cardType === "identification";
  const scoreableCount = studySet ? studySet.items.filter(scoreable).length : 0;
  const answeredCount = studySet ? studySet.items.reduce((count, item, itemIndex) => count + (scoreable(item) && responses[itemIndex]?.revealed ? 1 : 0), 0) : 0;
  const reviewedCount = responses.filter((item) => item.revealed).length;
  const correctCount = studySet ? studySet.items.reduce((count, item, itemIndex) => count + (responseIsCorrect(item, responses[itemIndex]) ? 1 : 0), 0) : 0;
  const completedCount = scoreableCount ? answeredCount : reviewedCount;
  const progress = studySet?.items.length ? Math.round(completedCount / studySet.items.length * 100) : 0;
  const currentIsCorrect = card ? responseIsCorrect(card, response) : false;

  function move(nextIndex: number) {
    if (!studySet) return;
    setIndex(Math.max(0, Math.min(studySet.items.length - 1, nextIndex)));
  }

  return <main className="shared-shell">
    <header className="shared-site-header">
      <a className="shared-logo" href="/" aria-label="Dawnstudy by Devon home"><svg viewBox="0 0 42 42" aria-hidden="true"><path d="M6 27h30M9 33h24"/><path d="M11 25a10 10 0 0 1 20 0"/><path d="M21 5v4M7 11l3 3M35 11l-3 3M3 22h4M35 22h4"/></svg><span>dawn<strong>study</strong><small>by Devon</small></span></a>
      <div className="shared-header-actions"><span className="shared-room-label"><Share2 size={15}/> A shared study room</span><ThemePicker value={theme} onChange={changeTheme}/><a className="shared-desk-link" href="/">My study desk <ArrowUpRight size={17}/></a></div>
    </header>
    {themeError && <p className="shared-theme-notice" role="status">{themeError}</p>}
    {error ? <section className="shared-empty"><span className="shared-empty-icon"><CircleHelp size={29}/></span><p className="shared-eyebrow">LINK UNAVAILABLE</p><h1>{canRetryLoad ? "This study room is taking a moment." : "This study room is closed."}</h1><p>{error}</p>{canRetryLoad && <button type="button" className="shared-primary-button" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>Try again <RotateCcw size={17}/></button>}<a className="shared-primary-button" href="/">Go to Dawnstudy <ArrowUpRight size={17}/></a></section> : !studySet || !card ? <section className="shared-empty"><span className="shared-loading-sun"/><p className="shared-eyebrow">GETTING THINGS READY</p><h1>A little focus is on its way.</h1><p>Opening your classmate’s study set…</p></section> : <div className="shared-workspace">
      <aside className="shared-progress-rail">
        <p className="shared-eyebrow">SHARED BY A CLASSMATE</p>
        <h1>{studySet.title}</h1>
        <p className="shared-set-meta">{studySet.items.length} questions <span/> {typeNames[studySet.type] || studySet.type.replaceAll("_", " ")}</p>
        <div className="shared-session-progress">
          <div className="shared-progress-ring"><svg viewBox="0 0 100 100" aria-hidden="true"><circle className="shared-ring-track" cx="50" cy="50" r="43"/><circle className="shared-ring-fill" cx="50" cy="50" r="43" strokeDasharray={270.18} strokeDashoffset={270.18 * (1 - progress / 100)}/></svg><strong>{progress}<span>%</span></strong></div>
          <div><small>YOUR SESSION</small><strong>{completedCount} <span>of {studySet.items.length}</span></strong><p>{scoreableCount ? "questions answered" : "cards reviewed"}</p></div>
        </div>
        {scoreableCount > 0 && <div className="shared-score-line"><span>Correct answers</span><strong>{correctCount}<small> / {answeredCount || "—"}</small></strong></div>}
        <div className="shared-question-map"><div className="shared-map-heading"><h2>Find a question</h2><span>{index + 1} / {studySet.items.length}</span></div><div className="shared-question-grid">{studySet.items.map((item, itemIndex) => {
          const saved = responses[itemIndex];
          const marked = saved?.revealed;
          const canScore = scoreable(item);
          return <button type="button" key={itemIndex} className={[itemIndex === index ? "is-current" : "", marked ? "is-complete" : "", marked && canScore ? responseIsCorrect(item, saved) ? "is-correct" : "is-wrong" : ""].filter(Boolean).join(" ")} aria-label={`Go to question ${itemIndex + 1}${marked ? ", answered" : ""}`} aria-current={itemIndex === index ? "step" : undefined} onClick={() => move(itemIndex)}>{String(itemIndex + 1).padStart(2, "0")}</button>;
        })}</div></div>
        <button className="shared-restart" type="button" onClick={restartQuiz}><RotateCcw size={17}/> Restart this quiz</button>
        <p className="shared-save-note"><BookOpen size={17}/><span>Your answers stay here when you go back to a previous question.</span></p>
      </aside>
      <section className="shared-quiz-column" aria-label="Shared quiz">
        <section ref={quizPanel} className={`shared-exercise ${focusMode ? "shared-focus-mode" : ""}`} tabIndex={-1} role={focusMode ? "dialog" : undefined} aria-modal={focusMode ? true : undefined} aria-label={focusMode ? "Quiz fullscreen" : "Quiz questions"}>
          <div className="shared-exercise-toolbar"><span><i/> {typeNames[studySet.type] || "Study session"}</span><button className="shared-fullscreen" type="button" onClick={() => void toggleFullscreen()} aria-pressed={fullscreen || focusMode}>{fullscreen || focusMode ? <Minimize2 size={18}/> : <Maximize2 size={18}/>}<span>{fullscreen || focusMode ? "Exit fullscreen" : "Quiz fullscreen"}</span></button></div>
          <article className="shared-question-card">
            <div className="shared-question-top"><span>QUESTION {String(index + 1).padStart(2, "0")}</span><span>{String(index + 1).padStart(2, "0")}<i>/</i>{String(studySet.items.length).padStart(2, "0")}</span></div>
            {card.practice_repeat && <p className="shared-answer-hint">Repeat for practice</p>}
            <h2>{card.question}</h2>
            <p className="shared-answer-hint">{cardType === "matching" ? "Match each item with its description." : choiceMode && card.options?.length ? checkboxMode ? "Select every answer that applies, then check your choices." : "Choose the best answer below." : identificationMode || choiceMode ? "Recall the answer and type it below." : "Think it through, then reveal the answer when you’re ready."}</p>
            <StudyFigures card={card}/>
            {cardType === "matching" ? <>
              <div className="matching-rows shared-matching-rows">{(card.matching_prompts || []).map((prompt, promptIndex) => <label className="matching-row" key={`${promptIndex}-${prompt}`}><span>{prompt}</span><select value={response.matches[prompt] || ""} disabled={response.revealed} onChange={(event) => updateCurrentResponse({ ...response, matches: { ...response.matches, [prompt]: event.target.value } })}><option value="">Choose a match</option>{(card.matching_options || []).map((option, optionIndex) => <option key={`${optionIndex}-${option}`} value={option} disabled={Object.entries(response.matches).some(([otherPrompt, selected]) => otherPrompt !== prompt && selected === option)}>{choiceLabel(card, optionIndex)}. {option}</option>)}</select></label>)}</div>
              {!response.revealed && <button className="shared-primary-button shared-check-button" type="button" disabled={!(card.matching_prompts || []).length || !(card.matching_prompts || []).every((prompt) => Boolean(response.matches[prompt]))} onClick={() => updateCurrentResponse({ ...response, revealed: true })}>Check matches <Check size={17}/></button>}
            </> : choiceMode && card.options?.length ? <>
              <div className="shared-options" role="group" aria-label={checkboxMode ? "Select all correct answers" : "Choose an answer"}>{card.options.map((option, optionIndex) => {
                const correct = isCorrect(option);
                const picked = checkboxMode ? response.selectedMany.includes(option) : response.selected === option;
                const status = response.revealed ? correct ? "is-correct" : picked ? "is-wrong" : "" : picked ? "is-picked" : "";
                return <button type="button" key={`${optionIndex}-${option}`} className={`shared-option ${status}`} disabled={response.revealed} aria-pressed={picked} onClick={() => checkboxMode ? updateCurrentResponse({ ...response, selectedMany: picked ? response.selectedMany.filter((item) => item !== option) : [...response.selectedMany, option] }) : updateCurrentResponse({ ...response, selected: option, revealed: true })}><i className={checkboxMode ? "is-checkbox" : ""}>{choiceLabel(card, optionIndex)}</i><span>{option}</span>{response.revealed && correct && <Check size={19}/>}</button>;
              })}</div>
              {checkboxMode && !response.revealed && <button className="shared-primary-button shared-check-button" type="button" disabled={!response.selectedMany.length} onClick={() => updateCurrentResponse({ ...response, revealed: true })}>Check my answers <Check size={17}/></button>}
            </> : identificationMode || choiceMode ? <form className="shared-written-answer" onSubmit={(event) => { event.preventDefault(); if (response.selected?.trim() && !response.revealed) updateCurrentResponse({ ...response, revealed: true }); }}><label htmlFor="shared-identification">{checkboxMode ? card.imported ? "Your answers (one per line)" : "Your answers (separate with |)" : "Your answer"}</label>{checkboxMode ? <textarea id="shared-identification" value={response.selected || ""} disabled={response.revealed} placeholder="Type the answers you think apply…" rows={3} onChange={(event) => updateCurrentResponse({ ...response, selected: event.target.value })}/> : <input id="shared-identification" value={response.selected || ""} disabled={response.revealed} placeholder="Type the term or concept…" autoComplete="off" onChange={(event) => updateCurrentResponse({ ...response, selected: event.target.value })}/>} {!response.revealed && <button className="shared-primary-button" type="submit" disabled={!response.selected?.trim()}>Check my answer <Check size={17}/></button>}</form> : <button className={`shared-reveal ${response.revealed ? "is-revealed" : ""}`} onClick={() => updateCurrentResponse({ ...response, revealed: !response.revealed })}><span>{response.revealed ? "THE ANSWER" : "READY WHEN YOU ARE"}</span><strong>{response.revealed ? card.answer : "Reveal the answer"}</strong>{!response.revealed && <ArrowUpRight size={22}/>}</button>}
            {response.revealed && (choiceMode || identificationMode || cardType === "matching") && <div className={`shared-answer-feedback ${currentIsCorrect ? "is-correct" : "is-wrong"}`} role="status"><span>{currentIsCorrect ? <Check size={19}/> : <CircleHelp size={19}/>}</span><div><strong>{currentIsCorrect ? "You’ve got it." : "Keep this one in mind."}</strong>{!currentIsCorrect && <p>{cardType === "matching" ? "Correct matches: " : checkboxMode ? "Correct answers: " : "Correct answer: "}{cardType === "matching" ? (card.matching_pairs || []).map((pair) => `${pair.prompt} — ${pair.answer}`).join(" · ") : expectedAnswer}</p>}</div></div>}
            <AnswerExplanation card={card} revealed={response.revealed} className="shared-explanation"/>
            {card.source_refs?.length ? <div className="shared-citations"><span>FROM THE MATERIAL</span><div>{card.source_refs.map((source) => <small key={source}>{source.replace(/^AI-extracted YouTube notes · [0-9:]+$/, "AI-extracted YouTube notes")}</small>)}</div></div> : null}
            <div className="shared-navigation"><button className="shared-nav-button" disabled={index === 0} onClick={() => move(index - 1)}><ChevronLeft size={18}/> Previous</button><span>{response.revealed ? <><Check size={14}/> Answer saved</> : "One question at a time."}</span><button className="shared-nav-button is-next" disabled={index >= studySet.items.length - 1} onClick={() => move(index + 1)}>Next question <ChevronRight size={18}/></button></div>
          </article>
        </section>
        {studySet.sources?.length ? <section className="shared-web-sources"><div><ExternalLink size={18}/><h2>Explore the source material</h2></div>{studySet.sources.map((source) => <a key={source.url} href={source.url} target="_blank" rel="noreferrer"><span>{source.title}</span><ArrowUpRight size={17}/></a>)}</section> : null}
        <p className="shared-session-note">Saved on this device for this quiz session. The owner can turn this link off at any time.</p>
      </section>
    </div>}
    <footer className="shared-site-footer"><span>by Devon</span><a href="/">dawnstudy <ArrowUpRight size={14}/></a></footer>
  </main>;
}
