import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { VALID_LANGUAGE_CODES } from '../data/languages.ts';
import type {
  ActionPlan,
  ChatMessage,
  CoachProgressRecord,
  DigitalSkillModuleId,
  Language,
  LifeJourneyPlan,
  ModuleChatId,
  ModuleChatMessage,
  PublicAlertItem,
  ReminderItem,
  ServiceCategoryId,
  SourceLink,
  SourceTrustTier,
  Theme,
  UserPreferences,
} from '../types.ts';

const dataDir = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = process.env.JANAVANI_DB_PATH || path.join(dataDir, 'janavani.db');
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS user_preferences (
    session_id TEXT PRIMARY KEY,
    language TEXT NOT NULL DEFAULT 'en',
    theme TEXT NOT NULL DEFAULT 'light',
    simple_mode INTEGER NOT NULL DEFAULT 1,
    accessibility_mode INTEGER NOT NULL DEFAULT 0,
    auto_speak INTEGER NOT NULL DEFAULT 1,
    low_internet_mode INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    language TEXT NOT NULL,
    detected_language TEXT,
    category TEXT,
    sources_json TEXT,
    navigation_target TEXT,
    metadata_json TEXT,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_messages_session_created
    ON messages (session_id, created_at);

  CREATE TABLE IF NOT EXISTS saved_journeys (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    journey_type TEXT NOT NULL,
    plan_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_journeys_session_updated
    ON saved_journeys (session_id, updated_at);

  CREATE TABLE IF NOT EXISTS coach_progress (
    session_id TEXT PRIMARY KEY,
    completed_modules_json TEXT NOT NULL DEFAULT '[]',
    quiz_scores_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS saved_alerts (
    id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    alert_json TEXT NOT NULL,
    saved_at TEXT NOT NULL,
    PRIMARY KEY (session_id, id)
  );

  CREATE INDEX IF NOT EXISTS idx_alerts_session_saved
    ON saved_alerts (session_id, saved_at);

  CREATE TABLE IF NOT EXISTS module_chats (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    module_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    language TEXT NOT NULL,
    sources_json TEXT,
    extra_text TEXT,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_module_chats_session_mod
    ON module_chats (session_id, module_id, created_at);

  CREATE TABLE IF NOT EXISTS reminders (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    title TEXT NOT NULL,
    due_date TEXT NOT NULL,
    category TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    completed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_reminders_session_due
    ON reminders (session_id, due_date, updated_at);
`);

// Safe idempotent schema migrations for pre-existing databases
const prefCols = db.prepare(`PRAGMA table_info(user_preferences)`).all() as Array<{ name: string }>;
if (!prefCols.some((c) => c.name === 'low_internet_mode')) {
  db.exec(`ALTER TABLE user_preferences ADD COLUMN low_internet_mode INTEGER NOT NULL DEFAULT 0`);
}

const msgCols = db.prepare(`PRAGMA table_info(messages)`).all() as Array<{ name: string }>;
if (!msgCols.some((c) => c.name === 'metadata_json')) {
  db.exec(`ALTER TABLE messages ADD COLUMN metadata_json TEXT`);
}

const DEFAULT_PREFERENCES: UserPreferences = {
  language: 'en',
  theme: 'light',
  simpleMode: true,
  accessibilityMode: false,
  autoSpeak: true,
  lowInternetMode: false,
};

const VALID_LANGUAGES = VALID_LANGUAGE_CODES;
const VALID_THEMES = new Set<Theme>(['light', 'dark']);

export function sanitizeSessionId(raw: unknown): string {
  if (typeof raw !== 'string') return 'default-citizen';
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (cleaned.length < 4 || cleaned.length > 64) return 'default-citizen';
  return cleaned;
}

export function getPreferences(sessionId: string): UserPreferences {
  const sid = sanitizeSessionId(sessionId);
  const row = db
    .prepare(
      `SELECT language, theme, simple_mode, accessibility_mode, auto_speak, low_internet_mode
       FROM user_preferences
       WHERE session_id = ?`
    )
    .get(sid) as
    | {
        language: string;
        theme: string;
        simple_mode: number;
        accessibility_mode: number;
        auto_speak: number;
        low_internet_mode: number;
      }
    | undefined;

  if (!row) {
    return { ...DEFAULT_PREFERENCES };
  }

  return {
    language: VALID_LANGUAGES.has(row.language as Language) ? (row.language as Language) : 'en',
    theme: VALID_THEMES.has(row.theme as Theme) ? (row.theme as Theme) : 'light',
    simpleMode: Boolean(row.simple_mode),
    accessibilityMode: Boolean(row.accessibility_mode),
    autoSpeak: Boolean(row.auto_speak),
    lowInternetMode: Boolean(row.low_internet_mode),
  };
}

export function savePreferences(sessionId: string, prefs: Partial<UserPreferences>): UserPreferences {
  const sid = sanitizeSessionId(sessionId);
  const current = getPreferences(sid);
  const next: UserPreferences = {
    language: prefs.language && VALID_LANGUAGES.has(prefs.language) ? prefs.language : current.language,
    theme: prefs.theme && VALID_THEMES.has(prefs.theme) ? prefs.theme : current.theme,
    simpleMode: typeof prefs.simpleMode === 'boolean' ? prefs.simpleMode : current.simpleMode,
    accessibilityMode:
      typeof prefs.accessibilityMode === 'boolean' ? prefs.accessibilityMode : current.accessibilityMode,
    autoSpeak: typeof prefs.autoSpeak === 'boolean' ? prefs.autoSpeak : current.autoSpeak,
    lowInternetMode:
      typeof prefs.lowInternetMode === 'boolean' ? prefs.lowInternetMode : current.lowInternetMode,
  };

  db.prepare(
    `INSERT INTO user_preferences (session_id, language, theme, simple_mode, accessibility_mode, auto_speak, low_internet_mode, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(session_id) DO UPDATE SET
       language = excluded.language,
       theme = excluded.theme,
       simple_mode = excluded.simple_mode,
       accessibility_mode = excluded.accessibility_mode,
       auto_speak = excluded.auto_speak,
       low_internet_mode = excluded.low_internet_mode,
       updated_at = excluded.updated_at`
  ).run(
    sid,
    next.language,
    next.theme,
    next.simpleMode ? 1 : 0,
    next.accessibilityMode ? 1 : 0,
    next.autoSpeak ? 1 : 0,
    next.lowInternetMode ? 1 : 0,
    new Date().toISOString()
  );

  return next;
}

interface StoredMessageMetadata {
  verifiedAt?: string;
  sourceTier?: SourceTrustTier;
  uncertaintyNotice?: string;
  actionPlan?: ActionPlan;
}

export function getMessages(sessionId: string, limit = 40): ChatMessage[] {
  const sid = sanitizeSessionId(sessionId);
  const rows = db
    .prepare(
      `SELECT id, role, content, language, detected_language, category, sources_json, navigation_target, metadata_json, created_at
       FROM messages
       WHERE session_id = ?
       ORDER BY created_at ASC
       LIMIT ?`
    )
    .all(sid, limit) as Array<{
    id: string;
    role: string;
    content: string;
    language: string;
    detected_language: string | null;
    category: string | null;
    sources_json: string | null;
    navigation_target: string | null;
    metadata_json: string | null;
    created_at: string;
  }>;

  return rows.map((r) => {
    let sources = undefined;
    if (r.sources_json) {
      try {
        sources = JSON.parse(r.sources_json);
      } catch {
        sources = undefined;
      }
    }

    let meta: StoredMessageMetadata = {};
    if (r.metadata_json) {
      try {
        meta = JSON.parse(r.metadata_json) as StoredMessageMetadata;
      } catch {
        meta = {};
      }
    }

    return {
      id: r.id,
      role: r.role === 'user' ? 'user' : 'assistant',
      content: r.content,
      language: VALID_LANGUAGES.has(r.language as Language) ? (r.language as Language) : 'en',
      detectedLanguage:
        r.detected_language && VALID_LANGUAGES.has(r.detected_language as Language)
          ? (r.detected_language as Language)
          : undefined,
      category: (r.category as ServiceCategoryId | null) ?? undefined,
      sources,
      navigationTarget: r.navigation_target ?? undefined,
      verifiedAt: meta.verifiedAt,
      sourceTier: meta.sourceTier,
      uncertaintyNotice: meta.uncertaintyNotice,
      actionPlan: meta.actionPlan,
      createdAt: r.created_at,
    };
  });
}

export function addMessage(sessionId: string, msg: ChatMessage): void {
  const sid = sanitizeSessionId(sessionId);
  const meta: StoredMessageMetadata = {};
  if (msg.verifiedAt) meta.verifiedAt = msg.verifiedAt;
  if (msg.sourceTier) meta.sourceTier = msg.sourceTier;
  if (msg.uncertaintyNotice) meta.uncertaintyNotice = msg.uncertaintyNotice;
  if (msg.actionPlan) meta.actionPlan = msg.actionPlan;

  const metadataJson = Object.keys(meta).length > 0 ? JSON.stringify(meta) : null;

  db.prepare(
    `INSERT INTO messages (id, session_id, role, content, language, detected_language, category, sources_json, navigation_target, metadata_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    msg.id,
    sid,
    msg.role,
    msg.content,
    msg.language,
    msg.detectedLanguage ?? null,
    msg.category ?? null,
    msg.sources ? JSON.stringify(msg.sources) : null,
    msg.navigationTarget ?? null,
    metadataJson,
    msg.createdAt
  );
}

export function clearMessages(sessionId: string): void {
  const sid = sanitizeSessionId(sessionId);
  db.prepare(`DELETE FROM messages WHERE session_id = ?`).run(sid);
}

// Life Event Navigator persistence
export function getSavedJourneys(sessionId: string): LifeJourneyPlan[] {
  const sid = sanitizeSessionId(sessionId);
  const rows = db
    .prepare(
      `SELECT plan_json FROM saved_journeys WHERE session_id = ? ORDER BY updated_at DESC LIMIT 20`
    )
    .all(sid) as Array<{ plan_json: string }>;

  const list: LifeJourneyPlan[] = [];
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.plan_json) as LifeJourneyPlan;
      if (parsed && parsed.id) {
        list.push(parsed);
      }
    } catch {
      // skip malformed record
    }
  }
  return list;
}

export function saveLifeJourney(sessionId: string, plan: LifeJourneyPlan): LifeJourneyPlan {
  const sid = sanitizeSessionId(sessionId);
  const updated: LifeJourneyPlan = {
    ...plan,
    updatedAt: new Date().toISOString(),
  };
  db.prepare(
    `INSERT INTO saved_journeys (id, session_id, journey_type, plan_json, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       plan_json = excluded.plan_json,
       updated_at = excluded.updated_at`
  ).run(updated.id, sid, updated.journeyType, JSON.stringify(updated), updated.updatedAt);

  return updated;
}

export function updateJourneyStepProgress(
  sessionId: string,
  journeyId: string,
  completedStepIds: string[]
): LifeJourneyPlan | null {
  const sid = sanitizeSessionId(sessionId);
  const row = db
    .prepare(`SELECT plan_json FROM saved_journeys WHERE id = ? AND session_id = ?`)
    .get(journeyId, sid) as { plan_json: string } | undefined;

  if (!row) return null;
  try {
    const plan = JSON.parse(row.plan_json) as LifeJourneyPlan;
    const validIds = new Set(plan.steps.map((s) => s.id));
    const filtered = Array.from(new Set(completedStepIds.filter((id) => validIds.has(id))));
    const updated: LifeJourneyPlan = {
      ...plan,
      completedStepIds: filtered,
      updatedAt: new Date().toISOString(),
    };
    db.prepare(`UPDATE saved_journeys SET plan_json = ?, updated_at = ? WHERE id = ? AND session_id = ?`).run(
      JSON.stringify(updated),
      updated.updatedAt,
      journeyId,
      sid
    );
    return updated;
  } catch {
    return null;
  }
}

export function deleteSavedJourney(sessionId: string, journeyId: string): void {
  const sid = sanitizeSessionId(sessionId);
  db.prepare(`DELETE FROM saved_journeys WHERE id = ? AND session_id = ?`).run(journeyId, sid);
}

// Digital Skills Coach persistence
export function getCoachProgress(sessionId: string): CoachProgressRecord {
  const sid = sanitizeSessionId(sessionId);
  const row = db
    .prepare(`SELECT completed_modules_json, quiz_scores_json, updated_at FROM coach_progress WHERE session_id = ?`)
    .get(sid) as
    | { completed_modules_json: string; quiz_scores_json: string; updated_at: string }
    | undefined;

  if (!row) {
    return {
      completedModuleIds: [],
      quizScores: {},
      updatedAt: new Date().toISOString(),
    };
  }

  let completedModuleIds: DigitalSkillModuleId[] = [];
  let quizScores: Record<string, { score: number; total: number }> = {};
  try {
    completedModuleIds = JSON.parse(row.completed_modules_json);
  } catch {
    completedModuleIds = [];
  }
  try {
    quizScores = JSON.parse(row.quiz_scores_json);
  } catch {
    quizScores = {};
  }

  return {
    completedModuleIds: Array.isArray(completedModuleIds) ? completedModuleIds : [],
    quizScores: quizScores && typeof quizScores === 'object' ? quizScores : {},
    updatedAt: row.updated_at,
  };
}

export function saveCoachProgress(
  sessionId: string,
  progress: Partial<CoachProgressRecord>
): CoachProgressRecord {
  const sid = sanitizeSessionId(sessionId);
  const current = getCoachProgress(sid);
  const next: CoachProgressRecord = {
    completedModuleIds: Array.isArray(progress.completedModuleIds)
      ? Array.from(new Set(progress.completedModuleIds))
      : current.completedModuleIds,
    quizScores:
      progress.quizScores && typeof progress.quizScores === 'object'
        ? { ...current.quizScores, ...progress.quizScores }
        : current.quizScores,
    updatedAt: new Date().toISOString(),
  };

  db.prepare(
    `INSERT INTO coach_progress (session_id, completed_modules_json, quiz_scores_json, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(session_id) DO UPDATE SET
       completed_modules_json = excluded.completed_modules_json,
       quiz_scores_json = excluded.quiz_scores_json,
       updated_at = excluded.updated_at`
  ).run(sid, JSON.stringify(next.completedModuleIds), JSON.stringify(next.quizScores), next.updatedAt);

  return next;
}

// JANAVANI Alert Hub saved alerts persistence
export function getSavedAlerts(sessionId: string): PublicAlertItem[] {
  const sid = sanitizeSessionId(sessionId);
  const rows = db
    .prepare(`SELECT alert_json FROM saved_alerts WHERE session_id = ? ORDER BY saved_at DESC LIMIT 30`)
    .all(sid) as Array<{ alert_json: string }>;

  const alerts: PublicAlertItem[] = [];
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.alert_json) as PublicAlertItem;
      if (parsed && parsed.id) {
        alerts.push(parsed);
      }
    } catch {
      // ignore malformed
    }
  }
  return alerts;
}

