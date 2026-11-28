import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  ExternalLink,
  Globe,
  Loader2,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { pickLangText, POPULAR_FORMS } from '../data/civicCatalog';
import { getLanguageMeta, SUPPORTED_LANGUAGES } from '../data/languages';
import type { UIStrings } from '../data/translations';
import type { FormGuideResult, Language } from '../types';
import {
  fetchWithNetworkRetry,
  formatCachedTime,
  readCachedSnapshot,
  writeCachedSnapshot,
} from '../utils/offlineCache';
import { isSafeHttpUrl } from '../utils/session';

interface FormAssistantProps {
  t: UIStrings;
  language: Language;
  onChangeLanguage: (lang: Language) => void;
  simpleMode: boolean;
  lowInternetMode: boolean;
  speak: (text: string, lang: Language, id?: string | null) => Promise<void>;
  stopSpeaking: () => void;
  isSpeaking: boolean;
  speakingId: string | null;
}

function validatePracticeField(fieldName: string, rawVal: string, lang: Language): string | null {
  const val = rawVal.trim();
  const label = fieldName.toLowerCase();
  if (!val) {
    return lang === 'te'
      ? 'ఈ ఫీల్డ్ ఖాళీగా ఉంది.'
      : lang === 'hi'
        ? 'यह बॉक्स खाली है।'
        : 'Field is currently empty.';
  }

  if (label.includes('aadhaar') || label.includes('आधार') || label.includes('ఆధార్')) {
    const digits = val.replace(/\s+/g, '');
    if (!/^\d{12}$/.test(digits)) {
      return lang === 'te'
        ? 'ఆధార్ సంఖ్య సరిగ్గా 12 అంకెలు ఉండాలి.'
        : lang === 'hi'
          ? 'आधार नंबर ठीक 12 अंकों का होना चाहिए।'
          : 'Aadhaar number must be exactly 12 digits.';
    }
  } else if (label.includes('ifsc')) {
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(val.toUpperCase())) {
      return lang === 'te'
        ? 'IFSC కోడ్ 11 అక్షరాలు ఉండాలి (ఉదా: SBIN0001234).'
        : lang === 'hi'
          ? 'IFSC कोड 11 अक्षरों का होना चाहिए (उदा: SBIN0001234)।'
          : 'IFSC code must be 11 characters (e.g., SBIN0001234).';
    }
  } else if (
    label.includes('mobile') ||
    label.includes('phone') ||
    label.includes('మొబైల్') ||
    label.includes('मोबाइल')
  ) {
    const digits = val.replace(/[\s+-]/g, '').replace(/^91(?=\d{10}$)/, '');
    if (!/^[6-9]\d{9}$/.test(digits)) {
      return lang === 'te'
        ? 'చెల్లుబాటు అయ్యే 10 అంకెల భారతీయ మొబైల్ నంబర్ ఇవ్వండి.'
        : lang === 'hi'
          ? 'सही 10 अंकों का भारतीय मोबाइल नंबर दर्ज करें।'
          : 'Enter a valid 10-digit Indian mobile number.';
    }
  } else if (
    label.includes('pin') ||
    label.includes('pincode') ||
    label.includes('పిన్') ||
    label.includes('पिन')
  ) {
    if (!/^\d{6}$/.test(val)) {
      return lang === 'te'
        ? 'PIN కోడ్ 6 అంకెలు ఉండాలి.'
        : lang === 'hi'
          ? 'पिन कोड 6 अंकों का होना चाहिए।'
          : 'PIN code must be 6 digits.';
    }
  } else if (label.includes('pan') && !label.includes('panchayat')) {
    if (!/^[A-Z]{5}\d{4}[A-Z]$/.test(val.toUpperCase())) {
      return lang === 'te'
        ? 'PAN 10 అక్షరాలు ఉండాలి (ఉదా: ABCDE1234F).'
        : lang === 'hi'
          ? 'PAN 10 अक्षरों का होना चाहिए (उदा: ABCDE1234F)।'
          : 'PAN must be 10 characters (e.g., ABCDE1234F).';
    }
  } else if (label.includes('email')) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) {
      return lang === 'te'
        ? 'సరైన ఇమెయిల్ చిరునామా నమోదు చేయండి.'
        : lang === 'hi'
          ? 'सही ईमेल पता दर्ज करें।'
          : 'Enter a valid email address.';
    }
  }

  return null;
}

