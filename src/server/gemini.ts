import { GoogleGenAI, Type, type GenerateContentResponse } from '@google/genai';
import { LANGUAGE_PROMPT_NAMES } from '../data/languages.ts';
import type {
  ActionPlan,
  AlertCategory,
  AlertHubResponse,
  ChatMessage,
  CoachHelpResponse,
  DocumentAnalysis,
  EligibilityResult,
  FormGuideResult,
  GrievanceDraftResult,
  HospitalSearchResult,
  Language,
  LifeJourneyPlan,
  LifeJourneyType,
  ModuleChatMessage,
  PublicAlertItem,
  ScamAnalysisResult,
  ServiceCategoryId,
  ServiceFinderResult,
  SourceLink,
  SourceTrustTier,
  VillageAnswerResult,
  VillageLookupResult,
  VisualFollowUpTurn,
  VisualUnderstandingResult,
  WeatherResult,
} from '../types.ts';

export type AiErrorKind =
  | 'MISSING_CREDENTIALS'
  | 'INVALID_CREDENTIALS'
  | 'QUOTA_EXHAUSTED'
  | 'RATE_LIMIT'
  | 'TIMEOUT'
  | 'TRANSIENT_SERVER'
  | 'BAD_REQUEST'
  | 'CANCELLED'
  | 'UNKNOWN';

export class AiServiceError extends Error {
  readonly kind: AiErrorKind;
  readonly httpStatus: number;

  constructor(kind: AiErrorKind, message: string, httpStatus = 503) {
    super(message);
    this.name = 'AiServiceError';
    this.kind = kind;
    this.httpStatus = httpStatus;
  }
}

const USER_FRIENDLY_FAILURE =
  "We couldn't complete your request right now. Your question is still available. Please try again shortly.";

function isPlaceholderSecret(val: string | undefined): boolean {
  if (!val) return true;
  const trimmed = val.trim();
  if (!trimmed || trimmed.length < 10) return true;
  return (
    trimmed === 'MY_GEMINI_API_KEY' ||
    trimmed.startsWith('MY_') ||
    trimmed.startsWith('YOUR_') ||
    trimmed.includes('REPLACE_ME')
  );
}

function getGeminiConfig(): { configured: boolean; apiKey?: string } {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (isPlaceholderSecret(apiKey)) {
    return { configured: false };
  }
  return { configured: true, apiKey };
}

export function getFallbackProviderConfig(): {
  configured: boolean;
  apiKey?: string;
  baseUrl: string;
  model: string;
} {
  const apiKey = process.env.FALLBACK_AI_API_KEY?.trim();
  const rawBaseUrl = process.env.FALLBACK_AI_BASE_URL?.trim() || 'https://api.openai.com/v1';
  const model = process.env.FALLBACK_AI_MODEL?.trim() || 'gpt-4o-mini';

  let safeBaseUrl = 'https://api.openai.com/v1';
  try {
    const parsed = new URL(rawBaseUrl);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      safeBaseUrl = rawBaseUrl.replace(/\/+$/, '');
    }
  } catch {
    return { configured: false, baseUrl: safeBaseUrl, model };
  }

  if (isPlaceholderSecret(apiKey)) {
    return { configured: false, baseUrl: safeBaseUrl, model };
  }
  return { configured: true, apiKey, baseUrl: safeBaseUrl, model };
}

export function getAiIntegrationStatus(): {
  geminiConfigured: boolean;
  fallbackConfigured: boolean;
  aiConfigured: boolean;
} {
  const geminiConfigured = getGeminiConfig().configured;
  const fallbackConfigured = getFallbackProviderConfig().configured;
  return {
    geminiConfigured,
    fallbackConfigured,
    aiConfigured: geminiConfigured || fallbackConfigured,
  };
}

function createGeminiClient(apiKey: string, apiVersion?: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function classifyAiError(err: unknown): AiErrorKind {
  if (err instanceof AiServiceError) return err.kind;

  const name = (err as { name?: string })?.name ?? '';
  const status = (err as { status?: number; statusCode?: number })?.status ??
    (err as { statusCode?: number })?.statusCode;
  const msg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();

  if (name === 'AbortError' || msg.includes('aborted') || msg.includes('cancelled')) {
    return msg.includes('timed out') || msg.includes('timeout') ? 'TIMEOUT' : 'CANCELLED';
  }
  if (msg.includes('timeout') || msg.includes('timed out')) {
    return 'TIMEOUT';
  }
  if (msg.includes('gemini_api_key is not configured') || msg.includes('api key should be set')) {
    return 'MISSING_CREDENTIALS';
  }
  if (
    status === 401 ||
    status === 403 ||
    msg.includes('api_key_invalid') ||
    msg.includes('api key not valid') ||
    msg.includes('invalid api key') ||
    msg.includes('incorrect api key') ||
    msg.includes('permission_denied') ||
    msg.includes('unauthorized')
  ) {
    return 'INVALID_CREDENTIALS';
  }
  if (
    status === 429 ||
    msg.includes('resource_exhausted') ||
    msg.includes('rate limit') ||
    msg.includes('too many requests')
  ) {
    if (
      msg.includes('quota') ||
      msg.includes('billing') ||
      msg.includes('exceeded your current quota') ||
      msg.includes('insufficient_quota') ||
      msg.includes('limit: 0')
    ) {
      return 'QUOTA_EXHAUSTED';
    }
    return 'RATE_LIMIT';
  }
  if (
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    msg.includes('unavailable') ||
    msg.includes('overloaded') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('fetch failed')
  ) {
    return 'TRANSIENT_SERVER';
  }
  if (status === 400 || status === 404 || msg.includes('invalid_argument') || msg.includes('not_found')) {
    return 'BAD_REQUEST';
  }
  return 'UNKNOWN';
}

function isRetryableKind(kind: AiErrorKind): boolean {
  return kind === 'RATE_LIMIT' || kind === 'TRANSIENT_SERVER' || kind === 'TIMEOUT';
}

function combineSignals(
  timeoutMs: number,
  externalSignal?: AbortSignal
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error('Request timed out'));
  }, timeoutMs);

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason ?? new Error('Request cancelled'));
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

async function withTimeoutPromise<T>(
  work: Promise<T>,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<T> {
  const { signal, cleanup } = combineSignals(timeoutMs, externalSignal);
  try {
    if (signal.aborted) {
      throw signal.reason instanceof Error ? signal.reason : new Error('Request aborted');
    }
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        signal.addEventListener(
          'abort',
          () => {
            const reason = signal.reason;
            reject(reason instanceof Error ? reason : new Error('Request timed out'));
          },
          { once: true }
        );
      }),
    ]);
  } finally {
    cleanup();
  }
}

async function runWithBackoff<T>(
  fn: () => Promise<T>,
  options: { maxRetries: number; timeoutMs: number; signal?: AbortSignal }
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= options.maxRetries; attempt += 1) {
    if (options.signal?.aborted) {
      throw new AiServiceError('CANCELLED', 'Request cancelled.', 499);
    }
    try {
      return await withTimeoutPromise(fn(), options.timeoutMs, options.signal);
    } catch (err) {
      lastError = err;
      const kind = classifyAiError(err);
      // Never retry permanent errors or client cancellations
      if (!isRetryableKind(kind) || attempt === options.maxRetries) {
        throw err;
      }
      const jitter = Math.floor(Math.random() * 200);
      const delayMs = 450 * Math.pow(2, attempt) + jitter;
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, delayMs);
        if (options.signal) {
          const onAbort = () => {
            clearTimeout(t);
            reject(new AiServiceError('CANCELLED', 'Request cancelled.', 499));
          };
          options.signal.addEventListener('abort', onAbort, { once: true });
        }
      });
    }
  }
  throw lastError;
}

const LANGUAGE_NAMES = LANGUAGE_PROMPT_NAMES;

const VALID_NAV_TARGETS = new Set([
  'assistant',
  'village',
  'vision',
  'journeys',
  'coach',
  'alerts',
  'services:government',
  'services:education',
  'services:agriculture',
  'services:employment',
  'services:healthcare',
  'services:business',
  'documents',
  'eligibility',
  'forms',
  'reminders',
  'grievance',
  'scam',
  'dashboard',
]);

function detectScriptLanguage(
  text: string,
  fallback: Language,
  strictUnicodeOnly = false
): Language {
  if (/[\u0C00-\u0C7F]/.test(text)) return 'te';
  if (/[\u0B80-\u0BFF]/.test(text)) return 'ta';
  if (/[\u0C80-\u0CFF]/.test(text)) return 'kn';
  if (/[\u0D00-\u0D7F]/.test(text)) return 'ml';
  if (/[\u0A80-\u0AFF]/.test(text)) return 'gu';
  if (/[\u0A00-\u0A7F]/.test(text)) return 'pa';
  if (/[\u0B00-\u0B7F]/.test(text)) return 'or';
  if (/[\u0600-\u06FF]/.test(text)) return 'ur';

  if (/[\u0980-\u09FF]/.test(text)) {
    if (/[\u09F0\u09F1]/.test(text) || fallback === 'as') return 'as';
    return 'bn';
  }

  if (/[\u0900-\u097F]/.test(text)) {
    if (
      /\u0933/.test(text) ||
      /(आहे|माहिती|तुम्ही|कसे|नाही|सांगा|मदत|योजना आहेत)/.test(text) ||
      fallback === 'mr'
    ) {
      return 'mr';
    }
    return 'hi';
  }

  if (strictUnicodeOnly) {
    return fallback;
  }

  const lower = text.toLowerCase();
  const teluguRomanHints = [
    'ela',
    'cheskovali',
    'cheppandi',
    'kavali',
    'ekkada',
    'ekada',
    'naku',
    'naaku',
    'pathakam',
    'chupinchu',
    'telugu',
  ];
  const hindiRomanHints = [
    'kaise',
    'kya',
    'chahiye',
    'batao',
    'bataiye',
    'madad',
    'kholo',
    'samjhao',
    'hindi',
  ];

  const teHits = teluguRomanHints.filter((w) => new RegExp(`\\b${w}\\b`, 'i').test(lower)).length;
  const hiHits = hindiRomanHints.filter((w) => new RegExp(`\\b${w}\\b`, 'i').test(lower)).length;

  const hasEnglishCue =
    /\b(what|how|where|when|why|who|which|is|are|was|were|can|could|would|should|do|does|did|have|has|the|this|that|for|with|about|from|please|tell|explain|open|show|apply|documents|eligibility|scheme|schemes|hospital|hospitals|weather|scholarship|scholarships|farmer|business|job|jobs|loan)\b/i.test(
      lower
    );

  if (teHits >= 2 || (teHits === 1 && !hasEnglishCue)) {
    return 'te';
  }
  if (hiHits >= 2 || (hiHits === 1 && !hasEnglishCue)) {
    return 'hi';
  }
  if (hasEnglishCue && teHits === 0 && hiHits === 0) {
    return 'en';
  }
  return fallback;
}

function extractSafeSources(response: GenerateContentResponse): SourceLink[] {
  const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return [];

  const seen = new Set<string>();
  const links: SourceLink[] = [];

  for (const chunk of chunks) {
    const uri = chunk?.web?.uri;
    const title = chunk?.web?.title;
    if (typeof uri === 'string' && uri.startsWith('https://') && !seen.has(uri)) {
      seen.add(uri);
      links.push({
        title: typeof title === 'string' && title.trim() ? title.trim() : uri,
        url: uri,
      });
    }
    if (links.length >= 6) break;
  }
  return links;
}

