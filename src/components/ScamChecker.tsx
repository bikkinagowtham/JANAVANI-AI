import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ExternalLink,
  Globe,
  Loader2,
  PhoneCall,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { getLanguageMeta, SUPPORTED_LANGUAGES } from '../data/languages';
import type { UIStrings } from '../data/translations';
import type { Language, ScamAnalysisResult } from '../types';
import { fetchWithNetworkRetry } from '../utils/offlineCache';
import { fileToBase64, isSafeHttpUrl } from '../utils/session';
import { SafeText } from './SafeText';

interface ScamCheckerProps {
  t: UIStrings;
  language: Language;
  onChangeLanguage: (lang: Language) => void;
  simpleMode: boolean;
  speak: (text: string, lang: Language, id?: string | null) => Promise<void>;
  stopSpeaking: () => void;
  isSpeaking: boolean;
  speakingId: string | null;
}

const ACCEPTED_SCREENSHOTS = new Set(['image/png', 'image/jpeg', 'image/webp']);

export const ScamChecker: React.FC<ScamCheckerProps> = ({
  t,
  language,
  onChangeLanguage,
  simpleMode,
  speak,
  stopSpeaking,
  isSpeaking,
  speakingId,
}) => {
  const [messageText, setMessageText] = useState('');
  const [screenshot, setScreenshot] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<ScamAnalysisResult | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const s = t.modules.scam;
  const isRtl = Boolean(getLanguageMeta(language).rtl);

  const handleFilePick = (file: File | undefined) => {
    setErrorMsg(null);
    if (!file) return;
    if (!ACCEPTED_SCREENSHOTS.has(file.type)) {
      setErrorMsg('Please choose a PNG, JPEG, or WebP screenshot.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setErrorMsg('Screenshot must be smaller than 10 MB.');
      return;
    }
    setScreenshot(file);
  };

  const handleClear = () => {
    abortRef.current?.abort();
    setMessageText('');
    setScreenshot(null);
    setAnalysis(null);
    setErrorMsg(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleAnalyze = async () => {
    if ((!messageText.trim() && !screenshot) || loading) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setErrorMsg(null);

    try {
      let imageBase64 = '';
      let imageMimeType = '';
      if (screenshot) {
        imageBase64 = await fileToBase64(screenshot);
        imageMimeType = screenshot.type;
      }

      const res = await fetchWithNetworkRetry('/api/scam/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messageText: messageText.trim(),
          imageBase64: imageBase64 || undefined,
          imageMimeType: imageMimeType || undefined,
          language,
          simpleMode,
        }),
        signal: controller.signal,
      });

      const data = (await res.json()) as { analysis?: ScamAnalysisResult; error?: string };
      if (!res.ok || !data.analysis) {
        throw new Error(data.error || t.assistant.friendlyFailure);
      }
      setAnalysis(data.analysis);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setErrorMsg(err instanceof Error ? err.message : t.assistant.friendlyFailure);
    } finally {
      setLoading(false);
    }
  };

  const speakingResult = isSpeaking && speakingId === 'scam-result';

  const riskBannerClass =
    analysis?.riskAssessment === 'high_risk'
      ? 'border-red-300 bg-red-50 text-red-950 dark:border-red-800 dark:bg-red-950/50 dark:text-red-100'
      : analysis?.riskAssessment === 'caution'
        ? 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-100'
        : 'border-slate-300 bg-slate-100 text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100';

  return (
    <section
      id="scam"
      dir={isRtl ? 'rtl' : 'ltr'}
      className="border-t border-slate-200 bg-slate-50/70 py-14 dark:border-slate-800 dark:bg-slate-950"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-orange-700 dark:text-amber-400">
              <ShieldAlert className="h-4 w-4" aria-hidden="true" />
              <span>{t.nav.scam}</span>
            </div>
            <h2 className="mt-2 font-display text-2xl font-bold text-slate-950 sm:text-3xl dark:text-white">
              {s.title}
            </h2>
            <p className="mt-1.5 max-w-2xl text-sm text-slate-600 dark:text-slate-300">
              {s.subtitle}
            </p>
          </div>

          <div className="inline-flex items-center gap-1.5 self-start rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-900">
            <Globe className="h-3.5 w-3.5 text-orange-700 dark:text-amber-400" aria-hidden="true" />
            <label htmlFor="scam-lang-select" className="sr-only">
              {t.prefs.languageLabel}
            </label>
            <select
              id="scam-lang-select"
              value={language}
              onChange={(e) => onChangeLanguage(e.target.value as Language)}
              className="bg-transparent text-xs font-semibold text-slate-800 focus:outline-none dark:text-slate-100"
            >
              {SUPPORTED_LANGUAGES.map((lang) => (
                <option
                  key={lang.code}
                  value={lang.code}
                  className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                >
                  {lang.nativeName} · {lang.englishName}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Mandatory Honesty & Safety Notice */}
        <div
          role="note"
          className="mb-6 flex items-start gap-2.5 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs leading-relaxed text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
        >
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
          <p>{s.safetyDisclaimer}</p>
        </div>

        <div className="grid gap-6 lg:grid-cols-12">
          {/* Input Panel */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="scam-text-input"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  {s.inputLabel}
                </label>
                <textarea
                  id="scam-text-input"
                  rows={5}
                  value={messageText}
                  onChange={(e) => setMessageText(e.target.value)}
                  placeholder={s.inputPlaceholder}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>

              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => handleFilePick(e.target.files?.[0])}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3.5 py-2.5 text-xs font-semibold text-slate-700 transition-colors hover:border-orange-600 hover:text-orange-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                >
                  <Upload className="h-4 w-4" aria-hidden="true" />
                  <span>{screenshot ? screenshot.name : s.uploadScreenshot}</span>
                </button>
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
                >
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <div className="flex-1">
                    <p>{errorMsg}</p>
                    <button
                      type="button"
                      onClick={() => void handleAnalyze()}
                      className="mt-1 inline-flex items-center gap-1 font-semibold underline"
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      <span>{t.assistant.retryButton}</span>
                    </button>
                  </div>
                </div>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={loading || (!messageText.trim() && !screenshot)}
                  onClick={() => void handleAnalyze()}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-orange-700 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-orange-800 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
                >
                  {loading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>{s.checking}</span>
                    </>
                  ) : (
                    <>
                      <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                      <span>{s.checkButton}</span>
                    </>
                  )}
                </button>

                {(messageText || screenshot || analysis) && (
                  <button
                    type="button"
                    onClick={handleClear}
                    aria-label="Clear check"
                    className="rounded-xl border border-slate-300 bg-white p-2.5 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Safety Analysis Result */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
            {!analysis ? (
              <div className="flex min-h-[280px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 p-6 text-center dark:border-slate-700">
                <ShieldAlert className="h-8 w-8 text-slate-400" aria-hidden="true" />
                <p className="mt-3 max-w-md text-sm text-slate-600 dark:text-slate-300">
                  {s.emptyState}
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <div className={`rounded-xl border p-4 ${riskBannerClass}`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                      <div>
                        <p className="text-sm font-bold">{analysis.headline}</p>
                        <p className="mt-1 text-xs leading-relaxed">
                          <SafeText text={analysis.explanation} />
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        speakingResult
                          ? stopSpeaking()
                          : void speak(
                              `${analysis.headline}. ${analysis.explanation} ${analysis.safeNextSteps.join('. ')}`,
                              language,
                              'scam-result'
                            )
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-current/25 bg-white/80 px-2.5 py-1 text-xs font-semibold text-slate-900 dark:bg-slate-900 dark:text-white"
                    >
                      {speakingResult ? (
                        <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {speakingResult ? t.assistant.stopSpeaking : t.assistant.listenButton}
                      </span>
                    </button>
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  {analysis.redFlags.length > 0 && (
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wider text-red-800 dark:text-red-300">
                        {s.redFlagsHeading}
                      </h3>
                      <ul className="mt-2 space-y-1.5 text-xs text-slate-700 dark:text-slate-200">
                        {analysis.redFlags.map((flag, i) => (
                          <li key={i} className="flex items-start gap-1.5">
                            <span className="font-bold text-red-700 dark:text-red-400">•</span>
                            <SafeText text={flag} />
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {analysis.safeNextSteps.length > 0 && (
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wider text-teal-800 dark:text-teal-300">
                        {s.nextStepsHeading}
                      </h3>
                      <ul className="mt-2 space-y-1.5 text-xs text-slate-700 dark:text-slate-200">
                        {analysis.safeNextSteps.map((step, i) => (
                          <li key={i} className="flex items-start gap-1.5">
                            <span className="font-bold text-teal-700 dark:text-teal-400">•</span>
                            <SafeText text={step} />
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                {/* National Cybercrime Helpline 1930 + Official Portals */}
                <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    {s.reportingHeading}
                  </p>
                  <div className="mt-2 grid gap-2 sm:grid-cols-3">
                    <a
                      href="tel:1930"
                      className="flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-900 hover:bg-red-100 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
                    >
                      <span>Cyber Helpline 1930</span>
                      <PhoneCall className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    </a>
                    {analysis.reportingResources
                      .filter((r) => isSafeHttpUrl(r.url))
                      .map((resLink) => (
                        <a
                          key={resLink.url}
                          href={resLink.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-teal-800 hover:border-teal-400 dark:border-slate-800 dark:bg-slate-950 dark:text-teal-300"
                        >
                          <span className="truncate">{resLink.title}</span>
                          <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        </a>
                      ))}
                  </div>
                </div>

                <p className="rounded-xl bg-slate-100 px-3 py-2 text-[11px] leading-relaxed text-slate-600 dark:bg-slate-950 dark:text-slate-400">
                  {analysis.safetyDisclaimer}
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
