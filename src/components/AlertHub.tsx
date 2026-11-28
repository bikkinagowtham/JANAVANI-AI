import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Bookmark,
  BookmarkCheck,
  CloudSun,
  ExternalLink,
  Loader2,
  Mic,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  Square,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { getLanguageMeta } from '../data/languages';
import type { UIStrings } from '../data/translations';
import { useVoiceCapture } from '../hooks/useVoiceCapture';
import type {
  AlertCategory,
  AlertHubResponse,
  Language,
  ModuleChatMessage,
  PublicAlertItem,
} from '../types';
import {
  fetchWithNetworkRetry,
  formatCachedTime,
  readCachedSnapshot,
  writeCachedSnapshot,
} from '../utils/offlineCache';
import { isSafeHttpUrl } from '../utils/session';
import { ModuleChatControls } from './ModuleChatControls';
import { SafeText } from './SafeText';

interface AlertHubProps {
  t: UIStrings;
  sessionId: string;
  language: Language;
  onChangeLanguage: (lang: Language) => void;
  simpleMode: boolean;
  lowInternetMode: boolean;
  savedAlerts: PublicAlertItem[];
  onSavedAlertsChange: React.Dispatch<React.SetStateAction<PublicAlertItem[]>>;
  moduleMessages: ModuleChatMessage[];
  onModuleMessagesChange: (messages: ModuleChatMessage[]) => void;
  speak: (text: string, lang: Language, id?: string | null) => Promise<void>;
  stopSpeaking: () => void;
  isSpeaking: boolean;
  speakingId: string | null;
}

const CATEGORIES: Array<AlertCategory | 'all'> = [
  'all',
  'weather',
  'disaster',
  'public_safety',
  'government',
  'education',
  'employment',
];