function extractJsonObject<T>(rawText: string): T | null {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate) as T;
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function normalizeGeminiHistory(
  history: ChatMessage[]
): Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> {
  const normalized: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
  for (const m of history.slice(-10)) {
    const role: 'user' | 'model' = m.role === 'user' ? 'user' : 'model';
    const text = (m.content ?? '').trim();
    if (!text) continue;
    if (normalized.length === 0 && role === 'model') {
      continue;
    }
    const prev = normalized[normalized.length - 1];
    if (prev && prev.role === role) {
      prev.parts[0].text = `${prev.parts[0].text}\n${text}`;
    } else {
      normalized.push({ role, parts: [{ text }] });
    }
  }
  // Ensure history ends with 'model' before appending current 'user' message
  if (normalized.length > 0 && normalized[normalized.length - 1].role === 'user') {
    normalized.pop();
  }
  return normalized;
}

async function callFallbackOpenAiCompatible(params: {
  systemInstruction: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  imagePart?: { mimeType: string; data: string };
  jsonMode?: boolean;
  timeoutMs: number;
  signal?: AbortSignal;
}): Promise<string> {
  const cfg = getFallbackProviderConfig();
  if (!cfg.configured || !cfg.apiKey) {
    throw new AiServiceError('MISSING_CREDENTIALS', USER_FRIENDLY_FAILURE, 503);
  }

  const formattedMessages: Array<{ role: string; content: unknown }> = [
    { role: 'system', content: params.systemInstruction },
  ];

  params.messages.forEach((m, idx) => {
    const isLast = idx === params.messages.length - 1;
    if (isLast && params.imagePart && params.imagePart.mimeType.startsWith('image/')) {
      formattedMessages.push({
        role: m.role,
        content: [
          { type: 'text', text: m.content },
          {
            type: 'image_url',
            image_url: {
              url: `data:${params.imagePart.mimeType};base64,${params.imagePart.data}`,
            },
          },
        ],
      });
    } else {
      formattedMessages.push({ role: m.role, content: m.content });
    }
  });

  const body: Record<string, unknown> = {
    model: cfg.model,
    messages: formattedMessages,
  };
  if (params.jsonMode) {
    body.response_format = { type: 'json_object' };
  }

  const { signal, cleanup } = combineSignals(params.timeoutMs, params.signal);
  try {
    const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify(body),
      signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const err = Object.assign(new Error(errText || `Fallback provider error ${res.status}`), {
        status: res.status,
      });
      throw err;
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content?.trim() ?? '';
    if (!content) {
      throw new Error('Fallback AI provider returned an empty response.');
    }
    return content;
  } finally {
    cleanup();
  }
}

interface TextExecutionOptions {
  contents: unknown;
  systemInstruction?: string;
  useGoogleSearch?: boolean;
  responseMimeType?: string;
  responseSchema?: unknown;
  fallbackMessages: Array<{ role: 'user' | 'assistant'; content: string }>;
  fallbackImagePart?: { mimeType: string; data: string };
  timeoutMs?: number;
  signal?: AbortSignal;
}

async function executeWithResilientProviders(
  opts: TextExecutionOptions
): Promise<{ text: string; response?: GenerateContentResponse; provider: string }> {
  const timeoutMs = opts.timeoutMs ?? 24_000;
  const geminiCfg = getGeminiConfig();
  const fallbackCfg = getFallbackProviderConfig();

  let lastKind: AiErrorKind = geminiCfg.configured ? 'UNKNOWN' : 'MISSING_CREDENTIALS';

  if (geminiCfg.configured && geminiCfg.apiKey) {
    const ai = createGeminiClient(geminiCfg.apiKey);

    // Ordered Gemini candidate chain:
    // 1) Primary model with Google Search grounding (if requested)
    // 2) Primary model without Google Search (handles search-grounding quota/tool limits)
    // 3) High-throughput secondary Gemini model (gemini-3.1-flash-lite)
    const candidates: Array<{ model: string; withSearch: boolean; retries: number }> = [];
    if (opts.useGoogleSearch) {
      candidates.push({ model: 'gemini-4-hydrogen', withSearch: true, retries: 1 });
    }
    candidates.push({ model: 'gemini-4-hydrogen', withSearch: false, retries: 2 });
    candidates.push({ model: 'gemini-3.1-flash-lite', withSearch: false, retries: 1 });

    for (const candidate of candidates) {
      if (opts.signal?.aborted) {
        throw new AiServiceError('CANCELLED', 'Request cancelled.', 499);
      }

      try {
        const config: Record<string, unknown> = {};
        if (opts.systemInstruction) {
          config.systemInstruction = opts.systemInstruction;
        }
        if (candidate.withSearch) {
          config.tools = [{ googleSearch: {} }];
        } else {
          if (opts.responseMimeType) config.responseMimeType = opts.responseMimeType;
          if (opts.responseSchema) config.responseSchema = opts.responseSchema;
        }

        const response = await runWithBackoff(
          () =>
            ai.models.generateContent({
              model: candidate.model,
              contents: opts.contents as Parameters<typeof ai.models.generateContent>[0]['contents'],
              config: Object.keys(config).length > 0 ? config : undefined,
            }),
          {
            maxRetries: candidate.retries,
            timeoutMs,
            signal: opts.signal,
          }
        );

        const text = (response.text ?? '').trim();
        if (text) {
          return { text, response, provider: candidate.model };
        }
      } catch (err) {
        const kind = classifyAiError(err);
        lastKind = kind;
        console.error(
          `[JANAVANI AI] Gemini attempt failed (${candidate.model}, search=${candidate.withSearch}, kind=${kind})`
        );

        if (kind === 'CANCELLED') {
          throw new AiServiceError('CANCELLED', 'Request cancelled.', 499);
        }
        // Do NOT keep retrying other Gemini models on invalid key; jump straight to fallback provider if configured
        if (kind === 'INVALID_CREDENTIALS' || kind === 'MISSING_CREDENTIALS') {
          break;
        }
      }
    }
  }

  // Try configurable external fallback provider ONLY when valid credentials are configured
  if (fallbackCfg.configured) {
    try {
      const text = await runWithBackoff(
        () =>
          callFallbackOpenAiCompatible({
            systemInstruction:
              opts.systemInstruction ||
              'You are JANAVANI AI, a helpful Indian public assistance guide.',
            messages: opts.fallbackMessages,
            imagePart: opts.fallbackImagePart,
            jsonMode: opts.responseMimeType === 'application/json',
            timeoutMs,
            signal: opts.signal,
          }),
        { maxRetries: 1, timeoutMs, signal: opts.signal }
      );
      return { text, provider: 'fallback' };
    } catch (err) {
      const fbKind = classifyAiError(err);
      lastKind = fbKind;
      console.error(`[JANAVANI AI] Fallback provider failed (kind=${fbKind})`);
      if (fbKind === 'CANCELLED') {
        throw new AiServiceError('CANCELLED', 'Request cancelled.', 499);
      }
    }
  }

  // Map final failure cleanly without exposing secrets or backend details
  if (lastKind === 'MISSING_CREDENTIALS') {
    throw new AiServiceError('MISSING_CREDENTIALS', USER_FRIENDLY_FAILURE, 503);
  }
  if (lastKind === 'INVALID_CREDENTIALS') {
    throw new AiServiceError('INVALID_CREDENTIALS', USER_FRIENDLY_FAILURE, 503);
  }
  if (lastKind === 'QUOTA_EXHAUSTED') {
    throw new AiServiceError('QUOTA_EXHAUSTED', USER_FRIENDLY_FAILURE, 503);
  }
  if (lastKind === 'RATE_LIMIT') {
    throw new AiServiceError('RATE_LIMIT', USER_FRIENDLY_FAILURE, 503);
  }
  throw new AiServiceError('TRANSIENT_SERVER', USER_FRIENDLY_FAILURE, 503);
}

function evaluateTrustMetadata(
  sources: SourceLink[],
  reply: string,
  lang: Language
): {
  verifiedAt: string;
  sourceTier: SourceTrustTier;
  uncertaintyNotice?: string;
} {
  const verifiedAt = new Date().toISOString();
  const hasOfficialGov = sources.some((s) => {
    try {
      const host = new URL(s.url).hostname.toLowerCase();
      return (
        host.endsWith('.gov.in') ||
        host.endsWith('.nic.in') ||
        host === 'myscheme.gov.in' ||
        host === 'www.jansamarth.in'
      );
    } catch {
      return false;
    }
  });

  const sourceTier: SourceTrustTier = hasOfficialGov
    ? 'official_gov'
    : sources.length > 0
      ? 'mixed'
      : 'general_ai';

  const mentionsVariableRules =
    /\b(state[- ]specific|may vary|subject to|deadline|verify|official portal)\b/i.test(reply) ||
    /(రాష్ట్ర|మారవచ్చు|అధికారిక|వెబ్‌సైట్)|(राज्य|बदल|आधिकारिक|पोर्टल)/.test(reply);

  let uncertaintyNotice: string | undefined;
  if (sourceTier === 'general_ai' || mentionsVariableRules) {
    uncertaintyNotice =
      lang === 'te'
        ? 'రాష్ట్ర నిబంధనలు మరియు తేదీలు మారవచ్చు. దరఖాస్తు ముందు అధికారిక .gov.in పోర్టల్‌లో నిర్ధారించుకోండి.'
        : lang === 'hi'
          ? 'नियम और अंतिम तिथियां राज्य के अनुसार बदल सकती हैं। आवेदन से पहले आधिकारिक .gov.in पोर्टल पर पुष्टि करें।'
          : 'Rules, income caps, and deadlines can vary by state or season. Confirm current details on the official .gov.in portal.';
  }

  return { verifiedAt, sourceTier, uncertaintyNotice };
}

function shouldUseActionPlan(message: string, explicitActionMode?: boolean): boolean {
  if (explicitActionMode) return true;
  const lower = message.toLowerCase();
  return (
    /\b(i want to apply|how to apply|apply for|step by step|step-by-step|guide me|action plan|start application|scholarship|register for)\b/i.test(
      lower
    ) ||
    /(దరఖాస్తు|దశలవారీ|అప్లై చేయాలి|స్కాలర్‌షిప్ ఎలా)|(आवेदन करना|कदम-दर-कदम|कैसे आवेदन करें|छात्रवृत्ति)/.test(
      message
    )
  );
}

