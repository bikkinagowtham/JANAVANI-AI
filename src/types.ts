export type Language =
  | 'en'
  | 'hi'
  | 'te'
  | 'ta'
  | 'kn'
  | 'ml'
  | 'bn'
  | 'mr'
  | 'gu'
  | 'pa'
  | 'or'
  | 'ur'
  | 'as';

export type Theme = 'light' | 'dark';

export type ServiceCategoryId =
  | 'government'
  | 'education'
  | 'agriculture'
  | 'employment'
  | 'healthcare'
  | 'business';

export type WorkspaceSectionId =
  | 'assistant'
  | 'village'
  | 'vision'
  | 'journeys'
  | 'coach'
  | 'alerts'
  | 'services'
  | 'documents'
  | 'eligibility'
  | 'forms'
  | 'reminders'
  | 'grievance'
  | 'scam'
  | 'dashboard';

export type ModuleChatId =
  | 'assistant'
  | 'village'
  | 'vision'
  | 'journeys'
  | 'coach'
  | 'alerts';

export type VoiceState =
  | 'idle'
  | 'recording'
  | 'processing'
  | 'sending'
  | 'thinking'
  | 'speaking'
  | 'error';

export type SourceTrustTier = 'official_gov' | 'mixed' | 'general_ai';

export interface SourceLink {
  title: string;
  url: string;
}

export interface ActionPlanScheme {
  name: string;
  eligibilitySummary: string;
  documents: string[];
  officialUrl: string;
}

export interface ActionPlan {
  goal: string;
  steps: string[];
  clarifyingQuestions: string[];
  matchedSchemes: ActionPlanScheme[];
  requiresUserApproval: boolean;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  language: Language;
  detectedLanguage?: Language;
  category?: ServiceCategoryId;
  sources?: SourceLink[];
  navigationTarget?: string;
  verifiedAt?: string;
  sourceTier?: SourceTrustTier;
  uncertaintyNotice?: string;
  actionPlan?: ActionPlan;
  createdAt: string;
}

export interface ModuleChatMessage {
  id: string;
  moduleId: ModuleChatId;
  role: 'user' | 'assistant';
  content: string;
  language: Language;
  sources?: SourceLink[];
  extraText?: string;
  createdAt: string;
}

export interface UserPreferences {
  language: Language;
  theme: Theme;
  simpleMode: boolean;
  accessibilityMode: boolean;
  autoSpeak: boolean;
  lowInternetMode: boolean;
}

export interface DocumentAnalysis {
  title: string;
  documentType: string;
  summary: string;
  keyDetails: Array<{ label: string; value: string }>;
  actionSteps: string[];
  requiredDocuments: string[];
  requiredFields?: string[];
  missingInformation?: string[];
  cautions: string[];
  extractedAt?: string;
  privacyNotice?: string;
}

export interface WeatherResult {
  locationName: string;
  region: string;
  temperatureC: number;
  apparentTempC: number;
  humidityPercent: number;
  windKmh: number;
  precipitationMm: number;
  conditionLabel: string;
  advisory: string;
  forecastDays: Array<{
    date: string;
    maxC: number;
    minC: number;
    rainMm: number;
  }>;
  verifiedAt?: string;
}

export interface HospitalSearchResult {
  summary: string;
  facilities: Array<{
    name: string;
    type: string;
    notes: string;
  }>;
  sources: SourceLink[];
  verifiedAt?: string;
}

export interface EligibilityResult {
  summary: string;
  schemes: Array<{
    name: string;
    level: string;
    benefit: string;
    whyEligible: string;
    requiredDocuments: string[];
    howToApply: string;
    officialUrl: string;
  }>;
  sources: SourceLink[];
  incompleteFieldsNote?: string;
  officialVerificationRequired?: boolean;
  verifiedAt?: string;
}

export interface FormGuideResult {
  formTitle: string;
  overview: string;
  estimatedTime: string;
  requiredDocuments: string[];
  fields: Array<{
    fieldName: string;
    whatItMeans: string;
    exampleValue: string;
    tip: string;
  }>;
  commonMistakes: string[];
  officialUrl?: string;
  verifiedAt?: string;
}

// 1. MY VILLAGE AI
export interface VillageFacility {
  name: string;
  category: 'hospital' | 'school' | 'government_office' | 'public_service';
  details: string;
  timings?: string;
  contactInfo?: string;
  officialUrl?: string;
}

export interface VillageScheme {
  name: string;
  level: string;
  summary: string;
  howToAccess: string;
  officialUrl: string;
}

