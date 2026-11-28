import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  HelpCircle,
  Languages,
  Loader2,
  Mic,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  DIGITAL_SKILL_MODULES,
  pickLangArray,
  pickLangText,
} from '../data/digitalSkillsCurriculum';
import { getLanguageMeta } from '../data/languages';
import type { UIStrings } from '../data/translations';
import { useVoiceCapture } from '../hooks/useVoiceCapture';
import type {
  CoachHelpResponse,
  CoachProgressRecord,
  DigitalSkillModuleId,
  Language,
  ModuleChatMessage,
} from '../types';
import { fetchWithNetworkRetry, writeCachedSnapshot } from '../utils/offlineCache';
import { ModuleChatControls } from './ModuleChatControls';
import { SafeText } from './SafeText';

interface DigitalSkillsCoachProps {
  t: UIStrings;
  sessionId: string;
  language: Language;
  onChangeLanguage: (lang: Language) => void;
  lowInternetMode: boolean;
  coachProgress: CoachProgressRecord;
  onCoachProgressChange: React.Dispatch<React.SetStateAction<CoachProgressRecord>>;
  moduleMessages: ModuleChatMessage[];
  onModuleMessagesChange: (messages: ModuleChatMessage[]) => void;
  speak: (text: string, lang: Language, id?: string | null) => Promise<void>;
  stopSpeaking: () => void;
  isSpeaking: boolean;
  speakingId: string | null;
}