function parseActionPlanBlock(
  rawText: string
): { cleanText: string; actionPlan?: ActionPlan } {
  const match = rawText.match(/\[ACTION_PLAN\]([\s\S]*?)\[\/ACTION_PLAN\]/i);
  if (!match) {
    return { cleanText: rawText };
  }
  const cleanText = rawText
    .replace(/\[ACTION_PLAN\][\s\S]*?\[\/ACTION_PLAN\]/i, '')
    .trim();
  const parsed = extractJsonObject<{
    goal?: unknown;
    steps?: unknown;
    clarifyingQuestions?: unknown;
    matchedSchemes?: unknown;
  }>(match[1]);

  if (!parsed) {
    return { cleanText };
  }

  const steps = Array.isArray(parsed.steps)
    ? parsed.steps
        .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        .slice(0, 6)
    : [];
  const clarifyingQuestions = Array.isArray(parsed.clarifyingQuestions)
    ? parsed.clarifyingQuestions
        .filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
        .slice(0, 3)
    : [];
  const matchedSchemes = Array.isArray(parsed.matchedSchemes)
    ? parsed.matchedSchemes
        .map((item) => {
          const obj = item as Record<string, unknown>;
          const name = typeof obj?.name === 'string' ? obj.name.trim() : '';
          if (!name) return null;
          const urlRaw = typeof obj?.officialUrl === 'string' ? obj.officialUrl.trim() : '';
          return {
            name,
            eligibilitySummary:
              typeof obj?.eligibilitySummary === 'string' ? obj.eligibilitySummary.trim() : '',
            documents: Array.isArray(obj?.documents)
              ? obj.documents.filter((d): d is string => typeof d === 'string' && d.trim().length > 0).slice(0, 6)
              : [],
            officialUrl: urlRaw.startsWith('https://') ? urlRaw : 'https://www.myscheme.gov.in/',
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null)
        .slice(0, 3)
    : [];

  if (steps.length === 0 && matchedSchemes.length === 0) {
    return { cleanText };
  }

  return {
    cleanText,
    actionPlan: {
      goal: typeof parsed.goal === 'string' && parsed.goal.trim() ? parsed.goal.trim() : 'Citizen Action Plan',
      steps,
      clarifyingQuestions,
      matchedSchemes,
      requiresUserApproval: true,
    },
  };
}

export async function chatWithJanavani(params: {
  message: string;
  selectedLanguage: Language;
  simpleMode: boolean;
  category?: ServiceCategoryId;
  actionMode?: boolean;
  history: ChatMessage[];
  signal?: AbortSignal;
}): Promise<{
  reply: string;
  detectedLanguage: Language;
  sources: SourceLink[];
  navigationTarget?: string;
  verifiedAt: string;
  sourceTier: SourceTrustTier;
  uncertaintyNotice?: string;
  actionPlan?: ActionPlan;
}> {
  const detectedLang = detectScriptLanguage(params.message, params.selectedLanguage);
  const enableActionPlan = shouldUseActionPlan(params.message, params.actionMode);

  const systemInstruction = `You are JANAVANI AI ("Your Voice. Your Language. Your Access."), a trusted, warm, accurate Indian public-service assistant built to help citizens access government schemes, education scholarships, agriculture support, jobs, healthcare, and small business services.

CRITICAL LANGUAGE RULES:
1. Respond naturally and respectfully in ${LANGUAGE_NAMES[detectedLang]} (using its native script: Telugu, Hindi, Tamil, Kannada, Malayalam, Bengali, Marathi, Gujarati, Punjabi, Odia, Urdu, Assamese, or English).
2. If the user writes in another Indian language script (e.g., Tamil, Kannada, Malayalam, Bengali, Marathi, Gujarati, Punjabi, Odia, Urdu, Assamese, Telugu, Hindi) or clearly requests a reply in a specific supported language, reply strictly in that language's native script.
3. Keep full conversation context even if the user switched languages between turns.
4. Selected UI language preference is ${LANGUAGE_NAMES[params.selectedLanguage]}. Detected input language is ${LANGUAGE_NAMES[detectedLang]}.

PLAIN-LANGUAGE & ACCURACY RULES:
- Simple Language Mode is ${params.simpleMode ? 'ON: Explain everything in very simple, everyday household/village language. Use short sentences, numbered steps, and zero bureaucratic jargon.' : 'OFF: Provide thorough, structured citizen guidance with clear step-by-step details.'}
- Always provide factual, verified information grounded in Indian public portals (like myscheme.gov.in, pmkisan.gov.in, scholarships.gov.in, pmjay.gov.in, udyamregistration.gov.in, ncs.gov.in). Never invent fake scheme amounts, fake deadlines, or unverified phone numbers. If state-specific rules vary, say so honestly.
- Include concise bullet points for: Benefit, Eligibility, Required Documents, and Where to Apply.

VOICE-FIRST NAVIGATION CAPABILITY:
If and ONLY IF the user is explicitly asking to open, go to, switch to, or view a section of the JANAVANI AI website (for example: "Open Agriculture", "Go to Healthcare", "Open Reminders", "Open Scam Checker", "Open Grievance", "Open Dashboard", "వ్యవసాయ పేజీ ఓపెన్ చెయ్యి", "दस्तावेज़ समझाओ वाला पेज खोलो"), include ONE tag on the very first line in this exact format:
[NAV:target]
Valid targets are ONLY:
- assistant
- village
- vision
- journeys
- coach
- alerts
- services:government
- services:education
- services:agriculture
- services:employment
- services:healthcare
- services:business
- documents
- eligibility
- forms
- reminders
- grievance
- scam
- dashboard
Then write a brief, helpful spoken confirmation in the user's language on the next line. If the user is simply asking a question (not asking to open/navigate to a section), do NOT include a [NAV:...] tag.${
    enableActionPlan
      ? `

JANAVANI ACTION MODE (GUIDED WORKFLOW):
Because the user is asking for step-by-step action guidance or Action Mode is active, AFTER your normal readable response, append a valid JSON block wrapped strictly inside [ACTION_PLAN] and [/ACTION_PLAN] tags with ALL human-readable fields written in the reply language:
[ACTION_PLAN]
{
  "goal": "Short summary of what the citizen wants to accomplish",
  "clarifyingQuestions": ["Short follow-up option 1", "Short follow-up option 2"],
  "steps": ["Step 1 ...", "Step 2 ...", "Step 3 ...", "Step 4 ..."],
  "matchedSchemes": [
    {
      "name": "Official Scheme / Portal Name",
      "eligibilitySummary": "Who qualifies briefly",
      "documents": ["Aadhaar Card", "..."],
      "officialUrl": "https://..."
    }
  ]
}
[/ACTION_PLAN]
Never use fake URLs — only real https://*.gov.in or official portals.`
      : ''
  }`;

  const geminiHistory = normalizeGeminiHistory(params.history);
  const contextPrefix = params.category
    ? `[Active Service Category Context: ${params.category}] `
    : '';
  const userTurnText = `${contextPrefix}${params.message}`;

  const fallbackHistory = params.history.slice(-10).map((m) => ({
    role: m.role === 'user' ? ('user' as const) : ('assistant' as const),
    content: m.content,
  }));

  const { text, response } = await executeWithResilientProviders({
    contents: [
      ...geminiHistory,
      {
        role: 'user',
        parts: [{ text: userTurnText }],
      },
    ],
    systemInstruction,
    useGoogleSearch: true,
    fallbackMessages: [...fallbackHistory, { role: 'user', content: userTurnText }],
    timeoutMs: 24_000,
    signal: params.signal,
  });

  let rawText = text;
  let navigationTarget: string | undefined;
  const navMatch = rawText.match(/^\[NAV:([a-z:]+)\]\s*/i);
  if (navMatch) {
    const candidate = navMatch[1].toLowerCase();
    if (VALID_NAV_TARGETS.has(candidate)) {
      navigationTarget = candidate;
    }
    rawText = rawText.replace(/^\[NAV:[a-z:]+\]\s*/i, '').trim();
  }

  const { cleanText, actionPlan } = parseActionPlanBlock(rawText);
  rawText = cleanText;

  if (!rawText) {
    throw new AiServiceError('TRANSIENT_SERVER', USER_FRIENDLY_FAILURE, 503);
  }

  const finalLang = detectScriptLanguage(rawText, detectedLang, true);
  const sources = response ? extractSafeSources(response) : [];
  const trust = evaluateTrustMetadata(sources, rawText, finalLang);

  return {
    reply: rawText,
    detectedLanguage: finalLang,
    sources,
    navigationTarget,
    verifiedAt: trust.verifiedAt,
    sourceTier: trust.sourceTier,
    uncertaintyNotice: trust.uncertaintyNotice,
    actionPlan,
  };
}

function normalizeTranscriptOutput(raw: string): string {
  const cleaned = raw.trim().replace(/^["']|["']$/g, '').trim();
  if (
    !cleaned ||
    /^no_speech$/i.test(cleaned) ||
    /^\[?(silence|no speech|inaudible|background noise)\]?$/i.test(cleaned) ||
    /^\d{1,2}:\d{2}(:\d{2})?$/.test(cleaned)
  ) {
    return '';
  }
  return cleaned;
}

async function callFallbackAudioTranscription(params: {
  audioBase64: string;
  mimeType: string;
  timeoutMs: number;
  signal?: AbortSignal;
}): Promise<string> {
  const cfg = getFallbackProviderConfig();
  if (!cfg.configured || !cfg.apiKey) {
    throw new AiServiceError('MISSING_CREDENTIALS', USER_FRIENDLY_FAILURE, 503);
  }

  const ext = params.mimeType.includes('mp4') || params.mimeType.includes('m4a')
    ? 'mp4'
    : params.mimeType.includes('ogg')
      ? 'ogg'
      : params.mimeType.includes('wav')
        ? 'wav'
        : params.mimeType.includes('mpeg')
          ? 'mp3'
          : 'webm';

  const bytes = Buffer.from(params.audioBase64, 'base64');
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: params.mimeType }), `recording.${ext}`);
  form.append('model', process.env.FALLBACK_STT_MODEL?.trim() || 'whisper-1');

  const { signal, cleanup } = combineSignals(params.timeoutMs, params.signal);
  try {
    const res = await fetch(`${cfg.baseUrl}/audio/transcriptions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: form,
      signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw Object.assign(new Error(errText || `Fallback STT error ${res.status}`), {
        status: res.status,
      });
    }
    const data = (await res.json()) as { text?: string };
    return (data.text ?? '').trim();
  } finally {
    cleanup();
  }
}

