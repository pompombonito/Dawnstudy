"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { importedAnswerMatches, importedOptionIsCorrect } from "./imported-answers";
import { normalizedAnswer, resolveChoiceAnswers as choiceAnswerOptions, quizKind, quizAnswerIsCorrect } from "./quiz-answers";
import Avatar from "./components/Avatar";
import DesktopSignIn from "./components/DesktopSignIn";
import QuestionCountDialog from "./components/QuestionCountDialog";
import StudyFigures from "./components/StudyFigures";
import AnswerExplanation, { type ExplanationCard } from "./components/AnswerExplanation";
import { choiceLabel } from "./choice-labels";
import ThemePicker from "./components/ThemePicker";
import { applyTheme, normalizeTheme, readInitialTheme, THEME_STORAGE_KEY } from "./community/themes";
import { useCommunity } from "./community/useCommunity";
import { communityApi } from "./community/api";
import type { Theme } from "./community/types";
import dynamic from "next/dynamic";

import CompanionDock from "./community/CompanionDock";

import WorkspaceNavigation, { UploadMark, Wordmark, type WorkspaceView } from "./components/WorkspaceNavigation";
import { finishGenerationJob, chooseQuestionCount, cancelGenerationJob, findGenerationJob, generationReadyText, generationRetryText, mergeGenerationStatus, GenerationCancelledError, GenerationJobError, GenerationJobMissingError, pollGenerationJob, startGenerationJob, QuestionnaireTypeMismatchError, type GenerationJob, type GenerationStatus, type QuestionnaireMismatchPreview } from "./generation-jobs";
import { deleteUnsyncedStudyDraft, getUnsyncedStudyDraft, saveUnsyncedStudyDraft } from "./unsynced-study-drafts";
import { captureGenerationRequest, deletePendingGenerationRequest, generationCheckpointRevision, getPendingGenerationRequest, restoreGenerationForm, savePendingGenerationRequest, updatePendingGenerationRequest, type PendingGenerationRequest } from "./pending-generation";
import {
  AlarmClock, ArrowLeftRight, BookOpen, Check, CheckSquare, ChevronLeft, ChevronRight, CircleHelp, Clock3,
  CloudUpload, Copy, Cpu, ExternalLink, FileImage, FileText, Flag, Globe2, Layers3, LogOut, Mic,
  MicOff, Maximize2, Minimize2, Plus, Send, Share2, Sparkles, Trash2, UserRound,
  Search, Volume2, X, ArrowUpRight, ArrowRight, FolderOpen, ChevronDown, Users, Gamepad2, Youtube,
} from "lucide-react";

type Kind = "flashcards" | "multiple_choice" | "checkbox" | "identification" | "same_as_source";
type Card = ExplanationCard & { practice_repeat?: boolean; card_id?: string; question: string; answer: string; options?: string[]; option_labels?: string[]; correct_answer?: string; correct_answers?: string[]; source_refs?: string[]; imported?: boolean; answer_origin?: "provided" | "inferred"; images?: string[]; image_labels?: string[]; image_captions?: string[]; questionnaire_index?: number; quiz_type?: "multiple_choice" | "checkbox" | "identification" | "matching"; questionnaire_type_confirmed?: boolean; questionnaire_type_policy?: "convert" | "mixed"; matching_prompts?: string[]; matching_options?: string[]; matching_pairs?: { prompt: string; answer: string }[]; statement_combinations?: boolean };
type QuizBlueprint = {
  title: string;
  topics: { id: string; title: string; description: string; weight: number; group: string }[];
};
type BlueprintCoverage = { topic_id: string; requested: number; completed: number }[];
type StudySet = { id: string; title: string; type: Kind; items: Card[]; sources?: { title: string; url: string }[]; source_url?: string; include_images?: boolean; created_at: string; material_fingerprint?: string; page_ranges?: Record<string, string>; focus_topic?: string; previous_question_count?: number; model?: string; models_used?: string[]; fallback?: { from: string; to: string; reason: string } | null; incomplete?: boolean; requested_count?: number; questionnaire_type_confirmed?: boolean; questionnaire_type_policy?: "convert" | "mixed" | null; notices?: string[]; usage?: { remaining: number | null; limit: number | null; resets_at: string | null; unlimited?: boolean }; statement_combinations?: boolean; quiz_blueprint?: QuizBlueprint | null; blueprint_coverage?: BlueprintCoverage };
type ActiveShare = { set_id: string; title: string; token: string; created_at: string };
type ReviewItem = { study_set_id: string; study_set_title: string; type: Kind; card: Card; retried?: boolean; intervals: { again: string; hard: string; good: string; easy: string } };
type Progress = { total_reviews: number; reviewed_today: number; accuracy: number; current_streak: number; best_streak: number; due_count: number; total_cards: number; week: { date: string; reviews: number }[] };
type Account = { id: string; username: string; email: string; display_name: string };
type LoginResult = { token: string; user: Account };
type ModelOption = { id: string; provider: string; name: string };
type MaterialSearchResult = { title: string; url: string; snippet: string; file_type: string };
type PracticeAnswer = string | string[] | Record<string, string> | null;
function LoadingView() {
  return <p role="status" className="view-loading"><span className="spinner"/> Loading…</p>;
}
const ProfilePage = dynamic(() => import("./community/ProfilePage"), { loading: LoadingView });
const FriendsPage = dynamic(() => import("./community/FriendsPage"), { loading: LoadingView });
const GameRoom = dynamic(() => import("./community/GameRoom"), { loading: LoadingView });
const Agreement = dynamic(() => import("./community/Agreement"), { loading: LoadingView });
const Onboarding = dynamic(() => import("./community/Onboarding"), { loading: LoadingView });
type GenerationResult = StudySet & { auto_model?: string; auto_reason?: string; persistence_error?: string; continued_set_id?: string };
type PendingGeneration = { job_id: string; base?: StudySet };
type VoiceMode = "multiple_choice" | "identification" | "open_ended" | "enumeration";
type VoicePersona = "warm_tutor" | "calm_mentor" | "energetic_coach" | "clear_lecturer";

type GoogleIdResponse = { credential: string };
type VoiceTurn = { role: "user" | "assistant"; content: string };
type GoogleIdentity = {
  initialize: (config: { client_id: string; callback: (response: GoogleIdResponse) => void }) => void;
  renderButton: (element: HTMLElement, options: Record<string, string | number | boolean>) => void;
};
declare global { interface Window { google?: { accounts: { id: GoogleIdentity } } } }

const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "").replace(/\/$/, "");
const GOOGLE_CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || "";
const TOKEN_KEY = "dawnstudy_session_v1";
const THEME_KEY = THEME_STORAGE_KEY;
const VOICE_PERSONA_KEY = "dawnstudy_voice_persona_v1";
const VOICE_DEVICE_KEY = "dawnstudy_device_voice_v1";
const GENERATION_KEY = "dawnstudy_generation_v1:";

function pendingGeneration(userId: string): PendingGeneration | null {
  try {
    const value = JSON.parse(localStorage.getItem(GENERATION_KEY + userId) || "null");
    if (typeof value?.job_id !== "string") return null;
    const base = value.base && typeof value.base.id === "string" && Array.isArray(value.base.items)
      && value.base.items.every((item: Card) => typeof item?.question === "string") ? value.base as StudySet : undefined;
    return { job_id: value.job_id, base };
  } catch { return null; }
}

function rememberGeneration(userId: string, pending: PendingGeneration | null) {
  try {
    if (pending) localStorage.setItem(GENERATION_KEY + userId, JSON.stringify(pending));
    else localStorage.removeItem(GENERATION_KEY + userId);
  } catch { /* Account job discovery also works when device storage is unavailable. */ }
}
const supportedFiles = new Set(["pdf", "pptx", "docx", "txt", "md", "png", "jpg", "jpeg", "webp"]);
const maxFileBytes = 64 * 1024 * 1024;
const maxPastedTranscript = 500_000;
const youtubeHosts = new Set([
  "youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com",
  "youtu.be", "youtube-nocookie.com", "www.youtube-nocookie.com",
]);

function youtubeVideoLink(value: string): string | null {
  const text = value.trim();
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : "https://" + text);
    if (!["https:", "http:"].includes(url.protocol) || url.port || url.username || url.password) return null;
    const host = url.hostname.replace(/\.$/, "");
    if (!youtubeHosts.has(host)) return null;
    const shortPath = url.pathname.match(/^\/([\w-]{11})\/?$/);
    const videoPath = url.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]{11})\/?$/);
    const id = host === "youtu.be" ? shortPath?.[1]
      : url.pathname === "/watch" ? url.searchParams.get("v") : videoPath?.[1];
    return id && /^[\w-]{11}$/.test(id) ? "https://www.youtube.com/watch?v=" + id : null;
  } catch {
    return null;
  }
}
function questionLabel(count: number) {
  return count + (count === 1 ? " question" : " questions");
}

function MaterialCitations({ card, url }: { card: Card; url?: string }) {
  if (!card.source_refs?.length) return null;
  const video = url && youtubeVideoLink(url);
  // Only new, duration-bounded estimates use the ~ marker. Older AI
  // timestamps and reads without player metadata link to the video itself.
  const refs = new Set(card.source_refs.map(source =>
    video && source.startsWith("AI-extracted YouTube notes · ") && !source.includes("~")
      ? "AI-extracted YouTube notes" : source));
  return <div className="material-citations"><strong>From your material</strong>
    {Array.from(refs, source => {
      const time = source.match(/^(?:YouTube captions · |AI-extracted YouTube notes · ~)((?:\d+:)?[0-5]\d:[0-5]\d)$/);
      if (!video || (!time && source !== "AI-extracted YouTube notes")) return <span key={source}>{source}</span>;
      const seconds = time?.[1].split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
      return <a key={source} href={seconds === undefined ? video : video + "&t=" + seconds + "s"} target="_blank" rel="noreferrer">
        {source} <ExternalLink size={13} aria-hidden="true"/>
      </a>;
    })}
  </div>;
}

const maxCombinedFileBytes = 80 * 1024 * 1024;
const maxQuizBlueprintBytes = 10 * 1024 * 1024;
const voicePersonas: { id: VoicePersona; name: string; rate: number; pitch: number }[] = [
  { id: "warm_tutor", name: "Warm tutor", rate: 0.96, pitch: 1.04 },
  { id: "calm_mentor", name: "Calm mentor", rate: 0.88, pitch: 0.92 },
  { id: "energetic_coach", name: "Energetic coach", rate: 1.08, pitch: 1.12 },
  { id: "clear_lecturer", name: "Clear lecturer", rate: 0.94, pitch: 0.98 },
];
const types: { id: Kind; title: string; detail: string; icon: typeof Layers3 }[] = [
  { id: "flashcards", title: "Flashcards", detail: "Quick question & answer pairs", icon: Layers3 },
  { id: "multiple_choice", title: "Multiple choice", detail: "Choose the best answer", icon: CircleHelp },
  { id: "checkbox", title: "Select all that apply", detail: "Find every correct answer", icon: CheckSquare },
  { id: "identification", title: "Identification", detail: "Recall key terms", icon: FileText },
  { id: "same_as_source", title: "Same type as the questionnaire", detail: "Keep multiple choice and matching questions", icon: ArrowLeftRight },
];

function ageLabel(value: string) {
  const elapsed = Math.max(0, Date.now() - new Date(value).getTime());
  const minutes = Math.floor(elapsed / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "Yesterday" : `${days}d ago`;
}

function shuffleItems<T>(items: T[]) {
  const shuffled = [...items];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[swap]] = [shuffled[swap], shuffled[index]];
  }
  return shuffled;
}

async function responseError(response: Response) {
  try {
    const body = await response.json();
    return body.detail || body.error || `Request failed (${response.status}).`;
  } catch { return `Request failed (${response.status}).`; }
}

function displayCorrectAnswer(card: Card) {
  if (card.quiz_type === "matching" && card.matching_pairs?.length) {
    return card.matching_pairs.map((pair) => `${pair.prompt} — ${pair.answer}`).join(" · ");
  }
  const answer = card.correct_answer || card.answer;
  if (card.imported) return answer;
  const resolved = choiceAnswerOptions(answer, card.options || []);
  return resolved.length ? resolved.join(" | ") : answer;
}

function isPracticeAnswerCorrect(card: Card, type: Kind, response: PracticeAnswer | undefined) {
  return quizAnswerIsCorrect(card, type, response);
}

function displayPracticeAnswer(response: PracticeAnswer | undefined) {
  if (Array.isArray(response)) return response.join(" · ");
  if (response && typeof response === "object") return Object.entries(response).map(([prompt, answer]) => `${prompt} — ${answer}`).join(" · ") || "No answer";
  return response || "No answer";
}

function quizTypeLabel(value: string) {
  const labels: Record<string, string> = {
    flashcards: "Flashcards", multiple_choice: "Multiple choice", checkbox: "Select all that apply",
    identification: "Identification", matching: "Matching", same_as_source: "Same type as the questionnaire",
  };
  return labels[value] || value.replaceAll("_", " ");
}

function studySetTypeLabel(studySet: Pick<StudySet, "type" | "items" | "statement_combinations">) {
  if (studySet.statement_combinations) return "Statement combinations";
  if (studySet.type === "same_as_source") return quizTypeLabel(studySet.type);
  if (studySet.items.some((card) => card.quiz_type && card.quiz_type !== studySet.type)) return "Mixed question types";
  return types.find((type) => type.id === studySet.type)?.title || quizTypeLabel(studySet.type);
}

function QuizBlueprintCoverage({ blueprint, coverage }: { blueprint: QuizBlueprint; coverage: BlueprintCoverage }) {
  const byTopic = new Map(coverage.map((entry) => [entry.topic_id, entry]));
  return <details className="scope-details quiz-coverage">
    <summary><span>Quiz coverage</span><ChevronDown size={16}/></summary>
    <ul>
      {blueprint.topics.map((topic) => {
        const entry = byTopic.get(topic.id);
        if (!entry) return null;
        const remaining = Math.max(0, entry.requested - entry.completed);
        return <li key={topic.id}>
          <strong>{topic.title}</strong>
          <span>{entry.completed} of {entry.requested} ready{remaining > 0 && <span className="quiz-coverage-gap"> · {remaining} remaining</span>}</span>
        </li>;
      })}
    </ul>
  </details>;
}

function explanationGapCount(studySet: Pick<StudySet, "items">) {
  return studySet.items.filter((card) => card.imported && (card.explanation_pending || !card.explanation?.trim())).length;
}

function shuffleSavedItems(items: Card[], kind: Kind) {
  if (items.some((card) => card.imported)) return [...items];
  let previousCorrectIndex: number | null = null;
  return shuffleItems(items).map((card) => {
    const options = [...(card.options || [])];
    if (options.length < 2 || (kind !== "multiple_choice" && kind !== "checkbox")) return card;
    const correctOptions = choiceAnswerOptions(card.correct_answer || card.answer, options);
    const shuffledOptions = shuffleItems(options);
    if (kind === "multiple_choice" && correctOptions.length === 1) {
      let correctIndex = shuffledOptions.indexOf(correctOptions[0]);
      if (correctIndex === previousCorrectIndex) {
        const replacementIndex = (correctIndex + 1 + Math.floor(Math.random() * (shuffledOptions.length - 1))) % shuffledOptions.length;
        [shuffledOptions[correctIndex], shuffledOptions[replacementIndex]] = [shuffledOptions[replacementIndex], shuffledOptions[correctIndex]];
        correctIndex = replacementIndex;
      }
      previousCorrectIndex = correctIndex;
    }
    return {
      ...card,
      options: shuffledOptions,
      ...(correctOptions.length ? { correct_answer: correctOptions.join(" | "), answer: correctOptions.join(" | ") } : {}),
    };
  });
}

