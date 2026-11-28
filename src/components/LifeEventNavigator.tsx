import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BellPlus,
  Briefcase,
  CheckSquare,
  Compass,
  ExternalLink,
  GraduationCap,
  Loader2,
  MapPinned,
  Mic,
  RotateCcw,
  Send,
  Square,
  Store,
  Trash2,
  Trophy,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { INDIAN_LOCATIONS } from '../data/indianLocations';
import { getLanguageMeta } from '../data/languages';
import type { UIStrings } from '../data/translations';
import { useVoiceCapture } from '../hooks/useVoiceCapture';
import type {
  Language,
  LifeJourneyPlan,
  LifeJourneyType,
  ModuleChatMessage,
} from '../types';
import {
  fetchWithNetworkRetry,
  formatCachedTime,
  writeCachedSnapshot,
} from '../utils/offlineCache';
import { isSafeHttpUrl } from '../utils/session';
import { ModuleChatControls } from './ModuleChatControls';
import { SafeText } from './SafeText';

interface LifeEventNavigatorProps {
  t: UIStrings;
  sessionId: string;
  language: Language;
  onChangeLanguage: (lang: Language) => void;
  simpleMode: boolean;
  lowInternetMode: boolean;
  savedJourneys: LifeJourneyPlan[];
  onSavedJourneysChange: React.Dispatch<React.SetStateAction<LifeJourneyPlan[]>>;
  moduleMessages: ModuleChatMessage[];
  onModuleMessagesChange: (messages: ModuleChatMessage[]) => void;
  onQuickReminder?: (prefill: {
    title: string;
    dueDate: string;
    category: 'deadline' | 'task' | 'checklist';
    notes: string;
  }) => Promise<void>;
  speak: (text: string, lang: Language, id?: string | null) => Promise<void>;
  stopSpeaking: () => void;
  isSpeaking: boolean;
  speakingId: string | null;
}

const JOURNEY_OPTIONS: Array<{
  id: LifeJourneyType;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'starting_college', icon: GraduationCap },
  { id: 'applying_scholarships', icon: Trophy },
  { id: 'searching_job', icon: Briefcase },
  { id: 'starting_business', icon: Store },
  { id: 'moving_city', icon: MapPinned },
];

