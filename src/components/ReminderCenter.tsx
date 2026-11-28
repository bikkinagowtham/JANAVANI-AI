import React, { useState } from 'react';
import {
  AlertCircle,
  Bell,
  CalendarClock,
  Check,
  CheckCircle2,
  Edit3,
  Globe,
  Loader2,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { getLanguageMeta, SUPPORTED_LANGUAGES } from '../data/languages';
import type { UIStrings } from '../data/translations';
import type { Language, ReminderItem } from '../types';
import { fetchWithNetworkRetry, writeCachedSnapshot } from '../utils/offlineCache';

interface ReminderCenterProps {
  t: UIStrings;
  sessionId: string;
  language: Language;
  onChangeLanguage: (lang: Language) => void;
  reminders: ReminderItem[];
  onRemindersChange: React.Dispatch<React.SetStateAction<ReminderItem[]>>;
}

type BrowserNotificationState = 'granted' | 'denied' | 'default' | 'unsupported';

function readNotificationState(): BrowserNotificationState {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return window.Notification.permission;
}

export const ReminderCenter: React.FC<ReminderCenterProps> = ({
  t,
  sessionId,
  language,
  onChangeLanguage,
  reminders,
  onRemindersChange,
}) => {
  const [title, setTitle] = useState('');
  const [dueDate, setDueDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [category, setCategory] = useState<'deadline' | 'task' | 'checklist'>('deadline');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDueDate, setEditDueDate] = useState('');
  const [editCategory, setEditCategory] = useState<'deadline' | 'task' | 'checklist'>('task');
  const [editNotes, setEditNotes] = useState('');

  const [notifState, setNotifState] = useState<BrowserNotificationState>(readNotificationState);

  const r = t.modules.reminders;
  const isRtl = Boolean(getLanguageMeta(language).rtl);

  const syncReminders = (next: ReminderItem[]) => {
    onRemindersChange(next);
    writeCachedSnapshot(`reminders_${sessionId}`, next);
  };

  const handleRequestNotifications = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setNotifState('unsupported');
      return;
    }
    try {
      const result = await window.Notification.requestPermission();
      setNotifState(result);
    } catch {
      setNotifState(readNotificationState());
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !dueDate.trim() || submitting) return;

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetchWithNetworkRetry('/api/reminders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          title: title.trim(),
          dueDate: dueDate.trim(),
          category,
          notes: notes.trim(),
        }),
      });
      const data = (await res.json()) as { reminders?: ReminderItem[]; error?: string };
      if (!res.ok || !Array.isArray(data.reminders)) {
        throw new Error(data.error || t.assistant.friendlyFailure);
      }
      syncReminders(data.reminders);
      setTitle('');
      setNotes('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t.assistant.friendlyFailure);
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleComplete = async (item: ReminderItem) => {
    if (busyId) return;
    setBusyId(item.id);
    setErrorMsg(null);
    try {
      const res = await fetchWithNetworkRetry(`/api/reminders/${encodeURIComponent(item.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          completed: !item.completed,
        }),
      });
      const data = (await res.json()) as { reminders?: ReminderItem[]; error?: string };
      if (!res.ok || !Array.isArray(data.reminders)) {
        throw new Error(data.error || t.assistant.friendlyFailure);
      }
      syncReminders(data.reminders);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t.assistant.friendlyFailure);
    } finally {
      setBusyId(null);
    }
  };

  const startEdit = (item: ReminderItem) => {
    setEditingId(item.id);
    setEditTitle(item.title);
    setEditDueDate(item.dueDate);
    setEditCategory(item.category);
    setEditNotes(item.notes);
  };

  const handleSaveEdit = async (id: string) => {
    if (!editTitle.trim() || !editDueDate.trim() || busyId) return;
    setBusyId(id);
    setErrorMsg(null);
    try {
      const res = await fetchWithNetworkRetry(`/api/reminders/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          title: editTitle.trim(),
          dueDate: editDueDate.trim(),
          category: editCategory,
          notes: editNotes.trim(),
        }),
      });
      const data = (await res.json()) as { reminders?: ReminderItem[]; error?: string };
      if (!res.ok || !Array.isArray(data.reminders)) {
        throw new Error(data.error || t.assistant.friendlyFailure);
      }
      syncReminders(data.reminders);
      setEditingId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t.assistant.friendlyFailure);
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    if (busyId) return;
    setBusyId(id);
    setErrorMsg(null);
    try {
      const res = await fetchWithNetworkRetry(
        `/api/reminders/${encodeURIComponent(id)}?sessionId=${encodeURIComponent(sessionId)}`,
        { method: 'DELETE' }
      );
      const data = (await res.json()) as { reminders?: ReminderItem[]; error?: string };
      if (!res.ok || !Array.isArray(data.reminders)) {
        throw new Error(data.error || t.assistant.friendlyFailure);
      }
      syncReminders(data.reminders);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t.assistant.friendlyFailure);
    } finally {
      setBusyId(null);
    }
  };

  const notifStatusText =
    notifState === 'granted'
      ? r.statusGranted
      : notifState === 'denied'
        ? r.statusDenied
        : notifState === 'unsupported'
          ? r.statusUnsupported
          : r.statusDefault;

  return (
    <section
      id="reminders"
      dir={isRtl ? 'rtl' : 'ltr'}
      className="border-t border-slate-200 bg-slate-50/70 py-14 dark:border-slate-800 dark:bg-slate-950"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-orange-700 dark:text-amber-400">
              <CalendarClock className="h-4 w-4" aria-hidden="true" />
              <span>{t.nav.reminders}</span>
            </div>
            <h2 className="mt-2 font-display text-2xl font-bold text-slate-950 sm:text-3xl dark:text-white">
              {r.title}
            </h2>
            <p className="mt-1.5 max-w-2xl text-sm text-slate-600 dark:text-slate-300">
              {r.subtitle}
            </p>
          </div>

          <div className="inline-flex items-center gap-1.5 self-start rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-900">
            <Globe className="h-3.5 w-3.5 text-orange-700 dark:text-amber-400" aria-hidden="true" />
            <label htmlFor="reminders-lang-select" className="sr-only">
              {t.prefs.languageLabel}
            </label>
            <select
              id="reminders-lang-select"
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

        {/* Honest Browser Notification Status Card */}
        <div className="mb-6 flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-start gap-3">
            <Bell className="mt-0.5 h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400" aria-hidden="true" />
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                {r.permissionTitle}
              </p>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">{notifStatusText}</p>
            </div>
          </div>

          {notifState === 'default' && (
            <button
              type="button"
              onClick={() => void handleRequestNotifications()}
              className="shrink-0 rounded-lg border border-teal-700/30 bg-teal-50 px-3.5 py-2 text-xs font-semibold text-teal-900 transition-colors hover:bg-teal-100 dark:border-teal-500/40 dark:bg-teal-950/50 dark:text-teal-200"
            >
              {r.enableBrowserAlerts}
            </button>
          )}
        </div>

        <div className="grid gap-6 lg:grid-cols-12">
          {/* Add Reminder Form */}
          <form
            onSubmit={(e) => void handleCreate(e)}
            className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-5 dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="reminder-title"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  {r.titleLabel}
                </label>
                <input
                  id="reminder-title"
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={r.titlePlaceholder}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="reminder-date"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    {r.dueDateLabel}
                  </label>
                  <input
                    id="reminder-date"
                    type="date"
                    required
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>

                <div>
                  <label
                    htmlFor="reminder-category"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    {r.categoryLabel}
                  </label>
                  <select
                    id="reminder-category"
                    value={category}
                    onChange={(e) =>
                      setCategory(e.target.value as 'deadline' | 'task' | 'checklist')
                    }
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  >
                    <option value="deadline">{r.categoryLabels.deadline}</option>
                    <option value="task">{r.categoryLabels.task}</option>
                    <option value="checklist">{r.categoryLabels.checklist}</option>
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="reminder-notes"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  {r.notesLabel}
                </label>
                <textarea
                  id="reminder-notes"
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={r.notesPlaceholder}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
                >
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || !title.trim() || !dueDate.trim()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-orange-700 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-orange-800 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Plus className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{r.addButton}</span>
              </button>
            </div>
          </form>

          {/* Saved Reminders List */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
            {reminders.length === 0 ? (
              <div className="flex min-h-[240px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 p-6 text-center dark:border-slate-700">
                <CalendarClock className="h-8 w-8 text-slate-400" aria-hidden="true" />
                <p className="mt-3 max-w-md text-sm text-slate-600 dark:text-slate-300">
                  {r.emptyState}
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                {reminders.map((item) => {
                  const isEditing = editingId === item.id;
                  const isBusy = busyId === item.id;
                  return (
                    <li key={item.id} className="py-3.5 first:pt-0 last:pb-0">
                      {isEditing ? (
                        <div className="space-y-3 rounded-xl bg-slate-50 p-3 dark:bg-slate-950">
                          <input
                            type="text"
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                          />
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <input
                              type="date"
                              value={editDueDate}
                              onChange={(e) => setEditDueDate(e.target.value)}
                              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                            />
                            <select
                              value={editCategory}
                              onChange={(e) =>
                                setEditCategory(e.target.value as 'deadline' | 'task' | 'checklist')
                              }
                              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                            >
                              <option value="deadline">{r.categoryLabels.deadline}</option>
                              <option value="task">{r.categoryLabels.task}</option>
                              <option value="checklist">{r.categoryLabels.checklist}</option>
                            </select>
                          </div>
                          <textarea
                            rows={2}
                            value={editNotes}
                            onChange={(e) => setEditNotes(e.target.value)}
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                          />
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleSaveEdit(item.id)}
                              className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                            >
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Save</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                            >
                              <X className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{t.assistant.cancelButton}</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleToggleComplete(item)}
                              aria-label={item.completed ? 'Mark incomplete' : 'Mark complete'}
                              className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                                item.completed
                                  ? 'border-teal-700 bg-teal-700 text-white dark:border-teal-500 dark:bg-teal-500 dark:text-slate-950'
                                  : 'border-slate-300 bg-white hover:border-orange-600 dark:border-slate-600 dark:bg-slate-950'
                              }`}
                            >
                              {item.completed && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                            </button>

                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <p
                                  className={`text-sm font-semibold ${
                                    item.completed
                                      ? 'line-through text-slate-400 dark:text-slate-500'
                                      : 'text-slate-900 dark:text-white'
                                  }`}
                                >
                                  {item.title}
                                </p>
                                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                  {r.categoryLabels[item.category]}
                                </span>
                                {item.completed && (
                                  <CheckCircle2
                                    className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400"
                                    aria-hidden="true"
                                  />
                                )}
                              </div>

                              <p className="mt-1 font-mono text-xs text-slate-500 dark:text-slate-400">
                                {r.dueDateLabel}: {item.dueDate}
                              </p>

                              {item.notes && (
                                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                                  {item.notes}
                                </p>
                              )}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => startEdit(item)}
                              aria-label="Edit reminder"
                              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                            >
                              <Edit3 className="h-4 w-4" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleDelete(item.id)}
                              aria-label="Delete reminder"
                              className="rounded-lg p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700 dark:text-slate-400 dark:hover:bg-red-950/40 dark:hover:text-red-300"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