export function saveAlertItem(sessionId: string, alert: PublicAlertItem): PublicAlertItem {
  const sid = sanitizeSessionId(sessionId);
  const safeId = alert.id.slice(0, 120);
  db.prepare(
    `INSERT INTO saved_alerts (id, session_id, alert_json, saved_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(session_id, id) DO UPDATE SET
       alert_json = excluded.alert_json,
       saved_at = excluded.saved_at`
  ).run(safeId, sid, JSON.stringify(alert), new Date().toISOString());
  return alert;
}

export function removeSavedAlert(sessionId: string, alertId: string): void {
  const sid = sanitizeSessionId(sessionId);
  db.prepare(`DELETE FROM saved_alerts WHERE session_id = ? AND id = ?`).run(sid, alertId.slice(0, 120));
}

// Independent per-module conversation persistence
const ISOLATED_MODULE_IDS = new Set<ModuleChatId>([
  'village',
  'vision',
  'journeys',
  'coach',
  'alerts',
]);

export function isIsolatedModuleId(raw: unknown): raw is Exclude<ModuleChatId, 'assistant'> {
  return typeof raw === 'string' && ISOLATED_MODULE_IDS.has(raw as ModuleChatId);
}

export function getModuleChatMessages(
  sessionId: string,
  moduleId: Exclude<ModuleChatId, 'assistant'>,
  limit = 40
): ModuleChatMessage[] {
  const sid = sanitizeSessionId(sessionId);
  const rows = db
    .prepare(
      `SELECT id, module_id, role, content, language, sources_json, extra_text, created_at
       FROM module_chats
       WHERE session_id = ? AND module_id = ?
       ORDER BY created_at ASC
       LIMIT ?`
    )
    .all(sid, moduleId, limit) as Array<{
    id: string;
    module_id: string;
    role: string;
    content: string;
    language: string;
    sources_json: string | null;
    extra_text: string | null;
    created_at: string;
  }>;

  return rows.map((r) => {
    let sources: SourceLink[] | undefined;
    if (r.sources_json) {
      try {
        sources = JSON.parse(r.sources_json) as SourceLink[];
      } catch {
        sources = undefined;
      }
    }
    return {
      id: r.id,
      moduleId,
      role: r.role === 'user' ? 'user' : 'assistant',
      content: r.content,
      language: VALID_LANGUAGES.has(r.language as Language) ? (r.language as Language) : 'en',
      sources,
      extraText: r.extra_text ?? undefined,
      createdAt: r.created_at,
    };
  });
}