export default function Home() {
  const [selected, setSelected] = useState<Kind>("flashcards");
  const [inputMode, setInputMode] = useState<"notes" | "questionnaire">("notes");
  const [files, setFiles] = useState<File[]>([]);
  const [quizBlueprintFile, setQuizBlueprintFile] = useState<File | null>(null);
  const [statementCombinations, setStatementCombinations] = useState(false);
  const useStatementCombinations = inputMode === "notes" && selected === "multiple_choice" && statementCombinations;
  const [pageRanges, setPageRanges] = useState<Record<string, string>>({});
  const [websitePageRange, setWebsitePageRange] = useState("");
  const [focusTopic, setFocusTopic] = useState("");
  const [sourceMode, setSourceMode] = useState<"file" | "website" | "youtube">("file");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [transcript, setTranscript] = useState("");
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [finderTopic, setFinderTopic] = useState("");
  const [finderSubject, setFinderSubject] = useState("");
  const [finderTitle, setFinderTitle] = useState("");
  const [finderTags, setFinderTags] = useState("");
  const [finderResults, setFinderResults] = useState<MaterialSearchResult[]>([]);
  const [finderBusy, setFinderBusy] = useState(false);
  const [finderError, setFinderError] = useState("");
  const [finderSearched, setFinderSearched] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [web, setWeb] = useState(false);
  const [includeImages, setIncludeImages] = useState(false);
  const [modelChoice, setModelChoice] = useState("auto");
  const [questionCount, setQuestionCount] = useState(10);
  const [difficulty, setDifficulty] = useState<"easy" | "medium" | "hard">("medium");
  const [models, setModels] = useState<ModelOption[]>([]);
  const [theme, setTheme] = useState<Theme>("classic-light");
  const themeSaveQueue = useRef<Promise<void>>(Promise.resolve());
  const themeSavesPending = useRef(0);
  const [activeView, setActiveView] = useState<WorkspaceView>("study");
  const [composerStep, setComposerStep] = useState(0);

  const [friendToOpen, setFriendToOpen] = useState("");
  const [gameSet, setGameSet] = useState("");
  const [busy, setBusy] = useState(false);
  const [continueBusy, setContinueBusy] = useState(false);
  const [finishBusy, setFinishBusy] = useState(false);
  const [repeatNotice, setRepeatNotice] = useState<{ unique: number; total: number } | null>(null);
  const [generationStatus, setGenerationStatus] = useState<GenerationStatus | null>(null);
  const [generationNeedsReconnect, setGenerationNeedsReconnect] = useState(false);
  const [generationCancelRequested, setGenerationCancelRequested] = useState(false);
  const [generationCancelBusy, setGenerationCancelBusy] = useState(false);
  const [generationCancelError, setGenerationCancelError] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [questionnaireMismatch, setQuestionnaireMismatch] = useState<QuestionnaireMismatchPreview | null>(null);
  const [result, setResult] = useState<StudySet | null>(null);
  const [current, setCurrent] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [studySelectedOptions, setStudySelectedOptions] = useState<string[]>([]);
  const [reviewSelectedOptions, setReviewSelectedOptions] = useState<string[]>([]);
  const [studyIdentificationAnswer, setStudyIdentificationAnswer] = useState("");
  const [reviewIdentificationAnswer, setReviewIdentificationAnswer] = useState("");
  const [matchingResponses, setMatchingResponses] = useState<Record<string, Record<string, string>>>({});
  const [practiceActive, setPracticeActive] = useState(false);
  const [practiceComplete, setPracticeComplete] = useState(false);
  const [practiceIndex, setPracticeIndex] = useState(0);
  const [practiceSecondsPerQuestion, setPracticeSecondsPerQuestion] = useState(30);
  const [practiceTimeLeft, setPracticeTimeLeft] = useState(0);
  const [practiceAnswers, setPracticeAnswers] = useState<PracticeAnswer[]>([]);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [voiceTopic, setVoiceTopic] = useState("");
  const [voiceMode, setVoiceMode] = useState<VoiceMode>("open_ended");
  const [voiceModelChoice, setVoiceModelChoice] = useState("auto");
  const [voicePersona, setVoicePersona] = useState<VoicePersona>("warm_tutor");
  const [deviceVoiceURI, setDeviceVoiceURI] = useState("");
  const [deviceVoices, setDeviceVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [speechAvailable, setSpeechAvailable] = useState(false);
  const [voiceMessages, setVoiceMessages] = useState<VoiceTurn[]>([]);
  const [voiceActive, setVoiceActive] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceTranscribing, setVoiceTranscribing] = useState(false);
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceDraft, setVoiceDraft] = useState("");
  const [voiceError, setVoiceError] = useState("");
  const [voiceModelUsed, setVoiceModelUsed] = useState("");
  const [voiceFallbackNote, setVoiceFallbackNote] = useState("");
  const [shareUrl, setShareUrl] = useState("");
  const [shareBusy, setShareBusy] = useState(false);
  const [activeShares, setActiveShares] = useState<ActiveShare[]>([]);
  const [siteOrigin, setSiteOrigin] = useState("");
  const [reportingCard, setReportingCard] = useState(false);
  const [reportReason, setReportReason] = useState("incorrect_answer");
  const [reportNote, setReportNote] = useState("");
  const [reportBusy, setReportBusy] = useState(false);
  const [reportedCards, setReportedCards] = useState<string[]>([]);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [reviewQueue, setReviewQueue] = useState<ReviewItem[]>([]);
  const [reviewActive, setReviewActive] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [sets, setSets] = useState<StudySet[]>([]);
  const [libraryQuery, setLibraryQuery] = useState("");
  const [libraryStatus, setLibraryStatus] = useState<"loading" | "ready" | "failed">("loading");
  const libraryRequest = useRef<AbortController | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [authToken, setAuthToken] = useState("");
  const community = useCommunity(authToken, account?.id);
  const [authOpen, setAuthOpen] = useState(false);
  const [desktopClient, setDesktopClient] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const quizBlueprintInput = useRef<HTMLInputElement>(null);
  const replaceFilesOnPick = useRef(false);
  const googleButton = useRef<HTMLDivElement>(null);
  const mediaRecorder = useRef<MediaRecorder | null>(null);
  const microphoneStream = useRef<MediaStream | null>(null);
  const recordingChunks = useRef<BlobPart[]>([]);
  const recordingTimeout = useRef<number | null>(null);
  const voiceMessagesElement = useRef<HTMLDivElement>(null);
  const practicePanel = useRef<HTMLElement>(null);
  const voiceSessionId = useRef(0);
  const generationController = useRef<AbortController | null>(null);
  const generationJobId = useRef<string | null>(null);
  const generationRequest = useRef<PendingGenerationRequest | null>(null);
  const generationCancelIntent = useRef(false);
  const generationCancelPost = useRef<string | null>(null);
  const questionnaireReviewForm = useRef<FormData | null>(null);
  const questionnaireNoticeAudio = useRef<AudioContext | null>(null);
  const questionnaireDialog = useRef<HTMLElement | null>(null);

  async function loadAccountSets(token: string) {
    if (!API_BASE) return;
    libraryRequest.current?.abort();
    const controller = new AbortController();
    libraryRequest.current = controller;
    const { signal } = controller;
    setLibraryStatus("loading");
    void loadProgress(token, signal);
    void loadActiveLinks(token, signal);
    try {
      const response = await fetch(API_BASE + "/api/study-sets", { headers: { Authorization: "Bearer " + token }, signal });
      if (!response.ok) throw new Error("Library unavailable");
      const saved: StudySet[] = await response.json();
      if (!signal.aborted) {
        setSets(saved);
        setLibraryStatus("ready");
      }
    } catch {
      if (!signal.aborted) setLibraryStatus("failed");
    }
  }

  async function loadActiveLinks(token: string, signal?: AbortSignal) {
    try {
      const response = await fetch(`${API_BASE}/api/study-shares`, { signal, headers: { Authorization: `Bearer ${token}` } });
      if (response.ok) setActiveShares(await response.json());
    } catch { /* Active links can be refreshed when the account API is available. */ }
  }

  async function loadProgress(token: string, signal?: AbortSignal) {
    try {
      const response = await fetch(`${API_BASE}/api/progress`, { signal, headers: { Authorization: `Bearer ${token}` } });
      if (response.ok) setProgress(await response.json());
    } catch { /* Progress remains available when the Sheets API is reachable again. */ }
  }

  useEffect(() => {
    setSiteOrigin(window.location.origin);
    try {
      if (new URLSearchParams(location.search).get("desktop") === "1") sessionStorage.setItem("dawnstudy_desktop", "1");
      setDesktopClient(sessionStorage.getItem("dawnstudy_desktop") === "1");
    } catch { setDesktopClient(new URLSearchParams(location.search).get("desktop") === "1"); }
    let initialTheme: Theme = "classic-light";
    let token: string | null = null;
    try {
      token = localStorage.getItem(TOKEN_KEY);
      if (token) initialTheme = readInitialTheme(localStorage);
      const savedPersona = localStorage.getItem(VOICE_PERSONA_KEY) as VoicePersona | null;
      if (savedPersona && voicePersonas.some(persona => persona.id === savedPersona)) setVoicePersona(savedPersona);
      setDeviceVoiceURI(localStorage.getItem(VOICE_DEVICE_KEY) || "");
    } catch { /* Storage can be unavailable in private browsing. */ }
    setTheme(applyTheme(initialTheme));
    if (API_BASE) {
      fetch(`${API_BASE}/api/models`).then((response) => response.ok ? response.json() : null)
        .then((data) => { if (Array.isArray(data?.models)) setModels(data.models); })
        .catch(() => { /* Model list is optional; the API will explain if no model is configured. */ });
    }

    if (!token || !API_BASE) return;
    setAuthToken(token);
    fetch(`${API_BASE}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } })
      .then(async (response) => {
        if (!response.ok) throw new Error("Session expired");
        setAccount(await response.json());
      })
      .catch(() => { localStorage.removeItem(TOKEN_KEY); setAuthToken(""); setAccount(null); setActiveShares([]); restoreGuestTheme(); });
  }, []);

  useEffect(() => {
    if (!authToken || !account?.id) return;
    void restoreGeneration(authToken, account.id);
    return () => {
      generationController.current?.abort();
      generationController.current = null;
    };
  }, [authToken, account?.id]);

  useEffect(() => {
    if (!authToken || !account?.id || !generationNeedsReconnect || generationStatus?.stage === "authentication") return;
    const reconnect = () => {
      if (navigator.onLine && !generationController.current) void restoreGeneration(authToken, account.id);
    };
    const timer = window.setInterval(reconnect, 5000);
    window.addEventListener("online", reconnect);
    return () => { window.clearInterval(timer); window.removeEventListener("online", reconnect); };
  }, [authToken, account?.id, generationNeedsReconnect, generationStatus?.stage]);

  useEffect(() => {
    if (!("speechSynthesis" in window)) return;
    setSpeechAvailable(true);
    const refreshDeviceVoices = () => {
      const available = window.speechSynthesis.getVoices();
      setDeviceVoices(available);
    };
    refreshDeviceVoices();
    window.speechSynthesis.addEventListener("voiceschanged", refreshDeviceVoices);
    return () => window.speechSynthesis.removeEventListener("voiceschanged", refreshDeviceVoices);
  }, []);

  useEffect(() => {
    if (!authOpen || desktopClient || !GOOGLE_CLIENT_ID || !googleButton.current) return;
    const renderGoogleButton = () => {
      if (!window.google || !googleButton.current) return;
      googleButton.current.innerHTML = "";
      window.google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: async (response) => {
          setAuthBusy(true); setAuthError("");
          try {
            const apiResponse = await fetch(`${API_BASE}/api/auth/google`, {
              method: "POST", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ credential: response.credential }),
            });
            if (!apiResponse.ok) throw new Error(await responseError(apiResponse));
            acceptLogin(await apiResponse.json());
          } catch (caught) { setAuthError(caught instanceof Error ? caught.message : "Google sign-in failed. Please try again."); }
          finally { setAuthBusy(false); }
        },
      });
      window.google.accounts.id.renderButton(googleButton.current, { theme: "outline", size: "large", shape: "rectangular", text: "continue_with", width: Math.min(320, googleButton.current.clientWidth || 320) });
    };
    const currentScript = document.getElementById("google-identity-services") as HTMLScriptElement | null;
    if (window.google) renderGoogleButton();
    else if (currentScript) currentScript.addEventListener("load", renderGoogleButton, { once: true });
    else {
      const script = document.createElement("script");
      script.id = "google-identity-services";
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true; script.defer = true;
      script.onload = renderGoogleButton;
      script.onerror = () => { script.remove(); setAuthError("Google sign-in could not load. Check your connection and try again."); };
      document.head.appendChild(script);
    }
  }, [authOpen, desktopClient]);

  useEffect(() => {
    if (!authOpen) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const dialog = document.querySelector<HTMLElement>(".auth-modal");
    const focusFrame = window.requestAnimationFrame(() => dialog?.querySelector<HTMLButtonElement>(".modal-close")?.focus());
    const handleDialogKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setAuthOpen(false); setAuthError(""); return; }
      if (event.key !== "Tab" || !dialog) return;
      const controls = Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), iframe, [tabindex="0"]'));
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", handleDialogKey);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("keydown", handleDialogKey);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [authOpen]);

  useEffect(() => {
    if (!questionnaireMismatch) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const dialog = questionnaireDialog.current;
    const focusFrame = window.requestAnimationFrame(() => dialog?.querySelector<HTMLButtonElement>(".questionnaire-type-continue")?.focus());
    const closeReview = () => {
      questionnaireReviewForm.current = null;
      setQuestionnaireMismatch(null);
      setNotice("Questionnaire import canceled. No questions were generated or saved.");
    };
    const handleDialogKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { closeReview(); return; }
      if (event.key !== "Tab" || !dialog) return;
      const controls = Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled]), [tabindex="0"]'));
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", handleDialogKey);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("keydown", handleDialogKey);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [questionnaireMismatch]);

  useEffect(() => {
    if (!practiceActive || practiceComplete || practiceSecondsPerQuestion === 0) return;
    if (practiceTimeLeft <= 0) { setPracticeComplete(true); return; }
    const timeout = window.setTimeout(() => setPracticeTimeLeft((seconds) => seconds - 1), 1000);
    return () => window.clearTimeout(timeout);
  }, [practiceActive, practiceComplete, practiceTimeLeft, practiceSecondsPerQuestion]);

  useEffect(() => {
    const syncFullscreenState = () => setIsFullscreen(document.fullscreenElement === practicePanel.current);
    document.addEventListener("fullscreenchange", syncFullscreenState);
    return () => document.removeEventListener("fullscreenchange", syncFullscreenState);
  }, []);

  useEffect(() => {
    voiceMessagesElement.current?.scrollTo({ top: voiceMessagesElement.current.scrollHeight, behavior: "auto" });
  }, [voiceMessages]);

  async function toggleExerciseFullscreen() {
    if (document.fullscreenElement === practicePanel.current) {
      try { await document.exitFullscreen(); }
      catch { setNotice("Could not exit fullscreen. Press Esc to leave fullscreen mode."); }
      return;
    }
    if (!practicePanel.current?.requestFullscreen) {
      setNotice("Fullscreen is not supported in this browser.");
      return;
    }
    try { await practicePanel.current.requestFullscreen(); }
    catch { setNotice("Fullscreen was blocked by the browser. Use the fullscreen button to try again."); }
  }

  function acceptLogin(data: LoginResult) {
    localStorage.setItem(TOKEN_KEY, data.token);
    setAuthToken(data.token); setAccount(data.user); setActiveShares([]); setAuthOpen(false);
    setAuthError(""); setError(""); setFinderError(""); setNotice(`Welcome, ${data.user.display_name || data.user.username}. Your sets will sync to your account.`);
  }

  function selectFiles(incoming?: FileList | File[]) {
    const additions = Array.from(incoming || []);
    if (!additions.length) return;
    const valid = additions.filter((candidate) => {
      const extension = candidate.name.split(".").pop()?.toLowerCase() || "";
      return supportedFiles.has(extension) && candidate.size > 0 && candidate.size <= maxFileBytes;
    });
    const invalidCount = additions.length - valid.length;
    const next = replaceFilesOnPick.current ? [] : [...files];
    replaceFilesOnPick.current = false;
    for (const candidate of valid) {
      const duplicate = next.some((currentFile) =>
        currentFile.name === candidate.name && currentFile.size === candidate.size && currentFile.lastModified === candidate.lastModified,
      );
      if (!duplicate) next.push(candidate);
    }
    if (next.length > 5) { setError("Choose up to five files per study set."); return; }
    if (next.reduce((total, candidate) => total + candidate.size, 0) > maxCombinedFileBytes) {
      setError("Keep the combined file size under 80 MB. Each file can be up to 64 MB.");
      return;
    }
    if (!next.length) {
      setError(invalidCount ? "Choose supported, nonempty files up to 64 MB each (80 MB total)." : "Choose at least one study material.");
      return;
    }
    setSourceMode("file");
    setActiveView("study");
    setComposerStep(0);
    setFiles(next); setError(invalidCount ? "Some files were skipped. Use PDF, PPTX, DOCX, TXT, MD, or an image up to 64 MB." : ""); setNotice("");
    if (!result || (!result.incomplete && !explanationGapCount(result))) setResult(null);
    setSelectedOption(null); setStudySelectedOptions([]); setStudyIdentificationAnswer("");
  }

  function removeFile(index: number) {
    setFiles((old) => old.filter((_, position) => position !== index));
    setPageRanges((old) => Object.fromEntries(Object.entries(old).flatMap(([key, value]) => {
      const oldIndex = Number(key);
      if (oldIndex === index) return [];
      return [[String(oldIndex > index ? oldIndex - 1 : oldIndex), value]];
    })));
    setError("");
  }

  function selectQuizBlueprint(file?: File) {
    if (!file) return;
    if (!/\.pdf$/i.test(file.name) || !file.size || file.size > maxQuizBlueprintBytes) {
      setError("Choose a nonempty Table of Specifications PDF up to 10 MB.");
      return;
    }
    setQuizBlueprintFile(file);
    setError("");
  }

  useEffect(() => {
    if (authToken && community.data?.profile?.theme && !themeSavesPending.current) setColorTheme(community.data.profile.theme);
  }, [authToken, community.data?.profile?.theme]);

  useEffect(() => {
    if (!error || authOpen) return;
    const message = document.querySelector(".workspace-feedback .error-box");
    message?.scrollIntoView({ block: "nearest" });
  }, [error, authOpen]);

  const onboardingRequired = community.data?.profile?.onboarded === false;
  const accountId = account?.id;
  useEffect(() => {
    if (!accountId || !authToken || onboardingRequired) return;
    void loadAccountSets(authToken);
    return () => libraryRequest.current?.abort();
  }, [authToken, accountId, onboardingRequired]);

  function setColorTheme(nextTheme: Theme) {
    const normalized = applyTheme(normalizeTheme(nextTheme));
    setTheme(normalized);
    try {
      localStorage.setItem(THEME_KEY, normalized);

    } catch { /* Theme changes still work when device storage is unavailable. */ }
  }

  function restoreGuestTheme() {
    setTheme(applyTheme("classic-light"));

  }

  function chooseTheme(nextTheme: Theme) {
    setColorTheme(nextTheme);
    if (!community.data?.profile?.onboarded) return;
    const profile = community.data.profile;
    themeSavesPending.current += 1;
    themeSaveQueue.current = themeSaveQueue.current.catch(() => {}).then(async () => {
      try { await community.saveProfile({ ...profile, theme: nextTheme }); }
      catch (caught) { setError(caught instanceof Error ? caught.message : "Your theme changed on this device but could not be saved to your profile."); }
      finally { themeSavesPending.current -= 1; }
    });
  }

  function navigateTo(view: WorkspaceView) {

    setActiveView(view);
    requestAnimationFrame(() => {
      document.getElementById("workspace-title")?.focus({ preventScroll: true });
      window.scrollTo({ top: 0 });
    });
  }

  function goToStep(index: number) {
    setComposerStep(index);
    requestAnimationFrame(() => {
      const target = document.getElementById("creator-title");
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "nearest" });
    });
  }

  function pickStudyFiles() {
    replaceFilesOnPick.current = false;
    setActiveView("study");
    setSourceMode("file");
    setComposerStep(0);
    input.current?.click();
  }

  function pickOriginalFiles() {
    replaceFilesOnPick.current = true;
    input.current?.click();
  }

  function usePastedTranscript() {
    const text = transcript.trim();
    if ((text.match(/[\p{L}\p{N}]/gu) || []).length < 24) {
      setError("Paste a transcript with enough spoken or written material for questions.");
      return;
    }
    const source = youtubeVideoLink(websiteUrl);
    const name = source ? `YouTube transcript ${source.slice(-11)}.txt` : "Video transcript.txt";
    replaceFilesOnPick.current = true;
    selectFiles([new File([text], name, { type: "text/plain" })]);
    setPageRanges({});
    setTranscript("");
    setTranscriptOpen(false);
  }

  function beginStudySet() {
    setTranscript("");
    setTranscriptOpen(false);
    setResult(null);
    setQuizBlueprintFile(null);
    setStatementCombinations(false);
    setReviewActive(false);
    setPracticeActive(false);
    setPracticeComplete(false);
    setComposerStep(0);
    resetStudyAnswer();
    setError("");
    setNotice("");
    navigateTo("study");
  }

  function resetStudyAnswer() {
    setRevealed(false);
    setSelectedOption(null);
    setStudySelectedOptions([]);
    setStudyIdentificationAnswer("");
    setMatchingResponses({});
  }

  function resetReviewAnswer() {
    setRevealed(false);
    setSelectedOption(null);
    setReviewSelectedOptions([]);
    setReviewIdentificationAnswer("");
    setMatchingResponses({});
  }

  function navigateToLibrarySection(sectionId: string) {
    setActiveView("library");
    window.setTimeout(() => document.getElementById(sectionId)?.scrollIntoView({ behavior: "auto", block: "start" }), 60);
  }

  function generationOptions(token: string, controller: AbortController) {
    return { baseUrl: API_BASE, token, signal: controller.signal };
  }

  function resetGenerationCancellation() {
    generationJobId.current = null;
    setFinishBusy(false);
    generationCancelIntent.current = false;
    generationCancelPost.current = null;
    setGenerationCancelRequested(false);
    setGenerationCancelBusy(false);
    setGenerationCancelError("");
  }

  async function clearGenerationRecovery(userId: string) {
    const request = generationRequest.current;
    if (request?.userId !== userId) return;
    generationRequest.current = null;
    await deletePendingGenerationRequest(userId, request.requestId).catch(() => undefined);
  }

  function updateGenerationStatus(status: GenerationStatus & { checkpoint?: unknown }, controller: AbortController) {
    if (controller.signal.aborted || generationController.current !== controller) return;
    if (status.status === "cancelling" || status.status === "cancelled") {
      generationCancelIntent.current = true;
      setGenerationCancelRequested(true);
      setGenerationCancelError("");
    } else if (status.stage === "saving" || status.status === "complete") {
      generationCancelIntent.current = false;
      setGenerationCancelRequested(false);
      setGenerationCancelError("");
    }
    const request = generationRequest.current;
    setGenerationStatus((old) => mergeGenerationStatus(old, status, status.checkpoint, request?.checkpoint, request?.base));
  }

  async function requestGenerationCancellation(jobId: string, token: string, controller: AbortController) {
    if (controller.signal.aborted || generationController.current !== controller || generationCancelPost.current === jobId) return;
    generationCancelPost.current = jobId;
    setGenerationCancelBusy(true);
    setGenerationCancelError("");
    try {
      const job = await cancelGenerationJob<GenerationResult>(jobId, generationOptions(token, controller));
      if (controller.signal.aborted || generationController.current !== controller || generationJobId.current !== jobId) return;
      updateGenerationStatus(job, controller);
      return job;
    } catch {
      if (controller.signal.aborted || generationController.current !== controller || generationJobId.current !== jobId) return;
      generationCancelPost.current = null;
      generationCancelIntent.current = false;
      setGenerationCancelRequested(false);
      setGenerationCancelError("Could not confirm cancellation. We’re still checking this generation. Try Cancel generation again, or reconnect if progress pauses.");
    } finally {
      if (!controller.signal.aborted && generationController.current === controller) setGenerationCancelBusy(false);
    }
  }

  async function finishWithReadyQuestions() {
    const controller = generationController.current;
    const jobId = generationJobId.current;
    if (!controller || !jobId || !authToken || !generationStatus?.can_finish || finishBusy || generationCancelIntent.current) return;
    setFinishBusy(true);
    setGenerationCancelError("");
    try {
      await finishGenerationJob(jobId, generationOptions(authToken, controller));
      // Normal polling delivers the saved checkpoint even if the POST response is lost.
    } catch {
      if (controller.signal.aborted || generationController.current !== controller || generationJobId.current !== jobId) return;
      setGenerationCancelError("We’re checking whether your set is ready. If generation continues, you can finish early again.");
      setFinishBusy(false);
    }
  }

  async function cancelGeneration() {
    if (!account || !authToken || !generationStatus || generationStatus.stage === "saving" || generationStatus.can_cancel === false
      || finishBusy || generationCancelIntent.current || generationCancelBusy) return;
    generationCancelIntent.current = true;
    setGenerationCancelRequested(true);
    setGenerationCancelError("");
    const recovery = generationRequest.current;
    if (recovery?.userId === account.id) {
      recovery.cancelRequested = true;
      await updatePendingGenerationRequest(account.id, recovery.requestId, { cancelRequested: true }).catch(() => undefined);
    }
    const controller = generationController.current;
    if (!controller) {
      await restoreGeneration(authToken, account.id, true);
    } else if (generationJobId.current) {
      await requestGenerationCancellation(generationJobId.current, authToken, controller);
    }
    // A click during submission is remembered until the server returns its job ID.
  }

  async function acknowledgeGeneration(jobId: string, token: string, signal: AbortSignal) {
    try {
      await fetch(API_BASE + "/api/generation-jobs/" + encodeURIComponent(jobId) + "/acknowledge", {
        method: "POST", headers: { Authorization: "Bearer " + token }, signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      });
    } catch { /* The same completed set can be recovered if acknowledgement is interrupted. */ }
  }

  async function applyGenerationResult(data: GenerationResult, token: string, userId: string, signal: AbortSignal, base?: StudySet) {
    let studySet: GenerationResult = { ...data, id: data.id || crypto.randomUUID(), created_at: data.created_at || new Date().toISOString() };
    let localDraftSaved = false;
    setInputMode(data.items.some((card) => card.imported) ? "questionnaire" : "notes");
    setIncludeImages(Boolean(data.include_images));
    const legacyContinuation = base && data.continued_set_id !== base.id;
    if (legacyContinuation) {
      const target = base.requested_count || base.items.length;
      const seen = new Set<string>();
      const items = [...base.items, ...data.items].filter((item) => {
        const key = item.question.toLocaleLowerCase().trim().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
        if (!key || seen.has(key) || seen.size >= target) return false;
        seen.add(key); return true;
      });
      studySet = { ...base, ...data, id: base.id, title: base.title, created_at: base.created_at, items,
        requested_count: target, incomplete: items.length < target, page_ranges: base.page_ranges, focus_topic: base.focus_topic,
        sources: [...new Map([...(base.sources || []), ...(data.sources || [])].map((source) => [source.url, source] as const)).values()].slice(0, 20) };
    }
    if (signal.aborted) throw new DOMException("Generation monitoring stopped.", "AbortError");
    setActiveView("study"); setSelected(studySet.type); setResult(studySet); setCurrent(0);
    setQuizBlueprintFile(null);
    setStatementCombinations(false);
    resetStudyAnswer(); resetReviewAnswer(); setReviewActive(false); setPracticeActive(false); setPracticeComplete(false); setShareUrl("");
    setFocusTopic(studySet.focus_topic || "");
    if (studySet.source_url) {
      setSourceMode(youtubeVideoLink(studySet.source_url) ? "youtube" : "website");
      setWebsiteUrl(studySet.source_url); setWebsitePageRange(studySet.page_ranges?.["0"] || "");
    } else { setSourceMode("file"); setPageRanges(studySet.page_ranges || {}); }
    let synced = true;
    if (!data.id || data.persistence_error || legacyContinuation) {
      try {
        studySet = { ...studySet, items: studySet.items.map((item) => ({ ...item, card_id: item.card_id || crypto.randomUUID() })) };
        studySet = { ...studySet, persistence_error: studySet.persistence_error || "Pending account sync" };
        setResult(studySet);
        try {
          await saveUnsyncedStudyDraft(userId, studySet as unknown as Record<string, unknown>);
          localDraftSaved = true;
        } catch { /* Continue the account save even if browser storage is unavailable. */ }
        const body = JSON.stringify({ title: studySet.title, type: studySet.type, items: studySet.items,
          sources: studySet.sources || [], source_url: studySet.source_url || "", material_fingerprint: studySet.material_fingerprint,
          incomplete: studySet.incomplete || false, requested_count: studySet.requested_count || studySet.items.length,
          page_ranges: studySet.page_ranges || {}, focus_topic: studySet.focus_topic || "", include_images: Boolean(studySet.include_images),
          statement_combinations: studySet.statement_combinations, quiz_blueprint: studySet.quiz_blueprint, blueprint_coverage: studySet.blueprint_coverage });
        const headers = { "Content-Type": "application/json", Authorization: "Bearer " + token };
        const saved = await fetch(API_BASE + "/api/study-sets/" + encodeURIComponent(studySet.id), {
          method: "PUT", headers, body, signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]),
        });
        if (!saved.ok) throw new GenerationJobError(await responseError(saved), saved.status < 500 && saved.status !== 429, saved.status);
        studySet = { ...studySet, ...await saved.json(), persistence_error: undefined };
        await deleteUnsyncedStudyDraft(userId).catch(() => undefined);
        if (signal.aborted) throw new DOMException("Generation monitoring stopped.", "AbortError");
        setResult(studySet);
      } catch (caught) {
        if (signal.aborted) throw caught;
        if (caught instanceof GenerationJobError && (caught.responseStatus === 401 || caught.responseStatus === 403)) throw caught;
        synced = false;
        studySet = { ...studySet, persistence_error: caught instanceof Error ? caught.message : "Pending account sync" };
        setResult(studySet);
        setError(localDraftSaved ? "This browser kept a copy. We’ll retry saving to your library automatically."
          : "Keep this tab open while we retry saving to your library automatically.");
      }
    }
    if (signal.aborted) throw new DOMException("Generation monitoring stopped.", "AbortError");
    if (synced) setSets((old) => [studySet, ...old.filter((item) => item.id !== studySet.id && item.id !== base?.id)].slice(0, 100));
    const count = studySet.items.length;
    const requested = Math.max(count, studySet.requested_count || 0);
    const incompleteAction = studySet.quiz_blueprint
      ? "Open Quiz coverage to see the remaining topics."
      : "Continue generating to retry the remaining questions.";
    const notices = [studySet.incomplete
      ? `${count} of ${requested} questions are ${synced ? "saved" : "ready"}. ${incompleteAction}`
      : `Your study set is ready with ${questionLabel(count)}.`];
    if (data.models_used?.length) {
      notices.push("Created with " + [...new Set(data.models_used.map(id => modelName(id)))].join(", ") + ".");
    }
    if (data.notices?.length) notices.push(...data.notices);
    setNotice(notices.join(" "));
    const unique = studySet.items.filter(item => !item.practice_repeat).length;
    if (unique < count && synced) setRepeatNotice({ unique, total: count });
    void loadProgress(token);
    return synced;
  }

  async function watchGeneration(job: GenerationJob<GenerationResult>, pending: PendingGeneration, token: string, userId: string, controller: AbortController) {
    if (controller.signal.aborted || generationController.current !== controller) return;
    generationJobId.current = job.job_id;
    let request = generationRequest.current?.userId === userId ? generationRequest.current : null;
    if (request && job.job_id !== request.requestId && job.job_id !== request.jobId) {
      // Another tab/device already had active work. These newly selected files
      // do not belong to that job and must never be replayed as its sources.
      await clearGenerationRecovery(userId);
      setGenerationStatus(null);
      request = null;
      pending = { job_id: job.job_id };
    }
    if (request) {
      request.jobId = job.job_id;
      await updatePendingGenerationRequest(userId, request.requestId, { jobId: job.job_id }).catch(() => undefined);
    }
    rememberGeneration(userId, pending);
    setGenerationNeedsReconnect(false);
    updateGenerationStatus(job, controller);
    let initial = job;
    if (generationCancelIntent.current && (job.status === "queued" || job.status === "running") && job.stage !== "saving" && job.can_cancel !== false) {
      initial = await requestGenerationCancellation(job.job_id, token, controller) || job;
    }
    let checkpointRevision = request?.checkpoint ? generationCheckpointRevision(request.checkpoint) : "";
    const data = await pollGenerationJob(job.job_id, generationOptions(token, controller), async (status) => {
      updateGenerationStatus(status, controller);
      if (request && !controller.signal.aborted && status.checkpoint && Array.isArray(status.checkpoint.items)) {
        const checkpoint = status.checkpoint as unknown as Record<string, unknown>;
        const revision = generationCheckpointRevision(checkpoint);
        if (revision !== checkpointRevision) {
          request.checkpoint = checkpoint;
          await updatePendingGenerationRequest(userId, request.requestId, { checkpoint }).then(() => { checkpointRevision = revision; }).catch(() => undefined);
        }
      }
    }, initial);
    const synced = await applyGenerationResult(data, token, userId, controller.signal, pending.base);
    if (synced) {
      await clearGenerationRecovery(userId);
      rememberGeneration(userId, null);
      await acknowledgeGeneration(job.job_id, token, controller.signal);
    }
    if (!controller.signal.aborted) {
      if (synced) resetGenerationCancellation();
      setGenerationNeedsReconnect(!synced);
      setGenerationStatus(synced ? null : {
        status: "paused", stage: "saving", message: `${questionLabel(data.items.length)} ${data.items.length === 1 ? "is" : "are"} ready. We’ll retry saving automatically.`,
        completed: data.items.length, requested: data.requested_count || data.items.length,
      });
    }
  }

  async function generationFailure(caught: unknown, userId: string, token: string, controller: AbortController, jobId?: string) {
    if (controller.signal.aborted) return;
    if (caught instanceof GenerationCancelledError) {
      await clearGenerationRecovery(userId);
      rememberGeneration(userId, null);
      resetGenerationCancellation();
      setGenerationStatus(null);
      setGenerationNeedsReconnect(false);
      setError("");
      setNotice("Generation cancelled. Your materials are ready if you want to try again.");
      if (jobId) await acknowledgeGeneration(jobId, token, controller.signal);
      return;
    }
    const message = caught instanceof Error ? caught.message : "Could not connect to the generation service.";
    setError(message);
    if (caught instanceof GenerationJobError && (caught.responseStatus === 401 || caught.responseStatus === 403)) {
      // Login expiry does not invalidate the source files or verified work.
      // Keep recovery data and pause retries until access can be restored.
      setGenerationNeedsReconnect(true);
      setGenerationStatus((old) => ({ status: "paused", stage: "authentication", can_cancel: false,
        message: caught.responseStatus === 401 ? "Sign in again to resume your generation. Your materials and completed questions are kept."
          : "Restore account access, then reconnect to resume. Your materials and completed questions are kept.",
        completed: old?.completed || 0, requested: old?.requested || 0, model: old?.model }));
      if (caught.responseStatus === 401) setAuthOpen(true);
      return;
    }
    if (caught instanceof GenerationJobError && caught.terminal && !(caught instanceof GenerationJobMissingError)) {
      const request = generationRequest.current;
      const source = request?.fields.find(field => field.name === "source_url")?.value;
      if (request && !request.base && caught.stage === "extracting" && typeof source === "string" && youtubeVideoLink(source)) {
        // Restore the original options even if the job failed after a page reload.
        const form = restoreGenerationForm(request);
        const kind = types.find(({ id }) => id === form.get("format") && id !== "same_as_source");
        const level = form.get("difficulty");
        const tos = form.get("quiz_blueprint");
        setInputMode("notes");
        if (kind) setSelected(kind.id);
        if (level === "easy" || level === "medium" || level === "hard") setDifficulty(level);
        setQuestionCount(Number(form.get("question_count")) || 10);
        setStatementCombinations(form.get("statement_combinations") === "true");
        setQuizBlueprintFile(tos instanceof File ? tos : null);
        setFocusTopic(String(form.get("focus_topic") || ""));
        setIncludeImages(form.get("include_images") === "true");
        setWeb(form.get("use_web") === "true");
        setModelChoice(String(form.get("model") || "auto"));
        setActiveView("study");
        setSourceMode("youtube");
        setWebsiteUrl(source);
        setTranscriptOpen(true);
        goToStep(0);
      }
      await clearGenerationRecovery(userId);
      resetGenerationCancellation();
      rememberGeneration(userId, null); setGenerationStatus(null); setGenerationNeedsReconnect(false);
      if (jobId) await acknowledgeGeneration(jobId, token, controller.signal);
    } else {
      setGenerationNeedsReconnect(true);
      setGenerationStatus((old) => ({ status: "paused", stage: "reconnecting", message: "We’ll reconnect and restore your progress automatically.",
        completed: old?.completed || 0, requested: old?.requested || 0, model: old?.model }));
    }
  }

  function releaseGeneration(controller: AbortController) {
    if (generationController.current !== controller) return;
    generationController.current = null;
    setGenerationCancelBusy(false);
    setFinishBusy(false);
    setBusy(false); setContinueBusy(false);
  }

  function primeQuestionnaireMismatchSound() {
    if (typeof window === "undefined" || !window.AudioContext) return;
    try {
      if (!questionnaireNoticeAudio.current || questionnaireNoticeAudio.current.state === "closed") {
        questionnaireNoticeAudio.current = new window.AudioContext();
      }
      if (questionnaireNoticeAudio.current.state === "suspended") void questionnaireNoticeAudio.current.resume().catch(() => {});
    } catch { /* The blocking visual review remains available if audio is disabled. */ }
  }

  function playQuestionnaireMismatchSound() {
    const context = questionnaireNoticeAudio.current;
    if (!context || context.state === "closed") return;
    try {
      if (context.state === "suspended") void context.resume().catch(() => {});
      const now = context.currentTime;
      [660, 880].forEach((frequency, index) => {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        const start = now + index * 0.13;
        oscillator.type = "sine";
        oscillator.frequency.setValueAtTime(frequency, start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.12, start + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.18);
        oscillator.connect(gain); gain.connect(context.destination);
        oscillator.start(start); oscillator.stop(start + 0.19);
      });
    } catch { /* Keep the visual mismatch alert usable on restricted browsers. */ }
  }

  function resumeQuestionnaireWithPolicy(policy: "convert" | "mixed") {
    const form = questionnaireReviewForm.current;
    if (!form || generationController.current) return;
    form.set("questionnaire_type_confirmed", "true");
    form.set("questionnaire_type_policy", policy);
    questionnaireReviewForm.current = null;
    setQuestionnaireMismatch(null);
    setNotice("");
    void runGeneration(form);
  }

  async function runGeneration(form: FormData, base?: StudySet) {
    if (!account || !authToken || generationController.current) return;
    if (!API_BASE) { setError("The API address is not configured for this site."); setBusy(false); setContinueBusy(false); return; }
    const token = authToken, userId = account.id, controller = new AbortController();
    resetGenerationCancellation();
    generationController.current = controller;
    setBusy(!base); setContinueBusy(Boolean(base)); setError(""); setNotice(""); setGenerationNeedsReconnect(false);
    let jobId: string | undefined;
    try {
      const request = captureGenerationRequest(userId, form, base as unknown as Record<string, unknown> | undefined);
      generationRequest.current = request;
      rememberGeneration(userId, { job_id: request.requestId, base });
      await savePendingGenerationRequest(request).catch(() => undefined);
      controller.signal.throwIfAborted();
      const job = await startGenerationJob<GenerationResult>(form, generationOptions(token, controller));
      jobId = job.job_id;
      const previous = pendingGeneration(userId);
      const pending = previous?.job_id === jobId ? previous : { job_id: jobId, base: job.resumed ? undefined : base };
      await watchGeneration(job, pending, token, userId, controller);
    } catch (caught) {
      if (caught instanceof QuestionnaireTypeMismatchError && form.get("input_mode") === "questionnaire") {
        await clearGenerationRecovery(userId);
        rememberGeneration(userId, null);
        questionnaireReviewForm.current = form;
        setQuestionnaireMismatch(caught.preview);
        setGenerationStatus(null); setGenerationNeedsReconnect(false);
        setError(""); setNotice("");
        playQuestionnaireMismatchSound();
      } else await generationFailure(caught, userId, token, controller, jobId);
    }
    finally { releaseGeneration(controller); }
  }

  async function restoreGeneration(token: string, userId: string, cancelOnRestore = false) {
    if (!API_BASE || generationController.current) return;
    const controller = new AbortController();
    resetGenerationCancellation();
    if (cancelOnRestore) {
      generationCancelIntent.current = true;
      setGenerationCancelRequested(true);
    }
    generationController.current = controller;
    setBusy(true); setGenerationNeedsReconnect(false); setError("");
    let jobId: string | undefined;
    try {
      const recovery = generationRequest.current?.userId === userId ? generationRequest.current
        : await getPendingGenerationRequest(userId).catch(() => null);
      controller.signal.throwIfAborted();
      generationRequest.current = recovery;
      if (recovery?.cancelRequested) {
        generationCancelIntent.current = true;
        setGenerationCancelRequested(true);
      }
      const localDraft = await getUnsyncedStudyDraft(userId).then((draft) => draft?.studySet as GenerationResult | undefined).catch(() => undefined);
      controller.signal.throwIfAborted();
      const inMemoryDraft = generationNeedsReconnect && generationStatus?.stage === "saving" ? result : null;
      const unsynced = localDraft || inMemoryDraft;
      if (unsynced) {
        setGenerationStatus({ status: "running", stage: "saving", message: "Retrying account sync for your saved questions…", completed: unsynced.items.length, requested: unsynced.requested_count || unsynced.items.length });
        const synced = await applyGenerationResult(unsynced, token, userId, controller.signal);
        if (synced) {
          await clearGenerationRecovery(userId);
          rememberGeneration(userId, null);
          setGenerationNeedsReconnect(false);
          setGenerationStatus(null);
          resetGenerationCancellation();
          return;
        }
        setGenerationNeedsReconnect(true);
        setGenerationStatus({ status: "paused", stage: "saving", message: "Your questions are ready. We’ll retry saving automatically.", completed: unsynced.items.length, requested: unsynced.requested_count || unsynced.items.length });
        return;
      }
      const previous = pendingGeneration(userId);
      const knownId = recovery?.jobId || previous?.job_id;
      let job = await findGenerationJob<GenerationResult>(generationOptions(token, controller), knownId);
      if (!job && recovery) {
        if (generationCancelIntent.current) {
          // A confirmed missing job has stopped; never replay a cancelled request.
          await clearGenerationRecovery(userId);
          rememberGeneration(userId, null);
          resetGenerationCancellation();
          setGenerationStatus(null);
          setNotice("Generation cancelled. Your materials are ready if you want to try again.");
          return;
        }
        const finished = recovery.checkpoint;
        if (finished?.ready_to_save === true && finished.id === (recovery.base?.id || knownId)
            && Array.isArray(finished.items) && finished.items.length && finished.items.length === finished.requested_count) {
          // A lost save response or host restart must not reopen a decision,
          // re-run AI or restore the original larger target.
          const draft = { ...finished, persistence_error: "Pending account sync" } as unknown as GenerationResult;
          const synced = await applyGenerationResult(draft, token, userId, controller.signal);
          if (synced) {
            await clearGenerationRecovery(userId);
            rememberGeneration(userId, null);
            resetGenerationCancellation();
            setGenerationStatus(null);
          } else {
            setGenerationStatus({ status: "paused", stage: "saving", message: "We’ll retry saving automatically.",
              completed: draft.items.length, requested: draft.items.length });
          }
          setGenerationNeedsReconnect(!synced);
          return;
        }
        const form = restoreGenerationForm(recovery);
        controller.signal.throwIfAborted();
        updateGenerationStatus({ status: "reconnecting", stage: "reconnecting", message: "The service restarted. Restoring your materials and completed questions…", completed: 0, requested: Number(form.get("question_count")) || 0 }, controller);
        job = await startGenerationJob<GenerationResult>(form, generationOptions(token, controller));
      }
      if (!job) {
        resetGenerationCancellation();
        rememberGeneration(userId, null); setGenerationStatus(null);
        if (previous) {
          setNotice("This generation is no longer running. Check My Library for its saved study set.");
          void loadAccountSets(token);
        }
        return;
      }
      jobId = job.job_id;
      setError("");
      const pending = recovery ? { job_id: jobId, base: recovery.base as unknown as StudySet | undefined }
        : previous?.job_id === jobId ? previous : { job_id: jobId };
      await watchGeneration(job, pending, token, userId, controller);
    } catch (caught) { await generationFailure(caught, userId, token, controller, jobId); }
    finally { releaseGeneration(controller); }
  }

  async function generate() {
    if (busy || continueBusy || generationNeedsReconnect || generationController.current) return;
    if (!authToken || !account) {
      setAuthOpen(true);
      setError("Sign in with any verified Gmail account or an eligible CEU Google account to make a study set.");
      return;
    }
    if (sourceMode === "file" && !files.length) { goToStep(0); setError("Choose at least one study material first."); return; }
    const sourceUrl = sourceMode === "youtube" ? youtubeVideoLink(websiteUrl) : websiteUrl.trim();
    if (sourceMode !== "file" && !sourceUrl) {
      goToStep(0);
      setError(sourceMode === "youtube" ? "Enter a public YouTube video link, or paste the transcript." : "Paste a public website link first.");
      return;
    }
    if (inputMode === "questionnaire") primeQuestionnaireMismatchSound();
    setBusy(true); setError(""); setNotice("");
    setGenerationStatus({ status: "queued", stage: "queued", message: "Joining the study queue…", completed: 0, requested: inputMode === "questionnaire" ? 0 : questionCount });
    const form = new FormData();
    if (sourceMode === "file") files.forEach((selectedFile) => form.append("files", selectedFile));
    else if (sourceUrl) form.append("source_url", sourceUrl);
    form.append("input_mode", inputMode);
    form.append("format", selected); form.append("use_web", String(inputMode === "notes" && web));
    if (inputMode === "notes" && quizBlueprintFile) form.append("quiz_blueprint", quizBlueprintFile);
    if (useStatementCombinations) form.append("statement_combinations", "true");
    form.append("questionnaire_type_confirmed", String(selected === "same_as_source"));
    form.append("questionnaire_type_policy", "convert");
    form.append("include_images", String(inputMode === "notes" && includeImages));
    form.append("model", modelChoice);
    form.append("question_count", String(questionCount));
    form.append("difficulty", difficulty);
    const requestPageRanges = sourceMode === "file"
      ? Object.fromEntries(Object.entries(pageRanges).filter(([, value]) => value.trim()))
      : sourceMode === "website" && websitePageRange.trim() ? { "0": websitePageRange.trim() } : {};
    form.append("page_ranges", JSON.stringify(requestPageRanges));
    form.append("focus_topic", inputMode === "notes" ? focusTopic.trim() : "");
    await runGeneration(form);
  }

  async function searchMaterials(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFinderError("");
    setFinderSearched(false);
    setFinderResults([]);
    if (!authToken || !account) {
      setFinderError("Sign in with your Google account to search for learning materials.");
      setAuthOpen(true);
      return;
    }
    if (![finderTopic, finderSubject, finderTitle, finderTags].some((value) => value.trim())) {
      setFinderError("Enter a topic, subject, title, or tag to search.");
      return;
    }
    if (!API_BASE) {
      setFinderError("The API address is not configured for this site.");
      return;
    }

    setFinderBusy(true);
    try {
      const response = await fetch(`${API_BASE}/api/material-search`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ topic: finderTopic, subject: finderSubject, title: finderTitle, tags: finderTags }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const data = await response.json();
      setFinderResults(Array.isArray(data.results) ? data.results : []);
      setFinderSearched(true);
    } catch (caught) {
      setFinderResults([]);
      setFinderError(caught instanceof Error ? caught.message : "Search is temporarily unavailable. Please try again.");
    } finally {
      setFinderBusy(false);
    }
  }

  function useFinderMaterial(resource: MaterialSearchResult) {
    setInputMode("notes");
    setActiveView("study");
    setResult(null);
    setReviewActive(false);
    setPracticeActive(false);
    setComposerStep(0);
    setSourceMode("website");
    setWebsiteUrl(resource.url);
    setWebsitePageRange("");
    setError("");
    window.setTimeout(() => document.getElementById("study-source-toggle")?.scrollIntoView({ behavior: "auto", block: "center" }), 50);
  }

  async function continueGenerating() {
    if (!result || !(result.incomplete || explanationGapCount(result)) || busy || continueBusy || generationNeedsReconnect || generationController.current) return;
    if (!files.length && !result.source_url) {
      setError("Upload the original study material to continue generating this set.");
      return;
    }
    const targetCount = result.requested_count || result.items.length;
    const remainingCount = Math.max(targetCount - result.items.length, explanationGapCount(result));
    if (remainingCount <= 0) {
      setResult({ ...result, incomplete: false });
      return;
    }
    setContinueBusy(true); setError(""); setNotice("");
    setGenerationStatus({ status: "queued", stage: "queued", message: "Joining the study queue…", completed: result.items.length, requested: targetCount });
    const form = new FormData();
    if (result.source_url) form.append("source_url", result.source_url);
    else files.forEach((selectedFile) => form.append("files", selectedFile));
    const questionnaireImport = result.items.some((item) => item.imported);
    form.append("input_mode", questionnaireImport ? "questionnaire" : "notes");
    form.append("format", result.type);
    if (result.statement_combinations) form.append("statement_combinations", "true");
    if (questionnaireImport) {
      form.append("questionnaire_type_confirmed", String(result.questionnaire_type_confirmed || result.type === "same_as_source"));
      form.append("questionnaire_type_policy", result.questionnaire_type_policy || "convert");
    }
    form.append("use_web", String(!questionnaireImport && web));
    form.append("include_images", String(!questionnaireImport && Boolean(result.include_images)));
    form.append("model", modelChoice);
    form.append("question_count", String(remainingCount));
    form.append("difficulty", difficulty);
    form.append("page_ranges", JSON.stringify(result.page_ranges || (result.source_url ? (websitePageRange.trim() ? { "0": websitePageRange.trim() } : {}) : Object.fromEntries(Object.entries(pageRanges).filter(([, value]) => value.trim())))));
    form.append("focus_topic", questionnaireImport ? "" : result.focus_topic || focusTopic.trim());
    if (!questionnaireImport) form.append("existing_questions", JSON.stringify(result.items.map((item) => item.question)));
    if (result.material_fingerprint) form.append("expected_material_fingerprint", result.material_fingerprint);
    if (sets.some((item) => item.id === result.id)) form.append("study_set_id", result.id);
    await runGeneration(form, result);
  }

  function signOut() {
    setRepeatNotice(null);
    setTranscript("");
    setTranscriptOpen(false);
    if (authToken && community.data?.profile?.onboarded) void communityApi(authToken, "/presence", undefined, "DELETE").catch(() => {});
    libraryRequest.current?.abort();
    setLibraryQuery("");
    setActiveView("study");
    generationController.current?.abort(); generationController.current = null;
    resetGenerationCancellation();
    setBusy(false); setContinueBusy(false); setGenerationStatus(null); setGenerationNeedsReconnect(false);
    setQuizBlueprintFile(null);
    setStatementCombinations(false);
    localStorage.removeItem(TOKEN_KEY); setAuthToken(""); setAccount(null); setSets([]); setActiveShares([]); setResult(null); setProgress(null); setReviewActive(false); setReviewQueue([]);
    restoreGuestTheme();
    setNotice("You’re signed out.");
  }

  async function removeStudySet(studySet: StudySet) {
    if (!authToken || !window.confirm(`Delete “${studySet.title}” permanently?`)) return;
    setError("");
    try {
      const response = await fetch(`${API_BASE}/api/study-sets/${encodeURIComponent(studySet.id)}`, {
        method: "DELETE", headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!response.ok) throw new Error(await responseError(response));
      setSets((old) => old.filter((item) => item.id !== studySet.id));
      setActiveShares((old) => old.filter((share) => share.set_id !== studySet.id));
      setResult((old) => old?.id === studySet.id ? null : old);
      void loadProgress(authToken);
      setNotice(`“${studySet.title}” was deleted.`);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Could not delete this study set."); }
  }

  function openSavedSet(studySet: StudySet) {
    const normalizedSet = studySet;
    setInputMode(normalizedSet.items.some((card) => card.imported) ? "questionnaire" : "notes");
    setIncludeImages(Boolean(normalizedSet.include_images));
    setQuizBlueprintFile(null);
    setStatementCombinations(false);
    setActiveView("study");
    if (normalizedSet.incomplete && !normalizedSet.source_url) setFiles([]);
    setSourceMode(normalizedSet.source_url ? youtubeVideoLink(normalizedSet.source_url) ? "youtube" : "website" : "file");
    if (normalizedSet.source_url) setWebsiteUrl(normalizedSet.source_url);
    setReviewActive(false); setPracticeActive(false); setPracticeComplete(false); setShareUrl(""); setResult({ ...normalizedSet, items: shuffleSavedItems(normalizedSet.items, normalizedSet.type) }); setSelected(normalizedSet.type); setCurrent(0); resetStudyAnswer(); resetReviewAnswer(); setPageRanges(normalizedSet.source_url ? {} : normalizedSet.page_ranges || {}); setWebsitePageRange(normalizedSet.source_url ? normalizedSet.page_ranges?.["0"] || "" : ""); setFocusTopic(normalizedSet.focus_topic || ""); setError(""); setNotice("");
    window.requestAnimationFrame(() => document.querySelector(".result-panel")?.scrollIntoView({ behavior: "auto", block: "start" }));
  }

  function startPractice() {
    if (!result) return;
    setPracticeAnswers(Array.from({ length: result.items.length }, () => null));
    setPracticeIndex(0); setPracticeTimeLeft(practiceSecondsPerQuestion === 0 ? 0 : result.items.length * practiceSecondsPerQuestion);
    setPracticeComplete(false); setPracticeActive(true); setError("");
  }

  function speakVoiceReply(text: string) {
    if (!("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    const voice = deviceVoices.find((item) => item.voiceURI === deviceVoiceURI);
    const persona = voicePersonas.find((item) => item.id === voicePersona) || voicePersonas[0];
    utterance.voice = voice || null;
    utterance.lang = voice?.lang || navigator.language || "en-US";
    utterance.rate = persona.rate;
    utterance.pitch = persona.pitch;
    window.speechSynthesis.speak(utterance);
  }

  async function sendVoiceTurn(message: string, previousHistory: VoiceTurn[] = voiceMessages) {
    const cleanMessage = message.trim();
    if (!cleanMessage || !authToken) return;
    const sessionId = voiceSessionId.current;
    const history = previousHistory.slice(-12);
    setVoiceMessages([...previousHistory, { role: "user", content: cleanMessage }]);
    setVoiceBusy(true); setVoiceError(""); setVoiceFallbackNote("");
    try {
      if (!API_BASE) throw new Error("The API address is not configured for this site.");
      const response = await fetch(API_BASE + "/api/voice/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + authToken },
        body: JSON.stringify({ topic: voiceTopic, message: cleanMessage, history, model: voiceModelChoice, mode: voiceMode }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const data: { answer: string; model: string; fallback?: { from: string; to: string } | null } = await response.json();
      if (sessionId !== voiceSessionId.current) return;
      setVoiceMessages((current) => [...current, { role: "assistant", content: data.answer }]);
      setVoiceModelUsed(data.model);
      if (data.fallback) {
        const from = models.find((item) => item.id === data.fallback?.from)?.name || data.fallback.from;
        const to = models.find((item) => item.id === data.fallback?.to)?.name || data.fallback.to;
        setVoiceFallbackNote(from + " was unavailable, so " + to + " replied.");
      }
      speakVoiceReply(data.answer);
    } catch (caught) {
      if (sessionId !== voiceSessionId.current) return;
      setVoiceError(caught instanceof Error ? caught.message : "Could not continue the voice review.");
    } finally { if (sessionId === voiceSessionId.current) setVoiceBusy(false); }
  }

  function beginVoiceReview() {
    if (!authToken || !account) {
      setAuthOpen(true); setVoiceError("Sign in with your verified Google account to use Voice Review.");
      return;
    }
    if (voiceTopic.trim().length < 2) { setVoiceError("Enter a topic you want to review first."); return; }
    voiceSessionId.current += 1;
    setVoiceActive(true); setVoiceMessages([]); setVoiceError(""); setVoiceFallbackNote("");
    void sendVoiceTurn("Start by asking me one question about this topic.", []);
  }

  function endVoiceReview() {
    voiceSessionId.current += 1;
    if (recordingTimeout.current !== null) window.clearTimeout(recordingTimeout.current);
    recordingTimeout.current = null;
    if (mediaRecorder.current?.state !== "inactive") mediaRecorder.current?.stop();
    mediaRecorder.current = null;
    microphoneStream.current?.getTracks().forEach((track) => track.stop()); microphoneStream.current = null;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    setVoiceActive(false); setVoiceListening(false); setVoiceBusy(false); setVoiceTranscribing(false);
  }

  async function transcribeVoiceRecording(blob: Blob) {
    if (!blob.size || !authToken) {
      setVoiceError("I didn’t hear any audio. Try recording your reply again.");
      return;
    }
    const sessionId = voiceSessionId.current;
    setVoiceBusy(true); setVoiceTranscribing(true); setVoiceError("");
    try {
      if (!API_BASE) throw new Error("The API address is not configured for this site.");
      const form = new FormData();
      const mimeType = blob.type || "audio/webm";
      const extension = mimeType.includes("mp4") ? "mp4" : mimeType.includes("ogg") ? "ogg" : "webm";
      form.append("file", blob, `voice-reply.${extension}`);
      form.append("topic", voiceTopic);
      const response = await fetch(API_BASE + "/api/voice/transcribe", {
        method: "POST", headers: { Authorization: "Bearer " + authToken }, body: form,
      });
      if (!response.ok) throw new Error(await responseError(response));
      const data: { transcript: string; provider: string } = await response.json();
      if (sessionId !== voiceSessionId.current) return;
      if (!data.transcript?.trim()) throw new Error("I couldn’t make out those words. Try again, or type your reply.");
      setVoiceTranscribing(false);
      await sendVoiceTurn(data.transcript);
    } catch (caught) {
      if (sessionId === voiceSessionId.current) setVoiceError(caught instanceof Error ? caught.message : "Could not transcribe that recording. Try typing your reply.");
    } finally { if (sessionId === voiceSessionId.current) { setVoiceBusy(false); setVoiceTranscribing(false); } }
  }

  async function toggleVoiceInput() {
    if (voiceListening) {
      if (recordingTimeout.current !== null) window.clearTimeout(recordingTimeout.current);
      recordingTimeout.current = null;
      if (mediaRecorder.current?.state === "recording") mediaRecorder.current.stop();
      setVoiceListening(false);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setVoiceError("Audio recording is not available in this browser. Try a recent Chrome, Edge, Firefox, or Safari, or type your reply.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      microphoneStream.current = stream;
      const recordingSessionId = voiceSessionId.current;
      const preferredMime = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"].find((mime) => MediaRecorder.isTypeSupported(mime));
      const recorder = new MediaRecorder(stream, preferredMime ? { mimeType: preferredMime } : undefined);
      recordingChunks.current = [];
      recorder.ondataavailable = (event) => { if (event.data.size) recordingChunks.current.push(event.data); };
      recorder.onerror = () => {
        setVoiceListening(false); setVoiceError("The microphone recording failed. Check microphone permissions and try again.");
        stream.getTracks().forEach((track) => track.stop()); microphoneStream.current = null; mediaRecorder.current = null;
      };
      recorder.onstop = () => {
        if (recordingTimeout.current !== null) window.clearTimeout(recordingTimeout.current);
        recordingTimeout.current = null;
        const blob = new Blob(recordingChunks.current, { type: recorder.mimeType || "audio/webm" });
        recordingChunks.current = [];
        stream.getTracks().forEach((track) => track.stop());
        if (microphoneStream.current === stream) microphoneStream.current = null;
        if (mediaRecorder.current === recorder) mediaRecorder.current = null;
        if (recordingSessionId === voiceSessionId.current && blob.size) void transcribeVoiceRecording(blob);
      };
      mediaRecorder.current = recorder;
      recorder.start(250);
      setVoiceError(""); setVoiceListening(true);
      recordingTimeout.current = window.setTimeout(() => {
        recordingTimeout.current = null;
        if (recorder.state === "recording") {
          setVoiceListening(false); recorder.stop();
        }
      }, 30_000);
    } catch (caught) {
      microphoneStream.current?.getTracks().forEach((track) => track.stop()); microphoneStream.current = null;
      setVoiceListening(false);
      const name = caught instanceof DOMException ? caught.name : "";
      setVoiceError(name === "NotAllowedError" || name === "PermissionDeniedError"
        ? "Microphone access is blocked. Allow microphone access for this site in your browser, then try again."
        : name === "NotFoundError" ? "No microphone was detected. Connect or enable one, then try again."
        : "The microphone could not start. Check browser permissions and try again.");
    }
  }

  async function shareCurrentSet() {
    if (!result || !authToken) { setAuthOpen(true); return; }
    setShareBusy(true); setError("");
    try {
      const response = await fetch(`${API_BASE}/api/study-sets/${encodeURIComponent(result.id)}/share`, { method: "POST", headers: { Authorization: `Bearer ${authToken}` } });
      if (!response.ok) throw new Error(await responseError(response));
      const data: { token: string } = await response.json();
      const url = `${window.location.origin}/shared/${data.token}`;
      setShareUrl(url);
      await loadActiveLinks(authToken);
      try { await navigator.clipboard.writeText(url); setNotice("Share link copied. Anyone who has it can view this set until you turn the link off."); }
      catch { setNotice("Share link created. Anyone who has it can view this set until you turn the link off."); }
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Could not create a share link."); }
    finally { setShareBusy(false); }
  }

  async function turnOffShareLink(setId: string) {
    if (!authToken) return;
    setShareBusy(true); setError("");
    try {
      const response = await fetch(`${API_BASE}/api/study-sets/${encodeURIComponent(setId)}/share`, { method: "DELETE", headers: { Authorization: `Bearer ${authToken}` } });
      if (!response.ok) throw new Error(await responseError(response));
      setActiveShares((old) => old.filter((share) => share.set_id !== setId));
      if (result?.id === setId) setShareUrl("");
      setNotice("The share link has been turned off.");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Could not turn off the share link."); }
    finally { setShareBusy(false); }
  }

  async function submitCardReport() {
    if (!result || !currentCard?.card_id || !authToken || reportBusy) return;
    setReportBusy(true); setError("");
    try {
      const response = await fetch(`${API_BASE}/api/reports`, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ study_set_id: result.id, card_id: currentCard.card_id, reason: reportReason, note: reportNote }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      setReportedCards((old) => [...old, currentCard.card_id!]); setReportingCard(false); setReportNote("");
      setNotice("Thanks. Your report was sent for review.");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Could not send your report."); }
    finally { setReportBusy(false); }
  }

  function updatePracticeAnswer(index: number, answer: PracticeAnswer) {
    setPracticeAnswers((old) => { const next = [...old]; next[index] = answer; return next; });
  }

  function togglePracticeChoice(index: number, option: string) {
    const currentAnswer = practiceAnswers[index];
    const selected: string[] = Array.isArray(currentAnswer) ? currentAnswer : typeof currentAnswer === "string" && currentAnswer ? [currentAnswer] : [];
    updatePracticeAnswer(index, selected.includes(option) ? selected.filter((item) => item !== option) : [...selected, option]);
  }

  async function startReview() {
    setActiveView("study");
    if (!authToken) { setAuthOpen(true); return; }
    setError("");
    try {
      const response = await fetch(`${API_BASE}/api/reviews/due?limit=50`, { headers: { Authorization: `Bearer ${authToken}` } });
      if (!response.ok) throw new Error(await responseError(response));
      const data = await response.json();
      setReviewQueue(data.items || []); setReviewActive(true); setResult(null); resetReviewAnswer();
      window.requestAnimationFrame(() => document.querySelector(".review-panel")?.scrollIntoView({ behavior: "auto", block: "start" }));
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Could not load your review queue."); }
  }

  async function gradeCard(rating: "again" | "hard" | "good" | "easy") {
    const item = reviewQueue[0];
    if (!item || !item.card.card_id || !authToken || reviewBusy) return;
    setReviewBusy(true); setError("");
    try {
      const response = await fetch(`${API_BASE}/api/reviews`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` }, body: JSON.stringify({ study_set_id: item.study_set_id, card_id: item.card.card_id, rating }) });
      if (!response.ok) throw new Error(await responseError(response));
      setReviewQueue((old) => {
        const remaining = old.slice(1);
        return rating === "again" && !item.retried && remaining.length ? [...remaining, { ...item, retried: true }] : remaining;
      });
      resetReviewAnswer(); void loadProgress(authToken);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Could not save your review."); }
    finally { setReviewBusy(false); }
  }

  async function gradeCurrentCard(rating: "again" | "hard" | "good" | "easy") {
    if (!result || !currentCard?.card_id || !authToken || reviewBusy) return;
    setReviewBusy(true); setError("");
    try {
      const response = await fetch(`${API_BASE}/api/reviews`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` }, body: JSON.stringify({ study_set_id: result.id, card_id: currentCard.card_id, rating }) });
      if (!response.ok) throw new Error(await responseError(response));
      const data = await response.json();
      setNotice(`Card added to your review schedule · next review ${data.next_review_in}.`);
      setCurrent((index) => (index + 1) % result.items.length); resetStudyAnswer();
      void loadProgress(authToken);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Could not save this card's review schedule."); }
    finally { setReviewBusy(false); }
  }

  const currentCard = result?.items[current] || result?.items[0];
  const explanationGaps = result ? explanationGapCount(result) : 0;
  const modelName = (modelId?: string) => models.find((item) => item.id === modelId)?.name || modelId;
  const practiceCard = result?.items[practiceIndex];
  const practiceScore = result ? result.items.reduce((score, card, index) => score + (isPracticeAnswerCorrect(card, result.type, practiceAnswers[index]) ? 1 : 0), 0) : 0;
  const practicePercent = result?.items.length ? Math.round(practiceScore / result.items.length * 100) : 0;
  const reportReasons = [
    ["incorrect_answer", "Incorrect answer"], ["unclear_question", "Unclear question"],
    ["bad_source", "Source reference is wrong"], ["other", "Other issue"],
  ];
  function renderQuestionImages(card: Card) {
    return <StudyFigures card={card}/>;
  }

  function renderMatchingQuiz(card: Card, isReview = false, practiceAt?: number) {
    const prompts = card.matching_prompts || [];
    const options = card.matching_options || [];
    const cardKey = `${isReview ? "review" : "study"}:${card.card_id || card.question}`;
    const practiceResponse = practiceAt === undefined ? undefined : practiceAnswers[practiceAt];
    const answers = practiceAt === undefined
      ? matchingResponses[cardKey] || {}
      : practiceResponse && typeof practiceResponse === "object" && !Array.isArray(practiceResponse) ? practiceResponse as Record<string, string> : {};
    const complete = prompts.length > 0 && prompts.every((prompt) => Boolean(answers[prompt]))
      && new Set(Object.values(answers).map(normalizedAnswer)).size === prompts.length;
    const correct = complete && quizAnswerIsCorrect(card, "matching", answers);
    const update = (prompt: string, value: string) => {
      const next = { ...answers, [prompt]: value };
      if (practiceAt !== undefined) updatePracticeAnswer(practiceAt, next);
      else setMatchingResponses((old) => ({ ...old, [cardKey]: next }));
    };
    return <div className={practiceAt === undefined ? `study-face choice-study-face matching-quiz ${revealed ? "is-revealed" : ""}` : "matching-quiz practice-matching"}>
      {practiceAt === undefined && <><span className="face-label">{revealed ? "MATCHES" : "MATCH EACH ITEM"}</span><span className="face-question">{card.question}</span></>}
      <div className="matching-rows">{prompts.map((prompt, index) => <label className="matching-row" key={`${index}-${prompt}`}><span>{prompt}</span><select value={answers[prompt] || ""} disabled={practiceAt === undefined && revealed} onChange={(event) => update(prompt, event.target.value)}><option value="">Choose a match</option>{options.map((option, optionIndex) => <option key={`${optionIndex}-${option}`} value={option} disabled={Object.entries(answers).some(([other, selected]) => other !== prompt && normalizedAnswer(selected) === normalizedAnswer(option))}>{choiceLabel(card, optionIndex)}. {option}</option>)}</select></label>)}</div>
      {practiceAt === undefined && !revealed && <button className="check-answer-button" type="button" disabled={!complete} onClick={() => setRevealed(true)}>Check matches</button>}
      {practiceAt === undefined && revealed && <p className={`choice-feedback ${correct ? "correct" : "wrong"}`} role="status">{correct ? "All matches are correct." : `Correct matches: ${displayCorrectAnswer(card)}`}</p>}
    </div>;
  }

  function renderMultipleChoice(card: Card) {
    const correctOptions = choiceAnswerOptions(card.correct_answer || card.answer, card.options || []);
    const correctAnswers = correctOptions.length ? correctOptions.map(normalizedAnswer) : [normalizedAnswer(card.correct_answer || card.answer)];
    const isCorrect = (option: string) => card.imported ? importedOptionIsCorrect(card, option) : correctAnswers.includes(normalizedAnswer(option));
    const selectedAnswer = selectedOption === null ? undefined : card.options?.[selectedOption];
    const selectedIsCorrect = Boolean(selectedAnswer && isCorrect(selectedAnswer));
    return <div className={`study-face choice-study-face ${revealed ? "is-revealed" : ""}`}>
      <span className="face-label">{revealed ? "ANSWER FEEDBACK" : "CHOOSE YOUR ANSWER"}</span>
      <span className={card.statement_combinations ? "face-question statement-combination-prompt" : "face-question"}>{card.question}</span>
      <div className="choice-options">{card.options?.map((option, index) => {
        const correct = isCorrect(option);
        const selected = selectedOption === index;
        const status = selectedOption === null ? "" : correct ? "choice-correct" : selected ? "choice-wrong" : "";
        return <button type="button" key={`${index}-${option}`} className={`choice-option ${status}`} disabled={selectedOption !== null} aria-pressed={selected} onClick={() => { setSelectedOption(index); setRevealed(true); }}>
          <i>{choiceLabel(card, index)}</i><span>{option}</span>{revealed && correct && <Check size={16} aria-label="Correct answer"/>}
        </button>;
      })}</div>
      {selectedOption === null ? <span className="tap-hint choice-hint">Select an option to reveal the answer</span> : <p className={`choice-feedback ${selectedIsCorrect ? "correct" : "wrong"}`} role="status">{selectedIsCorrect ? "Correct! Nice work." : "Not quite. Correct answer: " + displayCorrectAnswer(card)}</p>}
    </div>;
  }

  function renderCheckboxQuiz(card: Card, isReview = false) {
    const selectedAnswers = isReview ? reviewSelectedOptions : studySelectedOptions;
    const setSelectedAnswers = isReview ? setReviewSelectedOptions : setStudySelectedOptions;
    const correctOptions = choiceAnswerOptions(card.correct_answer || card.answer, card.options || []);
    const correctKeys = correctOptions.map(normalizedAnswer);
    const isCorrect = (option: string) => card.imported ? importedOptionIsCorrect(card, option) : correctKeys.includes(normalizedAnswer(option));
    const typedAnswer = isReview ? reviewIdentificationAnswer : studyIdentificationAnswer;
    const setTypedAnswer = isReview ? setReviewIdentificationAnswer : setStudyIdentificationAnswer;
    const writtenImported = (card.correct_answers?.length || 0) > 1 ? typedAnswer.split(/\r?\n/).map((value) => value.trim()).filter(Boolean) : typedAnswer;
    const exact = card.imported ? importedAnswerMatches(card, card.options?.length ? selectedAnswers : writtenImported) : card.options?.length
      ? selectedAnswers.length === correctOptions.length && selectedAnswers.every(isCorrect)
      : isPracticeAnswerCorrect(card, "checkbox", typedAnswer);
    return <div className={"study-face choice-study-face" + (revealed ? " is-revealed" : "")}>
      <span className="face-label">{revealed ? "ANSWER FEEDBACK" : "SELECT EVERY CORRECT ANSWER"}</span>
      <span className="face-question">{card.question}</span>
      {card.options?.length ? <div className="choice-options" role="group" aria-label="Choose all correct answers">{card.options.map((option, index) => {
        const picked = selectedAnswers.includes(option);
        const correct = isCorrect(option);
        const status = revealed ? correct ? "choice-correct" : picked ? "choice-wrong" : "" : "";
        return <button type="button" key={String(index) + "-" + option} className={"choice-option " + status + (picked && !revealed ? " selected" : "")} disabled={revealed} aria-pressed={picked} onClick={() => setSelectedAnswers((old) => old.includes(option) ? old.filter((value) => value !== option) : [...old, option])}>
          <i>{choiceLabel(card, index)}</i><span>{option}</span>{revealed && correct && <Check size={16} aria-label="Correct answer"/>}
        </button>;
      })}</div> : <label className="practice-written study-identification-input"><span>{card.imported ? "Your answers (one per line)" : "Your answers (separate multiple answers with a | )"}</span><textarea value={typedAnswer} disabled={revealed} onChange={(event) => setTypedAnswer(event.target.value)} rows={2} placeholder="Type the answers you think apply"/></label>}
      {!revealed ? <button type="button" className="check-answer-button" disabled={card.options?.length ? selectedAnswers.length === 0 : !typedAnswer.trim()} onClick={() => setRevealed(true)}>Check answers</button> : <p className={"choice-feedback " + (exact || (!card.options?.length && isPracticeAnswerCorrect(card, "checkbox", typedAnswer)) ? "correct" : "wrong")} role="status">{exact || (!card.options?.length && isPracticeAnswerCorrect(card, "checkbox", typedAnswer)) ? "Correct! You selected every correct answer." : "Not quite. Correct answers: " + displayCorrectAnswer(card)}</p>}
    </div>;
  }

  function renderIdentificationQuiz(card: Card, isReview = false) {
    const answer = isReview ? reviewIdentificationAnswer : studyIdentificationAnswer;
    const setAnswer = isReview ? setReviewIdentificationAnswer : setStudyIdentificationAnswer;
    const correct = isPracticeAnswerCorrect(card, "identification", answer);
    return <div className={"study-face choice-study-face" + (revealed ? " is-revealed" : "")}>
      <span className="face-label">{revealed ? "ANSWER FEEDBACK" : "IDENTIFY THE TERM OR CONCEPT"}</span>
      <span className="face-question">{card.question}</span>
      <label className="practice-written study-identification-input"><span>Your answer</span><input value={answer} disabled={revealed} onChange={(event) => setAnswer(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && answer.trim() && !revealed) setRevealed(true); }} placeholder="Type the term or concept"/></label>
      {!revealed ? <button type="button" className="check-answer-button" disabled={!answer.trim()} onClick={() => setRevealed(true)}>Check answer</button> : <p className={"choice-feedback " + (correct ? "correct" : "wrong")} role="status">{correct ? "Correct! Nice work." : "Correct answer: " + displayCorrectAnswer(card)}</p>}
    </div>;
  }

  function renderCardInteraction(card: Card, kind: Kind, isReview = false) {
    const effectiveKind = quizKind(card, kind);
    if (effectiveKind === "matching") return renderMatchingQuiz(card, isReview);
    if (effectiveKind === "multiple_choice") return card.options?.length ? renderMultipleChoice(card) : renderIdentificationQuiz(card, isReview);
    if (effectiveKind === "checkbox") return renderCheckboxQuiz(card, isReview);
    if (effectiveKind === "identification") return renderIdentificationQuiz(card, isReview);
    return <button className={"study-face" + (revealed ? " is-revealed" : "")} onClick={() => setRevealed(!revealed)}>
      <span className="face-label">{revealed ? "THE ANSWER" : "YOUR QUESTION"}</span>
      <span className="face-question">{revealed ? card.answer : card.question}</span>
      {!revealed && <span className="tap-hint">Tap to reveal <span>↗</span></span>}
    </button>;
  }

  const FullscreenIcon = isFullscreen ? Minimize2 : Maximize2;
  const viewTitle: Record<WorkspaceView, string> = { study: "Study desk", library: "My Library", finder: "PDF Finder", voice: "Voice review", about: "About Dawnstudy", friends: "Friends", games: "Play together", profile: "My profile", agreement: "Agreement & privacy" };
  const creating = activeView === "study" && !result && !reviewActive;
  const heading = creating ? "Create a study set" : activeView === "study"
    ? reviewActive ? "Scheduled review" : practiceActive ? "Practice" : "Study cards" : viewTitle[activeView];
  const query = libraryQuery.trim().toLowerCase();
  const matchingSets = activeView === "library" && query ? sets.filter(item => item.title.toLowerCase().includes(query)) : sets;
  const libraryFeedback = account && (libraryStatus === "failed"
    ? <div role="alert" className="sync-message">Couldn’t sync your library. <button className="text-button" onClick={() => void loadAccountSets(authToken)}>Retry</button></div>
    : libraryStatus === "loading" && <p role="status" className="sync-message">Loading your sets…</p>);
  const generationStopping = generationCancelRequested || generationStatus?.status === "cancelling" || generationStatus?.status === "cancelled";
  const generationCanCancel = generationStatus && generationStatus.stage !== "saving" && generationStatus.can_cancel !== false
    && generationStatus.status !== "complete" && generationStatus.status !== "error";
  const generationDetail = generationStatus && [
    generationStatus.model ? modelName(generationStatus.model) : generationStatus.stage === "queued" ? "Waiting for a processing slot" : inputMode === "questionnaire" ? "Questionnaire import" : "Study set creation",
    generationReadyText(generationStatus.completed, generationStatus.requested),
    generationStopping ? "" : generationRetryText(generationStatus),
  ].filter(Boolean).join(" · ");

  return (
    <main className={"shell studio-shell" + (account ? "" : " is-guest")}>
      <a className="skip-link" href="#workspace-title">Skip to content</a>
      <input ref={input} type="file" multiple accept={Array.from(supportedFiles, extension => "." + extension).join(",")} hidden onChange={(event) => { selectFiles(event.target.files || undefined); event.target.value = ""; }}/>
      <WorkspaceNavigation active={activeView} navigate={navigateTo} newSet={beginStudySet}
        disabled={busy || continueBusy || generationNeedsReconnect} count={sets.length} inSession={Boolean(result || reviewActive)}/>

      <section className="main-area" id="home">
        <header className="desk-header">
          <button className="compact-brand" onClick={() => navigateTo("study")}><Wordmark/></button>
          <div className="desk-heading">
            <h1 id="workspace-title" tabIndex={-1}>{heading}</h1>
            {creating && <p>Turn notes into flashcards and quizzes, or import a questionnaire.</p>}
          </div>
          <div className="account-actions">
            {account && <>
              <button className="presence-link" title="Recently online friends" onClick={() => navigateTo("friends")}>
                <Users size={17}/>{community.data?.friends.filter(p => p.online).length || 0} online
              </button>
              <ThemePicker value={theme} onChange={chooseTheme}/>
              <button className="account-avatar" aria-label="Open profile" onClick={() => navigateTo("profile")}>
                <Avatar id={community.data?.profile?.avatar_id || "cat"}/>
              </button>
            </>}
            <button className="account-link" onClick={() => account ? signOut() : setAuthOpen(true)}
              aria-label={account ? "Sign out" : "Sign in"} title={account ? "Sign out" : "Sign in"}>
              {account ? <LogOut size={18}/> : <><UserRound size={17}/>Sign in</>}
            </button>
          </div>
        </header>
        <div className="content">
          {(error || notice) && <div className="workspace-feedback">{error && <div className="error-box" role="alert"><CircleHelp size={18}/><span>{error}</span><button className="plain-icon" aria-label="Dismiss error" onClick={() => setError("")}><X size={16}/></button></div>}{notice && <div className="notice-box" role="status"><Check size={18}/><span>{notice}</span><button className="plain-icon" aria-label="Dismiss message" onClick={() => setNotice("")}><X size={16}/></button></div>}</div>}
          {community.error && account && <div className="social-error" role="alert">{community.error} <button className="text-button" onClick={() => void community.refresh()}>Retry profile connection</button></div>}
          {activeView === "agreement" && <div className="workspace-view social-card agreement-page"><Agreement/></div>}
          {(["friends", "games", "profile"] as WorkspaceView[]).includes(activeView) && !community.data?.profile?.onboarded && <div className="social-card social-empty"><h2>{account ? "Getting your space ready…" : "Sign in to use this feature"}</h2><p>{account ? "Complete your profile to join the community." : "Sign in with your Google account to meet friends and play together."}</p><button className="social-button primary" onClick={() => account ? void community.refresh() : setAuthOpen(true)}>{account ? "Retry" : "Sign in"}</button></div>}
          {community.data?.profile?.onboarded && activeView === "friends" && <FriendsPage community={community} initialPerson={friendToOpen} profile={() => navigateTo("profile")}/>}
          {community.data?.profile?.onboarded && activeView === "games" && <GameRoom community={community} sets={sets} initialSet={gameSet} friends={() => navigateTo("friends")}/>}
          {community.data?.profile?.onboarded && activeView === "profile" && <ProfilePage community={community} setTheme={setColorTheme} agreement={() => navigateTo("agreement")}/>}
          {activeView === "study" && <div className="workspace-view study-view" key="study">
          {!result && !reviewActive ? <>

            <div className="studio-dashboard">
              <section className="study-creator" aria-labelledby="creator-title">

                <div className="creation-steps" role="group" aria-label="Study set setup">{["Material", "Practice", "Create"].map((label, index) => <button type="button" key={label} className={composerStep === index ? "current" : composerStep > index ? "complete" : ""} aria-current={composerStep === index ? "step" : undefined} onClick={() => goToStep(index)}><i>{composerStep > index ? <Check size={14}/> : index + 1}</i><span>{label}</span></button>)}</div>
                <div className="creator-content" key={composerStep}>
                  <h2 id="creator-title" className={composerStep === 0 ? "material-title" : undefined} tabIndex={-1}>{["Add study material", "Choose a practice format", "Review your settings"][composerStep]}</h2>
                  {composerStep === 0 && <div className="creator-material">
          <div className="questionnaire-mode" role="group" aria-label="Material type">
            <button type="button" className="material-mode-card" aria-pressed={inputMode === "notes"} onClick={() => { setInputMode("notes"); setSelected((current) => current === "same_as_source" ? "flashcards" : current); setError(""); }}>
              <span className="material-mode-top" aria-hidden="true"><span className="material-mode-icon"><Sparkles size={21}/></span><span className="material-mode-state"><span className="material-mode-indicator">{inputMode === "notes" && <Check size={13} strokeWidth={3}/>}</span></span></span>
              <strong>Generate from notes</strong>
              <span id="notes-mode-description" className="material-mode-description">Create questions from lessons.</span>
            </button>
            <button type="button" className="material-mode-card" aria-pressed={inputMode === "questionnaire"} onClick={() => { setInputMode("questionnaire"); setSourceMode("file"); setQuizBlueprintFile(null); setStatementCombinations(false); setError(""); }}>
              <span className="material-mode-top" aria-hidden="true"><span className="material-mode-icon"><FileText size={21}/></span><span className="material-mode-state"><span className="material-mode-indicator">{inputMode === "questionnaire" && <Check size={13} strokeWidth={3}/>}</span></span></span>
              <strong>Import questionnaire</strong>
              <span id="questionnaire-mode-description" className="material-mode-description">Keep the original wording.</span>
            </button>
          </div>
          <div className="source-mode-toggle" id="study-source-toggle" role="group" aria-label="Choose a study material source">
            <button type="button" className={sourceMode === "file" ? "source-mode-choice chosen" : "source-mode-choice"} aria-pressed={sourceMode === "file"} onClick={() => { setSourceMode("file"); setError(""); }}><CloudUpload size={16}/> Upload<span className="wide-word"> materials</span></button>
            <button type="button" aria-label="Public website" disabled={inputMode === "questionnaire"} className={sourceMode === "website" ? "source-mode-choice chosen" : "source-mode-choice"} aria-pressed={sourceMode === "website"} onClick={() => { setSourceMode("website"); setError(""); }}><Globe2 size={16}/> <span className="wide-word">Public </span>website</button>
            <button type="button" disabled={inputMode === "questionnaire"} className={sourceMode === "youtube" ? "source-mode-choice chosen" : "source-mode-choice"} aria-pressed={sourceMode === "youtube"} onClick={() => { setSourceMode("youtube"); setError(""); }}><Youtube size={16}/> YouTube</button>
          </div>
          {inputMode === "questionnaire" && <details className="import-guide">
            <summary>How to import questions and answer keys</summary>
            <p>Include up to 200 numbered questions or Q/A blocks, lettered choices and any answer key pages. Check scans for text recognition errors.</p>
            <p>Original format keeps existing choices. Flashcards and identification show answers without choices. AI supplies missing answers and new choices for review.</p>
          </details>}
          {sourceMode === "file" ? <section className="materials-uploader">
            <div className={"upload-zone " + (dragging ? "dragging" : "")} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); selectFiles(event.dataTransfer.files); }}>
              <UploadMark/>
              <span className="upload-copy" role="status"><strong>{files.length ? files.length + " of 5 files selected" : <span className="drop-desktop">Drop your files here</span>}</strong>
                <small>PDF, PPTX, DOCX, TXT, MD, PNG, JPG or WebP</small></span>
              <button type="button" className="upload-browse-button" onClick={pickStudyFiles}><Plus size={17}/>{files.length ? "Add files" : "Browse files"}</button>

            </div>
            <div className="upload-limits">Up to 5 files · 64 MB each · 80 MB total</div>
            {files.length > 0 && <div className="selected-files">{files.map((selectedFile, index) => {
              const extension = selectedFile.name.split(".").pop()?.toLowerCase() || "";
              const pageSelectable = extension === "pdf" || extension === "pptx";
              return <article className="selected-file" key={selectedFile.name + ":" + selectedFile.size + ":" + selectedFile.lastModified}>
                <div className="selected-file-heading"><span className="selected-file-icon"><FileText size={17}/></span><span className="selected-file-copy"><strong title={selectedFile.name}>{selectedFile.name}</strong><small>{(selectedFile.size / 1024 / 1024).toFixed(2)} MB{pageSelectable ? " · pages/slides can be scoped" : ""}</small></span><button type="button" className="remove-file" title={"Remove " + selectedFile.name} aria-label={"Remove " + selectedFile.name} onClick={() => removeFile(index)}><X size={17}/></button></div>
                {pageSelectable && <label className="file-page-range">{extension === "pdf" ? "PDF pages" : "PowerPoint slides"} <span>(optional)</span><input value={pageRanges[String(index)] || ""} onChange={(event) => setPageRanges((old) => ({ ...old, [String(index)]: event.target.value }))} maxLength={120} placeholder="All pages, or 1-5, 8, 12-15"/></label>}
              </article>;
            })}</div>}
          </section> : <section className="website-source-zone">
            <label htmlFor="website-source-url">{sourceMode === "youtube" ? "Public YouTube video" : "Public website link"}</label>
            <div className="website-source-input">
              {sourceMode === "youtube" ? <Youtube size={17}/> : <Globe2 size={17}/>}
              <input id="website-source-url" type="url" inputMode="url" value={websiteUrl}
                onChange={(event) => setWebsiteUrl(event.target.value)} maxLength={2048}
                placeholder={sourceMode === "youtube" ? "https://www.youtube.com/watch?v=…" : "https://example.edu/biology/cell-division"}/>
              <button type="button" onClick={() => setWebsiteUrl("")} disabled={!websiteUrl} aria-label="Clear link"><X size={16}/></button>
            </div>
            {sourceMode === "youtube" ? <>
              <small>When captions are missing, Dawnstudy automatically analyzes the public video’s audio and visuals.</small>
              <details className="youtube-transcript" open={transcriptOpen} onToggle={event => setTranscriptOpen(event.currentTarget.open)}>
                <summary>Use a transcript</summary>
                <label htmlFor="youtube-transcript">Paste the transcript, including timestamps if available</label>
                <textarea id="youtube-transcript" rows={6} value={transcript}
                  onChange={event => setTranscript(event.target.value)}/>
                {transcript.length > maxPastedTranscript && <small role="alert">This transcript exceeds 500,000 characters. Upload it as a text file to keep it intact.</small>}
                <button type="button" className="upload-browse-button" disabled={!transcript.trim() || transcript.length > maxPastedTranscript} onClick={usePastedTranscript}>
                  Use transcript as material
                </button>
              </details>
            </> : <>
              <small>Public pages only. Pages requiring sign-in will show a specific access message.</small>
              <label className="file-page-range website-page-range">Pages <span>(optional, for direct PDF links)</span>
                <input value={websitePageRange} onChange={(event) => setWebsitePageRange(event.target.value)}
                  maxLength={120} placeholder="All pages, or 1-5, 8, 12-15"/>
              </label>
            </>}
          </section>}
                    {inputMode === "notes" && <details className="scope-details quiz-blueprint-details">
                      <summary><span><FileText size={17}/> Table of Specifications (TOS) {quizBlueprintFile && <small>Added</small>}</span><ChevronDown size={16}/></summary>
                      <p className="quiz-blueprint-help">Add your instructor’s quiz plan as a PDF up to 10 MB. Its topics and weights guide the questions drawn from your study materials.</p>
                      <input ref={quizBlueprintInput} type="file" accept=".pdf,application/pdf" aria-label="Table of Specifications PDF" hidden onChange={(event) => { selectQuizBlueprint(event.target.files?.[0]); event.target.value = ""; }}/>
                      <div className="quiz-blueprint-file">
                        {quizBlueprintFile && <span>{quizBlueprintFile.name}</span>}
                        <button type="button" className="upload-browse-button" onClick={() => quizBlueprintInput.current?.click()}>{quizBlueprintFile ? "Replace TOS PDF" : "Choose TOS PDF"}</button>
                        {quizBlueprintFile && <button type="button" className="remove-file" aria-label="Remove TOS PDF" onClick={() => setQuizBlueprintFile(null)}><X size={17}/></button>}
                      </div>
                    </details>}
                    {inputMode === "notes" && <details className="scope-details"><summary><span><Search size={17}/> Focus on a topic or chapter {focusTopic && <small>Added</small>}</span><ChevronDown size={16}/></summary><label className="focus-topic-field"><span>Topic or chapter</span><input value={focusTopic} onChange={(event) => setFocusTopic(event.target.value)} maxLength={300} placeholder="e.g. Chapter 4: cellular respiration"/><small>Leave blank to use all the selected material.</small></label></details>}

                  </div>}
                  {composerStep === 1 && <div className="creator-practice">
          <div className="type-grid">{types.filter(({ id }) => inputMode === "questionnaire" || id !== "same_as_source").map(({ id, title, detail, icon: Icon }) => <button aria-pressed={selected === id} key={id} className={`type-card ${selected === id ? "chosen" : ""}`} onClick={() => { setSelected(id); if (id !== "multiple_choice") setStatementCombinations(false); setResult(null); setCurrent(0); resetStudyAnswer(); resetReviewAnswer(); setError(""); }}><span className="type-icon"><Icon size={19}/></span><span className="type-text"><strong>{title}</strong><small>{detail}</small></span>{selected === id && <span className="check-icon"><Check size={13} strokeWidth={3}/></span>}</button>)}</div>
                    {inputMode === "notes" && selected === "multiple_choice" && <label className="statement-combination-option">
                      <input type="checkbox" checked={statementCombinations} onChange={(event) => setStatementCombinations(event.target.checked)} aria-describedby="statement-combination-hint"/>
                      <span><strong>Statement combinations</strong><small id="statement-combination-hint">Read four numbered statements and choose one combination, such as “1 and 2 only.”</small></span>
                    </label>}
                    {inputMode === "questionnaire" ? <p className="questionnaire-help">{selected === "same_as_source" ? "Keep multiple-choice and matching questions in their original formats. Extracted PDF figures stay with their questions." : "All imported questions · original wording and difficulty. Missing answers will be inferred and marked for review."}</p> : <div className="session-options"><label htmlFor="question-count">Questions<select id="question-count" value={questionCount} onChange={(event) => setQuestionCount(Number(event.target.value))}>{[1, 3, 5, ...Array.from({ length: 20 }, (_, index) => (index + 1) * 10)].map((count) => <option key={count} value={count}>{count} {count === 1 ? "question" : "questions"}</option>)}</select></label><fieldset className="difficulty-choice"><legend>Difficulty</legend><div>{["easy", "medium", "hard"].map((level) => <button type="button" key={level} aria-pressed={difficulty === level} className={difficulty === level ? "selected" : ""} onClick={() => setDifficulty(level as "easy" | "medium" | "hard")}>{level}</button>)}</div></fieldset></div>}
                  </div>}
                  {composerStep === 2 && <div className="creator-ready"><button className="edit-material" onClick={() => goToStep(0)}><ChevronLeft size={16}/>Edit material</button><div className="session-summary"><span className="summary-icon"><BookOpen size={25}/></span><div><strong>{useStatementCombinations ? "Statement combinations" : types.find((type) => type.id === selected)?.title}</strong><span>{inputMode === "questionnaire" ? "All imported questions · original wording" : <>{questionCount} {questionCount === 1 ? "question" : "questions"} <i/> {difficulty} difficulty</>}</span><small>{sourceMode === "file" ? files.length ? `${files.length} material${files.length === 1 ? "" : "s"} selected` : "Add your material in step 1" : websiteUrl.trim() ? sourceMode === "youtube" ? "YouTube video selected" : "Public website selected" : "Add a link in step 1"}{inputMode === "notes" && focusTopic ? ` · ${focusTopic}` : ""}</small>{inputMode === "notes" && quizBlueprintFile && <small className="quiz-blueprint-caption">TOS · {quizBlueprintFile.name}</small>}</div><button type="button" className="plain-icon" aria-label="Edit practice choices" onClick={() => goToStep(1)}><ArrowUpRight size={18}/></button></div><label className="model-choice-field" htmlFor="model-choice"><span><Cpu size={18}/> AI model</span><select id="model-choice" value={modelChoice} onChange={(event) => setModelChoice(event.target.value)}><option value="auto">Automatic</option>{models.map((model) => <option key={model.id} value={model.id}>{model.name} · {model.provider}</option>)}</select></label>{inputMode === "notes" && <div className="options-row generation-material-options"><button type="button" className={`web-toggle ${includeImages ? "on" : ""}`} aria-pressed={includeImages} onClick={() => setIncludeImages(!includeImages)}><span className="toggle-track"><span/></span><span><b>{sourceMode === "youtube" ? "Read the video’s visuals" : "Include questions about images and diagrams"}</b><small>{sourceMode === "youtube" ? "Try video analysis first for slides and demonstrations." : "Use relevant figures from your material when available and keep them with their questions."}</small></span><FileImage size={19}/></button><button type="button" className={`web-toggle ${web ? "on" : ""}`} aria-pressed={web} onClick={() => setWeb(!web)}><span className="toggle-track"><span/></span><span><b>Enrich with the web</b><small>Add relevant context and source links.</small></span><Globe2 size={19}/></button></div>}<details className="model-help-details"><summary>About generation <ChevronDown size={14}/></summary><p className="model-help">{inputMode === "questionnaire" ? "Imports preserve all recognized items, up to 200. AI is only used for missing answers or new choices. Supply an answer key for questions that need context. Ambiguous layouts or conflicting keys must be corrected before import." : <>Create up to 200 questions per set, with no daily generation limit. AI providers may still have their own usage limits. If a model is busy, another available model can help. Completed questions are saved, and partial sets can be continued.</>}</p></details></div>}
                </div>
                <div className="creator-footer"><span className="creator-footer-note">{composerStep === 0 ? (account ? null : "Sign in to create.") : <button type="button" className="creator-back" onClick={() => goToStep(composerStep - 1)}><ChevronLeft size={16}/> Back</button>}</span>{composerStep < 2 ? <button className="creator-next" type="button" onClick={() => goToStep(composerStep + 1)}>{composerStep === 0 ? "Choose practice" : "Review & create"}<ArrowRight size={18}/></button> : <button className="generate-button" onClick={generate} disabled={busy || continueBusy || generationNeedsReconnect}>{busy ? <><span className="spinner"/> Generating...</> : <>Create study set <ArrowRight size={18}/></>}</button>}</div>
              </section>
              <aside className="desk-aside" aria-label="Study overview">
                {account && progress && <section className="daily-review">
                  <h2>Today’s review</h2>
                  <div className="review-totals">
                    <span><b>{progress.reviewed_today}</b>reviewed</span>
                    <span><b>{progress.current_streak}</b>day streak</span>
                  </div>
                  <button onClick={() => void startReview()}>Review what’s due ({progress.due_count})<ArrowRight size={17}/></button>
                </section>}
                {account && <>
                <section className="desk-library"><div className="desk-section-head"><h3>Recent sets</h3><button type="button" aria-label="Open library" onClick={() => navigateTo("library")}><ArrowUpRight size={18}/></button></div>{libraryFeedback}{sets.length ? <div className="desk-recent-list">{sets.slice(0,3).map((studySet,index) => <button type="button" key={studySet.id} onClick={() => openSavedSet(studySet)}><span className={`desk-set-icon tone-${index}`}><BookOpen size={20}/></span><span><strong>{studySet.title}</strong><small>{questionLabel(studySet.items.length)} · {ageLabel(studySet.created_at)}</small></span><ChevronRight size={16}/></button>)}</div> : libraryStatus === "ready" && <div className="desk-empty"><FolderOpen size={27}/><p>Your saved sets will appear here.</p></div>}</section></>}
                {!account && composerStep === 0 && <section className="format-guide">
                  <h2>Practice formats</h2>
                  {types.filter(type => inputMode === "questionnaire" || type.id !== "same_as_source").map(({id, title, detail, icon: Icon}) =>
                    <button key={id} onClick={() => { setSelected(id); if (id !== "multiple_choice") setStatementCombinations(false); goToStep(1); }}>
                      <span className={"format-symbol " + id}><Icon size={20}/></span>
                      <span><strong>{title}</strong><small>{detail}</small></span><ChevronRight size={16}/>
                    </button>)}
                </section>}
                {!account && composerStep > 0 && <section className="format-guide">
                  <h2>Study material</h2>
                  <button onClick={() => goToStep(0)}><span className="format-symbol"><FileText size={19}/></span>
                    <span><strong>{sourceMode === "file" ? files.length + " files selected" : websiteUrl || "Add a link"}</strong>
                    <small>{sourceMode === "file" && files.length ? files.map(file => file.name).join(", ") : "Edit source"}</small></span><ChevronRight size={16}/></button>
                </section>}
                <button type="button" className="desk-finder" onClick={() => navigateTo("finder")}><span><Search size={21}/></span><div><strong>Find study material</strong><small>PDFs, slides and notes</small></div><ArrowUpRight size={18}/></button>
              </aside>
            </div>
          </> : null}
          {reviewActive && <section className="review-panel"><div className="result-head"><div><div className="result-kicker"><span/> SPACED REPETITION</div><h2>{reviewQueue.length ? reviewQueue[0].study_set_title : "Review complete"}</h2><p>{reviewQueue.length ? `${reviewQueue.length} cards in this session · ${quizTypeLabel(quizKind(reviewQueue[0].card, reviewQueue[0].type))}` : "You’re all caught up for now. Nice work showing up."}</p></div><button className="plain-icon" title="Close review" onClick={() => { setReviewActive(false); setReviewQueue([]); setSelectedOption(null); }}><X size={18}/></button></div>{reviewQueue.length ? <div className="study-card"><div className="study-card-top"><span className="flashcard-label">REVIEW {reviewQueue.length} LEFT</span></div>{reviewQueue[0].card.answer_origin === "inferred" && <p className="import-review-note">AI-inferred answer · review for accuracy</p>}{renderQuestionImages(reviewQueue[0].card)}{renderCardInteraction(reviewQueue[0].card, reviewQueue[0].type, true)}<AnswerExplanation card={reviewQueue[0].card} revealed={revealed}/>{revealed && <div className="rating-row"><button disabled={reviewBusy} onClick={() => void gradeCard("again")}><b>Again</b><small>{reviewQueue[0].intervals.again}</small></button><button disabled={reviewBusy} onClick={() => void gradeCard("hard")}><b>Hard</b><small>{reviewQueue[0].intervals.hard}</small></button><button disabled={reviewBusy} onClick={() => void gradeCard("good")}><b>Good</b><small>{reviewQueue[0].intervals.good}</small></button><button disabled={reviewBusy} onClick={() => void gradeCard("easy")}><b>Easy</b><small>{reviewQueue[0].intervals.easy}</small></button></div>}</div> : <button className="review-done" onClick={() => { setReviewActive(false); setReviewQueue([]); }}>Back to study desk <ChevronRight size={15}/></button>}</section>}
          {result && practiceActive && !reviewActive && <section ref={practicePanel} className="practice-panel">
            <div className="result-head"><div><div className="result-kicker"><span/> {practiceSecondsPerQuestion === 0 ? "SELF-PACED PRACTICE" : "TIMED PRACTICE TEST"}</div><h2>{result.title}</h2><p>{practiceComplete ? "Test results and explanations" : `${questionLabel(result.items.length)} · ${practiceSecondsPerQuestion === 0 ? "no time limit" : `${practiceSecondsPerQuestion} seconds per question`}`}</p></div><div className="practice-head-actions"><button className={`quiz-fullscreen-button ${isFullscreen ? "is-fullscreen" : ""}`} type="button" onClick={() => void toggleExerciseFullscreen()} aria-label={isFullscreen ? "Exit quiz fullscreen" : "Show quiz fullscreen"} aria-pressed={isFullscreen}><FullscreenIcon size={19}/><span>{isFullscreen ? "Exit fullscreen" : "Quiz fullscreen"}</span></button><button className="plain-icon" title="Exit practice test" onClick={() => { setPracticeActive(false); setPracticeComplete(false); }}><X size={18}/></button></div></div>
            {!practiceComplete && practiceCard ? <>
              <div className="practice-timer"><AlarmClock size={18}/><span>{practiceSecondsPerQuestion === 0 ? "No time limit" : `${Math.floor(practiceTimeLeft / 60)}:${String(practiceTimeLeft % 60).padStart(2, "0")} remaining`}</span><span className="practice-progress" aria-live="polite" aria-atomic="true">Question {practiceIndex + 1} of {result.items.length}</span></div>
              <div className="practice-question"><span className="face-label">QUESTION {practiceIndex + 1}</span><h3>{practiceCard.question}</h3>
                {renderQuestionImages(practiceCard)}
                {quizKind(practiceCard, result.type) === "matching" ? renderMatchingQuiz(practiceCard, false, practiceIndex) : ["multiple_choice", "checkbox"].includes(quizKind(practiceCard, result.type)) && practiceCard.options?.length ? <div className="practice-choices">{practiceCard.options.map((option, index) => {
                  const checkboxMode = quizKind(practiceCard, result.type) === "checkbox";
                  const answer = practiceAnswers[practiceIndex];
                  const selected = checkboxMode ? Array.isArray(answer) && answer.includes(option) : answer === option;
                  return <button aria-pressed={selected} type="button" key={`${index}-${option}`} className={`practice-choice ${selected ? "selected" : ""}`} onClick={() => checkboxMode ? togglePracticeChoice(practiceIndex, option) : updatePracticeAnswer(practiceIndex, option)}><i>{choiceLabel(practiceCard, index)}</i><span>{option}</span></button>;
                })}</div> : <label className="practice-written"><span>Your answer</span><textarea value={typeof practiceAnswers[practiceIndex] === "string" ? practiceAnswers[practiceIndex] as string : ""} onChange={(event) => updatePracticeAnswer(practiceIndex, event.target.value)} rows={3} placeholder="Type your answer"/></label>}
              </div>
              <div className="practice-controls"><button className="control-button" disabled={practiceIndex === 0} onClick={() => setPracticeIndex((index) => Math.max(0, index - 1))}><ChevronLeft size={15}/> Previous</button><span>{practiceAnswers.filter((answer) => answer !== null && answer !== "" && (!Array.isArray(answer) || answer.length > 0)).length} answered</span><div>{practiceIndex < result.items.length - 1 && <button className="control-button next" onClick={() => setPracticeIndex((index) => Math.min(result.items.length - 1, index + 1))}>Next <ChevronRight size={15}/></button>}<button className="finish-test" onClick={() => setPracticeComplete(true)}>Finish test</button></div></div>
            </> : practiceComplete ? <>
              <div className="practice-score"><strong>{practiceScore}<span>/{result.items.length}</span></strong><div><b>{practicePercent}%</b><small>{practicePercent >= 80 ? "Great work — keep it up." : "Review the missed answers below."}</small></div></div>
              <h3 className="missed-heading">Review your answers</h3>
              {practiceScore === result.items.length && <p className="all-correct">You answered every question correctly.</p>}
              <div className="missed-list">{result.items.map((card, index) => {
                const correct = isPracticeAnswerCorrect(card, result.type, practiceAnswers[index]);
                return <article className={`missed-card ${correct ? "practice-answer-correct" : "practice-answer-wrong"}`} key={`${card.card_id || card.question}-${index}`}><strong>{index + 1}. {card.question}</strong><span className="practice-answer-status">{correct ? "Correct" : "Review this answer"}</span>{renderQuestionImages(card)}<p><b>Your answer:</b> {displayPracticeAnswer(practiceAnswers[index])}</p><p><b>Correct answer:</b> {displayCorrectAnswer(card)}</p><AnswerExplanation card={card} revealed/>{result.source_url && youtubeVideoLink(result.source_url) ? <MaterialCitations card={card} url={result.source_url}/> : card.source_refs?.length ? <small className="missed-source">Source: {card.source_refs.join(", ")}</small> : null}</article>;
              })}</div>
              <button className="finish-test" onClick={() => { setPracticeActive(false); setPracticeComplete(false); }}>Back to study cards</button>
            </> : null}
          </section>}
          {result && currentCard && !reviewActive && !practiceActive && <section className="result-panel"><div className="result-head"><div><h2>{result.title}</h2><p>{studySetTypeLabel(result)} · {result.items.length} cards{result.model ? ` · ${modelName(result.model)}` : ""}</p>{result.quiz_blueprint?.title && <p className="quiz-blueprint-caption">TOS · {result.quiz_blueprint.title}</p>}</div><button className="plain-icon" title="Close study set" onClick={() => setResult(null)}><X size={18}/></button></div>
            {result.quiz_blueprint && !!result.blueprint_coverage?.length && <QuizBlueprintCoverage blueprint={result.quiz_blueprint} coverage={result.blueprint_coverage}/>}
            <div className="set-action-row"><label>Test pace<select value={practiceSecondsPerQuestion} onChange={(event) => setPracticeSecondsPerQuestion(Number(event.target.value))}><option value={0}>No timer</option><option value={20}>20 sec / question</option><option value={30}>30 sec / question</option><option value={45}>45 sec / question</option></select></label><button className="action-button start-practice" onClick={startPractice}><AlarmClock size={15}/> {practiceSecondsPerQuestion === 0 ? "Start practice" : "Start timed test"}</button>{result.items.some((card) => quizKind(card, result.type) !== "flashcards") && <button className="action-button" onClick={() => { if (result) setGameSet(result.id); navigateTo("games"); }}><Gamepad2 size={15}/> Play with friends</button>}<button className="action-button" onClick={() => void shareCurrentSet()} disabled={shareBusy}><Share2 size={15}/>{shareBusy ? "Working…" : "Share set"}</button></div>
            {(result.incomplete || explanationGaps > 0) && <div className="incomplete-generation"><div><strong>{result.items.length} of {Math.max(result.items.length, result.requested_count || 0)} questions {result.items.some(card => card.imported) ? "imported" : "generated"}{explanationGaps > 0 ? ` · ${explanationGaps} explanations pending` : ""}</strong><span>{result.quiz_blueprint
                  ? "Open Quiz coverage to see remaining topics. Continue with the original material to retry. If a topic needs more evidence, start a new quiz with the TOS and the additional readings."
                  : result.source_url ? "Your questions are saved. Continue from the same link when ready."
                  : files.length ? "Your completed questions are kept. Use the original files to finish the remaining questions."
                  : "Re-select the original files to continue this set."}</span>{!result.source_url && files.length > 0 && <button type="button" className="resume-source-button" onClick={pickOriginalFiles}>Replace original files ({files.length} selected)</button>}</div><button className="continue-generation-button" disabled={continueBusy || busy || generationNeedsReconnect} onClick={() => { if (!files.length && !result.source_url) pickOriginalFiles(); else void continueGenerating(); }}>{continueBusy ? <><span className="spinner"/> Continuing…</> : <><Sparkles size={17}/> {!files.length && !result.source_url ? "Select original files" : explanationGaps > 0 && result.items.length >= (result.requested_count || result.items.length) ? "Complete explanations" : "Continue generating"}</>}</button></div>}
            {shareUrl && <div className="share-link-row"><span>Anyone with this link can view this set:</span><a href={shareUrl} target="_blank" rel="noreferrer">{shareUrl}</a><button className="plain-icon" title="Copy share link" onClick={() => { void navigator.clipboard.writeText(shareUrl).then(() => setNotice("Share link copied.")).catch(() => setNotice("Select and copy the share link above.")); }}><Copy size={15}/></button><button className="share-revoke" disabled={shareBusy} onClick={() => void turnOffShareLink(result.id)}>Turn off link</button></div>}
            <div className="study-card"><div className="study-card-top"><span className="flashcard-label">{currentCard.statement_combinations ? "STATEMENT COMBINATIONS" : quizTypeLabel(quizKind(currentCard, result.type)).toUpperCase()}</span><span className="card-number" aria-live="polite" aria-atomic="true">{String(current + 1).padStart(2,"0")} <i>/</i> {String(result.items.length).padStart(2,"0")}</span></div>
              {currentCard.practice_repeat && <p className="import-review-note">Repeat for practice</p>}
              {currentCard.answer_origin === "inferred" && <p className="import-review-note">AI-inferred answer · review for accuracy</p>}{renderQuestionImages(currentCard)}{renderCardInteraction(currentCard, result.type)}
              <MaterialCitations card={currentCard} url={result.source_url}/>
              <AnswerExplanation card={currentCard} revealed={revealed}/>
              {revealed && account && authToken && currentCard.card_id && <><div className="rating-prompt">How well did you recall it? Your answer schedules this card for another review.</div><div className="rating-row"><button disabled={reviewBusy} onClick={() => void gradeCurrentCard("again")}><b>Again</b><small>Hard to recall</small></button><button disabled={reviewBusy} onClick={() => void gradeCurrentCard("hard")}><b>Hard</b><small>With effort</small></button><button disabled={reviewBusy} onClick={() => void gradeCurrentCard("good")}><b>Good</b><small>Recalled it</small></button><button disabled={reviewBusy} onClick={() => void gradeCurrentCard("easy")}><b>Easy</b><small>Very easy</small></button></div></>}
              {currentCard.card_id && <div className="card-report-wrap">{reportedCards.includes(currentCard.card_id) ? <span className="report-sent"><Check size={14}/> Report received</span> : <button className="report-toggle" aria-expanded={reportingCard} onClick={() => setReportingCard(!reportingCard)}><Flag size={14}/> Report an issue with this card</button>}{reportingCard && !reportedCards.includes(currentCard.card_id) && <div className="card-report-form"><label>What should we review?<select value={reportReason} onChange={(event) => setReportReason(event.target.value)}>{reportReasons.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><textarea aria-label="Report details (optional)" value={reportNote} onChange={(event) => setReportNote(event.target.value)} maxLength={500} rows={2} placeholder="Optional note to help us check it"/><button className="action-button" disabled={reportBusy} onClick={() => void submitCardReport()}>{reportBusy ? "Sending…" : "Send report"}</button></div>}</div>}
              <div className="study-controls"><button className="control-button" onClick={() => { setCurrent((current - 1 + result.items.length) % result.items.length); resetStudyAnswer(); }}><ChevronLeft size={16}/> Previous</button><progress className="study-progress-meter" aria-label="Current card" value={current + 1} max={result.items.length}/><button className="control-button next" onClick={() => { setCurrent((current + 1) % result.items.length); resetStudyAnswer(); }}>Next <ChevronRight size={16}/></button></div>
              {result.sources?.length ? <div className="source-links"><Globe2 size={14}/><span>Sources:</span>{result.sources.map((source) => <a key={source.url} href={source.url} target="_blank" rel="noreferrer">{source.title}</a>)}</div> : null}
            </div></section>}
          </div>}
          {activeView === "finder" && <div className="workspace-view finder-view" key="finder">

          <section className="pdf-finder-section" id="pdf-finder">
            <div className="pdf-finder-heading"><h2>Search public PDFs, slides and documents</h2></div>
            <form className="finder-form" onSubmit={(event) => void searchMaterials(event)}>
              <label>Topic<input value={finderTopic} onChange={(event) => setFinderTopic(event.target.value)} maxLength={180} placeholder="e.g. cellular respiration"/></label>
              <label>Subject<input value={finderSubject} onChange={(event) => setFinderSubject(event.target.value)} maxLength={120} placeholder="e.g. biology"/></label>
              <label>Book or article title<input value={finderTitle} onChange={(event) => setFinderTitle(event.target.value)} maxLength={200} placeholder="Title or author, if known"/></label>
              <label>Tags<input value={finderTags} onChange={(event) => setFinderTags(event.target.value)} maxLength={300} placeholder="e.g. lecture notes"/></label>
              <div className="finder-form-footer"><span>Choose a result to load its link into the study set form, or open it first. Check the source’s reuse terms.</span><button className="finder-search-button" type="submit" disabled={finderBusy}>{finderBusy ? <><span className="spinner"/> Searching…</> : <><Search size={16}/> Search materials</>}</button></div>
            </form>
            {finderError && <div className="finder-error" role="alert"><CircleHelp size={15}/><span>{finderError}</span></div>}
            {finderSearched && <div className="finder-results-heading"><strong>{finderResults.length ? `${finderResults.length} learning resources` : "No resources found"}</strong><span>Search results from the web</span></div>}
            {finderSearched && finderResults.length > 0 && <div className="finder-results">{finderResults.map((resource) => <article className="finder-result-card" key={resource.url}><span className="finder-file-type"><FileText size={14}/>{resource.file_type}</span><div className="finder-result-copy"><strong>{resource.title}</strong>{resource.snippet && <p>{resource.snippet}</p>}<small>{resource.url}</small></div><div className="finder-result-actions"><button className="finder-use-link" type="button" onClick={() => useFinderMaterial(resource)}><Plus size={14}/><span>Use for study set</span></button><a className="finder-open-link" href={resource.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${resource.title}`}><span>Open</span><ExternalLink size={15}/></a></div></article>)}</div>}
            {finderSearched && finderResults.length === 0 && !finderError && <p className="finder-empty">Try a broader topic, a different title, or fewer tags.</p>}
          </section>
          </div>}
          {activeView === "library" && <div className="workspace-view library-view" key="library">

          {account && progress && <section className="progress-panel" id="study-progress"><div className="progress-copy"><h2>Reviews this week</h2><div className="progress-stats"><div><strong>{progress.reviewed_today}</strong><span>today</span></div><div><strong>{progress.accuracy}%</strong><span>accuracy</span></div><div><strong>{progress.current_streak} <small>days</small></strong><span>current streak</span></div><div><strong>{progress.best_streak} <small>days</small></strong><span>best streak</span></div></div><div className="week-bars" aria-label="Reviews during the past seven days">{progress.week.map((day) => <div key={day.date} aria-label={day.date + ", " + day.reviews + " reviews"} role="img" title={`${day.reviews} reviews`}><i style={{ height: `${day.reviews / Math.max(1, ...progress.week.map(entry => entry.reviews)) * 100}%` }}/><small>{new Date(`${day.date}T12:00:00`).toLocaleDateString(undefined, { weekday: "narrow" })}</small></div>)}</div></div><button className="review-start" onClick={() => void startReview()}><Clock3 size={17}/><span>Review due</span><b>{progress.due_count}</b><ChevronRight size={16}/></button></section>}
          <section className="recent-section" id="recent-sets">
            <div className="recent-head">
              <div className="section-title-row"><h2>Saved sets</h2><span className="recent-count" aria-live="polite">{matchingSets.length}</span></div>
              {sets.length > 0 && <label className="library-search"><Search size={17}/><input type="search" aria-label="Search saved sets" placeholder="Search saved sets" value={libraryQuery} onChange={event => setLibraryQuery(event.target.value)}/></label>}
            </div>
            {libraryFeedback}

            {matchingSets.length ? <div className="recent-grid">{matchingSets.map((studySet, index) => <div className="recent-card-wrap" key={studySet.id}><button className="recent-card" onClick={() => openSavedSet(studySet)}><span className={`recent-art art-${["aqua", "coral", "gold"][index % 3]}`}><BookOpen size={18}/><span className="art-orbit"/></span><span className="recent-info"><span className="subject-label">{studySetTypeLabel(studySet).toUpperCase()}</span><strong>{studySet.title}</strong><small>{studySet.items.length} cards <i>·</i> {ageLabel(studySet.created_at)}</small></span><ChevronRight size={16} className="recent-arrow"/></button><button className="recent-delete" title={`Delete ${studySet.title}`} aria-label={`Delete ${studySet.title}`} onClick={() => void removeStudySet(studySet)}><Trash2 size={15}/></button></div>)}</div> : !libraryFeedback && <div className="empty-sets">
              <Layers3 size={20}/>{!account ? <button className="text-button" onClick={() => setAuthOpen(true)}>Sign in to see your saved sets</button>
              : sets.length ? <span>No matching sets. <button className="text-button" onClick={() => setLibraryQuery("")}>Clear search</button></span>
              : <span>When you create a study set, you’ll find it here.</span>}
            </div>}
          </section>
          {account && <>
          <section className="active-links-section" id="active-links"><div className="recent-head"><div><div className="section-title-row"><h2>Active Links</h2><span className="recent-count">{activeShares.length}</span></div><p>Share links that are currently enabled for your study sets.</p></div></div>
            {activeShares.length ? <div className="active-links-list">{activeShares.map((share) => {
              const url = `${siteOrigin}/shared/${share.token}`;
              return <article className="active-link-card" key={share.set_id}><div className="active-link-info"><span className="active-link-status"><i/> ACTIVE</span><strong>{share.title}</strong><a href={url} target="_blank" rel="noreferrer">{url}</a><small>Created {ageLabel(share.created_at)}</small></div><div className="active-link-actions"><button className="active-link-copy" type="button" onClick={() => { void navigator.clipboard.writeText(url).then(() => setNotice("Share link copied.")).catch(() => setNotice("Could not copy the share link. Select its address to copy.")); }}><Copy size={14}/> Copy</button><button className="share-revoke" disabled={shareBusy} onClick={() => void turnOffShareLink(share.set_id)}>{shareBusy ? "Working…" : "Turn off link"}</button></div></article>;
            })}</div> : <div className="active-links-empty"><Share2 size={18}/><span>{account ? "You have no active share links. Share a study set and it will appear here." : "Sign in to manage links you have shared."}</span></div>}
          </section>
          </>}
          </div>}
          {activeView === "voice" && <div className="workspace-view voice-view" key="voice">

          <section className="voice-review" id="voice-review">
            <div className="voice-review-heading"><h2>Set up a spoken review</h2></div>
            {!voiceActive ? <div className="voice-setup">
              <label>What topic do you want to review?<input value={voiceTopic} onChange={(event) => setVoiceTopic(event.target.value)} maxLength={200} placeholder="e.g. Cell division"/></label>
              <label>Practice format<select value={voiceMode} onChange={(event) => setVoiceMode(event.target.value as VoiceMode)}><option value="multiple_choice">Multiple Choice Questions</option><option value="identification">Identification</option><option value="open_ended">Open-ended Questions</option><option value="enumeration">Enumeration</option></select></label>
              <label>Conversation model<select value={voiceModelChoice} onChange={(event) => setVoiceModelChoice(event.target.value)}><option value="auto">Automatic</option>{models.map((model) => <option key={model.id} value={model.id}>{model.name} · {model.provider}</option>)}</select></label>
              <label>Voice persona<select value={voicePersona} onChange={(event) => { const value = event.target.value as VoicePersona; setVoicePersona(value); localStorage.setItem(VOICE_PERSONA_KEY, value); }}>{voicePersonas.map((persona) => <option key={persona.id} value={persona.id}>{persona.name}</option>)}</select></label>
              <div className="voice-device-choice"><label>Device voice<select value={deviceVoiceURI} onChange={(event) => { setDeviceVoiceURI(event.target.value); if (event.target.value) localStorage.setItem(VOICE_DEVICE_KEY, event.target.value); else localStorage.removeItem(VOICE_DEVICE_KEY); }}><option value="">Device default</option>{deviceVoiceURI && !deviceVoices.some((voice) => voice.voiceURI === deviceVoiceURI) && <option value={deviceVoiceURI}>Saved voice unavailable · use default</option>}{[...deviceVoices].sort((a, b) => Number(b.default) - Number(a.default) || a.name.localeCompare(b.name)).map((voice) => <option key={voice.voiceURI} value={voice.voiceURI}>{voice.name} · {voice.lang}</option>)}</select></label><button className="voice-preview" type="button" disabled={!speechAvailable} onClick={() => speakVoiceReply("Hello! I’m ready to help you review.")} aria-label="Preview selected voice" title="Preview selected voice"><Volume2 size={15}/></button></div>
              <button className="voice-start" type="button" onClick={beginVoiceReview} disabled={voiceBusy}><Mic size={16}/> Start voice review</button>
              <p className="voice-privacy">Voice input is transcribed as English, with your topic used to help recognize technical terms. Choose a speaking style and device voice for replies. Audio is sent to a configured provider; its quotas or rates may apply.</p>
            </div> : <div className="voice-session">
              <div className="voice-session-bar"><div><strong>Reviewing: {voiceTopic}</strong><small>{voiceMode.replaceAll("_", " ")} · {voiceModelUsed ? "Answered by " + modelName(voiceModelUsed) : "Connecting to your selected model…"}</small></div><button type="button" className="voice-end" onClick={endVoiceReview}>End review</button></div>
              {voiceFallbackNote && <p className="voice-fallback">{voiceFallbackNote}</p>}
              <div className="voice-transcript" ref={voiceMessagesElement} role="log" aria-live="polite">
                {voiceMessages.map((turn, index) => <article className={turn.role === "assistant" ? "voice-message assistant" : "voice-message user"} key={index}><span>{turn.role === "assistant" ? "STUDY PARTNER" : "YOU"}</span><p>{turn.content}</p>{turn.role === "assistant" && <button type="button" className="voice-replay" onClick={() => speakVoiceReply(turn.content)} aria-label="Read this reply aloud"><Volume2 size={14}/> Listen</button>}</article>)}
                {voiceBusy && <p className="voice-thinking"><span className="spinner"/> Thinking of your next question…</p>}
              </div>
              <form className="voice-compose" onSubmit={(event) => { event.preventDefault(); if (!voiceBusy && voiceDraft.trim()) { void sendVoiceTurn(voiceDraft); setVoiceDraft(""); } }}>
                <button type="button" className={voiceListening ? "voice-mic listening" : "voice-mic"} onClick={() => void toggleVoiceInput()} disabled={voiceBusy && !voiceListening} aria-label={voiceListening ? "Stop recording and send" : "Record your answer"} title={voiceListening ? "Stop recording and send" : "Record your answer"}>{voiceListening ? <MicOff size={18}/> : <Mic size={18}/>}</button>
                <input value={voiceDraft} onChange={(event) => setVoiceDraft(event.target.value)} maxLength={1200} placeholder={voiceListening ? "Recording… tap mic when done (30 sec max)" : voiceTranscribing ? "Transcribing your recording…" : "Record or type your answer"} aria-label="Your reply"/>
                <button type="submit" className="voice-send" disabled={voiceBusy || !voiceDraft.trim()} aria-label="Send reply"><Send size={17}/></button>
              </form>
            </div>}
            {voiceError && <p className="voice-error" role="alert">{voiceError}</p>}
          </section>
          </div>}

          {activeView === "about" && <div className="workspace-view about-view" key="about">
          <section className="about-section" id="about"><div className="about-header"><div className="about-identity"><span className="eyebrow"><span/> THE PERSON BEHIND DAWNSTUDY</span><h2>Hey, I’m Devon! <span role="img" aria-label="waving hand">👋</span></h2><p>Computer Engineering Student &amp; Developer</p><strong>Centro Escolar University Manila</strong><div className="about-tags"><span>Network Engineering</span><span>Applied AI</span></div></div></div><div className="about-body"><h3>Building Dawnstudy</h3><p>I’m Jairo Devon A. Daquioag, a Computer Engineering student at Centro Escolar University Manila who enjoys building things that solve problems, no matter how small.</p><p>I created Dawnstudy with my fellow students in mind. I wanted to make studying more accessible by turning PDFs into flashcards, multiple-choice questions, identification questions, and select-all-that-apply exercises—using the AI models available through the configured provider accounts.</p><p>I’m a tech generalist at heart, with a particular interest in Network Engineering and Applied AI. I enjoy exploring technology, experimenting with different AI models, and finding practical ways to use them to make everyday tasks easier.</p><p>For me, technology isn’t just about building something impressive. It’s about building something useful, especially when it can help others without costing them anything.</p></div><div className="about-links"><h3>Let’s connect</h3><a href="https://www.linkedin.com/in/jairo-devon-daquioag-466124295/" target="_blank" rel="noreferrer"><span className="social-mark">in</span><span><strong>LinkedIn</strong><small>Jairo Devon Daquioag</small></span><span className="external-mark">↗</span></a><a href="https://www.instagram.com/jairodaquioag/" target="_blank" rel="noreferrer"><span className="social-mark">◎</span><span><strong>Instagram</strong><small>@jairodaquioag</small></span><span className="external-mark">↗</span></a><a href="mailto:daquioagjairodevon@gmail.com"><span className="social-mark">✉</span><span><strong>Email</strong><small>daquioagjairodevon@gmail.com</small></span><span className="external-mark">↗</span></a></div></section>
          </div>}
        </div>
      </section>

      <CompanionDock focusMode={!account || (activeView === "study" && !creating) || activeView === "voice" || activeView === "games"} key={`buddy-${account?.id || "guest"}`} community={community} friends={() => navigateTo("friends")} signIn={() => setAuthOpen(true)} generation={generationStatus ? {
        title: generationStopping ? generationNeedsReconnect ? "Stopping… Reconnect to confirm cancellation." : "Stopping… The current request may finish first." : generationStatus.message || "Preparing your study set…",
        detail: generationDetail || "",
        progress: generationStatus.requested > 0 && generationStatus.requested >= generationStatus.completed ? Math.min(100, generationStatus.completed / generationStatus.requested * 100) : null,
        reconnect: Boolean(account && generationNeedsReconnect),
        reconnectDisabled: busy || continueBusy,
        finishCount: account && generationStatus.can_finish && !generationStopping && !generationNeedsReconnect
          ? generationStatus.finish_count : undefined,
        finishBusy,
        onFinish: () => void finishWithReadyQuestions(),
        cancel: Boolean(account),
        cancelDisabled: !generationCanCancel || generationStopping || generationCancelBusy || finishBusy,
        cancelTitle: generationStopping || generationCancelBusy ? "Stopping generation…" : generationStatus.stage === "saving" ? "Questions are being saved" : "Cancel generation",
        error: generationCancelError || undefined,
        onReconnect: () => { if (account) void restoreGeneration(authToken, account.id); },
        onCancel: () => void cancelGeneration(),
      } : null}/>
      {account && community.data && !community.data.profile?.onboarded && <Onboarding key={`setup-${account.id}`} community={community} setTheme={setColorTheme} signOut={signOut}/>}

      {generationStatus?.stage === "source_choice" && generationStatus.status === "queued" && !generationStopping &&
        <QuestionCountDialog key={generationJobId.current} unique={generationStatus.completed} total={generationStatus.requested}
          remainingMs={generationStatus.choice_remaining_ms} onSelect={choice => {
            const controller = generationController.current;
            const id = generationJobId.current;
            if (!controller || !id) throw new Error("Generation disconnected.");
            return chooseQuestionCount(id, choice, generationOptions(authToken, controller));
          }}/>}
      {repeatNotice && <QuestionCountDialog {...repeatNotice} onDismiss={() => setRepeatNotice(null)}/>}

      {questionnaireMismatch && <div className="modal-backdrop questionnaire-mismatch-backdrop">
        <section ref={questionnaireDialog} className="questionnaire-mismatch-modal" role="alertdialog" aria-modal="true" aria-labelledby="questionnaire-mismatch-title" aria-describedby="questionnaire-mismatch-description">
          <div className="questionnaire-mismatch-heading"><span className="questionnaire-mismatch-icon"><Volume2 size={20}/></span><div><p>PLEASE REVIEW BEFORE GENERATING</p><h2 id="questionnaire-mismatch-title">Question type mismatch</h2></div></div>
          <p id="questionnaire-mismatch-description" className="questionnaire-mismatch-description">You selected <strong>{quizTypeLabel(questionnaireMismatch.selected_type)}</strong>, but {questionnaireMismatch.mismatches.length === 1 ? "this question uses" : `${questionnaireMismatch.mismatches.length} questions use`} a different format. Review the original question, choices, and answer below. Nothing has been generated or saved yet.</p>
          <div className="questionnaire-mismatch-list" aria-label="Questions with a different type">
            {questionnaireMismatch.mismatches.map((item, index) => <article key={`${item.questionnaire_index}-${index}`} className="questionnaire-mismatch-item">
              <div className="questionnaire-mismatch-item-top"><span>QUESTION {item.number}</span><span>{quizTypeLabel(item.source_type)}</span></div>
              <p className="questionnaire-mismatch-question">{item.question}</p>
              {item.answer ? <div className="questionnaire-mismatch-answer"><strong>Answer from the questionnaire</strong><p>{item.answer}</p></div> : <p className="questionnaire-mismatch-no-answer">No answer key was supplied for this question.</p>}
              {item.options.length > 0 && <div className="questionnaire-mismatch-options"><strong>Original choices</strong><ol type="A">{item.options.map((option, optionIndex) => <li key={`${optionIndex}-${option}`}>{option}</li>)}</ol></div>}
              {item.matching_prompts.length > 0 && <div className="questionnaire-mismatch-options"><strong>Matching prompts</strong><ol>{item.matching_prompts.map((prompt, promptIndex) => <li key={`${promptIndex}-${prompt}`}>{prompt}</li>)}</ol>{item.matching_pairs.length > 0 && <div className="questionnaire-mismatch-pairs"><strong>Provided matches</strong>{item.matching_pairs.map((pair) => <p key={pair.prompt}><b>{pair.prompt}</b> — {pair.answer}</p>)}</div>}</div>}
              {item.source_refs.length > 0 && <small className="questionnaire-mismatch-source">{item.source_refs.join(" · ")}</small>}
              {item.image_count > 0 && <small className="questionnaire-mismatch-source">{item.image_count} attached figure{item.image_count === 1 ? "" : "s"} stays with this question.</small>}
              {item.must_preserve && <p className="questionnaire-mismatch-preserve">A single-answer quiz cannot safely represent this {quizTypeLabel(item.source_type).toLowerCase()} item, so it will keep its original format.</p>}
            </article>)}
          </div>
          <div className="questionnaire-mismatch-actions">
            <button type="button" className="questionnaire-type-continue" onClick={() => resumeQuestionnaireWithPolicy("convert")}>Continue as {quizTypeLabel(questionnaireMismatch.selected_type)}</button>
            <button type="button" className="questionnaire-type-mixed" onClick={() => resumeQuestionnaireWithPolicy("mixed")}>Include the original question types</button>
            <button type="button" className="questionnaire-type-cancel" onClick={() => { questionnaireReviewForm.current = null; setQuestionnaireMismatch(null); setNotice("Questionnaire import canceled. No questions were generated or saved."); }}>Cancel import</button>
          </div>
        </section>
      </div>}

      {authOpen && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) { setAuthOpen(false); setAuthError(""); } }}>
        <section className="auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title">
          <button className="modal-close" aria-label="Close" onClick={() => { setAuthOpen(false); setAuthError(""); }}><X size={18}/></button>
          <div className="auth-main">
            <div className="auth-brand"><Wordmark/></div>
            <h2 id="auth-title">Sign in to Dawnstudy</h2>
            <p className="auth-subtitle">Use a verified Gmail or eligible CEU account to create sets and save your progress.</p>
            {desktopClient ? <DesktopSignIn onLogin={acceptLogin}/> : GOOGLE_CLIENT_ID ? <div className="google-button-wrap"><div ref={googleButton} className="google-signin-container"/></div>
              : <div className="google-not-ready" role="status">Google sign-in is unavailable. Please try again later.</div>}
            {authBusy && <p role="status">Signing in…</p>}
            {authError && <div className="auth-error" role="alert">{authError}</div>}
          </div>
        </section>
      </div>}
    </main>
  );
}