export const LifeEventNavigator: React.FC<LifeEventNavigatorProps> = ({
  t,
  sessionId,
  language,
  onChangeLanguage,
  simpleMode,
  lowInternetMode,
  savedJourneys,
  onSavedJourneysChange,
  moduleMessages,
  onModuleMessagesChange,
  onQuickReminder,
  speak,
  stopSpeaking,
  isSpeaking,
  speakingId,
}) => {
  const mj = t.modules.journeys;

  const [journeyType, setJourneyType] = useState<LifeJourneyType>('starting_college');
  const [stateName, setStateName] = useState<string>('Telangana');
  const [backgroundNote, setBackgroundNote] = useState<string>('');
  const [priorityFocus, setPriorityFocus] = useState<string>('');

  const [activePlan, setActivePlan] = useState<LifeJourneyPlan | null>(
    () => savedJourneys[0] ?? null
  );
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [qaInput, setQaInput] = useState('');
  const [qaLoading, setQaLoading] = useState(false);
  const [qaError, setQaError] = useState<string | null>(null);
  const [chatNotice, setChatNotice] = useState<string | null>(null);
  const [reminderSavedForId, setReminderSavedForId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!activePlan && savedJourneys.length > 0) {
      setActivePlan(savedJourneys[0]);
    }
  }, [activePlan, savedJourneys]);

  const handleGenerate = async () => {
    if (!stateName.trim()) {
      setErrorMsg('Please select or enter a State or Destination City.');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setErrorMsg(null);
    stopSpeaking();

    try {
      const res = await fetchWithNetworkRetry('/api/journeys/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          journeyType,
          stateName,
          backgroundNote,
          priorityFocus,
          language,
          simpleMode,
          save: true,
        }),
        signal: controller.signal,
      });

      const data = (await res.json()) as { plan?: LifeJourneyPlan; error?: string };
      if (!res.ok || !data.plan) {
        if (res.status >= 400 && res.status < 500 && data.error) {
          setErrorMsg(data.error);
          return;
        }
        throw new Error(data.error || t.assistant.friendlyFailure);
      }

      setActivePlan(data.plan);
      onSavedJourneysChange((prev) => {
        const next = [data.plan!, ...prev.filter((p) => p.id !== data.plan!.id)].slice(0, 12);
        writeCachedSnapshot(`journeys_${sessionId}`, next);
        return next;
      });
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setErrorMsg(t.assistant.friendlyFailure);
    } finally {
      setLoading(false);
    }
  };

  const handleToggleStep = async (stepId: string) => {
    if (!activePlan) return;
    const isChecked = activePlan.completedStepIds.includes(stepId);
    const nextCompleted = isChecked
      ? activePlan.completedStepIds.filter((id) => id !== stepId)
      : [...activePlan.completedStepIds, stepId];

    const optimistic: LifeJourneyPlan = {
      ...activePlan,
      completedStepIds: nextCompleted,
      updatedAt: new Date().toISOString(),
    };
    setActivePlan(optimistic);
    onSavedJourneysChange((prev) => {
      const next = prev.map((p) => (p.id === optimistic.id ? optimistic : p));
      writeCachedSnapshot(`journeys_${sessionId}`, next);
      return next;
    });

    try {
      const res = await fetch(`/api/journeys/${encodeURIComponent(activePlan.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          completedStepIds: nextCompleted,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { plan?: LifeJourneyPlan };
        if (data.plan) {
          setActivePlan(data.plan);
          onSavedJourneysChange((prev) => {
            const next = prev.map((p) => (p.id === data.plan!.id ? data.plan! : p));
            writeCachedSnapshot(`journeys_${sessionId}`, next);
            return next;
          });
        }
      }
    } catch {
      // Optimistic local state retained
    }
  };

  const handleDeleteJourney = async (id: string) => {
    onSavedJourneysChange((prev) => {
      const next = prev.filter((p) => p.id !== id);
      writeCachedSnapshot(`journeys_${sessionId}`, next);
      return next;
    });
    if (activePlan?.id === id) {
      setActivePlan(null);
    }
    try {
      await fetch(
        `/api/journeys/${encodeURIComponent(id)}?sessionId=${encodeURIComponent(sessionId)}`,
        { method: 'DELETE' }
      );
    } catch {
      // ignore
    }
  };

  const submitJourneyQuestion = async (rawQ: string, langOverride?: Language) => {
    const q = rawQ.trim();
    if (!q || qaLoading) return;

    setQaLoading(true);
    setQaError(null);
    setChatNotice(null);
    stopSpeaking();

    const targetLang = langOverride ?? language;
    const contextSummary = activePlan
      ? `${activePlan.title} (${activePlan.stateName}): ${activePlan.goalSummary}`
      : `${mj.journeyLabels[journeyType]} in ${stateName}`;

    try {
      const res = await fetchWithNetworkRetry('/api/journeys/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          question: q,
          contextSummary,
          language: targetLang,
          simpleMode,
        }),
      });
      const data = (await res.json()) as {
        result?: { answer: string; detectedLanguage: Language; sources: Array<{ title: string; url: string }> };
        messages?: ModuleChatMessage[];
        error?: string;
      };
      if (!res.ok || !data.result) {
        setQaError(data.error || t.assistant.friendlyFailure);
        return;
      }
      if (Array.isArray(data.messages)) {
        onModuleMessagesChange(data.messages);
      } else {
        const now = Date.now();
        onModuleMessagesChange([
          ...moduleMessages,
          {
            id: `j_u_${now}`,
            moduleId: 'journeys',
            role: 'user',
            content: q,
            language: targetLang,
            createdAt: new Date(now).toISOString(),
          },
          {
            id: `j_a_${now + 1}`,
            moduleId: 'journeys',
            role: 'assistant',
            content: data.result.answer,
            language: data.result.detectedLanguage,
            sources: data.result.sources,
            createdAt: new Date(now + 1).toISOString(),
          },
        ]);
      }
      setQaInput('');
    } catch {
      setQaError(t.assistant.friendlyFailure);
    } finally {
      setQaLoading(false);
    }
  };

  const resetJourneyChat = async (notice: string) => {
    stopSpeaking();
    setQaError(null);
    setQaInput('');
    try {
      await fetch(
        `/api/module-chat?sessionId=${encodeURIComponent(sessionId)}&moduleId=journeys`,
        { method: 'DELETE' }
      );
      onModuleMessagesChange([]);
      setChatNotice(notice);
    } catch {
      setQaError('Could not reset Navigator chat.');
    }
  };

  const {
    isRecording,
    isTranscribing,
    recordingSeconds,
    micError,
    startRecording,
    stopRecording,
  } = useVoiceCapture(language, (transcript, detectedLang) => {
    setQaInput(transcript);
    void submitJourneyQuestion(transcript, detectedLang);
  });

  const handleSaveNextStepReminder = async () => {
    if (!activePlan || !onQuickReminder) return;
    const nextStep =
      activePlan.steps.find((s) => !activePlan.completedStepIds.includes(s.id)) ??
      activePlan.steps[0];
    if (!nextStep) return;
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    await onQuickReminder({
      title: `${activePlan.title}: ${nextStep.title}`,
      dueDate: tomorrow,
      category: 'checklist',
      notes: nextStep.instruction,
    });
    setReminderSavedForId(activePlan.id);
    window.setTimeout(() => setReminderSavedForId(null), 3500);
  };

  const totalSteps = activePlan?.steps.length ?? 0;
  const doneSteps = activePlan?.completedStepIds.length ?? 0;
  const progressPct = totalSteps > 0 ? Math.round((doneSteps / totalSteps) * 100) : 0;
  const journeySpeaking = isSpeaking && speakingId === 'journey-plan';

  return (
    <section
      id="journeys"
      aria-labelledby="journeys-heading"
      className="border-t border-slate-200 bg-white py-12 dark:border-slate-800 dark:bg-slate-900/40"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-3xl">
            <h2
              id="journeys-heading"
              className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-white"
            >
              {mj.title}
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600 sm:text-base dark:text-slate-300">
              {mj.subtitle}
            </p>
          </div>

          <ModuleChatControls
            t={t}
            language={language}
            onChangeLanguage={onChangeLanguage}
            hasMessages={moduleMessages.length > 0}
            onNewChat={() => resetJourneyChat(t.chatControls.newChatNotice)}
            onClearChat={() => resetJourneyChat(t.chatControls.clearedNotice)}
            selectId="journeys-module-lang"
          />
        </div>

        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left 5 cols: Journey Builder + Saved Journeys */}
          <div className="space-y-6 lg:col-span-5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleGenerate();
              }}
              className="rounded-2xl border border-slate-200 bg-slate-50 p-6 dark:border-slate-800 dark:bg-slate-900"
            >
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                {mj.pickJourneyLabel}
              </p>

              <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1">
                {JOURNEY_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const active = journeyType === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setJourneyType(opt.id)}
                      className={`flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-left text-xs font-semibold transition-colors ${
                        active
                          ? 'border-orange-600 bg-orange-50 text-orange-950 dark:border-amber-400 dark:bg-amber-500/15 dark:text-amber-200'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0 text-orange-700 dark:text-amber-400" />
                      <span>{mj.journeyLabels[opt.id] ?? opt.id}</span>
                    </button>
                  );
                })}
              </div>

              <div className="mt-4 space-y-3.5">
                <div>
                  <label
                    htmlFor="journey-state-input"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    {mj.stateCityLabel}
                  </label>
                  <input
                    id="journey-state-input"
                    type="text"
                    list="journey-state-options"
                    value={stateName}
                    onChange={(e) => setStateName(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                  <datalist id="journey-state-options">
                    {INDIAN_LOCATIONS.map((entry) => (
                      <option key={entry.state} value={entry.state} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label
                    htmlFor="journey-bg-input"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    {mj.backgroundLabel}
                  </label>
                  <input
                    id="journey-bg-input"
                    type="text"
                    value={backgroundNote}
                    onChange={(e) => setBackgroundNote(e.target.value)}
                    placeholder={mj.backgroundPlaceholder}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>

                <div>
                  <label
                    htmlFor="journey-priority-input"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    {mj.priorityLabel}
                  </label>
                  <input
                    id="journey-priority-input"
                    type="text"
                    value={priorityFocus}
                    onChange={(e) => setPriorityFocus(e.target.value)}
                    placeholder={mj.priorityPlaceholder}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100"
                >
                  <span className="flex items-center gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
                    <span>{errorMsg}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleGenerate()}
                    className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white dark:bg-amber-500 dark:text-slate-950"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>{t.assistant.retryButton}</span>
                  </button>
                </div>
              )}

              <button
                type="submit"
                disabled={loading || lowInternetMode}
                className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-orange-700 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-orange-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>{loading ? mj.generating : mj.generateButton}</span>
              </button>
            </form>

            {/* Saved Journeys List */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-5 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                {mj.savedTitle}
              </h3>

              {savedJourneys.length === 0 ? (
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{mj.emptySaved}</p>
              ) : (
                <ul className="mt-3 space-y-2.5">
                  {savedJourneys.map((plan) => {
                    const isCurrent = activePlan?.id === plan.id;
                    return (
                      <li
                        key={plan.id}
                        className={`flex items-center justify-between gap-3 rounded-xl border p-3 ${
                          isCurrent
                            ? 'border-orange-500 bg-white dark:border-amber-400 dark:bg-slate-950'
                            : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="truncate text-xs font-bold text-slate-900 dark:text-white">
                            {plan.title}
                          </p>
                          <p className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                            {plan.stateName} · {plan.completedStepIds.length}/{plan.steps.length}{' '}
                            {mj.progressLabel}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setActivePlan(plan)}
                            className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                          >
                            {mj.resumeButton}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteJourney(plan.id)}
                            aria-label={`${mj.deleteButton} ${plan.title}`}
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700 dark:text-slate-400 dark:hover:bg-red-950/40 dark:hover:text-red-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>

          {/* Right 7 cols: Active Action Plan Checklist + Isolated Journey Q&A */}
          <div className="space-y-6 lg:col-span-7">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              {!activePlan ? (
                <div className="flex min-h-[260px] flex-col items-center justify-center text-center">
                  <Compass className="h-10 w-10 text-slate-400" aria-hidden="true" />
                  <p className="mt-3 max-w-md text-sm text-slate-600 dark:text-slate-400">
                    {mj.subtitle}
                  </p>
                </div>
              ) : (
                <div className="space-y-6">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
                    <div>
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        {mj.journeyLabels[activePlan.journeyType]} · {activePlan.stateName} ·{' '}
                        {formatCachedTime(activePlan.verifiedAt)}
                      </p>
                      <h3 className="mt-1 font-display text-xl font-bold text-slate-900 dark:text-white">
                        {activePlan.title}
                      </h3>
                      <p className="mt-1.5 text-sm text-slate-700 dark:text-slate-300">
                        {activePlan.goalSummary}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {onQuickReminder && (
                        <button
                          type="button"
                          onClick={() => void handleSaveNextStepReminder()}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                        >
                          <BellPlus className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
                          <span>
                            {reminderSavedForId === activePlan.id
                              ? t.modules.reminders.title
                              : t.modules.reminders.addButton}
                          </span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          if (journeySpeaking) {
                            stopSpeaking();
                          } else {
                            const text = `${activePlan.title}. ${activePlan.goalSummary}. ${activePlan.steps
                              .map((s) => `${s.title}: ${s.instruction}`)
                              .join('. ')}`;
                            void speak(text, activePlan.language, 'journey-plan');
                          }
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                      >
                        {journeySpeaking ? (
                          <>
                            <VolumeX className="h-4 w-4 text-red-600" />
                            <span>{t.assistant.stopSpeaking}</span>
                          </>
                        ) : (
                          <>
                            <Volume2 className="h-4 w-4 text-orange-700 dark:text-amber-400" />
                            <span>{t.assistant.listenButton}</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Progress Bar */}
                  <div>
                    <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
                      <span>{mj.checklistHeading}</span>
                      <span className="font-mono tabular-nums">
                        {doneSteps}/{totalSteps} ({progressPct}%)
                      </span>
                    </div>
                    <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                      <div
                        className="h-full bg-teal-600 transition-all duration-300 dark:bg-teal-400"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                  </div>

                  {/* Interactive Checklist */}
                  <ul className="space-y-3">
                    {activePlan.steps.map((step, idx) => {
                      const checked = activePlan.completedStepIds.includes(step.id);
                      return (
                        <li key={step.id}>
                          <button
                            type="button"
                            onClick={() => void handleToggleStep(step.id)}
                            className={`flex w-full items-start gap-3 rounded-xl border p-4 text-left transition-colors ${
                              checked
                                ? 'border-teal-300 bg-teal-50/60 dark:border-teal-800 dark:bg-teal-950/30'
                                : 'border-slate-200 bg-slate-50 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950'
                            }`}
                          >
                            {checked ? (
                              <CheckSquare className="mt-0.5 h-5 w-5 shrink-0 text-teal-700 dark:text-teal-400" />
                            ) : (
                              <Square className="mt-0.5 h-5 w-5 shrink-0 text-slate-400" />
                            )}
                            <div>
                              <p
                                className={`font-display text-sm font-bold ${
                                  checked
                                    ? 'text-teal-950 line-through dark:text-teal-200'
                                    : 'text-slate-900 dark:text-white'
                                }`}
                              >
                                {idx + 1}. {step.title}
                              </p>
                              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                                {step.instruction}
                              </p>
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {activePlan.eligibilityConditions.length > 0 && (
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
                        <h4 className="font-display text-xs font-bold text-slate-900 dark:text-white">
                          {mj.eligibilityHeading}
                        </h4>
                        <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-slate-700 dark:text-slate-300">
                          {activePlan.eligibilityConditions.map((cond, idx) => (
                            <li key={idx}>{cond}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {activePlan.requiredDocuments.length > 0 && (
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
                        <h4 className="font-display text-xs font-bold text-slate-900 dark:text-white">
                          {mj.documentsHeading}
                        </h4>
                        <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-slate-700 dark:text-slate-300">
                          {activePlan.requiredDocuments.map((doc, idx) => (
                            <li key={idx}>{doc}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>

                  {activePlan.officialLinks.length > 0 && (
                    <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
                      <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        {mj.officialLinksHeading}
                      </h4>
                      <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2 text-xs">
                        {activePlan.officialLinks.map((link, idx) =>
                          isSafeHttpUrl(link.url) ? (
                            <a
                              key={`${link.url}-${idx}`}
                              href={link.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-semibold text-orange-700 hover:underline dark:text-amber-400"
                            >
                              <span>{link.title}</span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          ) : null
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Independent Navigator Q&A Panel */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-6 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  {mj.title} · Q&A ({getLanguageMeta(language).nativeName})
                </h3>
              </div>

              {chatNotice && (
                <p
                  role="status"
                  className="mt-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
                >
                  {chatNotice}
                </p>
              )}

              <div className="mt-3 max-h-[280px] space-y-2.5 overflow-y-auto pr-1">
                {moduleMessages.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-300 bg-white p-3.5 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-400">
                    {t.chatControls.welcomeTitle} — {t.chatControls.welcomeSubtitle}
                  </p>
                ) : (
                  moduleMessages.map((msg) => {
                    const isUser = msg.role === 'user';
                    const speakId = `journey-msg-${msg.id}`;
                    const speakingThis = isSpeaking && speakingId === speakId;
                    return (
                      <div
                        key={msg.id}
                        dir={getLanguageMeta(msg.language).rtl ? 'rtl' : 'ltr'}
                        className={`rounded-xl border p-3.5 ${
                          isUser
                            ? 'border-orange-200 bg-orange-50/70 dark:border-amber-500/30 dark:bg-amber-950/20'
                            : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          <span>{isUser ? 'You' : mj.title}</span>
                          <span>{getLanguageMeta(msg.language).nativeName}</span>
                        </div>
                        <div className="mt-1 text-sm text-slate-800 dark:text-slate-200">
                          {isUser ? msg.content : <SafeText text={msg.content} />}
                        </div>
                        {!isUser && (
                          <button
                            type="button"
                            onClick={() =>
                              speakingThis
                                ? stopSpeaking()
                                : void speak(msg.content, msg.language, speakId)
                            }
                            className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-orange-700 hover:underline dark:text-amber-400"
                          >
                            {speakingThis ? (
                              <>
                                <VolumeX className="h-3.5 w-3.5 text-red-600" />
                                <span>{t.assistant.stopSpeaking}</span>
                              </>
                            ) : (
                              <>
                                <Volume2 className="h-3.5 w-3.5" />
                                <span>{t.assistant.listenButton}</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              {(qaError || micError) && (
                <p role="alert" className="mt-2 text-xs text-amber-800 dark:text-amber-300">
                  {qaError || micError}
                </p>
              )}

              {isRecording && (
                <div className="mt-2 flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-900 dark:border-red-900/70 dark:bg-red-950/40 dark:text-red-200">
                  <span>
                    {t.assistant.micRecording} · {recordingSeconds}s
                  </span>
                  <button
                    type="button"
                    onClick={() => stopRecording('manual')}
                    className="rounded-md bg-red-700 px-2.5 py-1 font-semibold text-white"
                  >
                    {t.assistant.stopRecording}
                  </button>
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitJourneyQuestion(qaInput);
                }}
                className="mt-3 flex items-center gap-2"
              >
                <button
                  type="button"
                  disabled={qaLoading || isTranscribing || lowInternetMode}
                  onClick={() =>
                    isRecording ? stopRecording('manual') : void startRecording()
                  }
                  aria-label={isRecording ? t.assistant.stopRecording : t.assistant.tapToSpeak}
                  className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-colors ${
                    isRecording
                      ? 'bg-red-600 text-white'
                      : 'border border-slate-300 bg-white text-orange-700 hover:bg-orange-50 dark:border-slate-700 dark:bg-slate-950 dark:text-amber-400'
                  } disabled:opacity-50`}
                >
                  {isTranscribing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : isRecording ? (
                    <Square className="h-4 w-4 fill-current" />
                  ) : (
                    <Mic className="h-4 w-4" />
                  )}
                </button>

                <input
                  type="text"
                  value={qaInput}
                  onChange={(e) => setQaInput(e.target.value)}
                  placeholder={t.assistant.inputPlaceholder}
                  disabled={qaLoading || lowInternetMode}
                  className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />

                <button
                  type="submit"
                  disabled={!qaInput.trim() || qaLoading || lowInternetMode}
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950"
                >
                  {qaLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  <span>{t.assistant.sendButton}</span>
                </button>
              </form>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
