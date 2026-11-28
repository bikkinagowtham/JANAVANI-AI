import React, { useState } from 'react';
import {
  AlertCircle,
  Briefcase,
  Building2,
  CloudRain,
  Compass,
  ExternalLink,
  GraduationCap,
  HeartPulse,
  Info,
  Landmark,
  Languages,
  Loader2,
  MessageSquare,
  Phone,
  RotateCcw,
  Search,
  Sprout,
  Store,
  Wind,
} from 'lucide-react';
import {
  EMERGENCY_HELPLINES,
  pickLangText,
  SERVICE_CATEGORIES,
  SERVICE_ITEMS,
} from '../data/civicCatalog';
import { getLanguageMeta } from '../data/languages';
import type { UIStrings } from '../data/translations';
import type {
  HospitalSearchResult,
  Language,
  ServiceCategoryId,
  ServiceFinderResult,
  WeatherResult,
} from '../types';
import {
  fetchWithNetworkRetry,
  formatCachedTime,
  readCachedSnapshot,
  writeCachedSnapshot,
} from '../utils/offlineCache';
import { isSafeHttpUrl } from '../utils/session';

interface ServiceModulesProps {
  t: UIStrings;
  language: Language;
  simpleMode: boolean;
  lowInternetMode: boolean;
  activeCategory: ServiceCategoryId;
  onSelectCategory: (category: ServiceCategoryId) => void;
  onAskAssistant: (question: string, category: ServiceCategoryId) => void;
}

const CATEGORY_ICONS: Record<ServiceCategoryId, React.ComponentType<{ className?: string }>> = {
  government: Landmark,
  education: GraduationCap,
  agriculture: Sprout,
  employment: Briefcase,
  healthcare: HeartPulse,
  business: Store,
};

