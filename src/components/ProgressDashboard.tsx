import React from 'react';
import {
  Activity,
  ArrowRight,
  Award,
  Bell,
  Bookmark,
  CalendarClock,
  Check,
  Compass,
  ExternalLink,
  LayoutDashboard,
  Trash2,
} from 'lucide-react';
import { DIGITAL_SKILL_MODULES, pickLangText } from '../data/digitalSkillsCurriculum';
import { getLanguageMeta } from '../data/languages';
import type { UIStrings } from '../data/translations';
import type {
  ChatMessage,
  CoachProgressRecord,
  Language,
  LifeJourneyPlan,
  ModuleChatMessage,
  PublicAlertItem,
  ReminderItem,
  WorkspaceSectionId,
} from '../types';
import { formatCachedTime } from '../utils/offlineCache';
import { isSafeHttpUrl } from '../utils/session';

interface ProgressDashboardProps {
  t: UIStrings;
  language: Language;
  messages: ChatMessage[];
  moduleChats: Record<'village' | 'vision' | 'journeys' | 'coach' | 'alerts', ModuleChatMessage[]>;
  savedJourneys: LifeJourneyPlan[];
  coachProgress: CoachProgressRecord;
  savedAlerts: PublicAlertItem[];
  reminders: ReminderItem[];
  onNavigate: (section: WorkspaceSectionId) => void;
  onDeleteJourney: (id: string) => Promise<void>;
  onRemoveAlert: (id: string) => Promise<void>;
  onToggleReminder: (item: ReminderItem) => Promise<void>;
}