export async function transcribeVoice(params: {
  audioBase64: string;
  mimeType: string;
  preferredLanguage: Language;
  signal?: AbortSignal;
}): Promise<{ transcript: string; detectedLanguage: Language }> {
  const geminiCfg = getGeminiConfig();
  const fallbackCfg = getFallbackProviderConfig();
  if (!geminiCfg.configured && !fallbackCfg.configured) {
    throw new AiServiceError('MISSING_CREDENTIALS', USER_FRIENDLY_FAILURE, 503);
  }

  const prompt = `Listen carefully to the full audio recording and transcribe the speaker's exact words verbatim in the language actually spoken.
Rules:
- Support all 13 Indian languages automatically: Telugu, Hindi, English, Tamil, Kannada, Malayalam, Bengali, Marathi, Gujarati, Punjabi, Odia, Urdu, and Assamese.
- Write in the authentic native script of the spoken language (e.g., తెలుగు, हिन्दी, தமிழ், ಕನ್ನಡ, മലയാളം, বাংলা, मराठी, ગુજરાતી, ਪੰਜਾਬੀ, ଓଡ଼ିଆ, اردو, অসমীয়া, or English).
- Do NOT translate the speech into another language.
- UI language context (use only if audio is ambiguous): ${LANGUAGE_NAMES[params.preferredLanguage]}.
- If the recording contains only silence or unintelligible background noise with no spoken words, output ONLY: NO_SPEECH
- Otherwise output ONLY the clean transcribed text, nothing else.`;

  const normalizedMime =
    params.mimeType === 'audio/x-m4a' || params.mimeType === 'audio/m4a'
      ? 'audio/mp4'
      : params.mimeType;

  let lastKind: AiErrorKind = geminiCfg.configured ? 'UNKNOWN' : 'MISSING_CREDENTIALS';

  if (geminiCfg.configured && geminiCfg.apiKey) {
    const betaAi = createGeminiClient(geminiCfg.apiKey, 'v1beta');
    const stdAi = createGeminiClient(geminiCfg.apiKey);
    const candidates: Array<{ model: string; client: GoogleGenAI }> = [
      { model: 'gemini-3.5-transcribe', client: betaAi },
      { model: 'gemini-3.1-flash-lite', client: stdAi },
      { model: 'gemini-4-hydrogen', client: stdAi },
    ];

    for (const { model, client: ai } of candidates) {
      if (params.signal?.aborted) {
        throw new AiServiceError('CANCELLED', 'Request cancelled.', 499);
      }
      try {
        const response = await runWithBackoff(
          () =>
            ai.models.generateContent({
              model,
              contents: {
                parts: [
                  {
                    inlineData: {
                      mimeType: normalizedMime,
                      data: params.audioBase64,
                    },
                  },
                  { text: prompt },
                ],
              },
            }),
          { maxRetries: 1, timeoutMs: 24_000, signal: params.signal }
        );

        const raw = (response.text ?? '').trim();
        if (!raw) {
          if (model === 'gemini-3.5-transcribe') {
            throw new AiServiceError(
              'BAD_REQUEST',
              'No clear speech was detected in the recording. Please tap the microphone and speak clearly.',
              400
            );
          }
          continue;
        }
        const transcript = normalizeTranscriptOutput(raw);
        if (!transcript) {
          throw new AiServiceError(
            'BAD_REQUEST',
            'No clear speech was detected in the recording. Please tap the microphone and speak clearly.',
            400
          );
        }
        return {
          transcript,
          detectedLanguage: detectScriptLanguage(transcript, params.preferredLanguage),
        };
      } catch (err) {
        if (err instanceof AiServiceError && err.kind === 'BAD_REQUEST') {
          throw err;
        }
        lastKind = classifyAiError(err);
        console.error(`[JANAVANI AI] Audio transcription failed (${model}, kind=${lastKind})`);
        if (lastKind === 'CANCELLED') {
          throw new AiServiceError('CANCELLED', 'Request cancelled.', 499);
        }
        if (lastKind === 'INVALID_CREDENTIALS' || lastKind === 'MISSING_CREDENTIALS') {
          break;
        }
      }
    }
  }

  if (fallbackCfg.configured) {
    try {
      const raw = await runWithBackoff(
        () =>
          callFallbackAudioTranscription({
            audioBase64: params.audioBase64,
            mimeType: normalizedMime,
            timeoutMs: 24_000,
            signal: params.signal,
          }),
        { maxRetries: 1, timeoutMs: 24_000, signal: params.signal }
      );
      const transcript = normalizeTranscriptOutput(raw);
      if (!transcript) {
        throw new AiServiceError(
          'BAD_REQUEST',
          'No clear speech was detected in the recording. Please tap the microphone and speak clearly.',
          400
        );
      }
      return {
        transcript,
        detectedLanguage: detectScriptLanguage(transcript, params.preferredLanguage),
      };
    } catch (err) {
      if (err instanceof AiServiceError && err.kind === 'BAD_REQUEST') {
        throw err;
      }
      lastKind = classifyAiError(err);
      if (lastKind === 'CANCELLED') {
        throw new AiServiceError('CANCELLED', 'Request cancelled.', 499);
      }
    }
  }

  throw new AiServiceError(
    lastKind,
    'Could not transcribe the recording right now. Please try speaking again or type your question.',
    503
  );
}

