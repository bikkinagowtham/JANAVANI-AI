import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { UIStrings } from '../data/translations';
import type { WorkspaceSectionId } from '../types';

interface FooterProps {
  t: UIStrings;
  onNavigate: (section: WorkspaceSectionId) => void;
  onDeleteSessionData: () => Promise<void>;
}

export const Footer: React.FC<FooterProps> = ({ t, onNavigate, onDeleteSessionData }) => {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deletedDone, setDeletedDone] = useState(false);

  const handleConfirmDelete = async () => {
    setDeleting(true);
    try {
      await onDeleteSessionData();
      setConfirmOpen(false);
      setDeletedDone(true);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <footer className="border-t border-slate-200 bg-slate-100 py-10 dark:border-slate-800 dark:bg-slate-950">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="flex flex-col justify-between gap-6 md:flex-row md:items-start">
          <div className="max-w-lg">
            <p className="font-display text-lg font-extrabold tracking-tight text-slate-900 dark:text-white">
              {t.brandName}
            </p>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{t.footer.mission}</p>
            <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              {t.footer.disclaimer}
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              {t.footer.privacySummary}
            </p>
          </div>

          <div className="flex flex-col items-start gap-4 md:items-end">
            <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm font-medium text-slate-700 md:justify-end dark:text-slate-300">
              <button
                type="button"
                onClick={() => onNavigate('assistant')}
                className="hover:text-orange-700 dark:hover:text-amber-400"
              >
                {t.nav.assistant}
              </button>
              <button
                type="button"
                onClick={() => onNavigate('village')}
                className="hover:text-orange-700 dark:hover:text-amber-400"
              >
                {t.nav.village}
              </button>
              <button
                type="button"
                onClick={() => onNavigate('vision')}
                className="hover:text-orange-700 dark:hover:text-amber-400"
              >
                {t.nav.vision}
              </button>
              <button
                type="button"
                onClick={() => onNavigate('journeys')}
                className="hover:text-orange-700 dark:hover:text-amber-400"
              >
                {t.nav.journeys}
              </button>
              <button
                type="button"
                onClick={() => onNavigate('coach')}
                className="hover:text-orange-700 dark:hover:text-amber-400"
              >
                {t.nav.coach}
              </button>
              <button
                type="button"
                onClick={() => onNavigate('alerts')}
                className="hover:text-orange-700 dark:hover:text-amber-400"
              >
                {t.nav.alerts}
              </button>
              <button
                type="button"
                onClick={() => onNavigate('services')}
                className="hover:text-orange-700 dark:hover:text-amber-400"
              >
                {t.nav.services}
              </button>
              <button
                type="button"
                onClick={() => onNavigate('documents')}
                className="hover:text-orange-700 dark:hover:text-amber-400"
              >
                {t.nav.documents}
              </button>
              <button
                type="button"
                onClick={() => onNavigate('eligibility')}
                className="hover:text-orange-700 dark:hover:text-amber-400"
              >
                {t.nav.eligibility}
              </button>
              <button
                type="button"
                onClick={() => onNavigate('forms')}
                className="hover:text-orange-700 dark:hover:text-amber-400"
              >
                {t.nav.forms}
              </button>
              <button
                type="button"
                onClick={() => onNavigate('reminders')}
                className="hover:text-orange-700 dark:hover:text-amber-400"
              >
                {t.nav.reminders}
              </button>
              <button
                type="button"
                onClick={() => onNavigate('grievance')}
                className="hover:text-orange-700 dark:hover:text-amber-400"
              >
                {t.nav.grievance}
              </button>
              <button
                type="button"
                onClick={() => onNavigate('scam')}
                className="hover:text-orange-700 dark:hover:text-amber-400"
              >
                {t.nav.scam}
              </button>
              <button
                type="button"
                onClick={() => onNavigate('dashboard')}
                className="hover:text-orange-700 dark:hover:text-amber-400"
              >
                {t.nav.dashboard}
              </button>
            </div>

            {!confirmOpen ? (
              <button
                type="button"
                onClick={() => {
                  setDeletedDone(false);
                  setConfirmOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-red-300 hover:text-red-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-red-700 dark:hover:text-red-300"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t.footer.deleteMyData}</span>
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900 dark:border-red-900/70 dark:bg-red-950/40 dark:text-red-200">
                <span>{t.footer.deleteConfirm}</span>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => void handleConfirmDelete()}
                  className="rounded-md bg-red-700 px-2.5 py-1 font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                >
                  {t.footer.deleteMyData}
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setConfirmOpen(false)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  {t.assistant.cancelButton}
                </button>
              </div>
            )}

            {deletedDone && (
              <p role="status" className="text-xs font-medium text-teal-800 dark:text-teal-300">
                {t.footer.dataDeleted}
              </p>
            )}
          </div>
        </div>

        <div className="mt-8 border-t border-slate-200 pt-5 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
          {t.footer.rights}
        </div>
      </div>
    </footer>
  );
};
