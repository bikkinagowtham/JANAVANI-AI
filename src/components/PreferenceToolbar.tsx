import React from 'react';
import { Accessibility, BookOpen, Globe, Info, Moon, Sun, Volume2, WifiOff, X } from 'lucide-react';
import { getLanguageMeta, SUPPORTED_LANGUAGES } from '../data/languages';
import type { UIStrings } from '../data/translations';
import type { Language, Theme, UserPreferences } from '../types';

interface PreferenceToolbarProps {
  t: UIStrings;
  prefs: UserPreferences;
  onUpdatePrefs: (patch: Partial<UserPreferences>) => void;
  voiceNoticeLang?: Language | null;
  onDismissVoiceNotice?: () => void;
}

const QUICK_LANGUAGES: Array<{ code: Language; native: string }> = [
  { code: 'en', native: 'English' },
  { code: 'hi', native: 'हिन्दी' },
  { code: 'te', native: 'తెలుగు' },
];

export const PreferenceToolbar: React.FC<PreferenceToolbarProps> = ({
  t,
  prefs,
  onUpdatePrefs,
  voiceNoticeLang,
  onDismissVoiceNotice,
}) => {
  const toggleTheme = () => {
    const nextTheme: Theme = prefs.theme === 'light' ? 'dark' : 'light';
    onUpdatePrefs({ theme: nextTheme });
  };

  return (
    <section
      aria-label="Citizen language and accessibility preferences"
      className="border-b border-slate-200 bg-slate-100/75 dark:border-slate-800 dark:bg-slate-900/75"
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
        {/* Language Quick Buttons + Full 13-Language Dropdown */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap">
            <Globe className="h-3.5 w-3.5 text-orange-700 dark:text-amber-400" aria-hidden="true" />
            <span>{t.prefs.languageLabel}</span>
          </span>

          <div
            role="group"
            aria-label={t.prefs.languageLabel}
            className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-950"
          >
            {QUICK_LANGUAGES.map((lang) => {
              const active = prefs.language === lang.code;
              return (
                <button
                  key={lang.code}
                  type="button"
                  onClick={() => onUpdatePrefs({ language: lang.code })}
                  aria-pressed={active}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-orange-600 ${
                    active
                      ? 'bg-slate-900 text-white dark:bg-amber-500 dark:text-slate-950'
                      : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  {lang.native}
                </button>
              );
            })}
          </div>

          <label htmlFor="global-language-select" className="sr-only">
            {t.prefs.languageLabel}
          </label>
          <select
            id="global-language-select"
            value={prefs.language}
            onChange={(e) => onUpdatePrefs({ language: e.target.value as Language })}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          >
            {SUPPORTED_LANGUAGES.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.nativeName} · {lang.englishName}
              </option>
            ))}
          </select>
        </div>

        {/* Mode & Theme Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onUpdatePrefs({ simpleMode: !prefs.simpleMode })}
            aria-pressed={prefs.simpleMode}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-orange-600 ${
              prefs.simpleMode
                ? 'border-teal-700/30 bg-teal-50 text-teal-900 dark:border-teal-500/40 dark:bg-teal-950/60 dark:text-teal-200'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t.prefs.simpleMode}</span>
          </button>

          <button
            type="button"
            onClick={() =>
              onUpdatePrefs({
                accessibilityMode: !prefs.accessibilityMode,
                autoSpeak: !prefs.accessibilityMode ? true : prefs.autoSpeak,
              })
            }
            aria-pressed={prefs.accessibilityMode}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-orange-600 ${
              prefs.accessibilityMode
                ? 'border-orange-700/40 bg-orange-50 text-orange-900 dark:border-amber-400/50 dark:bg-amber-950/60 dark:text-amber-200'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <Accessibility className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t.prefs.accessibilityMode}</span>
          </button>

          <button
            type="button"
            onClick={() => onUpdatePrefs({ autoSpeak: !prefs.autoSpeak })}
            aria-pressed={prefs.autoSpeak}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-orange-600 ${
              prefs.autoSpeak
                ? 'border-slate-900/20 bg-white text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white'
                : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-400'
            }`}
          >
            <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t.prefs.autoSpeak}</span>
          </button>

          <button
            type="button"
            onClick={() => onUpdatePrefs({ lowInternetMode: !prefs.lowInternetMode })}
            aria-pressed={prefs.lowInternetMode}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-orange-600 ${
              prefs.lowInternetMode
                ? 'border-amber-700/40 bg-amber-50 text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/60 dark:text-amber-200'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t.prefs.lowInternetMode}</span>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={prefs.theme === 'light' ? t.prefs.themeDark : t.prefs.themeLight}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-orange-600"
          >
            {prefs.theme === 'light' ? (
              <>
                <Moon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t.prefs.themeDark}</span>
              </>
            ) : (
              <>
                <Sun className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                <span>{t.prefs.themeLight}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {voiceNoticeLang && (
        <div
          role="status"
          className="border-t border-amber-200 bg-amber-50/90 px-4 py-2 text-xs text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100"
        >
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 sm:px-2">
            <span className="flex items-center gap-2">
              <Info className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-300" />
              <span>
                {getLanguageMeta(voiceNoticeLang).nativeName}: {t.prefs.voiceUnavailableNotice}
              </span>
            </span>
            {onDismissVoiceNotice && (
              <button
                type="button"
                onClick={onDismissVoiceNotice}
                aria-label="Dismiss notice"
                className="rounded p-0.5 hover:bg-amber-200/60 dark:hover:bg-amber-900"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
