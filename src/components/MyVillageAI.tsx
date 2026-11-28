import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Building2,
  ExternalLink,
  GraduationCap,
  Hospital,
  Landmark,
  Loader2,
  MapPin,
  Mic,
  RotateCcw,
  Send,
  ShieldCheck,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { INDIAN_LOCATIONS } from '../data/indianLocations';
import { getLanguageMeta } from '../data/languages';
import type { UIStrings } from '../data/translations';
import { useVoiceCapture } from '../hooks/useVoiceCapture';
import type {
  Language,
  ModuleChatMessage,
  VillageFacility,
  VillageLookupResult,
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

interface MyVillageAIProps {
  t: UIStrings;
  sessionId: string;
  language: Language;
  onChangeLanguage: (lang: Language) => void;
  simpleMode: boolean;
  lowInternetMode: boolean;
  moduleMessages: ModuleChatMessage[];
  onModuleMessagesChange: (messages: ModuleChatMessage[]) => void;
  speak: (text: string, lang: Language, id?: string | null) => Promise<void>;
  stopSpeaking: () => void;
  isSpeaking: boolean;
  speakingId: string | null;
}

function getFacilityIcon(category: VillageFacility['category']) {
  switch (category) {
    case 'hospital':
      return Hospital;
    case 'school':
      return GraduationCap;
    case 'government_office':
      return Landmark;
    default:
      return Building2;
  }
}

export const MyVillageAI: React.FC<MyVillageAIProps> = ({
  t,
  sessionId,
  language,
  onChangeLanguage,
  simpleMode,
  lowInternetMode,
  moduleMessages,
  onModuleMessagesChange,
  speak,
  stopSpeaking,
  isSpeaking,
  speakingId,
}) => {
  const mv = t.modules.village;
  const [selectedState, setSelectedState] = useState<string>(INDIAN_LOCATIONS[0].state);
  const [selectedDistrict, setSelectedDistrict] = useState<string>(
    INDIAN_LOCATIONS[0].districts[0].name
  );
  const [villageInput, setVillageInput] = useState<string>(
    INDIAN_LOCATIONS[0].districts[0].towns[0]
  );

  const [lookupResult, setLookupResult] = useState<VillageLookupResult | null>(() => {
    const cached = readCachedSnapshot<VillageLookupResult>('village_lookup');
    return cached?.data ?? null;
  });
  const [loadingLookup, setLoadingLookup] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);

  const [questionInput, setQuestionInput] = useState('');
  const [loadingAsk, setLoadingAsk] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const [chatNotice, setChatNotice] = useState<string | null>(null);

  const lookupAbortRef = useRef<AbortController | null>(null);
  const askAbortRef = useRef<AbortController | null>(null);

  const stateEntry = useMemo(
    () => INDIAN_LOCATIONS.find((s) => s.state === selectedState) ?? INDIAN_LOCATIONS[0],
    [selectedState]
  );

  const districtEntry = useMemo(
    () =>
      stateEntry.districts.find((d) => d.name === selectedDistrict) ?? stateEntry.districts[0],
    [stateEntry, selectedDistrict]
  );

  useEffect(() => {
    if (!stateEntry.districts.some((d) => d.name === selectedDistrict)) {
      const nextDist = stateEntry.districts[0];
      setSelectedDistrict(nextDist.name);
      setVillageInput(nextDist.towns[0] ?? '');
    }
  }, [stateEntry, selectedDistrict]);

  const handleDistrictChange = (distName: string) => {
    setSelectedDistrict(distName);
    const found = stateEntry.districts.find((d) => d.name === distName);
    if (found && found.towns[0]) {
      setVillageInput(found.towns[0]);
    }
  };

  const runLookup = async () => {
    const cleanVillage = villageInput.trim();
    if (!selectedState || !selectedDistrict || !cleanVillage) {
      setLookupError('Please choose State, District, and enter your Village or Town name.');
      return;
    }

    lookupAbortRef.current?.abort();
    const controller = new AbortController();
    lookupAbortRef.current = controller;

    setLoadingLookup(true);
    setLookupError(null);
    stopSpeaking();

    try {
      const res = await fetchWithNetworkRetry('/api/village/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          state: selectedState,
          district: selectedDistrict,
          village: cleanVillage,
          language,
          simpleMode,
        }),
        signal: controller.signal,
      });

      const data = (await res.json()) as { result?: VillageLookupResult; error?: string };
      if (!res.ok || !data.result) {
        if (res.status >= 400 && res.status < 500 && data.error) {
          setLookupError(data.error);
          return;
        }
        throw new Error(data.error || t.assistant.friendlyFailure);
      }

      setLookupResult(data.result);
      writeCachedSnapshot('village_lookup', data.result);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setLookupError(t.assistant.friendlyFailure);
    } finally {
      setLoadingLookup(false);
    }
  };

  const submitVillageQuestion = async (rawQuestion: string, langOverride?: Language) => {
    const q = rawQuestion.trim();
    const cleanVillage = villageInput.trim();
    if (!q || !cleanVillage || loadingAsk) return;

    askAbortRef.current?.abort();
    const controller = new AbortController();
    askAbortRef.current = controller;

    setLoadingAsk(true);
    setAskError(null);
    setChatNotice(null);
    stopSpeaking();

    const targetLang = langOverride ?? language;

    try {
      const res = await fetchWithNetworkRetry('/api/village/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          state: selectedState,
          district: selectedDistrict,
          village: cleanVillage,
          question: q,
          language: targetLang,
          simpleMode,
        }),
        signal: controller.signal,
      });

      const data = (await res.json()) as {
        result?: { answer: string; detectedLanguage: Language; sources: Array<{ title: string; url: string }> };
        messages?: ModuleChatMessage[];
        error?: string;
      };
      if (!res.ok || !data.result) {
        if (res.status >= 400 && res.status < 500 && data.error) {
          setAskError(data.error);
          return;
        }
        throw new Error(data.error || t.assistant.friendlyFailure);
      }

      if (Array.isArray(data.messages)) {
        onModuleMessagesChange(data.messages);
      } else {
        const now = Date.now();
        onModuleMessagesChange([
          ...moduleMessages,
          {
            id: `v_u_${now}`,
            moduleId: 'village',
            role: 'user',
            content: q,
            language: targetLang,
            createdAt: new Date(now).toISOString(),
          },
          {
            id: `v_a_${now + 1}`,
            moduleId: 'village',
            role: 'assistant',
            content: data.result.answer,
            language: data.result.detectedLanguage,
            sources: data.result.sources,
            createdAt: new Date(now + 1).toISOString(),
          },
        ]);
      }
      setQuestionInput('');
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setAskError(t.assistant.friendlyFailure);
    } finally {
      setLoadingAsk(false);
    }
  };

  const resetVillageChat = async (notice: string) => {
    askAbortRef.current?.abort();
    stopSpeaking();
    setAskError(null);
    setQuestionInput('');
    try {
      await fetch(
        `/api/module-chat?sessionId=${encodeURIComponent(sessionId)}&moduleId=village`,
        { method: 'DELETE' }
      );
      onModuleMessagesChange([]);
      setChatNotice(notice);
    } catch {
      setAskError('Could not reset My Village AI chat.');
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
    setQuestionInput(transcript);
    void submitVillageQuestion(transcript, detectedLang);
  });

  const villageSpeaking = isSpeaking && speakingId === 'village-overview';

  return (
    <section
      id="village"
      aria-labelledby="village-heading"
      className="border-t border-slate-200 bg-white py-12 dark:border-slate-800 dark:bg-slate-900/40"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-3xl">
            <h2
              id="village-heading"
              className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-white"
            >
              {mv.title}
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600 sm:text-base dark:text-slate-300">
              {mv.subtitle}
            </p>
          </div>

          <ModuleChatControls
            t={t}
            language={language}
            onChangeLanguage={onChangeLanguage}
            hasMessages={moduleMessages.length > 0}
            onNewChat={() => resetVillageChat(t.chatControls.newChatNotice)}
            onClearChat={() => resetVillageChat(t.chatControls.clearedNotice)}
            selectId="village-module-lang"
          />
        </div>

        {/* Cascading State -> District -> Village/Town Selector */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runLookup();
          }}
          className="mt-6 rounded-2xl border border-slate-200 bg-slate-50 p-5 sm:p-6 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="grid grid-cols-1 gap-4 md:grid-cols-12 md:items-end">
            <div className="md:col-span-3">
              <label
                htmlFor="village-state-select"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                {mv.stateLabel}
              </label>
              <select
                id="village-state-select"
                value={selectedState}
                onChange={(e) => setSelectedState(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                {INDIAN_LOCATIONS.map((entry) => (
                  <option key={entry.state} value={entry.state}>
                    {entry.state}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3">
              <label
                htmlFor="village-district-select"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                {mv.districtLabel}
              </label>
              <select
                id="village-district-select"
                value={selectedDistrict}
                onChange={(e) => handleDistrictChange(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                {stateEntry.districts.map((dist) => (
                  <option key={dist.name} value={dist.name}>
                    {dist.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-4">
              <label
                htmlFor="village-town-input"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                {mv.villageLabel}
              </label>
              <input
                id="village-town-input"
                type="text"
                list="village-town-suggestions"
                value={villageInput}
                onChange={(e) => setVillageInput(e.target.value)}
                placeholder={mv.villagePlaceholder}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
              <datalist id="village-town-suggestions">
                {districtEntry.towns.map((town) => (
                  <option key={town} value={town} />
                ))}
              </datalist>
            </div>

            <div className="md:col-span-2">
              <button
                type="submit"
                disabled={loadingLookup || lowInternetMode}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-orange-700 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-orange-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
              >
                {loadingLookup ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <MapPin className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{loadingLookup ? mv.loading.split(' ')[0] : mv.lookupButton}</span>
              </button>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" aria-hidden="true" />
              <span>{mv.verifiedNotice}</span>
            </span>
            <div className="flex flex-wrap gap-2">
              {districtEntry.towns.slice(0, 4).map((town) => (
                <button
                  key={town}
                  type="button"
                  onClick={() => setVillageInput(town)}
                  className={`text-xs font-medium underline-offset-4 hover:underline ${
                    villageInput === town
                      ? 'font-semibold text-orange-700 dark:text-amber-400'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {town}
                </button>
              ))}
            </div>
          </div>

          {lookupError && (
            <div
              role="alert"
              className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100"
            >
              <span className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
                <span>{lookupError}</span>
              </span>
              <button
                type="button"
                onClick={() => void runLookup()}
                className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white dark:bg-amber-500 dark:text-slate-950"
              >
                <RotateCcw className="h-3 w-3" />
                <span>{t.assistant.retryButton}</span>
              </button>
            </div>
          )}
        </form>

        {/* Results Grid + Persistent Isolated Voice/Text Q&A */}
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left 7 cols: Facilities & Schemes */}
          <div className="space-y-6 lg:col-span-7">
            {!lookupResult ? (
              <div className="flex min-h-[260px] flex-col items-center justify-center rounded-2xl border border-slate-200 bg-slate-50/70 p-8 text-center dark:border-slate-800 dark:bg-slate-900/60">
                <MapPin className="h-9 w-9 text-slate-400" aria-hidden="true" />
                <p className="mt-3 max-w-md text-sm text-slate-600 dark:text-slate-400">
                  {mv.emptyState}
                </p>
              </div>
            ) : (
              <div className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
                  <div>
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {lookupResult.village} · {lookupResult.district}, {lookupResult.state}
                      {lookupResult.lastVerified
                        ? ` · ${t.services.verifiedDateLabel}: ${formatCachedTime(lookupResult.lastVerified)}`
                        : ''}
                    </p>
                    <h3 className="mt-1 font-display text-xl font-bold text-slate-900 dark:text-white">
                      {lookupResult.village} — Public Services
                    </h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                      {lookupResult.overview}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      if (villageSpeaking) {
                        stopSpeaking();
                      } else {
                        const text = `${lookupResult.village}, ${lookupResult.district}. ${lookupResult.overview}`;
                        void speak(text, language, 'village-overview');
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                  >
                    {villageSpeaking ? (
                      <>
                        <VolumeX className="h-3.5 w-3.5 text-red-600" />
                        <span>{t.assistant.stopSpeaking}</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="h-3.5 w-3.5 text-orange-700 dark:text-amber-400" />
                        <span>{t.assistant.listenButton}</span>
                      </>
                    )}
                  </button>
                </div>

                <p className="text-xs text-teal-800 dark:text-teal-300">
                  {lookupResult.verificationNotice}
                </p>

                {lookupResult.facilities.length > 0 && (
                  <div>
                    <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                      {mv.facilitiesHeading}
                    </h4>
                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {lookupResult.facilities.map((fac, idx) => {
                        const Icon = getFacilityIcon(fac.category);
                        return (
                          <article
                            key={`${fac.name}-${idx}`}
                            className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950"
                          >
                            <div>
                              <div className="flex items-start gap-2.5">
                                <Icon
                                  className="mt-0.5 h-4 w-4 shrink-0 text-orange-700 dark:text-amber-400"
                                  aria-hidden="true"
                                />
                                <div>
                                  <h5 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                                    {fac.name}
                                  </h5>
                                  <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                    {fac.category.replace('_', ' ')}
                                  </p>
                                </div>
                              </div>
                              <p className="mt-2 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                                {fac.details}
                              </p>
                            </div>

                            <div className="mt-3 space-y-1 border-t border-slate-200 pt-2.5 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-400">
                              {fac.timings && (
                                <p>
                                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                                    {mv.timingsLabel}:{' '}
                                  </span>
                                  {fac.timings}
                                </p>
                              )}
                              {fac.contactInfo && (
                                <p>
                                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                                    {mv.contactLabel}:{' '}
                                  </span>
                                  {fac.contactInfo}
                                </p>
                              )}
                              {isSafeHttpUrl(fac.officialUrl) && (
                                <a
                                  href={fac.officialUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 pt-0.5 font-semibold text-orange-700 hover:underline dark:text-amber-400"
                                >
                                  <span>{t.services.officialPortal}</span>
                                  <ExternalLink className="h-3 w-3" />
                                </a>
                              )}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </div>
                )}

                {lookupResult.localSchemes.length > 0 && (
                  <div>
                    <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                      {mv.schemesHeading}
                    </h4>
                    <div className="mt-3 space-y-3">
                      {lookupResult.localSchemes.map((scheme, idx) => (
                        <div
                          key={`${scheme.name}-${idx}`}
                          className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950"
                        >
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <h5 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                              {scheme.name}
                            </h5>
                            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                              {scheme.level}
                            </span>
                          </div>
                          <p className="mt-1 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                            {scheme.summary}
                          </p>
                          <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400">
                            {scheme.howToAccess}
                          </p>
                          {isSafeHttpUrl(scheme.officialUrl) && (
                            <a
                              href={scheme.officialUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-orange-700 hover:underline dark:text-amber-400"
                            >
                              <span>{t.services.officialPortal}</span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {lookupResult.sources.length > 0 && (
                  <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
                    <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      {t.assistant.sourcesTitle}
                    </p>
                    <ul className="mt-2 space-y-1.5 text-xs">
                      {lookupResult.sources.map((src, idx) =>
                        isSafeHttpUrl(src.url) ? (
                          <li key={`${src.url}-${idx}`}>
                            <a
                              href={src.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-orange-700 hover:underline dark:text-amber-400"
                            >
                              <span>{src.title}</span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          </li>
                        ) : null
                      )}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right 5 cols: Local Village Voice & Text Assistant */}
          <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50 p-6 dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
            <div>
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                {mv.askTitle}
              </h3>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                {villageInput || selectedDistrict}, {selectedState} · {getLanguageMeta(language).nativeName}
              </p>

              {chatNotice && (
                <p
                  role="status"
                  className="mt-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
                >
                  {chatNotice}
                </p>
              )}

              <div className="mt-4 max-h-[380px] space-y-3 overflow-y-auto pr-1">
                {moduleMessages.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 bg-white p-4 text-xs leading-relaxed text-slate-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300">
                    <p className="font-semibold text-slate-900 dark:text-white">
                      {t.chatControls.welcomeTitle}
                    </p>
                    <p className="mt-1">{t.chatControls.welcomeSubtitle}</p>
                  </div>
                ) : (
                  moduleMessages.map((msg) => {
                    const ansId = `village-msg-${msg.id}`;
                    const ansSpeaking = isSpeaking && speakingId === ansId;
                    const isUser = msg.role === 'user';
                    return (
                      <div
                        key={msg.id}
                        dir={getLanguageMeta(msg.language).rtl ? 'rtl' : 'ltr'}
                        className={`space-y-2 rounded-xl border p-3.5 ${
                          isUser
                            ? 'border-orange-200 bg-orange-50/70 dark:border-amber-500/30 dark:bg-amber-950/20'
                            : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          <span>{isUser ? 'You' : 'My Village AI'}</span>
                          <span>{getLanguageMeta(msg.language).nativeName}</span>
                        </div>
                        <div className="text-sm leading-relaxed text-slate-800 dark:text-slate-200">
                          {isUser ? <p>{msg.content}</p> : <SafeText text={msg.content} />}
                        </div>
                        {!isUser && (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-500 dark:text-slate-400">
                            <span>{formatCachedTime(msg.createdAt)}</span>
                            <button
                              type="button"
                              onClick={() =>
                                ansSpeaking
                                  ? stopSpeaking()
                                  : void speak(msg.content, msg.language, ansId)
                              }
                              className="inline-flex items-center gap-1 font-semibold text-orange-700 hover:underline dark:text-amber-400"
                            >
                              {ansSpeaking ? (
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
                        {!isUser && msg.sources && msg.sources.length > 0 && (
                          <div className="flex flex-wrap gap-x-3 gap-y-1 border-t border-slate-100 pt-2 text-xs dark:border-slate-800">
                            {msg.sources.map((src, sIdx) =>
                              isSafeHttpUrl(src.url) ? (
                                <a
                                  key={`${src.url}-${sIdx}`}
                                  href={src.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-orange-700 hover:underline dark:text-amber-400"
                                >
                                  <span>{src.title}</span>
                                  <ExternalLink className="h-3 w-3" />
                                </a>
                              ) : null
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <div className="mt-4 space-y-2.5 border-t border-slate-200 pt-4 dark:border-slate-800">
              {(askError || micError) && (
                <p role="alert" className="text-xs text-amber-800 dark:text-amber-300">
                  {askError || micError}
                </p>
              )}

              {isRecording && (
                <div className="flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-900 dark:border-red-900/70 dark:bg-red-950/40 dark:text-red-200">
                  <span>
                    {t.assistant.micRecording} · {recordingSeconds}s
                  </span>
                  <button
                    type="button"
                    onClick={() => stopRecording('manual')}
                    className="inline-flex items-center gap-1 rounded-md bg-red-700 px-2.5 py-1 font-semibold text-white"
                  >
                    <Square className="h-3 w-3 fill-current" />
                    <span>{t.assistant.stopRecording}</span>
                  </button>
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitVillageQuestion(questionInput);
                }}
                className="flex items-center gap-2"
              >
                <button
                  type="button"
                  disabled={loadingAsk || isTranscribing || lowInternetMode}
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
                  value={questionInput}
                  onChange={(e) => setQuestionInput(e.target.value)}
                  placeholder={mv.askPlaceholder}
                  disabled={loadingAsk || lowInternetMode}
                  className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />

                <button
                  type="submit"
                  disabled={!questionInput.trim() || loadingAsk || lowInternetMode}
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
                >
                  {loadingAsk ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  <span>{mv.askButton}</span>
                </button>
              </form>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