export const DigitalSkillsCoach: React.FC<DigitalSkillsCoachProps> = ({
  t,
  sessionId,
  language,
  onChangeLanguage,
  lowInternetMode,
  coachProgress,
  onCoachProgressChange,
  moduleMessages,
  onModuleMessagesChange,
  speak,
  stopSpeaking,
  isSpeaking,
  speakingId,
}) => {
  const mc = t.modules.coach;

  const [selectedId, setSelectedId] = useState<DigitalSkillModuleId>(
    DIGITAL_SKILL_MODULES[0].id
  );
  const [selectedQuizIdx, setSelectedQuizIdx] = useState<number | null>(null);
  const [quizChecked, setQuizChecked] = useState(false);

  const [tutorQuestion, setTutorQuestion] = useState('');
  const [loadingTutor, setLoadingTutor] = useState(false);
  const [tutorError, setTutorError] = useState<string | null>(null);
  const [chatNotice, setChatNotice] = useState<string | null>(null);

  const [translatedLessonText, setTranslatedLessonText] = useState<string | null>(null);
  const [translatingLesson, setTranslatingLesson] = useState(false);

  const activeModule =
    DIGITAL_SKILL_MODULES.find((m) => m.id === selectedId) ?? DIGITAL_SKILL_MODULES[0];

  const isCompleted = coachProgress.completedModuleIds.includes(activeModule.id);
  const needsDynamicLessonTranslation = !activeModule.summary[language];

  useEffect(() => {
    setTranslatedLessonText(null);
  }, [language, selectedId]);

  const handleSelectModule = (id: DigitalSkillModuleId) => {
    setSelectedId(id);
    setSelectedQuizIdx(null);
    setQuizChecked(false);
    setTutorError(null);
    setTranslatedLessonText(null);
    stopSpeaking();
  };

  const persistProgress = async (
    nextCompletedIds: DigitalSkillModuleId[],
    nextQuizScores: Record<string, { score: number; total: number }>
  ) => {
    const optimistic: CoachProgressRecord = {
      completedModuleIds: nextCompletedIds,
      quizScores: nextQuizScores,
      updatedAt: new Date().toISOString(),
    };
    onCoachProgressChange(optimistic);
    writeCachedSnapshot(`coach_${sessionId}`, optimistic);

    try {
      const res = await fetch('/api/coach/progress', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          completedModuleIds: nextCompletedIds,
          quizScores: nextQuizScores,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { progress?: CoachProgressRecord };
        if (data.progress) {
          onCoachProgressChange(data.progress);
          writeCachedSnapshot(`coach_${sessionId}`, data.progress);
        }
      }
    } catch {
      // Optimistic local state retained
    }
  };

  const handleToggleComplete = () => {
    const nextIds = isCompleted
      ? coachProgress.completedModuleIds.filter((id) => id !== activeModule.id)
      : [...coachProgress.completedModuleIds, activeModule.id];
    void persistProgress(nextIds, coachProgress.quizScores);
  };

  const handleCheckQuiz = () => {
    if (selectedQuizIdx === null) return;
    setQuizChecked(true);
    const isCorrect = selectedQuizIdx === activeModule.quiz.correctIndex;
    const nextQuizScores = {
      ...coachProgress.quizScores,
      [activeModule.id]: { score: isCorrect ? 1 : 0, total: 1 },
    };
    const nextCompleted =
      isCorrect && !coachProgress.completedModuleIds.includes(activeModule.id)
        ? [...coachProgress.completedModuleIds, activeModule.id]
        : coachProgress.completedModuleIds;

    void persistProgress(nextCompleted, nextQuizScores);
  };

  const handleTranslateLesson = async () => {
    if (translatingLesson || lowInternetMode) return;
    setTranslatingLesson(true);
    setTutorError(null);

    const englishSource = [
      `${pickLangText(activeModule.title, language)}: ${pickLangText(activeModule.summary, 'en')}`,
      ...activeModule.steps.map(
        (s, i) =>
          `${i + 1}. ${pickLangText(s.heading, 'en')}: ${pickLangText(s.instruction, 'en')} (Tip: ${pickLangText(s.demoTip, 'en')})`
      ),
      `Safety rule: ${pickLangText(activeModule.safetyRule, 'en')}`,
    ].join('\n');

    try {
      const res = await fetchWithNetworkRetry('/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: englishSource,
          targetLanguage: language,
          simpleMode: true,
        }),
      });
      const data = (await res.json()) as { translatedText?: string; error?: string };
      if (!res.ok || !data.translatedText) {
        setTutorError(data.error || t.assistant.friendlyFailure);
        return;
      }
      setTranslatedLessonText(data.translatedText);
    } catch {
      setTutorError(t.assistant.friendlyFailure);
    } finally {
      setTranslatingLesson(false);
    }
  };

  const askCoach = async (options: {
    question?: string;
    repeatSimply?: boolean;
    lang?: Language;
  }) => {
    if (loadingTutor) return;
    const q = options.question?.trim() ?? '';
    if (!options.repeatSimply && !q) return;

    const targetLang = options.lang ?? language;
    setLoadingTutor(true);
    setTutorError(null);
    setChatNotice(null);
    stopSpeaking();

    try {
      const res = await fetchWithNetworkRetry('/api/coach/explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          moduleTitle: pickLangText(activeModule.title, targetLang),
          currentStepHeading: activeModule.steps[0]
            ? pickLangText(activeModule.steps[0].heading, targetLang)
            : '',
          userQuestion: q,
          repeatSimply: Boolean(options.repeatSimply),
          language: targetLang,
        }),
      });

      const data = (await res.json()) as {
        help?: CoachHelpResponse;
        messages?: ModuleChatMessage[];
        error?: string;
      };
      if (!res.ok || !data.help) {
        setTutorError(data.error || t.assistant.friendlyFailure);
        return;
      }
      if (Array.isArray(data.messages)) {
        onModuleMessagesChange(data.messages);
      } else {
        const now = Date.now();
        onModuleMessagesChange([
          ...moduleMessages,
          {
            id: `c_u_${now}`,
            moduleId: 'coach',
            role: 'user',
            content: options.repeatSimply
              ? `${pickLangText(activeModule.title, targetLang)} (Simple repeat)`
              : q,
            language: targetLang,
            createdAt: new Date(now).toISOString(),
          },
          {
            id: `c_a_${now + 1}`,
            moduleId: 'coach',
            role: 'assistant',
            content: data.help.explanation,
            language: targetLang,
            extraText: `${data.help.practiceTip} | ${data.help.safetyReminder}`,
            createdAt: new Date(now + 1).toISOString(),
          },
        ]);
      }
      if (!options.repeatSimply) setTutorQuestion('');
    } catch {
      setTutorError(t.assistant.friendlyFailure);
    } finally {
      setLoadingTutor(false);
    }
  };

  const resetCoachChat = async (notice: string) => {
    stopSpeaking();
    setTutorError(null);
    setTutorQuestion('');
    try {
      await fetch(
        `/api/module-chat?sessionId=${encodeURIComponent(sessionId)}&moduleId=coach`,
        { method: 'DELETE' }
      );
      onModuleMessagesChange([]);
      setChatNotice(notice);
    } catch {
      setTutorError('Could not reset Coach chat.');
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
    setTutorQuestion(transcript);
    void askCoach({ question: transcript, lang: detectedLang });
  });

  const lessonSpeaking = isSpeaking && speakingId === 'coach-lesson';
  const activeTitle = pickLangText(activeModule.title, language);
  const activeDuration = pickLangText(activeModule.durationLabel, language);
  const activeSummary = pickLangText(activeModule.summary, language);
  const activeSafetyRule = pickLangText(activeModule.safetyRule, language);
  const quizQuestion = pickLangText(activeModule.quiz.question, language);
  const quizOptions = pickLangArray(activeModule.quiz.options, language);
  const quizFeedback = pickLangText(activeModule.quiz.feedback, language);

  return (
    <section
      id="coach"
      aria-labelledby="coach-heading"
      className="border-t border-slate-200 bg-slate-50 py-12 dark:border-slate-800 dark:bg-slate-950"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-3xl">
            <h2
              id="coach-heading"
              className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-white"
            >
              {mc.title}
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600 sm:text-base dark:text-slate-300">
              {mc.subtitle}
            </p>
            <p className="mt-1 font-mono text-xs font-semibold text-teal-800 tabular-nums dark:text-teal-300">
              {coachProgress.completedModuleIds.length}/{DIGITAL_SKILL_MODULES.length}{' '}
              {mc.completedLabel}
            </p>
          </div>

          <ModuleChatControls
            t={t}
            language={language}
            onChangeLanguage={onChangeLanguage}
            hasMessages={moduleMessages.length > 0}
            onNewChat={() => resetCoachChat(t.chatControls.newChatNotice)}
            onClearChat={() => resetCoachChat(t.chatControls.clearedNotice)}
            selectId="coach-module-lang"
          />
        </div>

        {/* Mandatory Security Reminder Banner */}
        <div
          role="note"
          className="mt-5 flex items-start gap-3 rounded-2xl border border-teal-300 bg-teal-50 px-4 py-3 text-xs leading-relaxed text-teal-950 dark:border-teal-800 dark:bg-teal-950/40 dark:text-teal-100"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-teal-700 dark:text-teal-300" />
          <p className="font-medium">{mc.safetyBanner}</p>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left 4 cols: 7 Module Curriculum Selector */}
          <nav
            aria-label="Digital skills curriculum"
            className="space-y-2 lg:col-span-4"
          >
            {DIGITAL_SKILL_MODULES.map((mod) => {
              const selected = mod.id === activeModule.id;
              const done = coachProgress.completedModuleIds.includes(mod.id);
              return (
                <button
                  key={mod.id}
                  type="button"
                  onClick={() => handleSelectModule(mod.id)}
                  className={`flex w-full items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition-colors ${
                    selected
                      ? 'border-orange-600 bg-white text-slate-950 dark:border-amber-400 dark:bg-slate-900 dark:text-white'
                      : 'border-slate-200 bg-white/80 text-slate-700 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300'
                  }`}
                >
                  <div>
                    <p className="font-display text-sm font-bold">
                      {pickLangText(mod.title, language)}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {pickLangText(mod.durationLabel, language)}
                    </p>
                  </div>
                  {done && (
                    <CheckCircle2
                      className="h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400"
                      aria-label={mc.completedBadge}
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right 8 cols: Active Lesson + Demo Steps + Persistent Coach Tutor + Quiz */}
          <div className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 lg:col-span-8">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
              <div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {activeDuration}
                  {isCompleted ? ` · ${mc.completedBadge}` : ''}
                </p>
                <h3 className="mt-1 font-display text-xl font-bold text-slate-900 dark:text-white">
                  {activeTitle}
                </h3>
                <p className="mt-1.5 text-sm text-slate-700 dark:text-slate-300">
                  {activeSummary}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {needsDynamicLessonTranslation && (
                  <button
                    type="button"
                    disabled={translatingLesson || lowInternetMode}
                    onClick={() => void handleTranslateLesson()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-900 hover:bg-teal-100 disabled:opacity-50 dark:border-teal-800 dark:bg-teal-950/50 dark:text-teal-200"
                  >
                    {translatingLesson ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Languages className="h-3.5 w-3.5" />
                    )}
                    <span>{getLanguageMeta(language).nativeName}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    if (lessonSpeaking) {
                      stopSpeaking();
                    } else {
                      const speech =
                        translatedLessonText ||
                        `${activeTitle}. ${activeSummary}. ${activeModule.steps
                          .map(
                            (s) =>
                              `${pickLangText(s.heading, language)}. ${pickLangText(s.instruction, language)}`
                          )
                          .join('. ')}`;
                      void speak(speech, language, 'coach-lesson');
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                >
                  {lessonSpeaking ? (
                    <>
                      <VolumeX className="h-3.5 w-3.5 text-red-600" />
                      <span>{t.assistant.stopSpeaking}</span>
                    </>
                  ) : (
                    <>
                      <Volume2 className="h-3.5 w-3.5 text-orange-700 dark:text-amber-400" />
                      <span>{mc.listenLesson}</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  disabled={loadingTutor || lowInternetMode}
                  onClick={() => void askCoach({ repeatSimply: true })}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                >
                  <Sparkles className="h-3.5 w-3.5 text-orange-700 dark:text-amber-400" />
                  <span>{mc.repeatSimply}</span>
                </button>
              </div>
            </div>

            {translatedLessonText && (
              <div
                dir={getLanguageMeta(language).rtl ? 'rtl' : 'ltr'}
                className="rounded-xl border border-teal-200 bg-teal-50/70 p-4 text-sm text-slate-800 dark:border-teal-800 dark:bg-teal-950/30 dark:text-slate-100"
              >
                <SafeText text={translatedLessonText} />
              </div>
            )}

            {/* Step-by-Step Interactive Lesson Cards */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {activeModule.steps.map((step, idx) => (
                <div
                  key={idx}
                  className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950"
                >
                  <div>
                    <p className="font-mono text-xs font-semibold text-orange-700 dark:text-amber-400">
                      0{idx + 1}.
                    </p>
                    <h4 className="mt-1 font-display text-sm font-bold text-slate-900 dark:text-white">
                      {pickLangText(step.heading, language)}
                    </h4>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                      {pickLangText(step.instruction, language)}
                    </p>
                  </div>
                  <p className="mt-3 border-t border-slate-200 pt-2.5 text-xs text-teal-800 dark:border-slate-800 dark:text-teal-300">
                    <span className="font-semibold">{mc.demoTipLabel}: </span>
                    {pickLangText(step.demoTip, language)}
                  </p>
                </div>
              ))}
            </div>

            {/* Safety Rule */}
            <p className="flex items-start gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400" />
              <span>{activeSafetyRule}</span>
            </p>

            {/* AI Micro-Tutor ("Repeat More Simply" / Persistent Voice & Text Chat) */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
              <p className="text-xs font-bold text-slate-900 dark:text-white">
                {mc.askTutorLabel} ({getLanguageMeta(language).nativeName})
              </p>

              {chatNotice && (
                <p
                  role="status"
                  className="mt-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                >
                  {chatNotice}
                </p>
              )}

              {moduleMessages.length === 0 ? (
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  {t.chatControls.welcomeSubtitle}
                </p>
              ) : (
                <div className="mt-3 max-h-[280px] space-y-2.5 overflow-y-auto pr-1">
                  {moduleMessages.map((msg) => {
                    const isUser = msg.role === 'user';
                    const speakId = `coach-msg-${msg.id}`;
                    const msgSpeaking = isSpeaking && speakingId === speakId;
                    const extraParts = msg.extraText ? msg.extraText.split(' | ') : [];
                    return (
                      <div
                        key={msg.id}
                        dir={getLanguageMeta(msg.language).rtl ? 'rtl' : 'ltr'}
                        className={`space-y-1.5 rounded-xl border p-3.5 text-sm ${
                          isUser
                            ? 'border-orange-200 bg-orange-50/70 dark:border-amber-500/30 dark:bg-amber-950/20'
                            : 'border-slate-200 bg-white text-slate-800 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          <span>{isUser ? 'You' : mc.title}</span>
                          <span>{getLanguageMeta(msg.language).nativeName}</span>
                        </div>
                        {isUser ? <p>{msg.content}</p> : <SafeText text={msg.content} />}
                        {!isUser && extraParts[0] && (
                          <p className="text-xs text-slate-600 dark:text-slate-400">
                            {extraParts[0]}
                          </p>
                        )}
                        {!isUser && (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                            <span className="font-medium text-teal-800 dark:text-teal-300">
                              {extraParts[1] ?? ''}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                msgSpeaking
                                  ? stopSpeaking()
                                  : void speak(
                                      `${msg.content}. ${extraParts[0] ?? ''}`,
                                      msg.language,
                                      speakId
                                    )
                              }
                              className="inline-flex items-center gap-1 font-semibold text-orange-700 hover:underline dark:text-amber-400"
                            >
                              {msgSpeaking ? (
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
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {(tutorError || micError) && (
                <p role="alert" className="mt-2 text-xs text-amber-800 dark:text-amber-300">
                  {tutorError || micError}
                </p>
              )}

              {isRecording && (
                <div className="mt-2.5 flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-900 dark:border-red-900/70 dark:bg-red-950/40 dark:text-red-200">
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
                  void askCoach({ question: tutorQuestion });
                }}
                className="mt-3 flex items-center gap-2"
              >
                <button
                  type="button"
                  disabled={loadingTutor || isTranscribing || lowInternetMode}
                  onClick={() =>
                    isRecording ? stopRecording('manual') : void startRecording()
                  }
                  aria-label={isRecording ? t.assistant.stopRecording : t.assistant.tapToSpeak}
                  className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-colors ${
                    isRecording
                      ? 'bg-red-600 text-white'
                      : 'border border-slate-300 bg-white text-orange-700 hover:bg-orange-50 dark:border-slate-700 dark:bg-slate-900 dark:text-amber-400'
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
                  value={tutorQuestion}
                  onChange={(e) => setTutorQuestion(e.target.value)}
                  placeholder={mc.askTutorPlaceholder}
                  disabled={loadingTutor || lowInternetMode}
                  className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />

                <button
                  type="submit"
                  disabled={!tutorQuestion.trim() || loadingTutor || lowInternetMode}
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950"
                >
                  {loadingTutor ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  <span>{mc.askTutorButton}</span>
                </button>
              </form>
            </div>

            {/* Interactive Skill Check Quiz + Completion Action */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 dark:border-slate-800 dark:bg-slate-950">
              <h4 className="flex items-center gap-2 font-display text-sm font-bold text-slate-900 dark:text-white">
                <HelpCircle className="h-4 w-4 text-orange-700 dark:text-amber-400" />
                <span>{mc.quizHeading}</span>
              </h4>
              <p className="mt-2 text-sm font-medium text-slate-800 dark:text-slate-200">
                {quizQuestion}
              </p>

              <div className="mt-3 space-y-2">
                {quizOptions.map((opt, idx) => {
                  const chosen = selectedQuizIdx === idx;
                  const isCorrect = idx === activeModule.quiz.correctIndex;
                  let style =
                    'border-slate-200 bg-white text-slate-800 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200';
                  if (quizChecked && isCorrect) {
                    style =
                      'border-teal-500 bg-teal-50 text-teal-950 dark:border-teal-500 dark:bg-teal-950/40 dark:text-teal-100';
                  } else if (quizChecked && chosen && !isCorrect) {
                    style =
                      'border-red-400 bg-red-50 text-red-950 dark:border-red-700 dark:bg-red-950/40 dark:text-red-100';
                  } else if (chosen) {
                    style =
                      'border-orange-600 bg-orange-50 text-orange-950 dark:border-amber-400 dark:bg-amber-500/15 dark:text-amber-200';
                  }

                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        setSelectedQuizIdx(idx);
                        setQuizChecked(false);
                      }}
                      className={`block w-full rounded-xl border px-3.5 py-2.5 text-left text-xs font-medium transition-colors ${style}`}
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>

              {quizChecked && (
                <p
                  role="status"
                  className="mt-3 text-xs font-medium text-teal-800 dark:text-teal-300"
                >
                  {quizFeedback}
                </p>
              )}

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={selectedQuizIdx === null}
                  onClick={handleCheckQuiz}
                  className="rounded-xl bg-orange-700 px-4 py-2 text-xs font-semibold text-white hover:bg-orange-800 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950"
                >
                  {mc.checkAnswer}
                </button>

                <button
                  type="button"
                  onClick={handleToggleComplete}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-4 py-2 text-xs font-semibold transition-colors ${
                    isCompleted
                      ? 'border-teal-500 bg-teal-50 text-teal-900 dark:border-teal-600 dark:bg-teal-950/50 dark:text-teal-200'
                      : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                  }`}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>{isCompleted ? mc.completedBadge : mc.markCompleted}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