export const ServiceModules: React.FC<ServiceModulesProps> = ({
  t,
  language,
  simpleMode,
  lowInternetMode,
  activeCategory,
  onSelectCategory,
  onAskAssistant,
}) => {
  const [searchQuery, setSearchQuery] = useState('');

  // AI Government Service Finder state
  const [finderQuery, setFinderQuery] = useState('');
  const [finderLocation, setFinderLocation] = useState('');
  const [finderLoading, setFinderLoading] = useState(false);
  const [finderError, setFinderError] = useState<string | null>(null);
  const [finderResult, setFinderResult] = useState<ServiceFinderResult | null>(null);

  // Per-card on-demand translation cache for additional Indian languages
  const [translatedCards, setTranslatedCards] = useState<Record<string, string>>({});
  const [translatingCardId, setTranslatingCardId] = useState<string | null>(null);

  // Live Agriculture Weather state
  const [weatherCity, setWeatherCity] = useState('Hyderabad');
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [weatherError, setWeatherError] = useState<string | null>(null);
  const [weatherData, setWeatherData] = useState<WeatherResult | null>(null);
  const [weatherCachedAt, setWeatherCachedAt] = useState<string | null>(null);

  // Healthcare Hospital Finder state
  const [hospitalLocation, setHospitalLocation] = useState('');
  const [hospitalLoading, setHospitalLoading] = useState(false);
  const [hospitalError, setHospitalError] = useState<string | null>(null);
  const [hospitalData, setHospitalData] = useState<HospitalSearchResult | null>(null);
  const [hospitalCachedAt, setHospitalCachedAt] = useState<string | null>(null);

  const [imgErrors, setImgErrors] = useState<Record<string, boolean>>({});

  const currentMeta =
    SERVICE_CATEGORIES.find((c) => c.id === activeCategory) ?? SERVICE_CATEGORIES[0];

  const filteredItems = SERVICE_ITEMS.filter((item) => {
    if (item.category !== activeCategory) return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      pickLangText(item.title, language).toLowerCase().includes(q) ||
      pickLangText(item.summary, language).toLowerCase().includes(q) ||
      pickLangText(item.eligibility, language).toLowerCase().includes(q) ||
      pickLangText(item.documents, language).toLowerCase().includes(q) ||
      pickLangText(item.title, 'en').toLowerCase().includes(q)
    );
  });

  const handleServiceFinder = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = finderQuery.trim();
    if (!q || finderLoading) return;

    setFinderLoading(true);
    setFinderError(null);
    try {
      const res = await fetchWithNetworkRetry('/api/services/find', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: q,
          location: finderLocation.trim(),
          language,
          simpleMode,
        }),
      });
      const data = (await res.json()) as { result?: ServiceFinderResult; error?: string };
      if (!res.ok || !data.result) {
        setFinderError(data.error || t.assistant.friendlyFailure);
        return;
      }
      setFinderResult(data.result);
    } catch {
      setFinderError(t.assistant.friendlyFailure);
    } finally {
      setFinderLoading(false);
    }
  };

  const handleTranslateCard = async (itemId: string, textToTranslate: string) => {
    const cacheKey = `${itemId}_${language}`;
    if (translatedCards[cacheKey]) return;
    setTranslatingCardId(itemId);
    try {
      const res = await fetchWithNetworkRetry('/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: textToTranslate,
          targetLanguage: language,
          simpleMode: true,
        }),
      });
      const data = (await res.json()) as { translatedText?: string };
      if (res.ok && data.translatedText) {
        setTranslatedCards((prev) => ({ ...prev, [cacheKey]: data.translatedText! }));
      }
    } catch {
      // keep existing English/catalog text
    } finally {
      setTranslatingCardId(null);
    }
  };

  const handleWeatherLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = weatherCity.trim();
    if (!cleaned) return;
    const cacheKey = `weather_${cleaned.toLowerCase()}_${language}`;

    setWeatherLoading(true);
    setWeatherError(null);
    setWeatherCachedAt(null);
    try {
      const res = await fetchWithNetworkRetry(
        `/api/weather?city=${encodeURIComponent(cleaned)}&lang=${language}`,
        { method: 'GET' }
      );
      const data = (await res.json()) as { weather?: WeatherResult; error?: string };
      if (!res.ok || !data.weather) {
        if (res.status >= 400 && res.status < 500 && data.error) {
          setWeatherError(data.error);
          return;
        }
        throw new Error(data.error || 'Could not fetch weather information.');
      }
      setWeatherData(data.weather);
      writeCachedSnapshot(cacheKey, data.weather);
    } catch (err) {
      const cached = readCachedSnapshot<WeatherResult>(cacheKey);
      if (cached) {
        setWeatherData(cached.data);
        setWeatherCachedAt(cached.cachedAt);
      } else {
        setWeatherError(err instanceof Error ? err.message : 'Weather lookup failed.');
      }
    } finally {
      setWeatherLoading(false);
    }
  };

  const runHospitalLookup = async () => {
    const cleaned = hospitalLocation.trim();
    if (!cleaned) return;
    const cacheKey = `hospitals_${cleaned.toLowerCase()}_${language}`;

    setHospitalLoading(true);
    setHospitalError(null);
    setHospitalCachedAt(null);
    try {
      const res = await fetchWithNetworkRetry(
        `/api/hospitals?location=${encodeURIComponent(cleaned)}&lang=${language}`,
        { method: 'GET' }
      );
      const data = (await res.json()) as { result?: HospitalSearchResult; error?: string };
      if (!res.ok || !data.result) {
        if (res.status >= 400 && res.status < 500 && data.error) {
          setHospitalError(data.error);
          return;
        }
        throw new Error(data.error || t.assistant.friendlyFailure);
      }
      setHospitalData(data.result);
      writeCachedSnapshot(cacheKey, data.result);
    } catch {
      const cached = readCachedSnapshot<HospitalSearchResult>(cacheKey);
      if (cached) {
        setHospitalData(cached.data);
        setHospitalCachedAt(cached.cachedAt);
      } else {
        setHospitalError(t.assistant.friendlyFailure);
      }
    } finally {
      setHospitalLoading(false);
    }
  };

  const handleHospitalLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    await runHospitalLookup();
  };

  return (
    <section
      id="services"
      aria-labelledby="services-heading"
      className="border-t border-slate-200 bg-slate-50 py-12 dark:border-slate-800 dark:bg-slate-950"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <h2
              id="services-heading"
              className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-white"
            >
              {t.services.sectionTitle}
            </h2>
            <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-slate-600 sm:text-base dark:text-slate-300">
              {t.services.sectionSubtitle}
            </p>
          </div>

          <div className="relative w-full md:w-72">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <label htmlFor="service-filter" className="sr-only">
              {t.services.searchPlaceholder}
            </label>
            <input
              id="service-filter"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.services.searchPlaceholder}
              className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
          </div>
        </div>

        {/* AI-Powered Government Service Finder */}
        <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center gap-2">
            <Compass className="h-5 w-5 text-orange-700 dark:text-amber-400" aria-hidden="true" />
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
              {t.services.finderTitle}
            </h3>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-slate-600 sm:text-sm dark:text-slate-300">
            {t.services.finderSubtitle}
          </p>

          <form
            onSubmit={handleServiceFinder}
            className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-12"
          >
            <div className="md:col-span-6">
              <label htmlFor="service-finder-query" className="sr-only">
                {t.services.finderQueryPlaceholder}
              </label>
              <input
                id="service-finder-query"
                type="text"
                value={finderQuery}
                onChange={(e) => setFinderQuery(e.target.value)}
                placeholder={t.services.finderQueryPlaceholder}
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>

            <div className="md:col-span-4">
              <label htmlFor="service-finder-location" className="sr-only">
                {t.services.finderLocationPlaceholder}
              </label>
              <input
                id="service-finder-location"
                type="text"
                value={finderLocation}
                onChange={(e) => setFinderLocation(e.target.value)}
                placeholder={t.services.finderLocationPlaceholder}
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>

            <div className="md:col-span-2">
              <button
                type="submit"
                disabled={finderLoading || !finderQuery.trim() || lowInternetMode}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-orange-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-orange-800 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
              >
                {finderLoading && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>{finderLoading ? t.services.finderSearching : t.services.finderButton}</span>
              </button>
            </div>
          </form>

          {finderError && (
            <p role="alert" className="mt-3 text-xs text-amber-800 dark:text-amber-300">
              {finderError}
            </p>
          )}

          {finderResult && (
            <div
              dir={getLanguageMeta(language).rtl ? 'rtl' : 'ltr'}
              className="mt-5 space-y-4 border-t border-slate-200 pt-5 dark:border-slate-800"
            >
              <p className="text-sm text-slate-700 dark:text-slate-200">{finderResult.summary}</p>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {finderResult.services.map((svc, idx) => (
                  <div
                    key={`${svc.name}-${idx}`}
                    className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950"
                  >
                    <div>
                      <p className="text-[11px] font-semibold text-teal-800 dark:text-teal-300">
                        {svc.department}
                      </p>
                      <h4 className="mt-1 font-display text-base font-bold text-slate-900 dark:text-white">
                        {svc.name}
                      </h4>
                      <p className="mt-1.5 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                        {svc.eligibility}
                      </p>
                      {svc.requiredDocuments.length > 0 && (
                        <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {t.services.documentsLabel}:{' '}
                          </span>
                          {svc.requiredDocuments.join(', ')}
                        </p>
                      )}
                      {svc.applicationSteps.length > 0 && (
                        <ol className="mt-2 list-decimal space-y-1 pl-4 text-xs text-slate-700 dark:text-slate-300">
                          {svc.applicationSteps.map((step, sIdx) => (
                            <li key={sIdx}>{step}</li>
                          ))}
                        </ol>
                      )}
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2.5 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => onAskAssistant(`Explain ${svc.name} steps and documents`, activeCategory)}
                        className="text-xs font-semibold text-orange-700 hover:underline dark:text-amber-400"
                      >
                        {t.services.askAssistant}
                      </button>
                      {isSafeHttpUrl(svc.officialUrl) && (
                        <a
                          href={svc.officialUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-semibold text-teal-800 hover:underline dark:text-teal-300"
                        >
                          <span>{t.services.officialPortal}</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {t.services.verifiedDateLabel}: {formatCachedTime(finderResult.verifiedAt)}
              </p>
            </div>
          )}
        </div>

        {/* 6 Category Interactive Tabs */}
        <div
          role="tablist"
          aria-label={t.services.sectionTitle}
          className="mt-6 flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-white p-1.5 dark:border-slate-800 dark:bg-slate-900"
        >
          {SERVICE_CATEGORIES.map((cat) => {
            const Icon = CATEGORY_ICONS[cat.id];
            const active = activeCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSelectCategory(cat.id)}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2.5 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-orange-600 ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-amber-500 dark:text-slate-950'
                    : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span>{pickLangText(cat.label, language)}</span>
              </button>
            );
          })}
        </div>

        {/* Active Module Header + Optional Editorial Photo */}
        <div className="mt-8 grid grid-cols-1 items-stretch gap-6 lg:grid-cols-12">
          <div
            className={`flex flex-col justify-center rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 ${
              currentMeta.image && !lowInternetMode ? 'lg:col-span-8' : 'lg:col-span-12'
            }`}
          >
            <h3 className="font-display text-xl font-bold text-slate-900 dark:text-white">
              {pickLangText(currentMeta.label, language)}
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 sm:text-base dark:text-slate-300">
              {pickLangText(currentMeta.description, language)}
            </p>
          </div>

          {currentMeta.image && !lowInternetMode && (
            <div className="lg:col-span-4">
              <div className="h-48 w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 lg:h-full dark:border-slate-800 dark:bg-slate-900">
                {!imgErrors[currentMeta.id] ? (
                  <img
                    src={currentMeta.image}
                    alt={currentMeta.imageAlt || pickLangText(currentMeta.label, language)}
                    referrerPolicy="no-referrer"
                    onError={() =>
                      setImgErrors((prev) => ({ ...prev, [currentMeta.id]: true }))
                    }
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full items-center justify-center bg-slate-100 p-4 text-sm font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    {pickLangText(currentMeta.label, language)}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {activeCategory === 'healthcare' && (
          <div
            role="note"
            className="mt-5 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs leading-relaxed text-amber-950 dark:border-amber-900/70 dark:bg-amber-950/35 dark:text-amber-200"
          >
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
            <div>
              <p className="font-semibold">{t.services.healthcareDisclaimerTitle}</p>
              <p className="mt-0.5">{t.services.healthcareDisclaimerBody}</p>
            </div>
          </div>
        )}

        {/* Service Cards */}
        <div className="mt-6 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {filteredItems.length === 0 ? (
            <div className="col-span-full rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
              {t.services.noMatches}
            </div>
          ) : (
            filteredItems.map((item) => {
              const titleText = pickLangText(item.title, language);
              const summaryText = pickLangText(item.summary, language);
              const eligibilityText = pickLangText(item.eligibility, language);
              const docsText = pickLangText(item.documents, language);
              const providerText = pickLangText(item.provider, language);
              const promptQ = pickLangText(item.promptQuestion, language);
              const cardTransKey = `${item.id}_${language}`;
              const translatedSummary = translatedCards[cardTransKey];
              const canOfferTranslate = !item.summary[language] && !translatedSummary;

              return (
                <article
                  key={item.id}
                  className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div>
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {providerText}
                    </p>
                    <h4 className="mt-1.5 font-display text-lg font-bold text-slate-900 dark:text-white">
                      {titleText}
                    </h4>
                    <p className="mt-2.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                      {summaryText}
                    </p>

                    {translatedSummary && (
                      <div
                        dir={getLanguageMeta(language).rtl ? 'rtl' : 'ltr'}
                        className="mt-3 rounded-xl border border-teal-200 bg-teal-50/70 p-3 text-xs leading-relaxed text-slate-800 dark:border-teal-800 dark:bg-teal-950/30 dark:text-slate-100"
                      >
                        {translatedSummary}
                      </div>
                    )}

                    {canOfferTranslate && (
                      <button
                        type="button"
                        disabled={translatingCardId === item.id || lowInternetMode}
                        onClick={() =>
                          void handleTranslateCard(
                            item.id,
                            `${titleText}. ${summaryText}. Eligibility: ${eligibilityText}. Documents: ${docsText}.`
                          )
                        }
                        className="mt-2.5 inline-flex items-center gap-1.5 text-xs font-semibold text-teal-800 hover:underline dark:text-teal-300"
                      >
                        {translatingCardId === item.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Languages className="h-3.5 w-3.5" />
                        )}
                        <span>
                          {t.services.translateLabel} ({getLanguageMeta(language).nativeName})
                        </span>
                      </button>
                    )}

                    <dl className="mt-4 space-y-2.5 border-t border-slate-200 pt-4 text-xs dark:border-slate-800">
                      <div>
                        <dt className="font-semibold text-slate-800 dark:text-slate-200">
                          {t.services.eligibilityLabel}
                        </dt>
                        <dd className="mt-0.5 leading-relaxed text-slate-600 dark:text-slate-400">
                          {eligibilityText}
                        </dd>
                      </div>
                      <div>
                        <dt className="font-semibold text-slate-800 dark:text-slate-200">
                          {t.services.documentsLabel}
                        </dt>
                        <dd className="mt-0.5 leading-relaxed text-slate-600 dark:text-slate-400">
                          {docsText}
                        </dd>
                      </div>
                    </dl>
                  </div>

                  <div className="mt-5 border-t border-slate-200 pt-3.5 dark:border-slate-800">
                    <p className="mb-3 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {t.services.sourceLabel}: {item.sourceName} · {t.services.verifiedDateLabel}{' '}
                      {item.lastVerified}
                    </p>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => onAskAssistant(promptQ, item.category)}
                        className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-orange-700 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-orange-800 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400 whitespace-nowrap shrink-0"
                      >
                        <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t.services.askAssistant}</span>
                      </button>

                      {isSafeHttpUrl(item.officialUrl) && (
                        <a
                          href={item.officialUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                        >
                          <span>{t.services.officialPortal}</span>
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </div>

        {/* Agriculture Live Weather Widget */}
        {activeCategory === 'agriculture' && (
          <div className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
              <div>
                <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  {t.services.weatherTitle}
                </h3>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                  {t.services.weatherSubtitle}
                </p>
              </div>

              <form onSubmit={handleWeatherLookup} className="flex w-full gap-2 md:w-auto">
                <label htmlFor="weather-city-input" className="sr-only">
                  {t.services.weatherPlaceholder}
                </label>
                <input
                  id="weather-city-input"
                  type="text"
                  value={weatherCity}
                  onChange={(e) => setWeatherCity(e.target.value)}
                  placeholder={t.services.weatherPlaceholder}
                  className="flex-1 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-orange-600 focus:outline-none md:w-64 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
                <button
                  type="submit"
                  disabled={weatherLoading}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950 whitespace-nowrap shrink-0"
                >
                  {weatherLoading && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>{t.services.weatherButton}</span>
                </button>
              </form>
            </div>

            {weatherError && (
              <div
                role="alert"
                className="mt-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/50 dark:text-red-200"
              >
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{weatherError}</span>
              </div>
            )}

            {weatherData && (
              <div className="mt-5 border-t border-slate-200 pt-5 dark:border-slate-800">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <h4 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                      {weatherData.locationName} · {weatherData.region}
                    </h4>
                    <p className="text-sm font-medium text-teal-800 dark:text-teal-300">
                      {weatherData.conditionLabel} — {weatherData.advisory}
                    </p>
                  </div>
                  {(weatherCachedAt || weatherData.verifiedAt) && (
                    <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                      {weatherCachedAt
                        ? `${t.services.cachedSnapshotNotice} ${formatCachedTime(weatherCachedAt)}`
                        : `Open-Meteo · ${formatCachedTime(weatherData.verifiedAt)}`}
                    </p>
                  )}
                </div>

                <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
                    <p className="text-xs text-slate-500 dark:text-slate-400">{t.services.weatherTemp}</p>
                    <p className="mt-1 font-mono text-2xl font-bold text-slate-900 dark:text-white">
                      {weatherData.temperatureC}°C
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
                    <p className="text-xs text-slate-500 dark:text-slate-400">{t.services.weatherHumidity}</p>
                    <p className="mt-1 font-mono text-2xl font-bold text-slate-900 dark:text-white">
                      {weatherData.humidityPercent}%
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
                    <p className="text-xs text-slate-500 dark:text-slate-400">{t.services.weatherWind}</p>
                    <p className="mt-1 flex items-center gap-1.5 font-mono text-2xl font-bold text-slate-900 dark:text-white">
                      <Wind className="h-4 w-4 text-slate-400" aria-hidden="true" />
                      <span>{weatherData.windKmh} km/h</span>
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
                    <p className="text-xs text-slate-500 dark:text-slate-400">{t.services.weatherRain}</p>
                    <p className="mt-1 flex items-center gap-1.5 font-mono text-2xl font-bold text-slate-900 dark:text-white">
                      <CloudRain className="h-4 w-4 text-slate-400" aria-hidden="true" />
                      <span>{weatherData.precipitationMm} mm</span>
                    </p>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {weatherData.forecastDays.map((day) => (
                    <div
                      key={day.date}
                      className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-800"
                    >
                      <span className="font-mono text-slate-600 dark:text-slate-300">{day.date}</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        {day.minC}° / {day.maxC}° · {day.rainMm}mm
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Healthcare Hospital Discovery + Emergency Directory */}
        {activeCategory === 'healthcare' && (
          <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Hospital Discovery */}
            <div className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 lg:col-span-7">
              <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                {t.services.hospitalTitle}
              </h3>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                {t.services.hospitalSubtitle}
              </p>

              <form onSubmit={handleHospitalLookup} className="mt-4 flex gap-2">
                <label htmlFor="hospital-location-input" className="sr-only">
                  {t.services.hospitalPlaceholder}
                </label>
                <input
                  id="hospital-location-input"
                  type="text"
                  value={hospitalLocation}
                  onChange={(e) => setHospitalLocation(e.target.value)}
                  placeholder={t.services.hospitalPlaceholder}
                  className="flex-1 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
                <button
                  type="submit"
                  disabled={hospitalLoading || !hospitalLocation.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950 whitespace-nowrap shrink-0"
                >
                  {hospitalLoading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Building2 className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>{t.services.hospitalButton}</span>
                </button>
              </form>

              {hospitalError && (
                <div
                  role="alert"
                  className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100"
                >
                  <span>{hospitalError}</span>
                  <button
                    type="button"
                    onClick={() => void runHospitalLookup()}
                    className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-amber-500 dark:text-slate-950"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>{t.assistant.retryButton}</span>
                  </button>
                </div>
              )}

              {hospitalData && (
                <div className="mt-5 space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                  {(hospitalCachedAt || hospitalData.verifiedAt) && (
                    <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {hospitalCachedAt
                        ? `${t.services.cachedSnapshotNotice} ${formatCachedTime(hospitalCachedAt)}`
                        : `${t.services.verifiedDateLabel} ${formatCachedTime(hospitalData.verifiedAt)}`}
                    </p>
                  )}
                  <p className="text-sm text-slate-700 dark:text-slate-200">{hospitalData.summary}</p>
                  <div className="space-y-2.5">
                    {hospitalData.facilities.map((fac, idx) => (
                      <div
                        key={`${fac.name}-${idx}`}
                        className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950"
                      >
                        <p className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                          {fac.name}
                        </p>
                        <p className="text-xs font-medium text-teal-800 dark:text-teal-300">
                          {fac.type}
                        </p>
                        <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                          {fac.notes}
                        </p>
                      </div>
                    ))}
                  </div>
                  {hospitalData.sources.length > 0 && (
                    <div className="flex flex-wrap gap-3 pt-2">
                      {hospitalData.sources
                        .filter((s) => isSafeHttpUrl(s.url))
                        .map((s) => (
                          <a
                            key={s.url}
                            href={s.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-medium text-teal-800 underline dark:text-teal-300"
                          >
                            <span>{s.title}</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Verified Emergency Helplines */}
            <div className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
              <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                {t.services.emergencyTitle}
              </h3>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                {t.services.emergencySubtitle}
              </p>

              <div className="mt-4 divide-y divide-slate-200 dark:divide-slate-800">
                {EMERGENCY_HELPLINES.map((help) => (
                  <div
                    key={help.number}
                    className="flex items-center justify-between gap-3 py-3"
                  >
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        {pickLangText(help.name, language)}
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-400">
                        {pickLangText(help.purpose, language)}
                      </p>
                    </div>
                    <a
                      href={`tel:${help.number}`}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 font-mono text-sm font-bold text-slate-900 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-amber-400 whitespace-nowrap shrink-0"
                    >
                      <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{help.number}</span>
                    </a>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
