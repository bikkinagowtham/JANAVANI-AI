import React, { useState } from 'react';
import { Globe, MessageSquarePlus, Trash2 } from 'lucide-react';
import { SUPPORTED_LANGUAGES } from '../data/languages';
import type { UIStrings } from '../data/translations';
import type { Language } from '../types';

interface ModuleChatControlsProps {
  t: UIStrings;
  language: Language;
  onChangeLanguage: (lang: Language) => void;
  hasMessages: boolean;
  onNewChat: () => void | Promise<void>;
  onClearChat: () => void | Promise<void>;
  disabled?: boolean;
  selectId?: string;
}

export const ModuleChatControls: React.FC<ModuleChatControlsProps> = ({
  t,
  language,
  onChangeLanguage,
  hasMessages,
  onNewChat,
  onClearChat,
  disabled = false,
  selectId,
}) => {
  const [confirmingClear, setConfirmingClear] = useState(false);

  const handleConfirmClear = async () => {
    setConfirmingClear(false);
    await onClearChat();
  };

  return (
    <div className="flex flex-col items-stretch gap-2 sm:items-end">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-900">
          <Globe className="h-3.5 w-3.5 text-orange-700 dark:text-amber-400" aria-hidden="true" />
          <label htmlFor={selectId} className="sr-only">
            {t.chatControls.languageLabel}
          </label>
          <select
            id={selectId}
            value={language}
            onChange={(e) => onChangeLanguage(e.target.value as Language)}
            aria-label={t.chatControls.languageLabel}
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

        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            setConfirmingClear(false);
            void onNewChat();
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
        >
          <MessageSquarePlus className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" aria-hidden="true" />
          <span>{t.chatControls.newChat}</span>
        </button>

        {hasMessages && !confirmingClear && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => setConfirmingClear(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-red-300 hover:bg-red-50 hover:text-red-800 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-red-800 dark:hover:bg-red-950/50 dark:hover:text-red-200 whitespace-nowrap shrink-0"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t.chatControls.clearChat}</span>
          </button>
        )}
      </div>

      {confirmingClear && (
        <div
          role="alertdialog"
          aria-label={t.chatControls.confirmClearTitle}
          className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-100"
        >
          <span className="font-medium">{t.chatControls.confirmClearTitle}</span>
          <button
            type="button"
            onClick={() => void handleConfirmClear()}
            className="rounded-md bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-700"
          >
            {t.chatControls.confirmClearYes}
          </button>
          <button
            type="button"
            onClick={() => setConfirmingClear(false)}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            {t.chatControls.confirmClearCancel}
          </button>
        </div>
      )}
    </div>
  );
};