export const FormAssistant: React.FC<FormAssistantProps> = ({
  t,
  language,
  onChangeLanguage,
  simpleMode,
  lowInternetMode,
  speak,
  stopSpeaking,
  isSpeaking,
  speakingId,
}) => {
  const [formName, setFormName] = useState(POPULAR_FORMS[0].queryName);
  const [specificQuestion, setSpecificQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [guide, setGuide] = useState<FormGuideResult | null>(() => {
    if (!lowInternetMode) return null;
    return (
      readCachedSnapshot<FormGuideResult>(`form_${POPULAR_FORMS[0].queryName}_${language}`)
        ?.data ?? null
    );
  });
  const [cachedAt, setCachedAt] = useState<string | null>(null);
  const [practiceValues, setPracticeValues] = useState<Record<string, string>>({});
  const [validationResult, setValidationResult] = useState<{
    checked: boolean;
    issues: Array<{ fieldName: string; message: string }>;
  }>({ checked: false, issues: [] });
  const [portalConsentChecked, setPortalConsentChecked] = useState(false);
  const [consentError, setConsentError] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  const requestGuide = async (targetFormName: string, questionText: string) => {
    if (!targetFormName.trim()) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setErrorMsg(null);
    setCachedAt(null);
    setPracticeValues({});
    setValidationResult({ checked: false, issues: [] });
    setPortalConsentChecked(false);
    setConsentError(false);
    stopSpeaking();

    const cacheKey = `form_${targetFormName.trim().toLowerCase()}_${language}`;

    try {
      const res = await fetchWithNetworkRetry('/api/forms/assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          formName: targetFormName,
          specificQuestion: questionText,
          language,
          simpleMode,
        }),
        signal: controller.signal,
      });
      const data = (await res.json()) as { guide?: FormGuideResult; error?: string };
      if (!res.ok || !data.guide) {
        if (res.status >= 400 && res.status < 500 && data.error) {
          setErrorMsg(data.error);
          return;
        }
        throw new Error(data.error || t.assistant.friendlyFailure);
      }
      setGuide(data.guide);
      writeCachedSnapshot(cacheKey, data.guide);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      const cached = readCachedSnapshot<FormGuideResult>(cacheKey);
      if (cached) {
        setGuide(cached.data);
        setCachedAt(cached.cachedAt);
      } else {
        setErrorMsg(t.assistant.friendlyFailure);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleValidatePractice = () => {
    if (!guide) return;
    const fieldsToCheck = guide.fields.slice(0, 6);
    const issues: Array<{ fieldName: string; message: string }> = [];
    for (const field of fieldsToCheck) {
      const err = validatePracticeField(
        field.fieldName,
        practiceValues[field.fieldName] ?? '',
        language
      );
      if (err) {
        issues.push({ fieldName: field.fieldName, message: err });
      }
    }
    setValidationResult({ checked: true, issues });
  };

  const formSpeaking = isSpeaking && speakingId === 'form-guide';

  const handleListen = () => {
    if (!guide) return;
    if (formSpeaking) {
      stopSpeaking();
      return;
    }
    const text = `${guide.formTitle}. ${guide.overview}. ${guide.fields
      .slice(0, 5)
      .map((f) => `${f.fieldName}: ${f.whatItMeans}`)
      .join('. ')}`;
    void speak(text, language, 'form-guide');
  };

  return (
    <section
      id="forms"
      aria-labelledby="forms-heading"
      className="border-t border-slate-200 bg-white py-12 dark:border-slate-800 dark:bg-slate-900/40"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-3xl">
            <h2
              id="forms-heading"
              className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-white"
            >
              {t.forms.sectionTitle}
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600 sm:text-base dark:text-slate-300">
              {t.forms.sectionSubtitle}
            </p>
          </div>

          <div className="inline-flex items-center gap-1.5 self-start rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-900">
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
        </div>

        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Form Selector */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void requestGuide(formName, specificQuestion);
            }}
            className="space-y-5 rounded-2xl border border-slate-200 bg-slate-50 p-6 dark:border-slate-800 dark:bg-slate-900 lg:col-span-5"
          >
            <div>
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                {t.forms.popularLabel}
              </p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {POPULAR_FORMS.map((pf) => {
                  const selected = formName === pf.queryName;
                  return (
                    <button
                      key={pf.id}
                      type="button"
                      onClick={() => {
                        setFormName(pf.queryName);
                        void requestGuide(pf.queryName, specificQuestion);
                      }}
                      className={`rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors ${
                        selected
                          ? 'border-slate-900 bg-slate-900 text-white dark:border-amber-400 dark:bg-amber-500 dark:text-slate-950'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800'
                      }`}
                    >
                      {pickLangText(pf.label, language)}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label
                htmlFor="form-name-input"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                {t.forms.customLabel}
              </label>
              <input
                id="form-name-input"
                type="text"
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder={t.forms.customPlaceholder}
                required
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>

            <div>
              <label
                htmlFor="form-question-input"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                {t.forms.questionLabel}
              </label>
              <input
                id="form-question-input"
                type="text"
                value={specificQuestion}
                onChange={(e) => setSpecificQuestion(e.target.value)}
                placeholder={t.forms.questionPlaceholder}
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
                  onClick={() => void requestGuide(formName, specificQuestion)}
                  className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-amber-500 dark:text-slate-950"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>{t.assistant.retryButton}</span>
                </button>
              </div>
            )}

            <button
              type="submit"
              disabled={loading || !formName.trim()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-orange-700 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-orange-800 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
            >
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{loading ? t.forms.generating : t.forms.generateButton}</span>
            </button>
          </form>

          {/* Right Form Guide + Interactive Validation + Explicit Portal Consent */}
          <div
            dir={getLanguageMeta(language).rtl ? 'rtl' : 'ltr'}
            className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 lg:col-span-7"
          >
            {!guide ? (
              <div className="flex h-full min-h-[300px] flex-col items-center justify-center text-center">
                <ClipboardList className="h-10 w-10 text-slate-400" aria-hidden="true" />
                <p className="mt-3 max-w-md text-sm text-slate-600 dark:text-slate-400">
                  {t.forms.emptyState}
                </p>
              </div>
            ) : (
              <div className="space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
                  <div>
                    <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                      {guide.estimatedTime}
                      {cachedAt
                        ? ` · ${t.services.cachedSnapshotNotice} ${formatCachedTime(cachedAt)}`
                        : guide.verifiedAt
                          ? ` · ${t.services.verifiedDateLabel} ${formatCachedTime(guide.verifiedAt)}`
                          : ''}
                    </p>
                    <h3 className="mt-1 font-display text-xl font-bold text-slate-900 dark:text-white">
                      {guide.formTitle}
                    </h3>
                    <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300">
                      {guide.overview}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handleListen}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    {formSpeaking ? (
                      <>
                        <VolumeX className="h-4 w-4 text-red-600" />
                        <span>{t.assistant.stopSpeaking}</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="h-4 w-4 text-orange-700 dark:text-amber-400" />
                        <span>{t.forms.readAloud}</span>
                      </>
                    )}
                  </button>
                </div>

                {/* Field-by-field Breakdown */}
                <div className="space-y-3">
                  {guide.fields.map((field, idx) => (
                    <div
                      key={`${field.fieldName}-${idx}`}
                      className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950"
                    >
                      <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                        {idx + 1}. {field.fieldName}
                      </h4>
                      <p className="mt-1 text-sm text-slate-700 dark:text-slate-200">
                        <span className="font-semibold">{t.forms.whatItMeans}: </span>
                        {field.whatItMeans}
                      </p>
                      <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                        <span className="font-semibold">{t.forms.exampleEntry}: </span>
                        <span className="font-mono text-slate-900 dark:text-amber-300">
                          {field.exampleValue}
                        </span>
                      </p>
                      <p className="mt-1 text-xs text-teal-800 dark:text-teal-300">
                        <span className="font-semibold">{t.forms.tipLabel}: </span>
                        {field.tip}
                      </p>
                    </div>
                  ))}
                </div>

                {/* Interactive Client-Side Format Practice & Validation */}
                {guide.fields.length > 0 && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
                    <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                      {t.forms.practiceTitle}
                    </h4>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                      {t.forms.practiceSubtitle}
                    </p>

                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {guide.fields.slice(0, 6).map((field) => {
                        const fieldErr = validationResult.checked
                          ? validationResult.issues.find((i) => i.fieldName === field.fieldName)
                          : undefined;
                        return (
                          <div key={field.fieldName}>
                            <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                              {field.fieldName}
                            </label>
                            <input
                              type="text"
                              value={practiceValues[field.fieldName] ?? ''}
                              onChange={(e) =>
                                setPracticeValues((prev) => ({
                                  ...prev,
                                  [field.fieldName]: e.target.value,
                                }))
                              }
                              placeholder={field.exampleValue}
                              className={`mt-1 w-full rounded-lg border px-3 py-2 text-xs text-slate-900 focus:outline-none dark:bg-slate-900 dark:text-white ${
                                fieldErr
                                  ? 'border-amber-500 bg-amber-50/40 dark:border-amber-500'
                                  : 'border-slate-300 bg-white focus:border-orange-600 dark:border-slate-700'
                              }`}
                            />
                            {fieldErr && (
                              <p className="mt-1 text-[11px] text-amber-800 dark:text-amber-300">
                                {fieldErr.message}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={handleValidatePractice}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-amber-500 dark:text-slate-950"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t.forms.validateButton}</span>
                      </button>

                      {validationResult.checked && validationResult.issues.length === 0 && (
                        <span className="text-xs font-medium text-teal-800 dark:text-teal-300">
                          {t.forms.validationPassed}
                        </span>
                      )}
                      {validationResult.checked && validationResult.issues.length > 0 && (
                        <span className="text-xs font-medium text-amber-800 dark:text-amber-300">
                          {t.forms.validationIssues} ({validationResult.issues.length})
                        </span>
                      )}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {guide.requiredDocuments.length > 0 && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
                      <h4 className="font-display text-xs font-bold text-slate-900 dark:text-white">
                        {t.forms.docsHeading}
                      </h4>
                      <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-slate-700 dark:text-slate-300">
                        {guide.requiredDocuments.map((d, idx) => (
                          <li key={idx}>{d}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {guide.commonMistakes.length > 0 && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900/60 dark:bg-amber-950/30">
                      <h4 className="flex items-center gap-1.5 font-display text-xs font-bold text-amber-900 dark:text-amber-300">
                        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t.forms.mistakesHeading}</span>
                      </h4>
                      <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-amber-900 dark:text-amber-200">
                        {guide.commonMistakes.map((m, idx) => (
                          <li key={idx}>{m}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                {/* Explicit User Confirmation Gate Before Opening Official Portal */}
                {guide.officialUrl && isSafeHttpUrl(guide.officialUrl) && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
                    <label className="flex cursor-pointer items-start gap-2.5 text-xs text-slate-700 dark:text-slate-200">
                      <input
                        type="checkbox"
                        checked={portalConsentChecked}
                        onChange={(e) => {
                          setPortalConsentChecked(e.target.checked);
                          if (e.target.checked) setConsentError(false);
                        }}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-orange-700"
                      />
                      <span>{t.forms.consentCheckbox}</span>
                    </label>

                    {consentError && (
                      <p role="alert" className="mt-2 text-xs font-medium text-red-700 dark:text-red-300">
                        {t.forms.consentRequiredError}
                      </p>
                    )}

                    <div className="mt-3">
                      {portalConsentChecked ? (
                        <a
                          href={guide.officialUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 dark:bg-teal-500 dark:text-slate-950"
                        >
                          <span>{t.forms.proceedPortalButton}</span>
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        </a>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConsentError(true)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                        >
                          <span>{t.forms.proceedPortalButton}</span>
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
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
