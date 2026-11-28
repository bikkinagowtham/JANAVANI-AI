import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, WifiOff } from 'lucide-react';
import { AlertHub } from './components/AlertHub';
import { DigitalSkillsCoach } from './components/DigitalSkillsCoach';
import { DocumentExplainer } from './components/DocumentExplainer';
import { EligibilityAssistant } from './components/EligibilityAssistant';
import { Footer } from './components/Footer';
import { FormAssistant } from './components/FormAssistant';
import { GrievanceAssistant } from './components/GrievanceAssistant';
import { HeroSection } from './components/HeroSection';
import { LifeEventNavigator } from './components/LifeEventNavigator';
import { MyVillageAI } from './components/MyVillageAI';
import { Navbar } from './components/Navbar';
import { PreferenceToolbar } from './components/PreferenceToolbar';
import { ProgressDashboard } from './components/ProgressDashboard';
import { ReminderCenter } from './components/ReminderCenter';
import { ScamChecker } from './components/ScamChecker';
import { SeeAndUnderstand } from './components/SeeAndUnderstand';
import { ServiceModules } from './components/ServiceModules';
import { VoiceAssistant } from './components/VoiceAssistant';
import { getLanguageMeta } from './data/languages';
import { TRANSLATIONS } from './data/translations';
import { useVoicePlayback } from './hooks/useVoicePlayback';
import type {
  ChatMessage,
  CoachProgressRecord,
  Language,
  LifeJourneyPlan,
  ModuleChatMessage,
  PublicAlertItem,
  ReminderItem,
  ServiceCategoryId,
  UserPreferences,
  WorkspaceSectionId,
} from './types';
import {
  clearAllCachedSnapshots,
  formatCachedTime,
  readCachedSnapshot,
  writeCachedSnapshot,
} from './utils/offlineCache';
import { getOrCreateSessionId } from './utils/session';

const DEFAULT_PREFS: UserPreferences = {
  language: 'en',
  theme: 'light',
  simpleMode: true,
  accessibilityMode: false,
  autoSpeak: true,
  lowInternetMode: false,
};

const DEFAULT_COACH_PROGRESS: CoachProgressRecord = {
  completedModuleIds: [],
  quizScores: {},
  updatedAt: '',
};

type IsolatedModuleKey = 'village' | 'vision' | 'journeys' | 'coach' | 'alerts';

const DEFAULT_MODULE_CHATS: Record<IsolatedModuleKey, ModuleChatMessage[]> = {
  village: [],
  vision: [],
  journeys: [],
  coach: [],
  alerts: [],
};

