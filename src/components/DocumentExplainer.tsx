import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  FileText,
  Globe,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { getLanguageMeta, SUPPORTED_LANGUAGES } from '../data/languages';
import type { UIStrings } from '../data/translations';
import type { DocumentAnalysis, Language } from '../types';
import { fetchWithNetworkRetry, formatCachedTime } from '../utils/offlineCache';
import { fileToBase64 } from '../utils/session';

interface DocumentExplainerProps {
  t: UIStrings;
  language: Language;
  onChangeLanguage: (lang: Language) => void;
  simpleMode: boolean;
  speak: (text: string, lang: Language, id?: string | null) => Promise<void>;
  stopSpeaking: () => void;
  isSpeaking: boolean;
  speakingId: string | null;
}

const ACCEPTED_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

export const DocumentExplainer: React.FC<DocumentExplainerProps> = ({
  t,
  language,
  onChangeLanguage,
  simpleMode,
  speak,
  stopSpeaking,
  isSpeaking,
  speakingId,
}) => {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [question, setQuestion] = useState('');
  const [consentGranted, setConsentGranted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<DocumentAnalysis | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const handleFilePick = (file: File | undefined) => {
    setErrorMsg(null);
    if (!file) return;
    if (!ACCEPTED_TYPES.has(file.type)) {
      setErrorMsg('Please select a PDF, PNG, JPEG, or WebP file.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setErrorMsg('File size must be 10 MB or smaller.');
      return;
    }
    setSelectedFile(file);
  };

  const handleClearDocument = () => {
    abortRef.current?.abort();
    stopSpeaking();
    setSelectedFile(null);
    setQuestion('');
    setConsentGranted(false);
    setErrorMsg(null);
    setAnalysis(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const runAnalyze = async () => {
    if (!selectedFile) return;
    if (!consentGranted) {
      setErrorMsg(t.documents.consentPrompt);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setErrorMsg(null);
    stopSpeaking();

    try {
      const fileBase64 = await fileToBase64(selectedFile);
      const res = await fetchWithNetworkRetry('/api/document/explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileBase64,
          mimeType: selectedFile.type,
          fileName: selectedFile.name,
          question,
          language,
          simpleMode,
        }),
        signal: controller.signal,
      });

      const data = (await res.json()) as { analysis?: DocumentAnalysis; error?: string };
      if (!res.ok || !data.analysis) {
        if (res.status >= 400 && res.status < 500 && data.error) {
          setErrorMsg(data.error);
          return;
        }
        throw new Error(data.error || t.assistant.friendlyFailure);
      }
      setAnalysis(data.analysis);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setErrorMsg(t.assistant.friendlyFailure);
    } finally {
      setLoading(false);
    }
  };

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    await runAnalyze();
  };

  const docSpeaking = isSpeaking && speakingId === 'doc-summary';

  const handleReadAloud = () => {
    if (!analysis) return;
    if (docSpeaking) {
      stopSpeaking();
      return;
    }
    const speechText = `${analysis.title}. ${analysis.summary}. ${
      analysis.actionSteps.length ? analysis.actionSteps.join('. ') : ''
    }`;
    void speak(speechText, language, 'doc-summary');
  };

  return (
    <section
      id="documents"
      aria-labelledby="documents-heading"
      className="border-t border-slate-200 bg-white py-12 dark:border-slate-800 dark:bg-slate-900/40"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-3xl">
            <h2
              id="documents-heading"
              className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-white"
            >
              {t.documents.sectionTitle}
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600 sm:text-base dark:text-slate-300">
              {t.documents.sectionSubtitle}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-900">
              <Globe className="h-3.5 w-3.5 text-orange-700 dark:text-amber-400" aria-hidden="true" />
              <select
                value={language}
                onChange={(e) => onChangeLanguage(e.target.value as Language)}
                aria-label={t.prefs.languageLabel}
                className="bg-transparent text-xs font-medium text-slate-800 focus:outline-none dark:text-slate-200"
              >
                {SUPPORTED_LANGUAGES.map((item) => (
                  <option
                    key={item.code}
                    value={item.code}
                    className="bg-white text-slate-900 dark:bg-slate-900 dark:text-white"
                  >
                    {item.nativeName} ({item.englishName})
                  </option>
                ))}
              </select>
            </div>

            {(selectedFile || analysis) && (
              <button
                type="button"
                onClick={handleClearDocument}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-red-800 dark:hover:bg-red-950/50"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t.documents.clearDocument}</span>
              </button>
            )}
          </div>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Upload Controls */}
          <form
            onSubmit={handleAnalyze}
            className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50 p-6 dark:border-slate-800 dark:bg-slate-900 lg:col-span-5"
          >
            <div className="space-y-4">
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  {t.documents.uploadTitle}
                </p>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {t.documents.uploadHint}
                </p>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/pdf,image/png,image/jpeg,image/webp"
                  onChange={(e) => handleFilePick(e.target.files?.[0])}
                  className="sr-only"
                  id="doc-upload-input"
                />

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleFilePick(e.dataTransfer.files?.[0]);
                  }}
                  className="mt-3 flex w-full flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white px-4 py-8 text-center transition-colors hover:border-orange-600 hover:bg-orange-50/30 dark:border-slate-700 dark:bg-slate-950 dark:hover:border-amber-400"
                >
                  <Upload className="h-7 w-7 text-orange-700 dark:text-amber-400" aria-hidden="true" />
                  <span className="mt-2.5 text-sm font-semibold text-slate-800 dark:text-slate-100">
                    {selectedFile ? selectedFile.name : t.documents.chooseFile}
                  </span>
                  {selectedFile && (
                    <span className="mt-1 font-mono text-xs text-slate-500 dark:text-slate-400">
                      {(selectedFile.size / 1024).toFixed(0)} KB
                    </span>
                  )}
                </button>
              </div>

              <div>
                <label
                  htmlFor="doc-question-input"
                  className="block text-sm font-medium text-slate-800 dark:text-slate-200"
                >
                  {t.documents.questionLabel}
                </label>
                <input
                  id="doc-question-input"
                  type="text"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder={t.documents.questionPlaceholder}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={consentGranted}
                  onChange={(e) => setConsentGranted(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-orange-700"
                />
                <span>{t.documents.consentPrompt}</span>
              </label>

              <p className="flex items-start gap-2 text-xs text-slate-500 dark:text-slate-400">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400" aria-hidden="true" />
                <span>{t.documents.privacyNotice}</span>
              </p>

              {errorMsg && (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100"
                >
                  <div className="flex items-start gap-2">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
                    <span>{errorMsg}</span>
                  </div>
                  {selectedFile && consentGranted && (
                    <button
                      type="button"
                      onClick={() => void runAnalyze()}
                      className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-amber-500 dark:text-slate-950"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>{t.assistant.retryButton}</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={!selectedFile || !consentGranted || loading}
              className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-orange-700 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-orange-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
            >
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{loading ? t.documents.analyzing : t.documents.analyzeButton}</span>
            </button>
          </form>

          {/* Explanation Output */}
          <div
            dir={getLanguageMeta(language).rtl ? 'rtl' : 'ltr'}
            className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 lg:col-span-7"
          >
            {!analysis ? (
              <div className="flex h-full min-h-[280px] flex-col items-center justify-center text-center">
                <FileText className="h-10 w-10 text-slate-400" aria-hidden="true" />
                <p className="mt-3 max-w-md text-sm text-slate-600 dark:text-slate-400">
                  {t.documents.emptyState}
                </p>
              </div>
            ) : (
              <div className="space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
                  <div>
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {analysis.documentType}
                      {analysis.extractedAt ? ` · ${formatCachedTime(analysis.extractedAt)}` : ''}
                    </p>
                    <h3 className="mt-1 font-display text-xl font-bold text-slate-900 dark:text-white">
                      {analysis.title}
                    </h3>
                    {analysis.privacyNotice && (
                      <p className="mt-1 text-xs text-teal-800 dark:text-teal-300">
                        {analysis.privacyNotice}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleReadAloud}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    {docSpeaking ? (
                      <>
                        <VolumeX className="h-4 w-4 text-red-600" />
                        <span>{t.assistant.stopSpeaking}</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="h-4 w-4 text-orange-700 dark:text-amber-400" />
                        <span>{t.documents.readAloud}</span>
                      </>
                    )}
                  </button>
                </div>

                <div>
                  <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                    {t.documents.summaryHeading}
                  </h4>
                  <p className="mt-1.5 text-sm leading-relaxed text-slate-700 sm:text-base dark:text-slate-200">
                    {analysis.summary}
                  </p>
                </div>

                {analysis.keyDetails.length > 0 && (
                  <div>
                    <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                      {t.documents.keyDetailsHeading}
                    </h4>
                    <dl className="mt-2 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-slate-50 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-950">
                      {analysis.keyDetails.map((item, idx) => (
                        <div
                          key={`${item.label}-${idx}`}
                          className="flex flex-col gap-1 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
                            {item.label}
                          </dt>
                          <dd className="font-mono text-xs font-semibold text-slate-900 dark:text-white">
                            {item.value}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                )}

                {analysis.actionSteps.length > 0 && (
                  <div>
                    <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                      {t.documents.actionStepsHeading}
                    </h4>
                    <ul className="mt-2 space-y-2">
                      {analysis.actionSteps.map((step, idx) => (
                        <li
                          key={idx}
                          className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-200"
                        >
                          <CheckCircle2
                            className="mt-0.5 h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400"
                            aria-hidden="true"
                          />
                          <span>{step}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Required Fields & Missing Information Cards */}
                {((analysis.requiredFields && analysis.requiredFields.length > 0) ||
                  (analysis.missingInformation && analysis.missingInformation.length > 0)) && (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {analysis.requiredFields && analysis.requiredFields.length > 0 && (
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
                        <h4 className="font-display text-xs font-bold text-slate-900 dark:text-white">
                          {t.documents.requiredFieldsHeading}
                        </h4>
                        <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-slate-700 dark:text-slate-300">
                          {analysis.requiredFields.map((field, idx) => (
                            <li key={idx}>{field}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {analysis.missingInformation && analysis.missingInformation.length > 0 && (
                      <div className="rounded-xl border border-orange-200 bg-orange-50/70 p-4 dark:border-orange-900/60 dark:bg-orange-950/30">
                        <h4 className="font-display text-xs font-bold text-orange-950 dark:text-amber-300">
                          {t.documents.missingInfoHeading}
                        </h4>
                        <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-orange-900 dark:text-amber-200">
                          {analysis.missingInformation.map((info, idx) => (
                            <li key={idx}>{info}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {analysis.requiredDocuments.length > 0 && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
                      <h4 className="font-display text-xs font-bold text-slate-900 dark:text-white">
                        {t.documents.requiredDocsHeading}
                      </h4>
                      <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-slate-700 dark:text-slate-300">
                        {analysis.requiredDocuments.map((doc, idx) => (
                          <li key={idx}>{doc}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {analysis.cautions.length > 0 && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900/60 dark:bg-amber-950/30">
                      <h4 className="flex items-center gap-1.5 font-display text-xs font-bold text-amber-900 dark:text-amber-300">
                        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t.documents.cautionsHeading}</span>
                      </h4>
                      <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-amber-900 dark:text-amber-200">
                        {analysis.cautions.map((caution, idx) => (
                          <li key={idx}>{caution}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