export async function synthesizeSpeech(params: {
  text: string;
  language: Language;
  signal?: AbortSignal;
}): Promise<{ audioBase64: string; mimeType: string }> {
  const geminiCfg = getGeminiConfig();
  if (!geminiCfg.configured || !geminiCfg.apiKey) {
    throw new AiServiceError('MISSING_CREDENTIALS', USER_FRIENDLY_FAILURE, 503);
  }

  const cleanText = params.text
    .replace(/\[NAV:[^\]]+\]/gi, '')
    .replace(/[*_`#>]/g, ' ')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1800);

  if (!cleanText) {
    throw new AiServiceError('BAD_REQUEST', 'No readable text provided for speech synthesis.', 400);
  }

  const styleHint = `Warm, clear, respectful ${LANGUAGE_NAMES[params.language]} public service assistant`;

  const betaAi = createGeminiClient(geminiCfg.apiKey, 'v1beta');
  const attempts: Array<{
    model: string;
    withSpeechMetadata: boolean;
  }> = [
    { model: 'gemini-3.8-flash-lite-tts', withSpeechMetadata: true },
    { model: 'gemini-3.8-flash-lite-tts', withSpeechMetadata: false },
    { model: 'gemini-3.8-flash-tts', withSpeechMetadata: false },
  ];

  let lastKind: AiErrorKind = 'UNKNOWN';
  for (const attempt of attempts) {
    if (params.signal?.aborted) {
      throw new AiServiceError('CANCELLED', 'Request cancelled.', 499);
    }
    try {
      const part: Record<string, unknown> = { text: cleanText };
      if (attempt.withSpeechMetadata) {
        part.speechMetadata = { style: styleHint };
      }

      const response = await runWithBackoff(
        () =>
          betaAi.models.generateContent({
            model: attempt.model,
            contents: [
              {
                role: 'user',
                parts: [part as { text: string }],
              },
            ],
            config: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: 'Kore' },
                },
              },
            },
          }),
        { maxRetries: 1, timeoutMs: 18_000, signal: params.signal }
      );

      const audioBase64 = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (audioBase64) {
        return {
          audioBase64,
          mimeType: 'audio/wav',
        };
      }
    } catch (err) {
      lastKind = classifyAiError(err);
      console.error(`[JANAVANI AI] TTS failed (${attempt.model}, kind=${lastKind})`);
      if (lastKind === 'CANCELLED') {
        throw new AiServiceError('CANCELLED', 'Request cancelled.', 499);
      }
      if (lastKind === 'INVALID_CREDENTIALS' || lastKind === 'MISSING_CREDENTIALS') {
        break;
      }
    }
  }

  throw new AiServiceError(lastKind, 'Audio generation is currently unavailable.', 503);
}

export async function explainDocument(params: {
  fileBase64: string;
  mimeType: string;
  fileName: string;
  question?: string;
  language: Language;
  simpleMode: boolean;
  signal?: AbortSignal;
}): Promise<DocumentAnalysis> {
  const prompt = `Analyze the attached uploaded document ("${params.fileName}") for an Indian citizen.
Respond ENTIRELY in ${LANGUAGE_NAMES[params.language]}.
${params.simpleMode ? 'Use very simple, everyday language that anyone can understand without legal or bureaucratic jargon.' : 'Provide clear, structured explanations.'}
${params.question?.trim() ? `Also specifically answer this user question in the summary or action steps: "${params.question.trim()}"` : ''}
Extract key dates, amounts, reference numbers, required documents, required form fields, any visibly blank/missing/incomplete information the citizen still needs to fill in or attach, action steps, and cautions strictly from what is visible in the document. Do not invent information not present in the file.
Return valid JSON matching: { "title": string, "documentType": string, "summary": string, "keyDetails": [{"label": string, "value": string}], "actionSteps": string[], "requiredDocuments": string[], "requiredFields": string[], "missingInformation": string[], "cautions": string[] }.`;

  const { text } = await executeWithResilientProviders({
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: params.mimeType,
            data: params.fileBase64,
          },
        },
        { text: prompt },
      ],
    },
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        documentType: { type: Type.STRING },
        summary: { type: Type.STRING },
        keyDetails: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              label: { type: Type.STRING },
              value: { type: Type.STRING },
            },
            required: ['label', 'value'],
          },
        },
        actionSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
        requiredDocuments: { type: Type.ARRAY, items: { type: Type.STRING } },
        requiredFields: { type: Type.ARRAY, items: { type: Type.STRING } },
        missingInformation: { type: Type.ARRAY, items: { type: Type.STRING } },
        cautions: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: [
        'title',
        'documentType',
        'summary',
        'keyDetails',
        'actionSteps',
        'requiredDocuments',
        'requiredFields',
        'missingInformation',
        'cautions',
      ],
    },
    fallbackMessages: [{ role: 'user', content: prompt }],
    fallbackImagePart: params.mimeType.startsWith('image/')
      ? { mimeType: params.mimeType, data: params.fileBase64 }
      : undefined,
    timeoutMs: 32_000,
    signal: params.signal,
  });

  const parsed = extractJsonObject<DocumentAnalysis>(text);
  if (!parsed) {
    throw new AiServiceError('TRANSIENT_SERVER', USER_FRIENDLY_FAILURE, 503);
  }
  return {
    ...parsed,
    requiredFields: Array.isArray(parsed.requiredFields) ? parsed.requiredFields : [],
    missingInformation: Array.isArray(parsed.missingInformation) ? parsed.missingInformation : [],
    extractedAt: new Date().toISOString(),
    privacyNotice:
      params.language === 'te'
        ? 'మెమరీలో మాత్రమే పరిశీలించబడింది — మీ ఫైల్ సర్వర్‌లో సేవ్ చేయబడలేదు.'
        : params.language === 'hi'
          ? 'केवल अस्थायी मेमोरी में जांचा गया — आपकी फ़ाइल सर्वर पर सेव नहीं की गई।'
          : 'Processed in memory only — your uploaded file is not stored on our server.',
  };
}

export async function checkEligibility(params: {
  state: string;
  age: number;
  occupation: string;
  annualIncome: string;
  categoryGroup: string;
  primaryNeed: string;
  extraNotes?: string;
  language: Language;
  simpleMode: boolean;
  signal?: AbortSignal;
}): Promise<EligibilityResult> {
  const prompt = `You are JANAVANI AI Smart Eligibility Assistant.
Citizen Profile:
- State/UT: ${params.state}
- Age: ${params.age}
- Occupation: ${params.occupation}
- Annual Household Income: ${params.annualIncome}
- Social/Priority Group: ${params.categoryGroup}
- Primary Need: ${params.primaryNeed}
- Additional Context: ${params.extraNotes || 'None'}

Identify 3 to 5 real Indian Central and ${params.state} State government schemes this citizen is likely eligible for (plus note any income/land criteria they must verify on the official portal).
Write ALL text fields in ${LANGUAGE_NAMES[params.language]}.
${params.simpleMode ? 'Use simple, everyday words and short clear sentences.' : ''}

Return ONLY valid JSON matching this exact shape:
{
  "summary": "2-sentence overview of their likely eligibility in ${LANGUAGE_NAMES[params.language]}",
  "schemes": [
    {
      "name": "Official scheme name",
      "level": "Central or State",
      "benefit": "Concrete benefit amount or support",
      "whyEligible": "Why this profile qualifies",
      "requiredDocuments": ["Aadhaar Card", "..."],
      "howToApply": "Clear 1-2 step application path",
      "officialUrl": "https://..."
    }
  ]
}`;

  const { text, response } = await executeWithResilientProviders({
    contents: prompt,
    useGoogleSearch: true,
    responseMimeType: 'application/json',
    fallbackMessages: [{ role: 'user', content: prompt }],
    timeoutMs: 28_000,
    signal: params.signal,
  });

  const sources = response ? extractSafeSources(response) : [];
  const parsed = extractJsonObject<Omit<EligibilityResult, 'sources'>>(text);
  const verifiedAt = new Date().toISOString();
  const hasExtraNotes = Boolean(params.extraNotes && params.extraNotes.trim().length >= 8);
  const incompleteFieldsNote = !hasExtraNotes
    ? params.language === 'te'
      ? 'భూమి రికార్డు, రేషన్ కార్డు లేదా ఆదాయ సర్టిఫికెట్ వంటి అదనపు వివరాలు జతచేస్తే మరింత ఖచ్చితమైన పథకాలు చూపించగలము. తుది అర్హతకు అధికారిక పోర్టల్ ధృవీకరణ అవసరం.'
      : params.language === 'hi'
        ? 'भूमि रिकॉर्ड, राशन कार्ड या आय प्रमाण पत्र जैसी अतिरिक्त जानकारी देने पर परिणाम और सटीक होंगे। अंतिम पात्रता के लिए आधिकारिक पोर्टल पर सत्यापन आवश्यक है।'
        : 'Add specific context (such as landholding, ration card type, or course details) to refine matches. Official portal verification of income and category documents is required.'
    : undefined;

  if (!parsed || !Array.isArray(parsed.schemes)) {
    return {
      summary: text || 'Eligibility guidance ready.',
      schemes: [],
      sources,
      incompleteFieldsNote,
      officialVerificationRequired: true,
      verifiedAt,
    };
  }

  return {
    summary: parsed.summary,
    schemes: parsed.schemes.map((s) => ({
      ...s,
      officialUrl:
        typeof s.officialUrl === 'string' && s.officialUrl.startsWith('https://')
          ? s.officialUrl
          : 'https://www.myscheme.gov.in',
    })),
    sources,
    incompleteFieldsNote,
    officialVerificationRequired: true,
    verifiedAt,
  };
}

export async function explainFormGuide(params: {
  formName: string;
  specificQuestion?: string;
  language: Language;
  simpleMode: boolean;
  signal?: AbortSignal;
}): Promise<FormGuideResult> {
  const prompt = `You are JANAVANI AI Form Assistant helping an Indian citizen understand and fill out "${params.formName}".
${params.specificQuestion?.trim() ? `Specific user question/field: "${params.specificQuestion.trim()}"` : ''}
Respond ENTIRELY in ${LANGUAGE_NAMES[params.language]}.
${params.simpleMode ? 'Explain every field in very simple everyday language as if helping someone at a village service center.' : 'Provide clear field-by-field instructions.'}
Include the common form fields, what each field means, a realistic sample entry (use clearly marked placeholder example like "Ramesh Kumar" or "12/05/1988"), required documents, and common mistakes to avoid.
Return valid JSON matching: { "formTitle": string, "overview": string, "estimatedTime": string, "requiredDocuments": string[], "fields": [{"fieldName": string, "whatItMeans": string, "exampleValue": string, "tip": string}], "commonMistakes": string[], "officialUrl": string }.`;

  const { text } = await executeWithResilientProviders({
    contents: prompt,
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        formTitle: { type: Type.STRING },
        overview: { type: Type.STRING },
        estimatedTime: { type: Type.STRING },
        requiredDocuments: { type: Type.ARRAY, items: { type: Type.STRING } },
        fields: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              fieldName: { type: Type.STRING },
              whatItMeans: { type: Type.STRING },
              exampleValue: { type: Type.STRING },
              tip: { type: Type.STRING },
            },
            required: ['fieldName', 'whatItMeans', 'exampleValue', 'tip'],
          },
        },
        commonMistakes: { type: Type.ARRAY, items: { type: Type.STRING } },
        officialUrl: { type: Type.STRING },
      },
      required: ['formTitle', 'overview', 'estimatedTime', 'requiredDocuments', 'fields', 'commonMistakes'],
    },
    fallbackMessages: [{ role: 'user', content: prompt }],
    timeoutMs: 26_000,
    signal: params.signal,
  });

  const parsed = extractJsonObject<FormGuideResult>(text);
  if (!parsed) {
    throw new AiServiceError('TRANSIENT_SERVER', USER_FRIENDLY_FAILURE, 503);
  }
  if (parsed.officialUrl && !parsed.officialUrl.startsWith('https://')) {
    parsed.officialUrl = undefined;
  }
  return {
    ...parsed,
    verifiedAt: new Date().toISOString(),
  };
}

export async function lookupHospitals(params: {
  location: string;
  language: Language;
  signal?: AbortSignal;
}): Promise<HospitalSearchResult> {
  const prompt = `Find verified government hospitals, Community Health Centres (CHCs), Primary Health Centres (PHCs), and Ayushman Bharat (PM-JAY) empanelled hospitals in or near "${params.location}", India.
Write the summary and notes in ${LANGUAGE_NAMES[params.language]}.
Return ONLY valid JSON:
{
  "summary": "Brief guidance on nearby public hospitals and how to verify PM-JAY empanelment at hospitals.pmjay.gov.in",
  "facilities": [
    {
      "name": "Hospital / Health Centre name",
      "type": "Government District Hospital / Medical College / CHC / Ayushman Empanelled",
      "notes": "Key departments or verified address/details"
    }
  ]
}`;

  const { text, response } = await executeWithResilientProviders({
    contents: prompt,
    useGoogleSearch: true,
    responseMimeType: 'application/json',
    fallbackMessages: [{ role: 'user', content: prompt }],
    timeoutMs: 24_000,
    signal: params.signal,
  });

  const sources = response ? extractSafeSources(response) : [];
  const verifiedAt = new Date().toISOString();
  const parsed = extractJsonObject<Omit<HospitalSearchResult, 'sources'>>(text);
  if (!parsed || !Array.isArray(parsed.facilities)) {
    return {
      summary: text || 'Hospital directory search completed.',
      facilities: [],
      sources,
      verifiedAt,
    };
  }
  return {
    summary: parsed.summary,
    facilities: parsed.facilities,
    sources,
    verifiedAt,
  };
}

function sanitizeOfficialUrl(url: unknown, fallback = 'https://www.india.gov.in/'): string {
  if (typeof url === 'string') {
    const trimmed = url.trim();
    if (trimmed.startsWith('https://')) {
      return trimmed;
    }
  }
  return fallback;
}

// 1. MY VILLAGE AI
export async function lookupVillageServices(params: {
  state: string;
  district: string;
  village: string;
  language: Language;
  simpleMode: boolean;
  signal?: AbortSignal;
}): Promise<VillageLookupResult> {
  const locationLabel = `${params.village}, ${params.district} district, ${params.state}, India`;
  const prompt = `You are JANAVANI AI "My Village AI", a strictly factual Indian local public-service directory guide for "${locationLabel}".
Write ALL human-readable fields in ${LANGUAGE_NAMES[params.language]}.
${params.simpleMode ? 'Use very simple everyday words without bureaucratic jargon.' : ''}

STRICT ANTI-HALLUCINATION RULES:
- NEVER invent fake village clinics, fake phone numbers, fake timings, or unverified local officials.
- Include local hospitals/PHC/CHC/District Hospital, government schools/colleges, Gram Sachivalayam / Panchayat / Tehsil / CSC offices, and Post Office / KVK ONLY when known from real public records or search results for ${params.district}, ${params.state}.
- For "timings" and "contactInfo", ONLY provide exact hours or phone numbers if confirmed from verified government records (or national toll-free lines like 108/112/104); otherwise write "Verify locally / check official state portal".
- Include 2-4 relevant ${params.state} State and Central government schemes citizens in ${params.district} can access, with verified https://*.gov.in or official URLs.

Return ONLY valid JSON matching:
{
  "overview": "2-sentence factual overview of public services in ${params.village} / ${params.district}, ${params.state}",
  "facilities": [
    {
      "name": "Real facility or district/block public service office",
      "category": "hospital | school | government_office | public_service",
      "details": "Services offered and location context",
      "timings": "Verified hours or Verify locally",
      "contactInfo": "Verified helpline/contact or Verify locally",
      "officialUrl": "https://..."
    }
  ],
  "localSchemes": [
    {
      "name": "Scheme name",
      "level": "State or Central",
      "summary": "Benefit and who qualifies",
      "howToAccess": "Where to apply (local Panchayat/CSC/MeeSeva or official portal)",
      "officialUrl": "https://..."
    }
  ]
}`;

  const { text, response } = await executeWithResilientProviders({
    contents: prompt,
    useGoogleSearch: true,
    responseMimeType: 'application/json',
    fallbackMessages: [{ role: 'user', content: prompt }],
    timeoutMs: 28_000,
    signal: params.signal,
  });

  const sources = response ? extractSafeSources(response) : [];
  const trust = evaluateTrustMetadata(sources, text, params.language);
  const parsed = extractJsonObject<{
    overview?: string;
    facilities?: Array<{
      name?: string;
      category?: string;
      details?: string;
      timings?: string;
      contactInfo?: string;
      officialUrl?: string;
    }>;
    localSchemes?: Array<{
      name?: string;
      level?: string;
      summary?: string;
      howToAccess?: string;
      officialUrl?: string;
    }>;
  }>(text);

  const validCats = new Set(['hospital', 'school', 'government_office', 'public_service']);
  const facilities = Array.isArray(parsed?.facilities)
    ? parsed.facilities
        .filter((f) => typeof f?.name === 'string' && f.name.trim())
        .map((f) => ({
          name: f.name!.trim(),
          category: (validCats.has(f.category ?? '') ? f.category : 'public_service') as
            | 'hospital'
            | 'school'
            | 'government_office'
            | 'public_service',
          details: typeof f.details === 'string' ? f.details.trim() : '',
          timings: typeof f.timings === 'string' && f.timings.trim() ? f.timings.trim() : undefined,
          contactInfo:
            typeof f.contactInfo === 'string' && f.contactInfo.trim() ? f.contactInfo.trim() : undefined,
          officialUrl:
            typeof f.officialUrl === 'string' && f.officialUrl.startsWith('https://')
              ? f.officialUrl.trim()
              : undefined,
        }))
        .slice(0, 8)
    : [];

  const localSchemes = Array.isArray(parsed?.localSchemes)
    ? parsed.localSchemes
        .filter((s) => typeof s?.name === 'string' && s.name.trim())
        .map((s) => ({
          name: s.name!.trim(),
          level: typeof s.level === 'string' && s.level.trim() ? s.level.trim() : 'Central / State',
          summary: typeof s.summary === 'string' ? s.summary.trim() : '',
          howToAccess: typeof s.howToAccess === 'string' ? s.howToAccess.trim() : '',
          officialUrl: sanitizeOfficialUrl(s.officialUrl, 'https://www.myscheme.gov.in/'),
        }))
        .slice(0, 6)
    : [];

  const verificationNotice =
    params.language === 'te'
      ? 'స్థానిక కార్యాలయ సమయాలు మరియు నంబర్లను పంచాయతీ/మీసేవ లేదా అధికారిక రాష్ట్ర పోర్టల్‌లో నిర్ధారించుకోండి.'
      : params.language === 'hi'
        ? 'स्थानीय कार्यालय समय और संपर्क नंबर की पुष्टि पंचायत/जन सेवा केंद्र या आधिकारिक राज्य पोर्टल पर करें।'
        : 'Confirm local office hours and counter contacts directly with your Gram Panchayat / CSC / State portal.';

  return {
    state: params.state,
    district: params.district,
    village: params.village,
    overview: parsed?.overview?.trim() || text || verificationNotice,
    facilities,
    localSchemes,
    sources,
    sourceTier: trust.sourceTier,
    verificationNotice,
    lastVerified: trust.verifiedAt,
  };
}

export async function askVillageAssistant(params: {
  state: string;
  district: string;
  village: string;
  question: string;
  history?: ModuleChatMessage[];
  language: Language;
  simpleMode: boolean;
  signal?: AbortSignal;
}): Promise<VillageAnswerResult> {
  const detectedLang = detectScriptLanguage(params.question, params.language);
  const historyBlock = (params.history ?? [])
    .slice(-6)
    .map((m) => `${m.role === 'user' ? 'Citizen' : 'Assistant'}: ${m.content}`)
    .join('\n');
  const prompt = `Citizen location: ${params.village}, ${params.district} district, ${params.state}, India.
${historyBlock ? `Recent conversation:\n${historyBlock}\n\n` : ''}Citizen question: "${params.question}"

Reply STRICTLY in ${LANGUAGE_NAMES[detectedLang]}.
${params.simpleMode ? 'Use simple everyday words with clear numbered steps.' : ''}
Rule: Never invent fake phone numbers, office addresses, or unverified officials. If local phone/timing data is unavailable, state clearly where to verify (official .gov.in portal or local Gram Panchayat/CSC).`;

  const { text, response } = await executeWithResilientProviders({
    contents: prompt,
    useGoogleSearch: true,
    fallbackMessages: [{ role: 'user', content: prompt }],
    timeoutMs: 24_000,
    signal: params.signal,
  });

  const sources = response ? extractSafeSources(response) : [];
  const trust = evaluateTrustMetadata(sources, text, detectedLang);
  return {
    answer: text,
    detectedLanguage: detectScriptLanguage(text, detectedLang, true),
    sources,
    sourceTier: trust.sourceTier,
    lastVerified: trust.verifiedAt,
  };
}

// 2. SEE & UNDERSTAND (OCR + Visual Analysis + Interactive Follow-up)
export async function analyzeVisualInput(params: {
  fileBase64: string;
  mimeType: string;
  fileName: string;
  question?: string;
  language: Language;
  simpleMode: boolean;
  signal?: AbortSignal;
}): Promise<VisualUnderstandingResult> {
  const prompt = `You are JANAVANI AI "See & Understand", helping an Indian citizen read and understand an uploaded photo, signboard, notice, circular, or form ("${params.fileName}").
Respond with ALL explanation fields in ${LANGUAGE_NAMES[params.language]} (keep "extractedText" verbatim in the original visible script/text).
${params.simpleMode ? 'Explain in very simple, everyday household language.' : ''}
${params.question?.trim() ? `Specific user question: "${params.question.trim()}"` : ''}

CRITICAL QUALITY & HONESTY RULES:
1. First inspect image sharpness, lighting, and legibility.
2. If the image is blurry, blank, too dark, cut off, or text cannot be reliably read, set "readability": "unreadable", set "readabilityMessage" explaining clearly in ${LANGUAGE_NAMES[params.language]} that the image is blurry or unreadable and asking to retake in bright light, and leave extractedText/instructions minimal. NEVER guess or hallucinate unreadable text!
3. If partially readable, set "readability": "partial" and note what parts are unclear.
4. If clear, set "readability": "clear", extract the visible OCR text verbatim into "extractedText", summarize lengthy notices into "plainSummary", identify visible dates/numbers into "visibleDates", list actionable instructions, required documents, and warnings.

Return ONLY valid JSON matching:
{
  "readability": "clear | partial | unreadable",
  "readabilityMessage": "Helpful clarity note or empty string if clear",
  "documentCategory": "Notice / Signboard / Government Form / Letter / Receipt / Unclear Image",
  "detectedTextLanguage": "Language(s) visible on the document",
  "extractedText": "Verbatim OCR text visible in the image",
  "plainSummary": "Simple explanation of what this notice/sign/form means",
  "visibleDates": [{"label": "Last date / Ref / Amount", "value": "Visible value"}],
  "instructions": ["Step 1...", "Step 2..."],
  "requiredDocuments": ["Document mentioned..."],
  "warnings": ["Any deadline, caution, or unreadable section"]
}`;

  const { text } = await executeWithResilientProviders({
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: params.mimeType,
            data: params.fileBase64,
          },
        },
        { text: prompt },
      ],
    },
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        readability: { type: Type.STRING },
        readabilityMessage: { type: Type.STRING },
        documentCategory: { type: Type.STRING },
        detectedTextLanguage: { type: Type.STRING },
        extractedText: { type: Type.STRING },
        plainSummary: { type: Type.STRING },
        visibleDates: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              label: { type: Type.STRING },
              value: { type: Type.STRING },
            },
            required: ['label', 'value'],
          },
        },
        instructions: { type: Type.ARRAY, items: { type: Type.STRING } },
        requiredDocuments: { type: Type.ARRAY, items: { type: Type.STRING } },
        warnings: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: [
        'readability',
        'documentCategory',
        'detectedTextLanguage',
        'extractedText',
        'plainSummary',
        'visibleDates',
        'instructions',
        'requiredDocuments',
        'warnings',
      ],
    },
    fallbackMessages: [{ role: 'user', content: prompt }],
    fallbackImagePart: params.mimeType.startsWith('image/')
      ? { mimeType: params.mimeType, data: params.fileBase64 }
      : undefined,
    timeoutMs: 32_000,
    signal: params.signal,
  });

  const parsed = extractJsonObject<Omit<VisualUnderstandingResult, 'extractedAt' | 'privacyNotice'>>(text);
  if (!parsed) {
    throw new AiServiceError('TRANSIENT_SERVER', USER_FRIENDLY_FAILURE, 503);
  }

  const readability: 'clear' | 'partial' | 'unreadable' =
    parsed.readability === 'unreadable' || parsed.readability === 'partial'
      ? parsed.readability
      : 'clear';

  return {
    ...parsed,
    readability,
    extractedAt: new Date().toISOString(),
    privacyNotice:
      params.language === 'te'
        ? 'మెమరీలో మాత్రమే పరిశీలించబడింది — మీ ఫోటో సర్వర్‌లో సేవ్ చేయబడలేదు.'
        : params.language === 'hi'
          ? 'केवल मेमोरी में जांचा गया — आपकी फोटो सर्वर पर सेव नहीं की गई।'
          : 'Processed in memory only — your photo is never stored on our server.',
  };
}

export async function followUpVisualInput(params: {
  fileBase64: string;
  mimeType: string;
  question: string;
  previousSummary: string;
  history: VisualFollowUpTurn[];
  language: Language;
  simpleMode: boolean;
  signal?: AbortSignal;
}): Promise<{ answer: string; detectedLanguage: Language }> {
  const detectedLang = detectScriptLanguage(params.question, params.language);
  const recentHistory = params.history
    .slice(-4)
    .map((h) => `Q: ${h.question}\nA: ${h.answer}`)
    .join('\n');

  const prompt = `You are answering a follow-up question about the attached uploaded image/document.
Previous summary: ${params.previousSummary}
${recentHistory ? `Recent Q&A:\n${recentHistory}\n` : ''}
Citizen's follow-up question: "${params.question}"

Respond STRICTLY in ${LANGUAGE_NAMES[detectedLang]}.
${params.simpleMode ? 'Use very simple everyday words.' : ''}
Base your answer ONLY on what is visibly present in the attached image. If a requested detail is blurry or not visible in the image, state honestly that it cannot be seen in the photo.`;

  const { text } = await executeWithResilientProviders({
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: params.mimeType,
            data: params.fileBase64,
          },
        },
        { text: prompt },
      ],
    },
    fallbackMessages: [{ role: 'user', content: prompt }],
    fallbackImagePart: params.mimeType.startsWith('image/')
      ? { mimeType: params.mimeType, data: params.fileBase64 }
      : undefined,
    timeoutMs: 24_000,
    signal: params.signal,
  });

  return {
    answer: text,
    detectedLanguage: detectScriptLanguage(text, detectedLang, true),
  };
}

// 3. LIFE EVENT NAVIGATOR
const JOURNEY_LABELS: Record<LifeJourneyType, string> = {
  starting_college: 'Starting College & Higher Education',
  applying_scholarships: 'Applying for Central & State Scholarships',
  searching_job: 'Searching for Employment & Skill Training',
  starting_business: 'Starting a Small Business / MSME',
  moving_city: 'Moving to Another City (Relocation & Citizen IDs)',
};

export async function generateLifeJourneyPlan(params: {
  journeyType: LifeJourneyType;
  stateName: string;
  backgroundNote: string;
  priorityFocus: string;
  language: Language;
  simpleMode: boolean;
  signal?: AbortSignal;
}): Promise<LifeJourneyPlan> {
  const journeyTitle = JOURNEY_LABELS[params.journeyType];
  const prompt = `You are JANAVANI AI "Life Event Navigator" creating a personalized, practical action checklist for an Indian citizen.
Journey: ${journeyTitle}
State / Destination: ${params.stateName}
Citizen details: ${params.backgroundNote || 'General citizen'}
Key priority: ${params.priorityFocus || 'Complete verified guidance'}

Write ALL text fields in ${LANGUAGE_NAMES[params.language]}.
${params.simpleMode ? 'Use simple everyday words and concrete, practical instructions.' : ''}
Provide 5 to 7 sequential checklist steps, realistic eligibility conditions where applicable, required documents, and ONLY real verified official Indian public portal links (https://*.gov.in or official portals).

Return ONLY valid JSON matching:
{
  "title": "Personalized journey plan title",
  "goalSummary": "2-sentence summary tailored to this citizen",
  "eligibilityConditions": ["Condition 1...", "Condition 2..."],
  "requiredDocuments": ["Aadhaar Card", "..."],
  "steps": [
    {
      "id": "step_1",
      "title": "Short step title",
      "instruction": "Clear step-by-step action guidance"
    }
  ],
  "officialLinks": [
    { "title": "Official Portal Name", "url": "https://..." }
  ]
}`;

  const { text, response } = await executeWithResilientProviders({
    contents: prompt,
    useGoogleSearch: true,
    responseMimeType: 'application/json',
    fallbackMessages: [{ role: 'user', content: prompt }],
    timeoutMs: 28_000,
    signal: params.signal,
  });

  const sources = response ? extractSafeSources(response) : [];
  const parsed = extractJsonObject<{
    title?: string;
    goalSummary?: string;
    eligibilityConditions?: string[];
    requiredDocuments?: string[];
    steps?: Array<{ id?: string; title?: string; instruction?: string }>;
    officialLinks?: Array<{ title?: string; url?: string }>;
  }>(text);

  if (!parsed || !Array.isArray(parsed.steps) || parsed.steps.length === 0) {
    throw new AiServiceError('TRANSIENT_SERVER', USER_FRIENDLY_FAILURE, 503);
  }

  const now = new Date().toISOString();
  const safeSteps = parsed.steps
    .filter((s) => typeof s?.title === 'string' && s.title.trim())
    .slice(0, 8)
    .map((s, idx) => ({
      id: typeof s.id === 'string' && s.id.trim() ? s.id.trim() : `step_${idx + 1}`,
      title: s.title!.trim(),
      instruction: typeof s.instruction === 'string' ? s.instruction.trim() : '',
    }));

  const officialLinks: SourceLink[] = Array.isArray(parsed.officialLinks)
    ? parsed.officialLinks
        .filter((l) => typeof l?.url === 'string' && l.url.trim().startsWith('https://'))
        .map((l) => ({
          title: typeof l.title === 'string' && l.title.trim() ? l.title.trim() : l.url!.trim(),
          url: l.url!.trim(),
        }))
        .slice(0, 5)
    : [];

  return {
    id: `j_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    journeyType: params.journeyType,
    title: parsed.title?.trim() || journeyTitle,
    goalSummary: parsed.goalSummary?.trim() || '',
    language: params.language,
    stateName: params.stateName,
    eligibilityConditions: Array.isArray(parsed.eligibilityConditions)
      ? parsed.eligibilityConditions.filter((x) => typeof x === 'string' && x.trim()).slice(0, 6)
      : [],
    requiredDocuments: Array.isArray(parsed.requiredDocuments)
      ? parsed.requiredDocuments.filter((x) => typeof x === 'string' && x.trim()).slice(0, 8)
      : [],
    steps: safeSteps,
    completedStepIds: [],
    officialLinks,
    sources,
    verifiedAt: now,
    updatedAt: now,
  };
}

// 4. DIGITAL SKILLS COACH
export async function explainSkillStep(params: {
  moduleTitle: string;
  currentStepHeading: string;
  userQuestion: string;
  repeatSimply: boolean;
  language: Language;
  signal?: AbortSignal;
}): Promise<CoachHelpResponse> {
  const targetLang = detectScriptLanguage(params.userQuestion || '', params.language);
  const prompt = `You are JANAVANI AI "Digital Skills Coach" teaching a beginner citizen gently and patiently.
Module: ${params.moduleTitle}
Current Step: ${params.currentStepHeading}
Mode: ${params.repeatSimply ? 'Repeat this concept much more slowly using an everyday life analogy.' : `Answer the learner's question: "${params.userQuestion}"`}

Respond STRICTLY in ${LANGUAGE_NAMES[targetLang]}.
CRITICAL SAFETY RULE: NEVER ask the user to type, enter, or share any real banking password, ATM PIN, UPI PIN, card number, or real OTP. Only refer to synthetic demo examples.

Return ONLY valid JSON matching:
{
  "explanation": "Warm, crystal-clear explanation in 2-4 short sentences",
  "practiceTip": "One safe hands-on action the user can try right now",
  "safetyReminder": "Brief reminder keeping their money and data safe"
}`;

  const { text } = await executeWithResilientProviders({
    contents: prompt,
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        explanation: { type: Type.STRING },
        practiceTip: { type: Type.STRING },
        safetyReminder: { type: Type.STRING },
      },
      required: ['explanation', 'practiceTip', 'safetyReminder'],
    },
    fallbackMessages: [{ role: 'user', content: prompt }],
    timeoutMs: 22_000,
    signal: params.signal,
  });

  const parsed = extractJsonObject<CoachHelpResponse>(text);
  if (!parsed || !parsed.explanation) {
    throw new AiServiceError('TRANSIENT_SERVER', USER_FRIENDLY_FAILURE, 503);
  }
  return parsed;
}

// 5. JANAVANI ALERT HUB
export async function fetchGroundedPublicAlerts(params: {
  location: string;
  category: AlertCategory | 'all';
  weatherSummary?: WeatherResult;
  language: Language;
  simpleMode: boolean;
  signal?: AbortSignal;
}): Promise<AlertHubResponse> {
  const todayIso = new Date().toISOString().slice(0, 10);
  const weatherContext = params.weatherSummary
    ? `Live Open-Meteo reading for ${params.weatherSummary.locationName}: ${params.weatherSummary.temperatureC}C, ${params.weatherSummary.conditionLabel}, precipitation ${params.weatherSummary.precipitationMm}mm.`
    : 'No live weather reading attached.';

  const prompt = `You are JANAVANI AI "Alert Hub" aggregating ONLY genuine, official Indian public announcements and advisories.
Location focus: ${params.location}, India
Requested category: ${params.category}
Today's date: ${todayIso}
${weatherContext}

Write ALL human-readable titles and summaries in ${LANGUAGE_NAMES[params.language]}.
${params.simpleMode ? 'Keep summaries simple and easy to act upon.' : ''}

STRICT ANTI-FABRICATION RULES:
- NEVER invent fake cyclones, fake disaster warnings, fake deadlines, or fake recruitment notices!
- Ground every announcement in real Indian public portals: IMD (mausam.imd.gov.in), NDMA (ndma.gov.in), PIB (pib.gov.in), Cyber Dost / I4C (cybercrime.gov.in), NSP (scholarships.gov.in), NTA/UGC, NCS (ncs.gov.in), SSC (ssc.gov.in), UPSC (upsc.gov.in), or State government portals.
- If exact expiration date is unknown or passed before ${todayIso}, set "status": "expired" if dated in the past, or "check_official" if users should verify live dates on the portal.
- Include up to 5 grounded alerts matching the requested category (or mixed across weather, disaster, public_safety, government, education, employment when category is "all").

Return ONLY valid JSON matching:
{
  "alerts": [
    {
      "id": "unique_slug",
      "title": "Factual official announcement or advisory title",
      "category": "weather | disaster | public_safety | government | education | employment",
      "location": "All India or specific State/District",
      "simpleSummary": "Clear 2-sentence explanation for citizens",
      "sourceName": "Official department/portal name",
      "officialUrl": "https://...",
      "publishedDate": "YYYY-MM-DD or Month YYYY",
      "validUntil": "Optional YYYY-MM-DD or empty string",
      "status": "active | expired | check_official",
      "verificationStatus": "verified_official | advisory_summary"
    }
  ]
}`;

  const { text, response } = await executeWithResilientProviders({
    contents: prompt,
    useGoogleSearch: true,
    responseMimeType: 'application/json',
    fallbackMessages: [{ role: 'user', content: prompt }],
    timeoutMs: 28_000,
    signal: params.signal,
  });

  const sources = response ? extractSafeSources(response) : [];
  const fetchedAt = new Date().toISOString();
  const parsed = extractJsonObject<{ alerts?: Array<Partial<PublicAlertItem>> }>(text);

  const validAlertCategories = new Set<AlertCategory>([
    'weather',
    'disaster',
    'public_safety',
    'government',
    'education',
    'employment',
  ]);

  const groundedAlerts: PublicAlertItem[] = Array.isArray(parsed?.alerts)
    ? parsed.alerts
        .filter((a) => typeof a?.title === 'string' && a.title.trim())
        .map((a, idx) => {
          const validUntil = typeof a.validUntil === 'string' ? a.validUntil.trim() : '';
          const isDateExpired = /^\d{4}-\d{2}-\d{2}$/.test(validUntil) && validUntil < todayIso;
          const rawStatus: PublicAlertItem['status'] =
            isDateExpired || a.status === 'expired'
              ? 'expired'
              : a.status === 'active'
                ? 'active'
                : 'check_official';
          const verificationStatus: PublicAlertItem['verificationStatus'] =
            a.verificationStatus === 'verified_official' ? 'verified_official' : 'advisory_summary';

          return {
            id:
              typeof a.id === 'string' && a.id.trim()
                ? a.id.trim().slice(0, 80)
                : `alert_${Date.now()}_${idx}`,
            title: a.title!.trim(),
            category: validAlertCategories.has(a.category as AlertCategory)
              ? (a.category as AlertCategory)
              : 'government',
            location: typeof a.location === 'string' && a.location.trim() ? a.location.trim() : params.location,
            simpleSummary: typeof a.simpleSummary === 'string' ? a.simpleSummary.trim() : '',
            sourceName:
              typeof a.sourceName === 'string' && a.sourceName.trim()
                ? a.sourceName.trim()
                : 'Official Indian Public Portal',
            officialUrl: sanitizeOfficialUrl(a.officialUrl, 'https://pib.gov.in/'),
            publishedDate:
              typeof a.publishedDate === 'string' && a.publishedDate.trim()
                ? a.publishedDate.trim()
                : todayIso,
            validUntil: validUntil || undefined,
            status: rawStatus,
            verificationStatus,
          };
        })
        .slice(0, 6)
    : [];

  // Prepend live Open-Meteo weather card when weather summary exists and category allows weather
  const finalAlerts: PublicAlertItem[] = [...groundedAlerts];
  if (params.weatherSummary && (params.category === 'all' || params.category === 'weather')) {
    const w = params.weatherSummary;
    const isSevere =
      w.precipitationMm >= 5 || w.windKmh >= 40 || w.temperatureC >= 41 || w.conditionLabel.toLowerCase().includes('thunder');
    finalAlerts.unshift({
      id: `live_weather_${w.locationName.toLowerCase().replace(/[^a-z0-9]/g, '_')}`,
      title:
        params.language === 'te'
          ? `${w.locationName} లైవ్ వాతావరణ నివేదిక: ${w.temperatureC}°C (${w.conditionLabel})`
          : params.language === 'hi'
            ? `${w.locationName} लाइव मौसम अपडेट: ${w.temperatureC}°C (${w.conditionLabel})`
            : `${w.locationName} Live Weather Update: ${w.temperatureC}°C (${w.conditionLabel})`,
      category: isSevere ? 'disaster' : 'weather',
      location: `${w.locationName}, ${w.region}`,
      simpleSummary: `${w.advisory} (${w.humidityPercent}% humidity, ${w.windKmh} km/h wind, ${w.precipitationMm} mm precipitation)`,
      sourceName: 'Open-Meteo Weather Telemetry & IMD Reference',
      officialUrl: 'https://mausam.imd.gov.in/',
      publishedDate: todayIso,
      status: 'active',
      verificationStatus: 'verified_official',
    });
  }

  const filtered =
    params.category === 'all'
      ? finalAlerts
      : finalAlerts.filter((a) => a.category === params.category);

  const honestyNotice =
    params.language === 'te'
      ? 'అత్యవసర విపత్తు హెచ్చరికల కోసం ఎల్లప్పుడూ IMD (mausam.imd.gov.in), NDMA (ndma.gov.in) లేదా 112 / 1070 హెల్ప్‌లైన్లను సంప్రదించండి.'
      : params.language === 'hi'
        ? 'आपातकालीन आपदा चेतावनी के लिए हमेशा IMD (mausam.imd.gov.in), NDMA (ndma.gov.in) या 112 / 1070 हेल्पलाइन की जांच करें।'
        : 'For time-critical emergency alerts, verify live bulletins directly on IMD (mausam.imd.gov.in), NDMA (ndma.gov.in), or call 112 / 1070.';

  return {
    locationQuery: params.location,
    categoryFilter: params.category,
    weatherSummary: params.weatherSummary,
    alerts: filtered,
    sources,
    honestyNotice,
    fetchedAt,
  };
}

// 6. MODULE Q&A (Life Event Navigator & Alert Hub independent chats)
export async function answerModuleFollowUp(params: {
  moduleId: 'journeys' | 'alerts';
  question: string;
  contextSummary?: string;
  history?: ModuleChatMessage[];
  language: Language;
  simpleMode: boolean;
  signal?: AbortSignal;
}): Promise<{ answer: string; detectedLanguage: Language; sources: SourceLink[] }> {
  const detectedLang = detectScriptLanguage(params.question, params.language);
  const historyBlock = (params.history ?? [])
    .slice(-6)
    .map((m) => `${m.role === 'user' ? 'Citizen' : 'Assistant'}: ${m.content}`)
    .join('\n');

  const roleDesc =
    params.moduleId === 'journeys'
      ? 'JANAVANI AI Life Event Navigator helping an Indian citizen with college, scholarships, jobs, small business, or city relocation checklists'
      : 'JANAVANI AI Alert Hub helping an Indian citizen understand official public alerts, weather preparedness, scholarships, or recruitment notices';

  const prompt = `You are ${roleDesc}.
${params.contextSummary ? `Active module context:\n${params.contextSummary}\n\n` : ''}${historyBlock ? `Recent conversation in this module:\n${historyBlock}\n\n` : ''}Citizen's question: "${params.question}"

Reply STRICTLY in ${LANGUAGE_NAMES[detectedLang]}.
${params.simpleMode ? 'Use simple everyday words and clear numbered steps.' : ''}
Never invent fake deadlines, phone numbers, or URLs. Point citizens to verified .gov.in portals where verification is needed.`;

  const { text, response } = await executeWithResilientProviders({
    contents: prompt,
    useGoogleSearch: true,
    fallbackMessages: [{ role: 'user', content: prompt }],
    timeoutMs: 24_000,
    signal: params.signal,
  });

  return {
    answer: text,
    detectedLanguage: detectScriptLanguage(text, detectedLang, true),
    sources: response ? extractSafeSources(response) : [],
  };
}

// 7. ON-DEMAND MULTILINGUAL TRANSLATION & LOCALIZATION
export async function translateCitizenText(params: {
  text: string;
  targetLanguage: Language;
  simpleMode: boolean;
  signal?: AbortSignal;
}): Promise<{ translatedText: string; targetLanguage: Language }> {
  const prompt = `Translate and adapt the following citizen-facing guidance into natural, accurate, respectful ${LANGUAGE_NAMES[params.targetLanguage]}.
${params.simpleMode ? 'Use simple everyday words that any rural or urban citizen can understand.' : ''}
Preserve proper names, numbers, dates, and .gov.in URLs accurately. Output ONLY the translated text.

TEXT TO TRANSLATE:
${params.text}`;

  const { text } = await executeWithResilientProviders({
    contents: prompt,
    fallbackMessages: [{ role: 'user', content: prompt }],
    timeoutMs: 22_000,
    signal: params.signal,
  });

  return {
    translatedText: text.trim(),
    targetLanguage: params.targetLanguage,
  };
}

// 8. GOVERNMENT SERVICE FINDER
export async function discoverGovernmentServices(params: {
  query: string;
  location?: string;
  language: Language;
  simpleMode: boolean;
  signal?: AbortSignal;
}): Promise<ServiceFinderResult> {
  const prompt = `You are JANAVANI AI Government Service Finder for Indian citizens.
Need / Topic: "${params.query}"
State / District / Location: "${params.location || 'All India'}"
Write ALL human-readable fields strictly in ${LANGUAGE_NAMES[params.language]}.
${params.simpleMode ? 'Use simple everyday language and concise steps.' : ''}

Identify 2 to 4 real Indian Central or State government schemes/services matching this request. Include eligibility, required documents, application steps, and ONLY real https://*.gov.in or official government portals. Never invent fake URLs or fake benefits.

Return ONLY valid JSON:
{
  "summary": "2-sentence overview in ${LANGUAGE_NAMES[params.language]}",
  "services": [
    {
      "name": "Official Service or Scheme Name",
      "department": "Ministry / State Department",
      "eligibility": "Who can apply",
      "requiredDocuments": ["Aadhaar Card", "..."],
      "applicationSteps": ["Step 1...", "Step 2..."],
      "officialUrl": "https://..."
    }
  ]
}`;

  const { text, response } = await executeWithResilientProviders({
    contents: prompt,
    useGoogleSearch: true,
    responseMimeType: 'application/json',
    fallbackMessages: [{ role: 'user', content: prompt }],
    timeoutMs: 26_000,
    signal: params.signal,
  });

  const sources = response ? extractSafeSources(response) : [];
  const parsed = extractJsonObject<Omit<ServiceFinderResult, 'sources' | 'verifiedAt'>>(text);
  const verifiedAt = new Date().toISOString();

  if (!parsed || !Array.isArray(parsed.services)) {
    return {
      summary: text || 'Service search completed.',
      services: [],
      sources,
      verifiedAt,
    };
  }

  return {
    summary: parsed.summary || '',
    services: parsed.services
      .filter((s) => typeof s?.name === 'string' && s.name.trim())
      .map((s) => ({
        name: s.name.trim(),
        department: typeof s.department === 'string' ? s.department.trim() : 'Government of India',
        eligibility: typeof s.eligibility === 'string' ? s.eligibility.trim() : '',
        requiredDocuments: Array.isArray(s.requiredDocuments) ? s.requiredDocuments.slice(0, 8) : [],
        applicationSteps: Array.isArray(s.applicationSteps) ? s.applicationSteps.slice(0, 6) : [],
        officialUrl: sanitizeOfficialUrl(s.officialUrl, 'https://www.myscheme.gov.in/'),
      }))
      .slice(0, 5),
    sources,
    verifiedAt,
  };
}

// 9. GRIEVANCE & OFFICIAL LETTER ASSISTANT
export async function draftGrievanceLetter(params: {
  issueType: string;
  recipientOffice: string;
  details: string;
  language: Language;
  simpleMode: boolean;
  signal?: AbortSignal;
}): Promise<GrievanceDraftResult> {
  const prompt = `You are JANAVANI AI helping an Indian citizen draft a polite, clear, respectful official letter or public grievance.
Category: ${params.issueType}
Recipient Office: ${params.recipientOffice || 'Concerned Public Authority'}
Citizen Issue Details: ${params.details}

Write ALL text fields ("subject", "recipientOffice", "letterBody", "tips") strictly in ${LANGUAGE_NAMES[params.language]}.
${params.simpleMode ? 'Keep wording straightforward, respectful, and easy to read.' : ''}
Use bracketed placeholders like [Your Name], [Address], [Mobile Number], [Application/Reference Number] where personal info is needed so the user does not leak private IDs before submitting officially.

Return ONLY valid JSON:
{
  "subject": "Clear subject line",
  "recipientOffice": "Formal recipient designation",
  "letterBody": "Complete formatted letter ready to copy, edit, and submit",
  "tips": ["Practical tip 1...", "Practical tip 2..."]
}`;

  const { text } = await executeWithResilientProviders({
    contents: prompt,
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        subject: { type: Type.STRING },
        recipientOffice: { type: Type.STRING },
        letterBody: { type: Type.STRING },
        tips: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: ['subject', 'recipientOffice', 'letterBody', 'tips'],
    },
    fallbackMessages: [{ role: 'user', content: prompt }],
    timeoutMs: 24_000,
    signal: params.signal,
  });

  const parsed = extractJsonObject<{
    subject?: string;
    recipientOffice?: string;
    letterBody?: string;
    tips?: string[];
  }>(text);

  if (!parsed || !parsed.letterBody) {
    throw new AiServiceError('TRANSIENT_SERVER', USER_FRIENDLY_FAILURE, 503);
  }

  return {
    subject: parsed.subject?.trim() || params.issueType,
    recipientOffice: parsed.recipientOffice?.trim() || params.recipientOffice,
    letterBody: parsed.letterBody.trim(),
    language: params.language,
    officialPortals: [
      { title: 'CPGRAMS National Grievance Portal (pgportal.gov.in)', url: 'https://pgportal.gov.in/' },
      { title: 'National Consumer Helpline (consumerhelpline.gov.in)', url: 'https://consumerhelpline.gov.in/' },
      { title: 'India.gov.in Public Grievance Directory', url: 'https://www.india.gov.in/' },
    ],
    tips: Array.isArray(parsed.tips) ? parsed.tips.filter((t) => typeof t === 'string').slice(0, 5) : [],
    generatedAt: new Date().toISOString(),
  };
}

// 10. SCAM AWARENESS ASSISTANT
export async function analyzeScamContent(params: {
  messageText?: string;
  imageBase64?: string;
  imageMimeType?: string;
  language: Language;
  simpleMode: boolean;
  signal?: AbortSignal;
}): Promise<ScamAnalysisResult> {
  const prompt = `You are JANAVANI AI "Scam Awareness Assistant" helping Indian citizens recognize potential digital scams, phishing SMS/WhatsApp messages, fake job offers, fake loan apps, or fraudulent KYC requests.
${params.messageText?.trim() ? `Message / URL text submitted for inspection:\n"${params.messageText.trim()}"\n` : ''}
Respond ENTIRELY in ${LANGUAGE_NAMES[params.language]}.
${params.simpleMode ? 'Use very simple, everyday language.' : ''}

CRITICAL SAFETY POLICY:
- NEVER declare or guarantee that a message is "100% safe" or "definitely genuine" based solely on AI inspection. Even if no obvious red flags appear, classify it conservatively as "unclear_verify_independently" and instruct the user to verify directly via their bank's official number or .gov.in portal.
- Only use "riskAssessment" values: "high_risk", "caution", or "unclear_verify_independently".
- Look for urgency/fear tactics, requests for UPI PIN / OTP / KYC clicks, shortened or lookalike URLs (non-.gov.in / non-official bank domains), lottery/prize promises, or upfront fee demands.

Return ONLY valid JSON:
{
  "riskAssessment": "high_risk | caution | unclear_verify_independently",
  "headline": "Short clear summary headline",
  "explanation": "2-3 sentence clear analysis in ${LANGUAGE_NAMES[params.language]}",
  "redFlags": ["Warning sign 1...", "Warning sign 2..."],
  "safeNextSteps": ["Safe action 1...", "Safe action 2..."]
}`;

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
  if (params.imageBase64 && params.imageMimeType) {
    parts.push({
      inlineData: {
        mimeType: params.imageMimeType,
        data: params.imageBase64,
      },
    });
  }
  parts.push({ text: prompt });

  const { text } = await executeWithResilientProviders({
    contents: { parts },
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        riskAssessment: { type: Type.STRING },
        headline: { type: Type.STRING },
        explanation: { type: Type.STRING },
        redFlags: { type: Type.ARRAY, items: { type: Type.STRING } },
        safeNextSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: ['riskAssessment', 'headline', 'explanation', 'redFlags', 'safeNextSteps'],
    },
    fallbackMessages: [{ role: 'user', content: prompt }],
    fallbackImagePart:
      params.imageBase64 && params.imageMimeType?.startsWith('image/')
        ? { mimeType: params.imageMimeType, data: params.imageBase64 }
        : undefined,
    timeoutMs: 26_000,
    signal: params.signal,
  });

  const parsed = extractJsonObject<{
    riskAssessment?: string;
    headline?: string;
    explanation?: string;
    redFlags?: string[];
    safeNextSteps?: string[];
  }>(text);

  if (!parsed || !parsed.explanation) {
    throw new AiServiceError('TRANSIENT_SERVER', USER_FRIENDLY_FAILURE, 503);
  }

  const riskAssessment: ScamAnalysisResult['riskAssessment'] =
    parsed.riskAssessment === 'high_risk' || parsed.riskAssessment === 'caution'
      ? parsed.riskAssessment
      : 'unclear_verify_independently';

  return {
    riskAssessment,
    headline: parsed.headline?.trim() || 'Suspicious Message Safety Check',
    explanation: parsed.explanation.trim(),
    redFlags: Array.isArray(parsed.redFlags) ? parsed.redFlags.filter((x) => typeof x === 'string').slice(0, 6) : [],
    safeNextSteps: Array.isArray(parsed.safeNextSteps)
      ? parsed.safeNextSteps.filter((x) => typeof x === 'string').slice(0, 6)
      : [],
    reportingResources: [
      { title: 'National Cyber Crime Reporting Portal (cybercrime.gov.in)', url: 'https://cybercrime.gov.in/' },
      { title: 'Sanchar Saathi Chakshu Fraud Reporting (sancharsaathi.gov.in)', url: 'https://sancharsaathi.gov.in/' },
    ],
    safetyDisclaimer:
      params.language === 'te'
        ? 'ముఖ్య గమనిక: AI తనిఖీ ప్రమాద సంకేతాలను మాత్రమే చూపుతుంది; ఏ సందేశం 100% సురక్షితమని హామీ ఇవ్వదు. ఎల్లప్పుడూ అధికారిక బ్యాంక్ లేదా .gov.in ద్వారా నిర్ధారించుకోండి.'
        : params.language === 'hi'
          ? 'महत्वपूर्ण सूचना: AI जांच केवल चेतावनी संकेत दिखाती है; यह किसी संदेश के 100% सुरक्षित होने की गारंटी नहीं दे सकती। हमेशा आधिकारिक बैंक या .gov.in पर जांचें।'
          : 'Important Safety Notice: AI inspection highlights potential warning signs and cannot guarantee any message is safe. Always verify independently through your official bank number or .gov.in portal.',
    analyzedAt: new Date().toISOString(),
  };
}
