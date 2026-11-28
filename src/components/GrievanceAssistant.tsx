import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  ExternalLink,
  FilePenLine,
  Globe,
  Loader2,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { getLanguageMeta, SUPPORTED_LANGUAGES } from '../data/languages';
import type { UIStrings } from '../data/translations';
import type { GrievanceDraftResult, Language } from '../types';
import { fetchWithNetworkRetry } from '../utils/offlineCache';
import { isSafeHttpUrl } from '../utils/session';
import { SafeText } from './SafeText';

interface GrievanceAssistantProps {
  t: UIStrings;
  language: Language;
  onChangeLanguage: (lang: Language) => void;
  simpleMode: boolean;
  speak: (text: string, lang: Language, id?: string | null) => Promise<void>;
  stopSpeaking: () => void;
  isSpeaking: boolean;
  speakingId: string | null;
}

const ISSUE_CATEGORIES = [
  'Pension Delay / Non-Receipt',
  'Ration Card / PDS Grievance',
  'Scholarship / Fee Disbursement',
  'Municipal Water / Road / Electricity',
  'Banking / Consumer Complaint',
  'General Public Service Request',
];

export const GrievanceAssistant: React.FC<GrievanceAssistantProps> = ({
  t,
  language,
  onChangeLanguage,
  simpleMode,
  speak,
  stopSpeaking,
  isSpeaking,
  speakingId,
}) => {
  const [issueType, setIssueType] = useState(ISSUE_CATEGORIES[0]);
  const [recipientOffice, setRecipientOffice] = useState('');
  const [details, setDetails] = useState('');
  const [loading, setLoading] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [draft, setDraft] = useState<GrievanceDraftResult | null>(null);
  const [editableSubject, setEditableSubject] = useState('');
  const [editableBody, setEditableBody] = useState('');
  const [draftLang, setDraftLang] = useState<Language>(language);
  const [copied, setCopied] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const g = t.modules.grievance;
  const isRtl = Boolean(getLanguageMeta(language).rtl);
  const draftRtl = Boolean(getLanguageMeta(draftLang).rtl);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!details.trim() || loading) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setErrorMsg(null);
    setCopied(false);

    try {
      const res = await fetchWithNetworkRetry('/api/grievance/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          issueType,
          recipientOffice: recipientOffice.trim(),
          details: details.trim(),
          language,
          simpleMode,
        }),
        signal: controller.signal,
      });

      const data = (await res.json()) as { draft?: GrievanceDraftResult; error?: string };
      if (!res.ok || !data.draft) {
        throw new Error(data.error || t.assistant.friendlyFailure);
      }

      setDraft(data.draft);
      setEditableSubject(data.draft.subject);
      setEditableBody(data.draft.letterBody);
      setDraftLang(data.draft.language);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setErrorMsg(err instanceof Error ? err.message : t.assistant.friendlyFailure);
    } finally {
      setLoading(false);
    }
  };

  const handleTranslateDraft = async (targetLanguage: Language) => {
    if (!editableBody.trim() || translating) return;
    setTranslating(true);
    setErrorMsg(null);
    setCopied(false);

    try {
      const [subjectRes, bodyRes] = await Promise.all([
        fetchWithNetworkRetry('/api/translate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: editableSubject || issueType,
            targetLanguage,
            simpleMode,
          }),
        }),
        fetchWithNetworkRetry('/api/translate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: editableBody,
            targetLanguage,
            simpleMode,
          }),
        }),
      ]);

      const subjectJson = (await subjectRes.json()) as { translatedText?: string; error?: string };
      const bodyJson = (await bodyRes.json()) as { translatedText?: string; error?: string };

      if (!bodyRes.ok || !bodyJson.translatedText) {
        throw new Error(bodyJson.error || t.assistant.friendlyFailure);
      }

      if (subjectRes.ok && subjectJson.translatedText) {
        setEditableSubject(subjectJson.translatedText);
      }
      setEditableBody(bodyJson.translatedText);
      setDraftLang(targetLanguage);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t.assistant.friendlyFailure);
    } finally {
      setTranslating(false);
    }
  };

  const handleCopy = async () => {
    const fullText = `${editableSubject ? `Subject: ${editableSubject}\n\n` : ''}${editableBody}`;
    try {
      await navigator.clipboard.writeText(fullText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setErrorMsg('Clipboard copy was blocked by browser permissions. Please copy the text manually.');
    }
  };

  const speakingDraft = isSpeaking && speakingId === 'grievance-draft';

  return (
    <section
      id="grievance"
      dir={isRtl ? 'rtl' : 'ltr'}
      className="border-t border-slate-200 bg-white py-14 dark:border-slate-800 dark:bg-slate-900/40"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-orange-700 dark:text-amber-400">
              <FilePenLine className="h-4 w-4" aria-hidden="true" />
              <span>{t.nav.grievance}</span>
            </div>
            <h2 className="mt-2 font-display text-2xl font-bold text-slate-950 sm:text-3xl dark:text-white">
              {g.title}
            </h2>
            <p className="mt-1.5 max-w-2xl text-sm text-slate-600 dark:text-slate-300">
              {g.subtitle}
            </p>
          </div>

          <div className="inline-flex items-center gap-1.5 self-start rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-900">
            <Globe className="h-3.5 w-3.5 text-orange-700 dark:text-amber-400" aria-hidden="true" />
            <label htmlFor="grievance-lang-select" className="sr-only">
              {t.prefs.languageLabel}
            </label>
            <select
              id="grievance-lang-select"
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

        <div className="grid gap-6 lg:grid-cols-12">
          {/* Request Form */}
          <form
            onSubmit={(e) => void handleGenerate(e)}
            className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="grievance-issue-type"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  {g.issueTypeLabel}
                </label>
                <select
                  id="grievance-issue-type"
                  value={issueType}
                  onChange={(e) => setIssueType(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                >
                  {ISSUE_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="grievance-recipient"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  {g.recipientLabel}
                </label>
                <input
                  id="grievance-recipient"
                  type="text"
                  value={recipientOffice}
                  onChange={(e) => setRecipientOffice(e.target.value)}
                  placeholder={g.recipientPlaceholder}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>

              <div>
                <label
                  htmlFor="grievance-details"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  {g.detailsLabel}
                </label>
                <textarea
                  id="grievance-details"
                  rows={5}
                  required
                  value={details}
                  onChange={(e) => setDetails(e.target.value)}
                  placeholder={g.detailsPlaceholder}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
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
                      onClick={(ev) => void handleGenerate(ev as unknown as React.FormEvent)}
                      className="mt-1 inline-flex items-center gap-1 font-semibold underline"
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      <span>{t.assistant.retryButton}</span>
                    </button>
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={loading || !details.trim()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-orange-700 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-orange-800 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
              >
                {loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>{g.generating}</span>
                  </>
                ) : (
                  <>
                    <FilePenLine className="h-4 w-4" aria-hidden="true" />
                    <span>{g.generateButton}</span>
                  </>
                )}
              </button>
            </div>
          </form>

          {/* Draft Editor & Submission Portals */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
            {!draft ? (
              <div className="flex min-h-[320px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 p-6 text-center dark:border-slate-700">
                <FilePenLine className="h-8 w-8 text-slate-400" aria-hidden="true" />
                <p className="mt-3 max-w-md text-sm text-slate-600 dark:text-slate-300">
                  {g.emptyState}
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Action & Translation Controls */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                  <div className="flex flex-wrap items-center gap-2">
                    <label
                      htmlFor="grievance-translate-select"
                      className="text-xs font-semibold text-slate-600 dark:text-slate-300"
                    >
                      {g.translateDraftTo}:
                    </label>
                    <select
                      id="grievance-translate-select"
                      value={draftLang}
                      disabled={translating}
                      onChange={(e) => void handleTranslateDraft(e.target.value as Language)}
                      className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-800 focus:border-orange-600 focus:outline-none disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      {SUPPORTED_LANGUAGES.map((lang) => (
                        <option key={lang.code} value={lang.code}>
                          {lang.nativeName} · {lang.englishName}
                        </option>
                      ))}
                    </select>
                    {translating && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-orange-700" aria-hidden="true" />
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        speakingDraft
                          ? stopSpeaking()
                          : void speak(`${editableSubject}. ${editableBody}`, draftLang, 'grievance-draft')
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                    >
                      {speakingDraft ? (
                        <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {speakingDraft ? t.assistant.stopSpeaking : t.assistant.listenButton}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleCopy()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-amber-500 dark:text-slate-950"
                    >
                      {copied ? (
                        <>
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{g.copied}</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{g.copyLetter}</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Editable Subject & Body */}
                <div dir={draftRtl ? 'rtl' : 'ltr'} className="space-y-3">
                  <div>
                    <label
                      htmlFor="draft-subject"
                      className="block text-xs font-semibold text-slate-600 dark:text-slate-300"
                    >
                      Subject
                    </label>
                    <input
                      id="draft-subject"
                      type="text"
                      value={editableSubject}
                      onChange={(e) => setEditableSubject(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-900 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="draft-body"
                      className="block text-xs font-semibold text-slate-600 dark:text-slate-300"
                    >
                      {draft.recipientOffice}
                    </label>
                    <textarea
                      id="draft-body"
                      rows={9}
                      value={editableBody}
                      onChange={(e) => setEditableBody(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                </div>

                {/* Tips & Official Grievance Portals */}
                <div className="grid gap-4 border-t border-slate-200 pt-4 sm:grid-cols-2 dark:border-slate-800">
                  {draft.tips.length > 0 && (
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                        {g.tipsHeading}
                      </p>
                      <ul className="mt-2 space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                        {draft.tips.map((tip, idx) => (
                          <li key={idx} className="flex items-start gap-1.5">
                            <span className="font-bold text-orange-700 dark:text-amber-400">•</span>
                            <SafeText text={tip} />
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                      {g.portalsHeading}
                    </p>
                    <div className="mt-2 space-y-1.5">
                      {draft.officialPortals
                        .filter((p) => isSafeHttpUrl(p.url))
                        .map((portal) => (
                          <a
                            key={portal.url}
                            href={portal.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-teal-800 hover:border-teal-400 dark:border-slate-800 dark:bg-slate-950 dark:text-teal-300"
                          >
                            <span>{portal.title}</span>
                            <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          </a>
                        ))}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