export const ProgressDashboard: React.FC<ProgressDashboardProps> = ({
  t,
  language,
  messages,
  moduleChats,
  savedJourneys,
  coachProgress,
  savedAlerts,
  reminders,
  onNavigate,
  onDeleteJourney,
  onRemoveAlert,
  onToggleReminder,
}) => {
  const d = t.modules.dashboard;
  const isRtl = Boolean(getLanguageMeta(language).rtl);

  const completedCount = coachProgress.completedModuleIds.length;
  const totalLessons = DIGITAL_SKILL_MODULES.length;
  const quizEntries = Object.entries(coachProgress.quizScores);
  const pendingReminders = reminders.filter((r) => !r.completed).length;

  // Derive genuine activity items strictly from real session records
  const activityFeed: Array<{ id: string; label: string; section: WorkspaceSectionId; time: string }> = [
    ...savedJourneys.map((j) => ({
      id: `act_j_${j.id}`,
      label: `${t.nav.journeys}: ${j.title}`,
      section: 'journeys' as WorkspaceSectionId,
      time: j.updatedAt || j.verifiedAt,
    })),
    ...savedAlerts.map((a) => ({
      id: `act_a_${a.id}`,
      label: `${t.nav.alerts}: ${a.title}`,
      section: 'alerts' as WorkspaceSectionId,
      time: a.publishedDate,
    })),
    ...reminders.map((r) => ({
      id: `act_r_${r.id}`,
      label: `${t.nav.reminders}: ${r.title} (${r.dueDate})`,
      section: 'reminders' as WorkspaceSectionId,
      time: r.updatedAt || r.createdAt,
    })),
    ...messages.slice(-3).map((m) => ({
      id: `act_m_${m.id}`,
      label: `${t.nav.assistant}: ${m.content.slice(0, 72)}${m.content.length > 72 ? '...' : ''}`,
      section: 'assistant' as WorkspaceSectionId,
      time: m.createdAt,
    })),
    ...Object.entries(moduleChats).flatMap(([modId, list]) =>
      list.slice(-2).map((m) => ({
        id: `act_mc_${modId}_${m.id}`,
        label: `${t.nav[modId as WorkspaceSectionId] || modId}: ${m.content.slice(0, 72)}${
          m.content.length > 72 ? '...' : ''
        }`,
        section: modId as WorkspaceSectionId,
        time: m.createdAt,
      }))
    ),
  ]
    .filter((entry) => Boolean(entry.time))
    .sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime())
    .slice(0, 8);

  return (
    <section
      id="dashboard"
      dir={isRtl ? 'rtl' : 'ltr'}
      className="border-t border-slate-200 bg-white py-14 dark:border-slate-800 dark:bg-slate-900/40"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="mb-8">
          <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-orange-700 dark:text-amber-400">
            <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
            <span>{t.nav.dashboard}</span>
          </div>
          <h2 className="mt-2 font-display text-2xl font-bold text-slate-950 sm:text-3xl dark:text-white">
            {d.title}
          </h2>
          <p className="mt-1.5 max-w-2xl text-sm text-slate-600 dark:text-slate-300">
            {d.subtitle}
          </p>
        </div>

        {/* Summary Counters */}
        <div className="mb-8 grid grid-cols-2 gap-4 lg:grid-cols-4">
          <button
            type="button"
            onClick={() => onNavigate('journeys')}
            className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 text-left transition-colors hover:border-orange-500 dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-300">
              <span>{d.savedJourneysTitle}</span>
              <Compass className="h-4 w-4 text-orange-700 dark:text-amber-400" aria-hidden="true" />
            </div>
            <p className="mt-2 font-display text-2xl font-extrabold text-slate-950 dark:text-white">
              {savedJourneys.length}
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('coach')}
            className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 text-left transition-colors hover:border-teal-600 dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-300">
              <span>{d.lessonsTitle}</span>
              <Award className="h-4 w-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />
            </div>
            <p className="mt-2 font-display text-2xl font-extrabold text-slate-950 dark:text-white">
              {completedCount}/{totalLessons}
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('alerts')}
            className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 text-left transition-colors hover:border-orange-500 dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-300">
              <span>{d.savedAlertsTitle}</span>
              <Bookmark className="h-4 w-4 text-orange-700 dark:text-amber-400" aria-hidden="true" />
            </div>
            <p className="mt-2 font-display text-2xl font-extrabold text-slate-950 dark:text-white">
              {savedAlerts.length}
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('reminders')}
            className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 text-left transition-colors hover:border-teal-600 dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-300">
              <span>{d.remindersTitle}</span>
              <CalendarClock className="h-4 w-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />
            </div>
            <p className="mt-2 font-display text-2xl font-extrabold text-slate-950 dark:text-white">
              {pendingReminders}
            </p>
          </button>
        </div>

        {/* Detailed Dashboard Panels */}
        <div className="grid gap-6 lg:grid-cols-2">
          {/* Saved Life Journeys */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-950 dark:text-white">
                {d.savedJourneysTitle}
              </h3>
              <button
                type="button"
                onClick={() => onNavigate('journeys')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-orange-700 hover:underline dark:text-amber-400"
              >
                <span>{d.openModule}</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
            {savedJourneys.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">{d.emptySection}</p>
            ) : (
              <ul className="space-y-2.5">
                {savedJourneys.map((journey) => {
                  const totalSteps = journey.steps.length || 1;
                  const doneSteps = journey.completedStepIds.length;
                  const pct = Math.round((doneSteps / totalSteps) * 100);
                  return (
                    <li
                      key={journey.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                          {journey.title}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                          {journey.stateName} · {doneSteps}/{totalSteps} ({pct}%)
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onNavigate('journeys')}
                          className="rounded-lg bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white dark:bg-amber-500 dark:text-slate-950"
                        >
                          {t.modules.journeys.resumeButton}
                        </button>
                        <button
                          type="button"
                          onClick={() => void onDeleteJourney(journey.id)}
                          aria-label="Delete saved journey"
                          className="rounded-lg p-1.5 text-slate-400 hover:text-red-700 dark:hover:text-red-300"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Digital Lessons & Quiz Scores */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-950 dark:text-white">
                {d.lessonsTitle}
              </h3>
              <button
                type="button"
                onClick={() => onNavigate('coach')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-orange-700 hover:underline dark:text-amber-400"
              >
                <span>{d.openModule}</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
            {completedCount === 0 && quizEntries.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">{d.emptySection}</p>
            ) : (
              <ul className="space-y-2">
                {DIGITAL_SKILL_MODULES.filter(
                  (mod) =>
                    coachProgress.completedModuleIds.includes(mod.id) ||
                    Boolean(coachProgress.quizScores[mod.id])
                ).map((mod) => {
                  const done = coachProgress.completedModuleIds.includes(mod.id);
                  const quiz = coachProgress.quizScores[mod.id];
                  return (
                    <li
                      key={mod.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 dark:border-slate-800 dark:bg-slate-950"
                    >
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        {pickLangText(mod.title, language)}
                      </span>
                      <div className="flex items-center gap-2 text-xs">
                        {quiz && (
                          <span className="font-mono text-slate-600 dark:text-slate-300">
                            {quiz.score}/{quiz.total}
                          </span>
                        )}
                        {done && (
                          <span className="inline-flex items-center gap-1 font-semibold text-teal-800 dark:text-teal-300">
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          </span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Saved Public Alerts */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-950 dark:text-white">
                {d.savedAlertsTitle}
              </h3>
              <button
                type="button"
                onClick={() => onNavigate('alerts')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-orange-700 hover:underline dark:text-amber-400"
              >
                <span>{d.openModule}</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
            {savedAlerts.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">{d.emptySection}</p>
            ) : (
              <ul className="space-y-2">
                {savedAlerts.map((alert) => (
                  <li
                    key={alert.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 dark:border-slate-800 dark:bg-slate-950"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                        {alert.title}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {alert.sourceName} · {alert.publishedDate}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {isSafeHttpUrl(alert.officialUrl) && (
                        <a
                          href={alert.officialUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={t.modules.alerts.openOfficial}
                          className="rounded-lg p-1.5 text-teal-800 hover:bg-teal-50 dark:text-teal-300 dark:hover:bg-teal-950/40"
                        >
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => void onRemoveAlert(alert.id)}
                        aria-label="Remove saved alert"
                        className="rounded-lg p-1.5 text-slate-400 hover:text-red-700 dark:hover:text-red-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Upcoming & Completed Reminders */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-950 dark:text-white">
                {d.remindersTitle}
              </h3>
              <button
                type="button"
                onClick={() => onNavigate('reminders')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-orange-700 hover:underline dark:text-amber-400"
              >
                <span>{d.openModule}</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
            {reminders.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">{d.emptySection}</p>
            ) : (
              <ul className="space-y-2">
                {reminders.slice(0, 6).map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 dark:border-slate-800 dark:bg-slate-950"
                  >
                    <button
                      type="button"
                      onClick={() => void onToggleReminder(item)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      <Bell
                        className={`h-3.5 w-3.5 shrink-0 ${
                          item.completed
                            ? 'text-slate-400'
                            : 'text-orange-700 dark:text-amber-400'
                        }`}
                        aria-hidden="true"
                      />
                      <span
                        className={`truncate text-xs font-semibold ${
                          item.completed
                            ? 'line-through text-slate-400'
                            : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        {item.title}
                      </span>
                    </button>
                    <span className="shrink-0 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {item.dueDate}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* Genuine Session Activity Feed */}
        <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-3 flex items-center gap-2">
            <Activity className="h-4 w-4 text-orange-700 dark:text-amber-400" aria-hidden="true" />
            <h3 className="font-display text-base font-bold text-slate-950 dark:text-white">
              {d.recentActivityTitle}
            </h3>
          </div>
          {activityFeed.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">{d.emptySection}</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {activityFeed.map((act) => (
                <li key={act.id} className="flex items-center justify-between gap-3 py-2 text-xs">
                  <button
                    type="button"
                    onClick={() => onNavigate(act.section)}
                    className="truncate text-left font-medium text-slate-700 hover:text-orange-700 dark:text-slate-200 dark:hover:text-amber-400"
                  >
                    {act.label}
                  </button>
                  <span className="shrink-0 font-mono text-[11px] text-slate-400">
                    {formatCachedTime(act.time)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
};