export const AlertHub: React.FC<AlertHubProps> = ({
  t,
  sessionId,
  language,
  onChangeLanguage,
  simpleMode,
  lowInternetMode,
  savedAlerts,
  onSavedAlertsChange,
  moduleMessages,
  onModuleMessagesChange,
  speak,
  stopSpeaking,
  isSpeaking,
  speakingId,
}) => {
  const ma = t.modules.alerts;

  const [locationInput, setLocationInput] = useState('Hyderabad');
  const [category, setCategory] = useState<AlertCategory | 'all'>('all');
  const [viewTab, setViewTab] = useState<'live' | 'saved'>('live');

  const [hubData, setHubData] = useState<AlertHubResponse | null>(() => {
    const cached = readCachedSnapshot<AlertHubResponse>('alert_hub');
    return cached?.data ?? null;
  });
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [qaInput, setQaInput] = useState('');
  const [qaLoading, setQaLoading] = useState(false);
  const [qaError, setQaError] = useState<string | null>(null);
  const [chatNotice, setChatNotice] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const fetchAlerts = async (locOverride?: string, catOverride?: AlertCategory | 'all') => {
    const loc = (locOverride ?? locationInput).trim() || 'India';
    const cat = catOverride ?? category;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setErrorMsg(null);
    setViewTab('live');
    stopSpeaking();

    try {
      const url = `/api/alerts?location=${encodeURIComponent(loc)}&category=${encodeURIComponent(
        cat
      )}&lang=${language}&simpleMode=${simpleMode ? 'true' : 'false'}`;
      const res = await fetchWithNetworkRetry(url, { signal: controller.signal });
      const data = (await res.json()) as AlertHubResponse & { error?: string };

      if (!res.ok || !Array.isArray(data.alerts)) {
        throw new Error(data.error || t.assistant.friendlyFailure);
      }

      setHubData(data);
      writeCachedSnapshot('alert_hub', data);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setErrorMsg(t.assistant.friendlyFailure);
    } finally {
      setLoading(false);
    }
  };

  const isSaved = (id: string) => savedAlerts.some((a) => a.id === id);

  const handleToggleSave = async (alert: PublicAlertItem) => {
    const already = isSaved(alert.id);
    if (already) {
      onSavedAlertsChange((prev) => {
        const next = prev.filter((a) => a.id !== alert.id);
        writeCachedSnapshot(`alerts_${sessionId}`, next);
        return next;
      });
      try {
        await fetch(
          `/api/alerts/saved/${encodeURIComponent(alert.id)}?sessionId=${encodeURIComponent(
            sessionId
          )}`,
          { method: 'DELETE' }
        );
      } catch {
        // ignore
      }
      return;
    }

    onSavedAlertsChange((prev) => {
      const next = [alert, ...prev.filter((a) => a.id !== alert.id)].slice(0, 30);
      writeCachedSnapshot(`alerts_${sessionId}`, next);
      return next;
    });
    try {
      const res = await fetch('/api/alerts/saved', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, alert }),
      });
      if (res.ok) {
        const data = (await res.json()) as { alerts?: PublicAlertItem[] };
        if (Array.isArray(data.alerts)) {
          onSavedAlertsChange(data.alerts);
          writeCachedSnapshot(`alerts_${sessionId}`, data.alerts);
        }
      }
    } catch {
      // Optimistic local state retained
    }
  };

  const submitAlertQuestion = async (rawQ: string, langOverride?: Language) => {
    const q = rawQ.trim();
    if (!q || qaLoading) return;

    const targetLang = langOverride ?? language;
    setQaLoading(true);
    setQaError(null);
    setChatNotice(null);
    stopSpeaking();

    const activeAlertsSummary = (hubData?.alerts ?? savedAlerts)
      .slice(0, 4)
      .map((a) => `${a.title} (${a.location}, ${a.status})`)
      .join('; ');

    try {
      const res = await fetchWithNetworkRetry('/api/alerts/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          question: q,
          contextSummary: activeAlertsSummary
            ? `Location: ${locationInput}. Alerts: ${activeAlertsSummary}`
            : `Location: ${locationInput}, Category: ${category}`,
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
            id: `al_u_${now}`,
            moduleId: 'alerts',
            role: 'user',
            content: q,
            language: targetLang,
            createdAt: new Date(now).toISOString(),
          },
          {
            id: `al_a_${now + 1}`,
            moduleId: 'alerts',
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

  const resetAlertChat = async (notice: string) => {
    stopSpeaking();
    setQaError(null);
    setQaInput('');
    try {
      await fetch(
        `/api/module-chat?sessionId=${encodeURIComponent(sessionId)}&moduleId=alerts`,
        { method: 'DELETE' }
      );
      onModuleMessagesChange([]);
      setChatNotice(notice);
    } catch {
      setQaError('Could not reset Alert Hub chat.');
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
    void submitAlertQuestion(transcript, detectedLang);
  });

  const displayedAlerts = viewTab === 'saved' ? savedAlerts : hubData?.alerts ?? [];

  const getStatusText = (status: PublicAlertItem['status']) => {
    if (status === 'expired') return ma.statusExpired;
    if (status === 'check_official') return ma.statusCheckOfficial;
    return ma.statusActive;
  };

  return (
    <section
      id="alerts"
      aria-labelledby="alerts-heading"
      className="border-t border-slate-200 bg-white py-12 dark:border-slate-800 dark:bg-slate-900/40"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-3xl">
            <h2
              id="alerts-heading"
              className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-white"
            >
              {ma.title}
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600 sm:text-base dark:text-slate-300">
              {ma.subtitle}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setViewTab('live')}
                className={`rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
                  viewTab === 'live'
                    ? 'bg-slate-900 text-white dark:bg-amber-500 dark:text-slate-950'
                    : 'border border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                }`}
              >
                Live Feed
              </button>
              <button
                type="button"
                onClick={() => setViewTab('saved')}
                className={`rounded-xl px-3.5 py-2 text-xs font-semibold tabular-nums transition-colors ${
                  viewTab === 'saved'
                    ? 'bg-slate-900 text-white dark:bg-amber-500 dark:text-slate-950'
                    : 'border border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                }`}
              >
                {ma.savedTabLabel} ({savedAlerts.length})
              </button>
            </div>

            <ModuleChatControls
              t={t}
              language={language}
              onChangeLanguage={onChangeLanguage}
              hasMessages={moduleMessages.length > 0}
              onNewChat={() => resetAlertChat(t.chatControls.newChatNotice)}
              onClearChat={() => resetAlertChat(t.chatControls.clearedNotice)}
              selectId="alerts-module-lang"
            />
          </div>
        </div>

        {/* Location & Category Filter Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void fetchAlerts();
          }}
          className="mt-6 rounded-2xl border border-slate-200 bg-slate-50 p-5 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="grid grid-cols-1 gap-4 md:grid-cols-12 md:items-end">
            <div className="md:col-span-5">
              <label
                htmlFor="alerts-location-input"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                {ma.locationLabel}
              </label>
              <input
                id="alerts-location-input"
                type="text"
                value={locationInput}
                onChange={(e) => setLocationInput(e.target.value)}
                placeholder={ma.locationPlaceholder}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>

            <div className="md:col-span-4">
              <label
                htmlFor="alerts-category-select"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                {ma.categoryLabel}
              </label>
              <select
                id="alerts-category-select"
                value={category}
                onChange={(e) => setCategory(e.target.value as AlertCategory | 'all')}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {ma.categories[cat] ?? cat}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3">
              <button
                type="submit"
                disabled={loading || lowInternetMode}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-orange-700 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-orange-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
              >
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{loading ? ma.loading.split(' ')[0] : ma.refreshButton}</span>
              </button>
            </div>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100"
            >
              <span className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
                <span>{errorMsg}</span>
              </span>
              <button
                type="button"
                onClick={() => void fetchAlerts()}
                className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white dark:bg-amber-500 dark:text-slate-950"
              >
                <RotateCcw className="h-3 w-3" />
                <span>{t.assistant.retryButton}</span>
              </button>
            </div>
          )}
        </form>

        {/* Live Weather Snapshot */}
        {viewTab === 'live' && hubData?.weatherSummary && (
          <div className="mt-6 rounded-2xl border border-slate-200 bg-slate-50 p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <CloudSun className="h-5 w-5 text-orange-700 dark:text-amber-400" />
                <div>
                  <p className="font-display text-sm font-bold text-slate-900 dark:text-white">
                    {hubData.weatherSummary.locationName}, {hubData.weatherSummary.region}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    {hubData.weatherSummary.conditionLabel} · {hubData.weatherSummary.advisory}
                  </p>
                </div>
              </div>
              <p className="font-mono text-sm font-bold text-slate-900 tabular-nums dark:text-white">
                {hubData.weatherSummary.temperatureC}°C · {hubData.weatherSummary.humidityPercent}% RH ·{' '}
                {hubData.weatherSummary.precipitationMm} mm
              </p>
            </div>
          </div>
        )}

        {/* Alert Cards + Persistent Alert Hub Q&A */}
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="lg:col-span-7">
            {hubData?.honestyNotice && viewTab === 'live' && (
              <p className="mb-4 flex items-center gap-2 text-xs text-teal-800 dark:text-teal-300">
                <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {hubData.honestyNotice} · {t.services.verifiedDateLabel}:{' '}
                  {formatCachedTime(hubData.fetchedAt)}
                </span>
              </p>
            )}

            {displayedAlerts.length === 0 ? (
              <div className="flex min-h-[240px] flex-col items-center justify-center rounded-2xl border border-slate-200 bg-slate-50/70 p-8 text-center dark:border-slate-800 dark:bg-slate-900/60">
                <Bell className="h-9 w-9 text-slate-400" aria-hidden="true" />
                <p className="mt-3 max-w-md text-sm text-slate-600 dark:text-slate-400">
                  {viewTab === 'saved' ? 'No saved alerts yet.' : ma.emptyState}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4">
                {displayedAlerts.map((alert) => {
                  const saved = isSaved(alert.id);
                  const alertSpeakId = `alert-${alert.id}`;
                  const speakingThis = isSpeaking && speakingId === alertSpeakId;

                  return (
                    <article
                      key={alert.id}
                      className={`flex flex-col justify-between rounded-2xl border p-5 ${
                        alert.status === 'expired'
                          ? 'border-amber-300 bg-amber-50/40 dark:border-amber-900/70 dark:bg-amber-950/20'
                          : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                      }`}
                    >
                      <div>
                        <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          {ma.categories[alert.category] ?? alert.category} · {alert.location} ·{' '}
                          <span
                            className={
                              alert.status === 'expired'
                                ? 'font-semibold text-amber-800 dark:text-amber-300'
                                : 'font-semibold text-teal-800 dark:text-teal-300'
                            }
                          >
                            {getStatusText(alert.status)}
                          </span>
                        </p>

                        <h3 className="mt-1.5 font-display text-base font-bold text-slate-900 dark:text-white">
                          {alert.title}
                        </h3>

                        <p className="mt-2 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                          {alert.simpleSummary}
                        </p>

                        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                          {ma.sourceLabel}: <span className="font-medium">{alert.sourceName}</span> ·{' '}
                          {ma.publishedLabel}: {alert.publishedDate}
                          {alert.validUntil ? ` · Valid until: ${alert.validUntil}` : ''}
                        </p>
                      </div>

                      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() =>
                              speakingThis
                                ? stopSpeaking()
                                : void speak(
                                    `${alert.title}. ${alert.simpleSummary}`,
                                    language,
                                    alertSpeakId
                                  )
                            }
                            className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 hover:text-orange-700 dark:text-slate-300 dark:hover:text-amber-400"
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

                          <button
                            type="button"
                            onClick={() => void handleToggleSave(alert)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 hover:text-orange-700 dark:text-slate-300 dark:hover:text-amber-400"
                          >
                            {saved ? (
                              viewTab === 'saved' ? (
                                <>
                                  <Trash2 className="h-3.5 w-3.5 text-red-600" />
                                  <span>Remove</span>
                                </>
                              ) : (
                                <>
                                  <BookmarkCheck className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
                                  <span>{ma.savedAlert}</span>
                                </>
                              )
                            ) : (
                              <>
                                <Bookmark className="h-3.5 w-3.5" />
                                <span>{ma.saveAlert}</span>
                              </>
                            )}
                          </button>
                        </div>

                        {isSafeHttpUrl(alert.officialUrl) && (
                          <a
                            href={alert.officialUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-semibold text-orange-700 hover:underline dark:text-amber-400"
                          >
                            <span>{ma.openOfficial}</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right 5 cols: Dedicated Alert Hub Q&A Assistant */}
          <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50 p-6 dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
            <div>
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                {ma.title} · Q&A
              </h3>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                {locationInput} · {getLanguageMeta(language).nativeName}
              </p>

              {chatNotice && (
                <p
                  role="status"
                  className="mt-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
                >
                  {chatNotice}
                </p>
              )}

              <div className="mt-4 max-h-[340px] space-y-2.5 overflow-y-auto pr-1">
                {moduleMessages.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 bg-white p-4 text-xs leading-relaxed text-slate-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300">
                    <p className="font-semibold text-slate-900 dark:text-white">
                      {t.chatControls.welcomeTitle}
                    </p>
                    <p className="mt-1">{t.chatControls.welcomeSubtitle}</p>
                  </div>
                ) : (
                  moduleMessages.map((msg) => {
                    const isUser = msg.role === 'user';
                    const speakId = `alerts-msg-${msg.id}`;
                    const msgSpeaking = isSpeaking && speakingId === speakId;
                    return (
                      <div
                        key={msg.id}
                        dir={getLanguageMeta(msg.language).rtl ? 'rtl' : 'ltr'}
                        className={`space-y-1.5 rounded-xl border p-3.5 ${
                          isUser
                            ? 'border-orange-200 bg-orange-50/70 dark:border-amber-500/30 dark:bg-amber-950/20'
                            : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          <span>{isUser ? 'You' : ma.title}</span>
                          <span>{getLanguageMeta(msg.language).nativeName}</span>
                        </div>
                        <div className="text-sm text-slate-800 dark:text-slate-200">
                          {isUser ? msg.content : <SafeText text={msg.content} />}
                        </div>
                        {!isUser && (
                          <button
                            type="button"
                            onClick={() =>
                              msgSpeaking
                                ? stopSpeaking()
                                : void speak(msg.content, msg.language, speakId)
                            }
                            className="inline-flex items-center gap-1 text-xs font-semibold text-orange-700 hover:underline dark:text-amber-400"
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
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <div className="mt-4 space-y-2.5 border-t border-slate-200 pt-4 dark:border-slate-800">
              {(qaError || micError) && (
                <p role="alert" className="text-xs text-amber-800 dark:text-amber-300">
                  {qaError || micError}
                </p>
              )}

              {isRecording && (
                <div className="flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-900 dark:border-red-900/70 dark:bg-red-950/40 dark:text-red-200">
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
                  void submitAlertQuestion(qaInput);
                }}
                className="flex items-center gap-2"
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
                  className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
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