export function getAllModuleChats(
  sessionId: string
): Record<Exclude<ModuleChatId, 'assistant'>, ModuleChatMessage[]> {
  return {
    village: getModuleChatMessages(sessionId, 'village'),
    vision: getModuleChatMessages(sessionId, 'vision'),
    journeys: getModuleChatMessages(sessionId, 'journeys'),
    coach: getModuleChatMessages(sessionId, 'coach'),
    alerts: getModuleChatMessages(sessionId, 'alerts'),
  };
}

export function addModuleChatMessage(
  sessionId: string,
  msg: ModuleChatMessage
): ModuleChatMessage {
  const sid = sanitizeSessionId(sessionId);
  db.prepare(
    `INSERT INTO module_chats (id, session_id, module_id, role, content, language, sources_json, extra_text, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    msg.id,
    sid,
    msg.moduleId,
    msg.role,
    msg.content,
    msg.language,
    msg.sources ? JSON.stringify(msg.sources) : null,
    msg.extraText ?? null,
    msg.createdAt
  );
  return msg;
}

export function clearModuleChat(sessionId: string, moduleId: ModuleChatId): void {
  const sid = sanitizeSessionId(sessionId);
  if (moduleId === 'assistant') {
    clearMessages(sid);
    return;
  }
  db.prepare(`DELETE FROM module_chats WHERE session_id = ? AND module_id = ?`).run(sid, moduleId);
}

// Smart Reminder Center persistence
const VALID_REMINDER_CATEGORIES = new Set(['deadline', 'task', 'checklist']);

export function getReminders(sessionId: string): ReminderItem[] {
  const sid = sanitizeSessionId(sessionId);
  const rows = db
    .prepare(
      `SELECT id, title, due_date, category, notes, completed, created_at, updated_at
       FROM reminders
       WHERE session_id = ?
       ORDER BY completed ASC, due_date ASC, updated_at DESC
       LIMIT 50`
    )
    .all(sid) as Array<{
    id: string;
    title: string;
    due_date: string;
    category: string;
    notes: string;
    completed: number;
    created_at: string;
    updated_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    dueDate: r.due_date,
    category: (VALID_REMINDER_CATEGORIES.has(r.category)
      ? r.category
      : 'task') as ReminderItem['category'],
    notes: r.notes,
    completed: Boolean(r.completed),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function createReminder(
  sessionId: string,
  input: {
    title: string;
    dueDate: string;
    category?: string;
    notes?: string;
  }
): ReminderItem {
  const sid = sanitizeSessionId(sessionId);
  const now = new Date().toISOString();
  const item: ReminderItem = {
    id: `rem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    title: input.title.trim().slice(0, 180),
    dueDate: input.dueDate.trim().slice(0, 32),
    category: (VALID_REMINDER_CATEGORIES.has(input.category ?? '')
      ? input.category
      : 'task') as ReminderItem['category'],
    notes: (input.notes ?? '').trim().slice(0, 500),
    completed: false,
    createdAt: now,
    updatedAt: now,
  };

  db.prepare(
    `INSERT INTO reminders (id, session_id, title, due_date, category, notes, completed, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    item.id,
    sid,
    item.title,
    item.dueDate,
    item.category,
    item.notes,
    0,
    item.createdAt,
    item.updatedAt
  );
  return item;
}

export function updateReminder(
  sessionId: string,
  reminderId: string,
  patch: Partial<Pick<ReminderItem, 'title' | 'dueDate' | 'category' | 'notes' | 'completed'>>
): ReminderItem | null {
  const sid = sanitizeSessionId(sessionId);
  const existing = db
    .prepare(
      `SELECT id, title, due_date, category, notes, completed, created_at, updated_at
       FROM reminders WHERE id = ? AND session_id = ?`
    )
    .get(reminderId, sid) as
    | {
        id: string;
        title: string;
        due_date: string;
        category: string;
        notes: string;
        completed: number;
        created_at: string;
        updated_at: string;
      }
    | undefined;

  if (!existing) return null;

  const updated: ReminderItem = {
    id: existing.id,
    title: typeof patch.title === 'string' && patch.title.trim() ? patch.title.trim().slice(0, 180) : existing.title,
    dueDate: typeof patch.dueDate === 'string' ? patch.dueDate.trim().slice(0, 32) : existing.due_date,
    category: (typeof patch.category === 'string' && VALID_REMINDER_CATEGORIES.has(patch.category)
      ? patch.category
      : existing.category) as ReminderItem['category'],
    notes: typeof patch.notes === 'string' ? patch.notes.trim().slice(0, 500) : existing.notes,
    completed: typeof patch.completed === 'boolean' ? patch.completed : Boolean(existing.completed),
    createdAt: existing.created_at,
    updatedAt: new Date().toISOString(),
  };

  db.prepare(
    `UPDATE reminders
     SET title = ?, due_date = ?, category = ?, notes = ?, completed = ?, updated_at = ?
     WHERE id = ? AND session_id = ?`
  ).run(
    updated.title,
    updated.dueDate,
    updated.category,
    updated.notes,
    updated.completed ? 1 : 0,
    updated.updatedAt,
    reminderId,
    sid
  );
  return updated;
}

export function deleteReminder(sessionId: string, reminderId: string): void {
  const sid = sanitizeSessionId(sessionId);
  db.prepare(`DELETE FROM reminders WHERE id = ? AND session_id = ?`).run(reminderId, sid);
}

export function deleteSessionData(sessionId: string): void {
  const sid = sanitizeSessionId(sessionId);
  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM messages WHERE session_id = ?`).run(sid);
    db.prepare(`DELETE FROM module_chats WHERE session_id = ?`).run(sid);
    db.prepare(`DELETE FROM user_preferences WHERE session_id = ?`).run(sid);
    db.prepare(`DELETE FROM saved_journeys WHERE session_id = ?`).run(sid);
    db.prepare(`DELETE FROM coach_progress WHERE session_id = ?`).run(sid);
    db.prepare(`DELETE FROM saved_alerts WHERE session_id = ?`).run(sid);
    db.prepare(`DELETE FROM reminders WHERE session_id = ?`).run(sid);
  });
  tx();
}

export function pruneExpiredSessions(maxAgeDays = 30): {
  deletedMessages: number;
  deletedPreferences: number;
} {
  const cutoff = new Date(Date.now() - maxAgeDays * 24 * 60 * 60 * 1000).toISOString();
  const msgResult = db.prepare(`DELETE FROM messages WHERE created_at < ?`).run(cutoff);
  db.prepare(`DELETE FROM module_chats WHERE created_at < ?`).run(cutoff);
  const prefResult = db.prepare(`DELETE FROM user_preferences WHERE updated_at < ?`).run(cutoff);
  db.prepare(`DELETE FROM saved_journeys WHERE updated_at < ?`).run(cutoff);
  db.prepare(`DELETE FROM coach_progress WHERE updated_at < ?`).run(cutoff);
  db.prepare(`DELETE FROM saved_alerts WHERE saved_at < ?`).run(cutoff);
  db.prepare(`DELETE FROM reminders WHERE updated_at < ?`).run(cutoff);
  return {
    deletedMessages: msgResult.changes,
    deletedPreferences: prefResult.changes,
  };
}