export default function App() {
  const [sessionId] = useState<string>(() => getOrCreateSessionId());
  const [prefs, setPrefs] = useState<UserPreferences>(() => {
    const cached = readCachedSnapshot<UserPreferences>('prefs');
    return cached?.data ? { ...DEFAULT_PREFS, ...cached.data } : DEFAULT_PREFS;
  });
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    const cached = readCachedSnapshot<ChatMessage[]>(`messages_${getOrCreateSessionId()}`);
    return Array.isArray(cached?.data) ? cached.data : [];
  });
  const [moduleChats, setModuleChats] = useState<Record<IsolatedModuleKey, ModuleChatMessage[]>>(
    () => {
      const cached = readCachedSnapshot<Record<IsolatedModuleKey, ModuleChatMessage[]>>(
        `module_chats_${getOrCreateSessionId()}`
      );
      return cached?.data ? { ...DEFAULT_MODULE_CHATS, ...cached.data } : DEFAULT_MODULE_CHATS;
    }
  );
  const [savedJourneys, setSavedJourneys] = useState<LifeJourneyPlan[]>(() => {
    const cached = readCachedSnapshot<LifeJourneyPlan[]>(`journeys_${getOrCreateSessionId()}`);
    return Array.isArray(cached?.data) ? cached.data : [];
  });
  const [coachProgress, setCoachProgress] = useState<CoachProgressRecord>(() => {
    const cached = readCachedSnapshot<CoachProgressRecord>(`coach_${getOrCreateSessionId()}`);
    return cached?.data ?? DEFAULT_COACH_PROGRESS;
  });
  const [savedAlerts, setSavedAlerts] = useState<PublicAlertItem[]>(() => {
    const cached = readCachedSnapshot<PublicAlertItem[]>(`alerts_${getOrCreateSessionId()}`);
    return Array.isArray(cached?.data) ? cached.data : [];
  });
  const [reminders, setReminders] = useState<ReminderItem[]>(() => {
    const cached = readCachedSnapshot<ReminderItem[]>(`reminders_${getOrCreateSessionId()}`);
    return Array.isArray(cached?.data) ? cached.data : [];
  });

  const [activeSection, setActiveSection] = useState<WorkspaceSectionId>('assistant');
  const [activeCategory, setActiveCategory] = useState<ServiceCategoryId>('government');
  const [aiConfigured, setAiConfigured] = useState<boolean>(true);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [lastSyncedAt, setLastSyncedAt] = useState<string | undefined>(() => {
    return readCachedSnapshot<ChatMessage[]>(`messages_${getOrCreateSessionId()}`)?.cachedAt;
  });
  const [queuedPrompt, setQueuedPrompt] = useState<{
    text: string;
    category?: ServiceCategoryId;
    nonce: number;
  } | null>(null);
  const [micTriggerNonce, setMicTriggerNonce] = useState(0);

  const { isSpeaking, speakingId, voiceNoticeLang, dismissVoiceNotice, speak, stopSpeaking } =
    useVoicePlayback();
  const t = TRANSLATIONS[prefs.language];

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', prefs.theme === 'dark');
    root.classList.toggle('a11y-mode', prefs.accessibilityMode);
    root.classList.toggle('low-data-mode', prefs.lowInternetMode);
    root.lang = prefs.language;
    root.dir = getLanguageMeta(prefs.language).rtl ? 'rtl' : 'ltr';
    writeCachedSnapshot('prefs', prefs);
  }, [prefs]);

  useEffect(() => {
    if (messages.length > 0) {
      const snap = writeCachedSnapshot(`messages_${sessionId}`, messages);
      setLastSyncedAt(snap.cachedAt);
    }
  }, [messages, sessionId]);

  useEffect(() => {
    let active = true;

    async function loadInitialState() {
      try {
        const [stateRes, healthRes] = await Promise.all([
          fetch(`/api/state?sessionId=${encodeURIComponent(sessionId)}`),
          fetch('/api/health'),
        ]);

        if (stateRes.ok && active) {
          const stateData = (await stateRes.json()) as {
            preferences?: UserPreferences;
            messages?: ChatMessage[];
            savedJourneys?: LifeJourneyPlan[];
            coachProgress?: CoachProgressRecord;
            savedAlerts?: PublicAlertItem[];
            moduleChats?: Partial<Record<IsolatedModuleKey, ModuleChatMessage[]>>;
            reminders?: ReminderItem[];
          };
          if (stateData.preferences) {
            setPrefs({ ...DEFAULT_PREFS, ...stateData.preferences });
          }
          if (Array.isArray(stateData.messages)) {
            setMessages(stateData.messages);
          }
          if (stateData.moduleChats) {
            const nextChats = { ...DEFAULT_MODULE_CHATS, ...stateData.moduleChats };
            setModuleChats(nextChats);
            writeCachedSnapshot(`module_chats_${sessionId}`, nextChats);
          }
          if (Array.isArray(stateData.savedJourneys)) {
            setSavedJourneys(stateData.savedJourneys);
            writeCachedSnapshot(`journeys_${sessionId}`, stateData.savedJourneys);
          }
          if (stateData.coachProgress) {
            setCoachProgress(stateData.coachProgress);
            writeCachedSnapshot(`coach_${sessionId}`, stateData.coachProgress);
          }
          if (Array.isArray(stateData.savedAlerts)) {
            setSavedAlerts(stateData.savedAlerts);
            writeCachedSnapshot(`alerts_${sessionId}`, stateData.savedAlerts);
          }
          if (Array.isArray(stateData.reminders)) {
            setReminders(stateData.reminders);
            writeCachedSnapshot(`reminders_${sessionId}`, stateData.reminders);
          }
        }

        if (healthRes.ok && active) {
          const healthData = (await healthRes.json()) as { aiConfigured?: boolean };
          if (typeof healthData.aiConfigured === 'boolean') {
            setAiConfigured(healthData.aiConfigured);
          }
        }
      } catch {
        // Retain local cached state if offline
      }
    }

    void loadInitialState();
    return () => {
      active = false;
    };
  }, [sessionId]);

  const handleUpdatePrefs = useCallback(
    (patch: Partial<UserPreferences>) => {
      setPrefs((prev) => {
        const next = { ...prev, ...patch };
        void fetch('/api/preferences', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId, ...next }),
        }).catch(() => undefined);
        return next;
      });
    },
    [sessionId]
  );

  const handleChangeLanguage = useCallback(
    (lang: Language) => {
      handleUpdatePrefs({ language: lang });
    },
    [handleUpdatePrefs]
  );

  const updateModuleChat = useCallback(
    (moduleId: IsolatedModuleKey, nextMessages: ModuleChatMessage[]) => {
      setModuleChats((prev) => {
        const updated = { ...prev, [moduleId]: nextMessages };
        writeCachedSnapshot(`module_chats_${sessionId}`, updated);
        return updated;
      });
    },
    [sessionId]
  );

  const handleQuickReminder = useCallback(
    async (prefill: {
      title: string;
      dueDate: string;
      category: 'deadline' | 'task' | 'checklist';
      notes: string;
    }) => {
      const res = await fetch('/api/reminders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, ...prefill }),
      });
      if (!res.ok) return;
      const data = (await res.json()) as { reminders?: ReminderItem[] };
      if (Array.isArray(data.reminders)) {
        setReminders(data.reminders);
        writeCachedSnapshot(`reminders_${sessionId}`, data.reminders);
      }
    },
    [sessionId]
  );

  const handleDeleteSessionData = useCallback(async () => {
    stopSpeaking();
    try {
      await fetch(`/api/session?sessionId=${encodeURIComponent(sessionId)}`, {
        method: 'DELETE',
      });
    } catch {
      // Proceed clearing local caches cleanly even if offline
    }
    clearAllCachedSnapshots();
    setMessages([]);
    setModuleChats(DEFAULT_MODULE_CHATS);
    setSavedJourneys([]);
    setCoachProgress(DEFAULT_COACH_PROGRESS);
    setSavedAlerts([]);
    setReminders([]);
    setLastSyncedAt(undefined);
    setPrefs(DEFAULT_PREFS);
  }, [sessionId, stopSpeaking]);

  const scrollToSection = useCallback((section: WorkspaceSectionId) => {
    setActiveSection(section);
    const el = document.getElementById(section);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const handleVoiceNavigate = useCallback(
    (target: string) => {
      if (target.startsWith('services:')) {
        const cat = target.split(':')[1] as ServiceCategoryId;
        setActiveCategory(cat);
        scrollToSection('services');
        return;
      }
      const validSections = new Set<WorkspaceSectionId>([
        'assistant',
        'village',
        'vision',
        'journeys',
        'coach',
        'alerts',
        'services',
        'documents',
        'eligibility',
        'forms',
        'reminders',
        'grievance',
        'scam',
        'dashboard',
      ]);
      if (validSections.has(target as WorkspaceSectionId)) {
        scrollToSection(target as WorkspaceSectionId);
      }
    },
    [scrollToSection]
  );

  const handleStartSpeaking = useCallback(() => {
    scrollToSection('assistant');
    setMicTriggerNonce((n) => n + 1);
  }, [scrollToSection]);

  const handleAskFromService = useCallback(
    (question: string, category: ServiceCategoryId) => {
      setActiveCategory(category);
      scrollToSection('assistant');
      setQueuedPrompt({
        text: question,
        category,
        nonce: Date.now(),
      });
    },
    [scrollToSection]
  );

  const handleDashboardDeleteJourney = useCallback(
    async (id: string) => {
      await fetch(
        `/api/journeys/${encodeURIComponent(id)}?sessionId=${encodeURIComponent(sessionId)}`,
        { method: 'DELETE' }
      ).catch(() => undefined);
      setSavedJourneys((prev) => {
        const next = prev.filter((j) => j.id !== id);
        writeCachedSnapshot(`journeys_${sessionId}`, next);
        return next;
      });
    },
    [sessionId]
  );

  const handleDashboardRemoveAlert = useCallback(
    async (id: string) => {
      await fetch(
        `/api/alerts/saved/${encodeURIComponent(id)}?sessionId=${encodeURIComponent(sessionId)}`,
        { method: 'DELETE' }
      ).catch(() => undefined);
      setSavedAlerts((prev) => {
        const next = prev.filter((a) => a.id !== id);
        writeCachedSnapshot(`alerts_${sessionId}`, next);
        return next;
      });
    },
    [sessionId]
  );

  const handleDashboardToggleReminder = useCallback(
    async (item: ReminderItem) => {
      const res = await fetch(`/api/reminders/${encodeURIComponent(item.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, completed: !item.completed }),
      });
      if (!res.ok) return;
      const data = (await res.json()) as { reminders?: ReminderItem[] };
      if (Array.isArray(data.reminders)) {
        setReminders(data.reminders);
        writeCachedSnapshot(`reminders_${sessionId}`, data.reminders);
      }
    },
    [sessionId]
  );

  const moduleTabs: Array<{ id: WorkspaceSectionId; label: string }> = [
    { id: 'assistant', label: t.nav.assistant },
    { id: 'village', label: t.nav.village },
    { id: 'vision', label: t.nav.vision },
    { id: 'documents', label: t.nav.documents },
    { id: 'alerts', label: t.nav.alerts },
    { id: 'services', label: t.nav.services },
    { id: 'journeys', label: t.nav.journeys },
    { id: 'coach', label: t.nav.coach },
    { id: 'eligibility', label: t.nav.eligibility },
    { id: 'forms', label: t.nav.forms },
    { id: 'reminders', label: t.nav.reminders },
    { id: 'grievance', label: t.nav.grievance },
    { id: 'scam', label: t.nav.scam },
    { id: 'dashboard', label: t.nav.dashboard },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <Navbar
        t={t}
        activeSection={activeSection}
        onNavigate={scrollToSection}
        onStartSpeaking={handleStartSpeaking}
      />

      <PreferenceToolbar
        t={t}
        prefs={prefs}
        onUpdatePrefs={handleUpdatePrefs}
        voiceNoticeLang={voiceNoticeLang}
        onDismissVoiceNotice={dismissVoiceNotice}
      />

      {/* Citizen Modules Quick-Jump Strip across all 14 sections */}
      <nav
        aria-label="Citizen workspace modules"
        className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/60"
      >
        <div className="mx-auto flex max-w-6xl items-center gap-1 overflow-x-auto px-4 py-2 sm:px-6">
          {moduleTabs.map((tab) => {
            const active = activeSection === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => scrollToSection(tab.id)}
                className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-orange-700 text-white dark:bg-amber-500 dark:text-slate-950'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </nav>

      {(prefs.lowInternetMode || !isOnline) && (
        <div
          role="status"
          className="border-b border-amber-300/80 bg-amber-50 px-4 py-2 text-center text-xs font-medium text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200"
        >
          <span className="inline-flex flex-wrap items-center justify-center gap-2">
            <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t.assistant.cachedBanner}</span>
            {lastSyncedAt && (
              <span className="font-mono text-[11px] opacity-80">
                · {formatCachedTime(lastSyncedAt)}
              </span>
            )}
          </span>
        </div>
      )}

      {!aiConfigured && (
        <div
          role="alert"
          className="border-b border-amber-300 bg-amber-50 px-4 py-2.5 text-center text-xs font-medium text-amber-950 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
        >
          <span className="inline-flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Live AI responses are currently unavailable. Verified service directories, emergency
              helplines, digital skills lessons, and live weather remain active.
            </span>
          </span>
        </div>
      )}

      <main>
        <HeroSection
          t={t}
          onStartSpeaking={handleStartSpeaking}
          onBrowseServices={() => scrollToSection('services')}
        />

        <VoiceAssistant
          t={t}
          sessionId={sessionId}
          language={prefs.language}
          onChangeLanguage={handleChangeLanguage}
          simpleMode={prefs.simpleMode}
          autoSpeak={prefs.autoSpeak}
          lowInternetMode={prefs.lowInternetMode}
          isOnline={isOnline}
          activeCategory={activeCategory}
          messages={messages}
          onMessagesChange={setMessages}
          onVoiceNavigate={handleVoiceNavigate}
          speak={speak}
          stopSpeaking={stopSpeaking}
          isSpeaking={isSpeaking}
          speakingId={speakingId}
          queuedPrompt={queuedPrompt}
          micTriggerNonce={micTriggerNonce}
        />

        <MyVillageAI
          t={t}
          sessionId={sessionId}
          language={prefs.language}
          onChangeLanguage={handleChangeLanguage}
          simpleMode={prefs.simpleMode}
          lowInternetMode={prefs.lowInternetMode}
          moduleMessages={moduleChats.village}
          onModuleMessagesChange={(msgs) => updateModuleChat('village', msgs)}
          speak={speak}
          stopSpeaking={stopSpeaking}
          isSpeaking={isSpeaking}
          speakingId={speakingId}
        />

        <SeeAndUnderstand
          t={t}
          sessionId={sessionId}
          language={prefs.language}
          onChangeLanguage={handleChangeLanguage}
          simpleMode={prefs.simpleMode}
          lowInternetMode={prefs.lowInternetMode}
          moduleMessages={moduleChats.vision}
          onModuleMessagesChange={(msgs) => updateModuleChat('vision', msgs)}
          speak={speak}
          stopSpeaking={stopSpeaking}
          isSpeaking={isSpeaking}
          speakingId={speakingId}
        />

        <DocumentExplainer
          t={t}
          language={prefs.language}
          onChangeLanguage={handleChangeLanguage}
          simpleMode={prefs.simpleMode}
          speak={speak}
          stopSpeaking={stopSpeaking}
          isSpeaking={isSpeaking}
          speakingId={speakingId}
        />

        <AlertHub
          t={t}
          sessionId={sessionId}
          language={prefs.language}
          onChangeLanguage={handleChangeLanguage}
          simpleMode={prefs.simpleMode}
          lowInternetMode={prefs.lowInternetMode}
          savedAlerts={savedAlerts}
          onSavedAlertsChange={setSavedAlerts}
          moduleMessages={moduleChats.alerts}
          onModuleMessagesChange={(msgs) => updateModuleChat('alerts', msgs)}
          speak={speak}
          stopSpeaking={stopSpeaking}
          isSpeaking={isSpeaking}
          speakingId={speakingId}
        />

        <ServiceModules
          t={t}
          language={prefs.language}
          simpleMode={prefs.simpleMode}
          lowInternetMode={prefs.lowInternetMode}
          activeCategory={activeCategory}
          onSelectCategory={setActiveCategory}
          onAskAssistant={handleAskFromService}
        />

        <LifeEventNavigator
          t={t}
          sessionId={sessionId}
          language={prefs.language}
          onChangeLanguage={handleChangeLanguage}
          simpleMode={prefs.simpleMode}
          lowInternetMode={prefs.lowInternetMode}
          savedJourneys={savedJourneys}
          onSavedJourneysChange={setSavedJourneys}
          moduleMessages={moduleChats.journeys}
          onModuleMessagesChange={(msgs) => updateModuleChat('journeys', msgs)}
          onQuickReminder={handleQuickReminder}
          speak={speak}
          stopSpeaking={stopSpeaking}
          isSpeaking={isSpeaking}
          speakingId={speakingId}
        />

        <DigitalSkillsCoach
          t={t}
          sessionId={sessionId}
          language={prefs.language}
          onChangeLanguage={handleChangeLanguage}
          lowInternetMode={prefs.lowInternetMode}
          coachProgress={coachProgress}
          onCoachProgressChange={setCoachProgress}
          moduleMessages={moduleChats.coach}
          onModuleMessagesChange={(msgs) => updateModuleChat('coach', msgs)}
          speak={speak}
          stopSpeaking={stopSpeaking}
          isSpeaking={isSpeaking}
          speakingId={speakingId}
        />

        <EligibilityAssistant
          t={t}
          language={prefs.language}
          simpleMode={prefs.simpleMode}
          lowInternetMode={prefs.lowInternetMode}
          speak={speak}
          stopSpeaking={stopSpeaking}
          isSpeaking={isSpeaking}
          speakingId={speakingId}
        />

        <FormAssistant
          t={t}
          language={prefs.language}
          onChangeLanguage={handleChangeLanguage}
          simpleMode={prefs.simpleMode}
          lowInternetMode={prefs.lowInternetMode}
          speak={speak}
          stopSpeaking={stopSpeaking}
          isSpeaking={isSpeaking}
          speakingId={speakingId}
        />

        <ReminderCenter
          t={t}
          sessionId={sessionId}
          language={prefs.language}
          onChangeLanguage={handleChangeLanguage}
          reminders={reminders}
          onRemindersChange={setReminders}
        />

        <GrievanceAssistant
          t={t}
          language={prefs.language}
          onChangeLanguage={handleChangeLanguage}
          simpleMode={prefs.simpleMode}
          speak={speak}
          stopSpeaking={stopSpeaking}
          isSpeaking={isSpeaking}
          speakingId={speakingId}
        />

        <ScamChecker
          t={t}
          language={prefs.language}
          onChangeLanguage={handleChangeLanguage}
          simpleMode={prefs.simpleMode}
          speak={speak}
          stopSpeaking={stopSpeaking}
          isSpeaking={isSpeaking}
          speakingId={speakingId}
        />

        <ProgressDashboard
          t={t}
          language={prefs.language}
          messages={messages}
          moduleChats={moduleChats}
          savedJourneys={savedJourneys}
          coachProgress={coachProgress}
          savedAlerts={savedAlerts}
          reminders={reminders}
          onNavigate={scrollToSection}
          onDeleteJourney={handleDashboardDeleteJourney}
          onRemoveAlert={handleDashboardRemoveAlert}
          onToggleReminder={handleDashboardToggleReminder}
        />
      </main>

      <Footer
        t={t}
        onNavigate={scrollToSection}
        onDeleteSessionData={handleDeleteSessionData}
      />
    </div>
  );
}
