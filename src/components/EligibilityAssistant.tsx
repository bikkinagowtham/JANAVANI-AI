import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckSquare,
  ExternalLink,
  Info,
  Loader2,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { INDIAN_STATES } from '../data/civicCatalog';
import type { UIStrings } from '../data/translations';
import type { EligibilityResult, Language } from '../types';
import {
  fetchWithNetworkRetry,
  formatCachedTime,
  readCachedSnapshot,
  writeCachedSnapshot,
} from '../utils/offlineCache';
import { isSafeHttpUrl } from '../utils/session';

interface EligibilityAssistantProps {
  t: UIStrings;
  language: Language;
  simpleMode: boolean;
  lowInternetMode: boolean;
  speak: (text: string, lang: Language, id?: string | null) => Promise<void>;
  stopSpeaking: () => void;
  isSpeaking: boolean;
  speakingId: string | null;
}

export const EligibilityAssistant: React.FC<EligibilityAssistantProps> = ({
  t,
  language,
  simpleMode,
  lowInternetMode,
  speak,
  stopSpeaking,
  isSpeaking,
  speakingId,
}) => {
  const [stateName, setStateName] = useState('Telangana');
  const [age, setAge] = useState('34');
  const [occupation, setOccupation] = useState('Farmer');
  const [annualIncome, setAnnualIncome] = useState('Below ₹2.5 Lakh');
  const [categoryGroup, setCategoryGroup] = useState('General / Small Household');
  const [primaryNeed, setPrimaryNeed] = useState('Agriculture & Crop Support');
  const [extraNotes, setExtraNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<EligibilityResult | null>(() => {
    if (!lowInternetMode) return null;
    return readCachedSnapshot<EligibilityResult>(`eligibility_${language}`)?.data ?? null;
  });
  const [cachedAt, setCachedAt] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const runCheck = async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setErrorMsg(null);
    setCachedAt(null);
    stopSpeaking();

    const cacheKey = `eligibility_${language}`;

    try {
      const res = await fetchWithNetworkRetry('/api/eligibility/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          state: stateName,
          age: Number(age),
          occupation,
          annualIncome,
          categoryGroup,
          primaryNeed,
          extraNotes,
          language,
          simpleMode,
        }),
        signal: controller.signal,
      });
      const data = (await res.json()) as { result?: EligibilityResult; error?: string };
      if (!res.ok || !data.result) {
        if (res.status >= 400 && res.status < 500 && data.error) {
          setErrorMsg(data.error);
          return;
        }
        throw new Error(data.error || t.assistant.friendlyFailure);
      }
      setResult(data.result);
      writeCachedSnapshot(cacheKey, data.result);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      const cached = readCachedSnapshot<EligibilityResult>(cacheKey);
      if (cached) {
        setResult(cached.data);
        setCachedAt(cached.cachedAt);
      } else {
        setErrorMsg(t.assistant.friendlyFailure);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await runCheck();
  };

  const eligSpeaking = isSpeaking && speakingId === 'elig-summary';

  const handleListen = () => {
    if (!result) return;
    if (eligSpeaking) {
      stopSpeaking();
      return;
    }
    const text = `${result.summary}. ${result.schemes
      .map((s) => `${s.name}: ${s.benefit}`)
      .join('. ')}`;
    void speak(text, language, 'elig-summary');
  };

  return (
    <section
      id="eligibility"
      aria-labelledby="eligibility-heading"
      className="border-t border-slate-200 bg-slate-50 py-12 dark:border-slate-800 dark:bg-slate-950"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="max-w-3xl">
          <h2
            id="eligibility-heading"
            className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-white"
          >
            {t.eligibility.sectionTitle}
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-600 sm:text-base dark:text-slate-300">
            {t.eligibility.sectionSubtitle}
          </p>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Citizen Profile Form */}
          <form
            onSubmit={handleSubmit}
            className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 lg:col-span-5"
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="elig-state"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  {t.eligibility.stateLabel}
                </label>
                <select
                  id="elig-state"
                  value={stateName}
                  onChange={(e) => setStateName(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                >
                  {INDIAN_STATES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="elig-age"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  {t.eligibility.ageLabel}
                </label>
                <input
                  id="elig-age"
                  type="number"
                  min={1}
                  max={105}
                  value={age}
                  onChange={(e) => setAge(e.target.value)}
                  required
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-mono text-sm text-slate-900 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="elig-occupation"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  {t.eligibility.occupationLabel}
                </label>
                <select
                  id="elig-occupation"
                  value={occupation}
                  onChange={(e) => setOccupation(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                >
                  <option value="Farmer">Farmer / Agricultural Worker</option>
                  <option value="Student">Student</option>
                  <option value="Daily Wage / Unorganized Worker">Daily Wage / Worker</option>
                  <option value="Small Shop / Street Vendor / MSME">Small Business / Vendor</option>
                  <option value="Homemaker">Homemaker</option>
                  <option value="Senior Citizen / Retired">Senior Citizen</option>
                  <option value="Job Seeker">Job Seeker</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="elig-income"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  {t.eligibility.incomeLabel}
                </label>
                <select
                  id="elig-income"
                  value={annualIncome}
                  onChange={(e) => setAnnualIncome(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                >
                  <option value="Below ₹1.5 Lakh">Below ₹1.5 Lakh</option>
                  <option value="Below ₹2.5 Lakh">₹1.5 Lakh – ₹2.5 Lakh</option>
                  <option value="₹2.5 Lakh – ₹5 Lakh">₹2.5 Lakh – ₹5 Lakh</option>
                  <option value="₹5 Lakh – ₹8 Lakh">₹5 Lakh – ₹8 Lakh</option>
                  <option value="Above ₹8 Lakh">Above ₹8 Lakh</option>
                </select>
              </div>
            </div>

            <div>
              <label
                htmlFor="elig-group"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                {t.eligibility.groupLabel}
              </label>
              <select
                id="elig-group"
                value={categoryGroup}
                onChange={(e) => setCategoryGroup(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="General / Small Household">General / Standard Household</option>
                <option value="BPL / Ration Card Holder">BPL / Antyodaya / White Ration Card</option>
                <option value="SC / ST">SC / ST</option>
                <option value="OBC / BC">OBC / BC</option>
                <option value="Woman Headed Household / Self-Help Group">Woman Applicant / SHG</option>
                <option value="Person with Disability (Divyangjan)">Person with Disability</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="elig-need"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                {t.eligibility.needLabel}
              </label>
              <select
                id="elig-need"
                value={primaryNeed}
                onChange={(e) => setPrimaryNeed(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="Agriculture & Crop Support">Agriculture & Crop Support</option>
                <option value="Healthcare & Medical Insurance">Healthcare & Medical Insurance</option>
                <option value="Education Scholarship">Education Scholarship</option>
                <option value="Housing Assistance">Housing Assistance</option>
                <option value="Small Business Loan / Micro-Credit">Small Business Loan</option>
                <option value="Skill Training & Employment">Skill Training & Jobs</option>
                <option value="Pension & Social Security">Pension & Social Security</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="elig-notes"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                {t.eligibility.notesLabel}
              </label>
              <input
                id="elig-notes"
                type="text"
                value={extraNotes}
                onChange={(e) => setExtraNotes(e.target.value)}
                placeholder={t.eligibility.notesPlaceholder}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100"
              >
                <div className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
                  <span>{errorMsg}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void runCheck()}
                  className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-amber-500 dark:text-slate-950"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>{t.assistant.retryButton}</span>
                </button>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-orange-700 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-orange-800 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
            >
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{loading ? t.eligibility.checking : t.eligibility.checkButton}</span>
            </button>
          </form>

          {/* Results Panel */}
          <div className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 lg:col-span-7">
            {!result ? (
              <div className="flex h-full min-h-[300px] flex-col items-center justify-center text-center">
                <CheckSquare className="h-10 w-10 text-slate-400" aria-hidden="true" />
                <p className="mt-3 max-w-md text-sm text-slate-600 dark:text-slate-400">
                  {t.eligibility.emptyState}
                </p>
              </div>
            ) : (
              <div className="space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
                  <div>
                    <p className="max-w-xl text-sm leading-relaxed text-slate-700 sm:text-base dark:text-slate-200">
                      {result.summary}
                    </p>
                    {(cachedAt || result.verifiedAt) && (
                      <p className="mt-1.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {cachedAt
                          ? `${t.services.cachedSnapshotNotice} ${formatCachedTime(cachedAt)}`
                          : `${t.services.verifiedDateLabel} ${formatCachedTime(result.verifiedAt)}`}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={handleListen}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    {eligSpeaking ? (
                      <>
                        <VolumeX className="h-4 w-4 text-red-600" />
                        <span>{t.assistant.stopSpeaking}</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="h-4 w-4 text-orange-700 dark:text-amber-400" />
                        <span>{t.eligibility.readAloud}</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="rounded-xl border border-amber-200 bg-amber-50/75 px-4 py-3 text-xs leading-relaxed text-amber-950 dark:border-amber-900/70 dark:bg-amber-950/35 dark:text-amber-200">
                  <p className="flex items-start gap-2 font-medium">
                    <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
                    <span>{t.eligibility.officialVerificationNote}</span>
                  </p>
                  {result.incompleteFieldsNote && (
                    <p className="mt-1.5 pl-6 text-amber-900 dark:text-amber-300">
                      {result.incompleteFieldsNote}
                    </p>
                  )}
                </div>

                <div className="space-y-4">
                  {result.schemes.map((scheme, idx) => (
                    <article
                      key={`${scheme.name}-${idx}`}
                      className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                          {scheme.name}
                        </h3>
                        <span className="text-xs font-medium text-teal-800 dark:text-teal-300">
                          {scheme.level}
                        </span>
                      </div>

                      <p className="mt-1.5 text-sm font-medium text-orange-800 dark:text-amber-300">
                        {scheme.benefit}
                      </p>

                      <dl className="mt-3 space-y-2 text-xs text-slate-700 dark:text-slate-300">
                        <div>
                          <dt className="font-semibold text-slate-900 dark:text-white">
                            {t.eligibility.whyEligible}:
                          </dt>
                          <dd className="mt-0.5">{scheme.whyEligible}</dd>
                        </div>
                        <div>
                          <dt className="font-semibold text-slate-900 dark:text-white">
                            {t.eligibility.docsNeeded}:
                          </dt>
                          <dd className="mt-0.5">{scheme.requiredDocuments.join(', ')}</dd>
                        </div>
                        <div>
                          <dt className="font-semibold text-slate-900 dark:text-white">
                            {t.eligibility.howToApply}:
                          </dt>
                          <dd className="mt-0.5">{scheme.howToApply}</dd>
                        </div>
                      </dl>

                      {isSafeHttpUrl(scheme.officialUrl) && (
                        <div className="mt-3">
                          <a
                            href={scheme.officialUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-semibold text-teal-800 underline dark:text-teal-300"
                          >
                            <span>{t.eligibility.visitPortal}</span>
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          </a>
                        </div>
                      )}
                    </article>
                  ))}
                </div>

                {result.sources.length > 0 && (
                  <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
                    <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      {t.assistant.sourcesTitle}
                    </p>
                    <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1.5">
                      {result.sources
                        .filter((s) => isSafeHttpUrl(s.url))
                        .map((s) => (
                          <li key={s.url}>
                            <a
                              href={s.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-xs text-teal-800 underline dark:text-teal-300"
                            >
                              <span>{s.title}</span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          </li>
                        ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