export interface VillageLookupResult {
  state: string;
  district: string;
  village: string;
  overview: string;
  facilities: VillageFacility[];
  localSchemes: VillageScheme[];
  sources: SourceLink[];
  sourceTier: SourceTrustTier;
  verificationNotice: string;
  lastVerified: string;
}

export interface VillageAnswerResult {
  answer: string;
  detectedLanguage: Language;
  sources: SourceLink[];
  sourceTier: SourceTrustTier;
  lastVerified: string;
}

// 2. SEE & UNDERSTAND
export interface VisualUnderstandingResult {
  readability: 'clear' | 'partial' | 'unreadable';
  readabilityMessage?: string;
  documentCategory: string;
  detectedTextLanguage: string;
  extractedText: string;
  plainSummary: string;
  visibleDates: Array<{ label: string; value: string }>;
  instructions: string[];
  requiredDocuments: string[];
  warnings: string[];
  extractedAt: string;
  privacyNotice: string;
}

export interface VisualFollowUpTurn {
  question: string;
  answer: string;
  createdAt: string;
}

// 3. LIFE EVENT NAVIGATOR
export type LifeJourneyType =
  | 'starting_college'
  | 'applying_scholarships'
  | 'searching_job'
  | 'starting_business'
  | 'moving_city';

export interface LifeJourneyStep {
  id: string;
  title: string;
  instruction: string;
}

export interface LifeJourneyPlan {
  id: string;
  journeyType: LifeJourneyType;
  title: string;
  goalSummary: string;
  language: Language;
  stateName: string;
  eligibilityConditions: string[];
  requiredDocuments: string[];
  steps: LifeJourneyStep[];
  completedStepIds: string[];
  officialLinks: SourceLink[];
  sources: SourceLink[];
  verifiedAt: string;
  updatedAt: string;
}

// 4. DIGITAL SKILLS COACH
export type DigitalSkillModuleId =
  | 'smartphone_basics'
  | 'using_email'
  | 'browsing_internet'
  | 'online_applications'
  | 'digital_payments_safety'
  | 'spotting_scams'
  | 'gov_online_services';

export interface CoachProgressRecord {
  completedModuleIds: DigitalSkillModuleId[];
  quizScores: Record<string, { score: number; total: number }>;
  updatedAt: string;
}

export interface CoachHelpResponse {
  explanation: string;
  practiceTip: string;
  safetyReminder: string;
}

// 5. JANAVANI ALERT HUB
export type AlertCategory =
  | 'weather'
  | 'disaster'
  | 'public_safety'
  | 'government'
  | 'education'
  | 'employment';

export interface PublicAlertItem {
  id: string;
  title: string;
  category: AlertCategory;
  location: string;
  simpleSummary: string;
  sourceName: string;
  officialUrl: string;
  publishedDate: string;
  validUntil?: string;
  status: 'active' | 'expired' | 'check_official';
  verificationStatus: 'verified_official' | 'advisory_summary';
}

export interface AlertHubResponse {
  locationQuery: string;
  categoryFilter: string;
  weatherSummary?: WeatherResult;
  alerts: PublicAlertItem[];
  sources: SourceLink[];
  honestyNotice: string;
  fetchedAt: string;
}

// 6. SMART REMINDER CENTER
export interface ReminderItem {
  id: string;
  title: string;
  dueDate: string;
  category: 'deadline' | 'task' | 'checklist';
  notes: string;
  completed: boolean;
  createdAt: string;
  updatedAt: string;
}

// 7. GOVERNMENT SERVICE FINDER
export interface ServiceFinderResult {
  summary: string;
  services: Array<{
    name: string;
    department: string;
    eligibility: string;
    requiredDocuments: string[];
    applicationSteps: string[];
    officialUrl: string;
  }>;
  sources: SourceLink[];
  verifiedAt: string;
}

// 8. GRIEVANCE & LETTER ASSISTANT
export interface GrievanceDraftResult {
  subject: string;
  recipientOffice: string;
  letterBody: string;
  language: Language;
  officialPortals: SourceLink[];
  tips: string[];
  generatedAt: string;
}

// 9. SCAM AWARENESS ASSISTANT
export interface ScamAnalysisResult {
  riskAssessment: 'high_risk' | 'caution' | 'unclear_verify_independently';
  headline: string;
  explanation: string;
  redFlags: string[];
  safeNextSteps: string[];
  reportingResources: SourceLink[];
  safetyDisclaimer: string;
  analyzedAt: string;
}
