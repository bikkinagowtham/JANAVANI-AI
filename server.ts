import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { VALID_LANGUAGE_CODES } from './src/data/languages.ts';
import {
  addMessage,
  addModuleChatMessage,
  clearMessages,
  clearModuleChat,
  createReminder,
  deleteReminder,
  deleteSavedJourney,
  deleteSessionData,
  getAllModuleChats,
  getCoachProgress,
  getMessages,
  getModuleChatMessages,
  getPreferences,
  getReminders,
  getSavedAlerts,
  getSavedJourneys,
  isIsolatedModuleId,
  pruneExpiredSessions,
  removeSavedAlert,
  sanitizeSessionId,
  saveAlertItem,
  saveCoachProgress,
  saveLifeJourney,
  savePreferences,
  updateJourneyStepProgress,
  updateReminder,
} from './src/server/db.ts';
import {
  AiServiceError,
  analyzeScamContent,
  analyzeVisualInput,
  answerModuleFollowUp,
  askVillageAssistant,
  chatWithJanavani,
  checkEligibility,
  classifyAiError,
  discoverGovernmentServices,
  draftGrievanceLetter,
  explainDocument,
  explainFormGuide,
  explainSkillStep,
  fetchGroundedPublicAlerts,
  followUpVisualInput,
  generateLifeJourneyPlan,
  getAiIntegrationStatus,
  lookupHospitals,
  lookupVillageServices,
  synthesizeSpeech,
  transcribeVoice,
  translateCitizenText,
} from './src/server/gemini.ts';
import type {
  AlertCategory,
  DigitalSkillModuleId,
  Language,
  LifeJourneyType,
  ModuleChatId,
  PublicAlertItem,
  ServiceCategoryId,
  VisualFollowUpTurn,
  WeatherResult,
} from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '15mb' }));

const VALID_LANGUAGES = VALID_LANGUAGE_CODES;
const VALID_CATEGORIES = new Set<ServiceCategoryId>([
  'government',
  'education',
  'agriculture',
  'employment',
  'healthcare',
  'business',
]);
const ALLOWED_DOC_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);
const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/mpeg',
  'audio/wav',
  'audio/ogg',
  'audio/aac',
  'audio/m4a',
  'audio/x-m4a',
  'audio/flac',
]);

const FRIENDLY_RETRY_MESSAGE =
  "We couldn't complete your request right now. Your question is still available. Please try again shortly.";

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = (() => {
  const parsed = Number(process.env.JANAVANI_RATE_LIMIT_MAX);
  return Number.isFinite(parsed) && parsed >= 3 && parsed <= 500 ? Math.floor(parsed) : 45;
})();
const rateLimitBuckets = new Map<string, number[]>();

function aiRateLimiter(req: Request, res: Response, next: () => void): void {
  const key = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  const existing = rateLimitBuckets.get(key) ?? [];
  const active = existing.filter((ts) => ts > cutoff);

  if (active.length >= RATE_LIMIT_MAX) {
    const oldest = active[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + RATE_LIMIT_WINDOW_MS - now) / 1000));
    res.setHeader('Retry-After', String(retryAfterSec));
    res.status(429).json({
      error: 'Too many requests in a short time. Please wait a few seconds and try again.',
      errorCode: 'RATE_LIMIT',
    });
    return;
  }

  active.push(now);
  rateLimitBuckets.set(key, active);

  // Prevent unbounded memory growth across many unique IPs
  if (rateLimitBuckets.size > 2000) {
    for (const [bucketKey, stamps] of rateLimitBuckets.entries()) {
      if (stamps.every((ts) => ts <= cutoff)) {
        rateLimitBuckets.delete(bucketKey);
      }
    }
  }
  next();
}

function createRequestAbortSignal(_req: Request, res: Response): AbortSignal {
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) {
      controller.abort(new Error('Client cancelled request'));
    }
  });
  return controller.signal;
}

function sendSafeError(res: Response, err: unknown): void {
  if (res.headersSent) return;

  if (err instanceof AiServiceError) {
    if (err.kind === 'CANCELLED') {
      res.status(499).json({ error: 'Request cancelled.', errorCode: 'CANCELLED' });
      return;
    }
    const status =
      err.kind === 'BAD_REQUEST'
        ? 400
        : err.kind === 'INVALID_CREDENTIALS' || err.kind === 'MISSING_CREDENTIALS'
          ? 503
          : 503;
    const message =
      err.kind === 'BAD_REQUEST' ? err.message : FRIENDLY_RETRY_MESSAGE;
    res.status(status).json({ error: message, errorCode: err.kind });
    return;
  }

  const kind = classifyAiError(err);
  console.error(`[JANAVANI Server Error] kind=${kind}`);

  if (kind === 'CANCELLED') {
    res.status(499).json({ error: 'Request cancelled.', errorCode: 'CANCELLED' });
    return;
  }
  if (kind === 'BAD_REQUEST') {
    res.status(400).json({
      error: 'Please check your input and try again.',
      errorCode: 'BAD_REQUEST',
    });
    return;
  }

  res.status(503).json({
    error: FRIENDLY_RETRY_MESSAGE,
    errorCode: kind,
  });
}

function mapWeatherCode(code: number, lang: Language): { label: string; tip: string } {
  if (code === 0) {
    return lang === 'te'
      ? { label: 'స్పష్టమైన ఆకాశం', tip: 'పంట కోత మరియు ఎరువుల పిచికారీకి అనుకూలమైన వాతావరణం.' }
      : lang === 'hi'
        ? { label: 'साफ आसमान', tip: 'कटाई और खाद छिड़काव के लिए मौसम अनुकूल है।' }
        : { label: 'Clear Sky', tip: 'Suitable conditions for harvesting, drying grain, and scheduled spraying.' };
  }
  if (code >= 1 && code <= 3) {
    return lang === 'te'
      ? { label: 'పాక్షిక మేఘావృతం', tip: 'నేల తేమను పరిశీలించి నీటి పారుదల ప్రణాళిక చేయండి.' }
      : lang === 'hi'
        ? { label: 'हल्के बादल', tip: 'मिट्टी की नमी जांचकर सिंचाई की योजना बनाएं।' }
        : { label: 'Partly Cloudy', tip: 'Moderate evaporation; check topsoil moisture before irrigation.' };
  }
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) {
    return lang === 'te'
      ? { label: 'వర్షపాతం అవకాశం', tip: 'పురుగుమందుల పిచికారీ వాయిదా వేయండి మరియు నీరు నిల్వ కాకుండా డ్రైనేజీ చూడండి.' }
      : lang === 'hi'
        ? { label: 'बारिश की संभावना', tip: 'कीटनाशक छिड़काव टालें और खेत में जल निकासी की व्यवस्था रखें।' }
        : { label: 'Rain Expected', tip: 'Pause pesticide spraying and ensure proper field drainage for standing crops.' };
  }
  if (code >= 95) {
    return lang === 'te'
      ? { label: 'ఉరుములతో వర్షం', tip: 'రైతులు సురక్షిత ప్రాంతంలో ఉండాలి మరియు పంటను రక్షించుకోవాలి.' }
      : lang === 'hi'
        ? { label: 'तेज आंधी और बारिश', tip: 'किसान सुरक्षित स्थान पर रहें और कटी हुई फसल को ढक दें।' }
        : { label: 'Thunderstorm Alert', tip: 'Stay indoors away from open fields and cover harvested produce securely.' };
  }
  return lang === 'te'
    ? { label: 'సాధారణ వాతావరణం', tip: 'స్థానిక కృషి విజ్ఞాన కేంద్రం సూచనలను అనుసరించండి.' }
    : lang === 'hi'
      ? { label: 'सामान्य मौसम', tip: 'स्थानीय कृषि विज्ञान केंद्र की सलाह का पालन करें।' }
      : { label: 'Moderate Conditions', tip: 'Follow local Krishi Vigyan Kendra seasonal crop advisories.' };
}

// Health & integration status
app.get('/api/health', (_req, res) => {
  const status = getAiIntegrationStatus();
  res.json({
    ok: true,
    aiConfigured: status.aiConfigured,
    geminiConfigured: status.geminiConfigured,
    fallbackConfigured: status.fallbackConfigured,
    weatherProvider: 'open-meteo',
    database: 'sqlite',
    rateLimitActive: true,
    retentionDays: 30,
  });
});

// Load user preferences & persisted history
app.get('/api/state', (req, res) => {
  try {
    const sessionId = sanitizeSessionId(req.query.sessionId);
    const preferences = getPreferences(sessionId);
    const messages = getMessages(sessionId);
    const savedJourneys = getSavedJourneys(sessionId);
    const coachProgress = getCoachProgress(sessionId);
    const savedAlerts = getSavedAlerts(sessionId);
    const moduleChats = getAllModuleChats(sessionId);
    const reminders = getReminders(sessionId);
    res.json({
      preferences,
      messages,
      savedJourneys,
      coachProgress,
      savedAlerts,
      moduleChats,
      reminders,
    });
  } catch (err) {
    sendSafeError(res, err);
  }
});

// Update user preferences
app.put('/api/preferences', (req, res) => {
  try {
    const sessionId = sanitizeSessionId(req.body?.sessionId);
    const saved = savePreferences(sessionId, {
      language: req.body?.language,
      theme: req.body?.theme,
      simpleMode: req.body?.simpleMode,
      accessibilityMode: req.body?.accessibilityMode,
      autoSpeak: req.body?.autoSpeak,
      lowInternetMode: req.body?.lowInternetMode,
    });
    res.json({ preferences: saved });
  } catch (err) {
    sendSafeError(res, err);
  }
});

// Clear main assistant chat history
app.delete('/api/chat', (req, res) => {
  try {
    const sessionId = sanitizeSessionId(req.query.sessionId);
    clearMessages(sessionId);
    res.json({ ok: true });
  } catch (err) {
    sendSafeError(res, err);
  }
});

// Isolated per-module conversation read & clear
app.get('/api/module-chat', (req, res) => {
  try {
    const sessionId = sanitizeSessionId(req.query.sessionId);
    const moduleId = req.query.moduleId;
    if (moduleId === 'assistant') {
      res.json({ messages: getMessages(sessionId) });
      return;
    }
    if (!isIsolatedModuleId(moduleId)) {
      res.status(400).json({ error: 'Invalid moduleId.' });
      return;
    }
    res.json({ messages: getModuleChatMessages(sessionId, moduleId) });
  } catch (err) {
    sendSafeError(res, err);
  }
});

app.delete('/api/module-chat', (req, res) => {
  try {
    const sessionId = sanitizeSessionId(req.query.sessionId);
    const moduleId = req.query.moduleId as ModuleChatId;
    if (moduleId !== 'assistant' && !isIsolatedModuleId(moduleId)) {
      res.status(400).json({ error: 'Invalid moduleId.' });
      return;
    }
    clearModuleChat(sessionId, moduleId);
    res.json({ ok: true, moduleId });
  } catch (err) {
    sendSafeError(res, err);
  }
});

// Delete entire user session (messages + preferences) for privacy control
app.delete('/api/session', (req, res) => {
  try {
    const sessionId = sanitizeSessionId(req.query.sessionId);
    deleteSessionData(sessionId);
    res.json({ ok: true });
  } catch (err) {
    sendSafeError(res, err);
  }
});

// Conversational Voice/Text AI Chat
app.post('/api/chat', aiRateLimiter, async (req, res) => {
  const signal = createRequestAbortSignal(req, res);
  try {
    const sessionId = sanitizeSessionId(req.body?.sessionId);
    const rawMessage = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    if (!rawMessage || rawMessage.length > 2500) {
      res.status(400).json({
        error: 'Please provide a question between 1 and 2500 characters.',
        errorCode: 'BAD_REQUEST',
      });
      return;
    }

    const selectedLanguage: Language = VALID_LANGUAGES.has(req.body?.language)
      ? req.body.language
      : 'en';
    const simpleMode = typeof req.body?.simpleMode === 'boolean' ? req.body.simpleMode : true;
    const actionMode = typeof req.body?.actionMode === 'boolean' ? req.body.actionMode : false;
    const category = VALID_CATEGORIES.has(req.body?.category)
      ? (req.body.category as ServiceCategoryId)
      : undefined;

    const history = getMessages(sessionId, 20);
    const result = await chatWithJanavani({
      message: rawMessage,
      selectedLanguage,
      simpleMode,
      category,
      actionMode,
      history,
      signal,
    });

    const now = new Date().toISOString();
    const userMsg = {
      id: `u_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      role: 'user' as const,
      content: rawMessage,
      language: selectedLanguage,
      detectedLanguage: result.detectedLanguage,
      category,
      createdAt: now,
    };
    const assistantMsg = {
      id: `a_${Date.now() + 1}_${Math.random().toString(36).slice(2, 7)}`,
      role: 'assistant' as const,
      content: result.reply,
      language: result.detectedLanguage,
      detectedLanguage: result.detectedLanguage,
      category,
      sources: result.sources,
      navigationTarget: result.navigationTarget,
      verifiedAt: result.verifiedAt,
      sourceTier: result.sourceTier,
      uncertaintyNotice: result.uncertaintyNotice,
      actionPlan: result.actionPlan,
      createdAt: new Date(Date.now() + 1).toISOString(),
    };

    addMessage(sessionId, userMsg);
    addMessage(sessionId, assistantMsg);

    res.json({
      userMessage: userMsg,
      assistantMessage: assistantMsg,
    });
  } catch (err) {
    sendSafeError(res, err);
  }
});

// Audio Transcription via Gemini
app.post('/api/voice/transcribe', aiRateLimiter, async (req, res) => {
  const signal = createRequestAbortSignal(req, res);
  try {
    const audioBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64 : '';
    const mimeType =
      typeof req.body?.mimeType === 'string'
        ? req.body.mimeType.split(';')[0].trim().toLowerCase()
        : '';
    const preferredLanguage: Language = VALID_LANGUAGES.has(req.body?.language)
      ? req.body.language
      : 'en';

    if (!audioBase64 || audioBase64.length > 14_000_000) {
      res.status(400).json({ error: 'Invalid or oversized audio recording.', errorCode: 'BAD_REQUEST' });
      return;
    }
    if (!ALLOWED_AUDIO_MIMES.has(mimeType)) {
      res.status(400).json({
        error: 'Unsupported audio recording format. Please try again or type your question.',
        errorCode: 'BAD_REQUEST',
      });
      return;
    }

    const result = await transcribeVoice({ audioBase64, mimeType, preferredLanguage, signal });
    res.json(result);
  } catch (err) {
    sendSafeError(res, err);
  }
});

// High-quality Multilingual Text-to-Speech via Gemini TTS
app.post('/api/voice/tts', aiRateLimiter, async (req, res) => {
  const signal = createRequestAbortSignal(req, res);
  try {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const language: Language = VALID_LANGUAGES.has(req.body?.language)
      ? req.body.language
      : 'en';

    if (!text) {
      res.status(400).json({ error: 'Text is required for speech playback.', errorCode: 'BAD_REQUEST' });
      return;
    }

    const result = await synthesizeSpeech({ text, language, signal });
    res.json(result);
  } catch (err) {
    sendSafeError(res, err);
  }
});

// Document Explainer (PDF / Image)
app.post('/api/document/explain', aiRateLimiter, async (req, res) => {
  const signal = createRequestAbortSignal(req, res);
  try {
    const fileBase64 = typeof req.body?.fileBase64 === 'string' ? req.body.fileBase64 : '';
    const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType : '';
    const fileName =
      typeof req.body?.fileName === 'string' ? req.body.fileName.slice(0, 140) : 'document';
    const question = typeof req.body?.question === 'string' ? req.body.question.slice(0, 500) : '';
    const language: Language = VALID_LANGUAGES.has(req.body?.language)
      ? req.body.language
      : 'en';
    const simpleMode = typeof req.body?.simpleMode === 'boolean' ? req.body.simpleMode : true;

    if (!fileBase64 || fileBase64.length > 14_000_000) {
      res.status(400).json({
        error: 'Please upload a PDF or image smaller than 10 MB.',
        errorCode: 'BAD_REQUEST',
      });
      return;
    }
    if (!ALLOWED_DOC_MIMES.has(mimeType)) {
      res.status(400).json({
        error: 'Only PDF, PNG, JPEG, or WebP files are supported.',
        errorCode: 'BAD_REQUEST',
      });
      return;
    }

    const analysis = await explainDocument({
      fileBase64,
      mimeType,
      fileName,
      question,
      language,
      simpleMode,
      signal,
    });
    res.json({ analysis });
  } catch (err) {
    sendSafeError(res, err);
  }
});

// Smart Eligibility Assistant
app.post('/api/eligibility/check', aiRateLimiter, async (req, res) => {
  const signal = createRequestAbortSignal(req, res);
  try {
    const state = typeof req.body?.state === 'string' ? req.body.state.trim().slice(0, 80) : '';
    const age = Number(req.body?.age);
    const occupation =
      typeof req.body?.occupation === 'string' ? req.body.occupation.trim().slice(0, 80) : '';
    const annualIncome =
      typeof req.body?.annualIncome === 'string' ? req.body.annualIncome.trim().slice(0, 80) : '';
    const categoryGroup =
      typeof req.body?.categoryGroup === 'string'
        ? req.body.categoryGroup.trim().slice(0, 80)
        : 'General';
    const primaryNeed =
      typeof req.body?.primaryNeed === 'string' ? req.body.primaryNeed.trim().slice(0, 120) : '';
    const extraNotes =
      typeof req.body?.extraNotes === 'string' ? req.body.extraNotes.trim().slice(0, 400) : '';
    const language: Language = VALID_LANGUAGES.has(req.body?.language)
      ? req.body.language
      : 'en';
    const simpleMode = typeof req.body?.simpleMode === 'boolean' ? req.body.simpleMode : true;

    if (!state || !occupation || !annualIncome || !primaryNeed || !Number.isFinite(age) || age < 1 || age > 110) {
      res.status(400).json({
        error: 'Please complete all citizen profile fields with a valid age.',
        errorCode: 'BAD_REQUEST',
      });
      return;
    }

    const result = await checkEligibility({
      state,
      age,
      occupation,
      annualIncome,
      categoryGroup,
      primaryNeed,
      extraNotes,
      language,
      simpleMode,
      signal,
    });
    res.json({ result });
  } catch (err) {
    sendSafeError(res, err);
  }
});

// Interactive AI Form Assistant
app.post('/api/forms/assist', aiRateLimiter, async (req, res) => {
  const signal = createRequestAbortSignal(req, res);
  try {
    const formName = typeof req.body?.formName === 'string' ? req.body.formName.trim().slice(0, 160) : '';
    const specificQuestion =
      typeof req.body?.specificQuestion === 'string'
        ? req.body.specificQuestion.trim().slice(0, 500)
        : '';
    const language: Language = VALID_LANGUAGES.has(req.body?.language)
      ? req.body.language
      : 'en';
    const simpleMode = typeof req.body?.simpleMode === 'boolean' ? req.body.simpleMode : true;

    if (!formName) {
      res.status(400).json({ error: 'Please choose or enter a form name.', errorCode: 'BAD_REQUEST' });
      return;
    }

    const guide = await explainFormGuide({
      formName,
      specificQuestion,
      language,
      simpleMode,
      signal,
    });
    res.json({ guide });
  } catch (err) {
    sendSafeError(res, err);
  }
});

async function fetchLiveWeatherForCity(
  city: string,
  lang: Language,
  signal?: AbortSignal
): Promise<WeatherResult | null> {
  const geoRes = await fetch(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=5&language=en&format=json`,
    { signal }
  );
  if (!geoRes.ok) {
    throw new Error('Weather location service is temporarily unavailable.');
  }
  const geoJson = (await geoRes.json()) as {
    results?: Array<{
      name: string;
      admin1?: string;
      country_code?: string;
      latitude: number;
      longitude: number;
    }>;
  };

  const candidates = geoJson.results ?? [];
  const indianMatch = candidates.find((c) => c.country_code === 'IN') ?? candidates[0];
  if (!indianMatch) {
    return null;
  }

  const forecastRes = await fetch(
    `https://api.open-meteo.com/v1/forecast?latitude=${indianMatch.latitude}&longitude=${indianMatch.longitude}&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_sum&timezone=Asia%2FKolkata&forecast_days=4`,
    { signal }
  );
  if (!forecastRes.ok) {
    throw new Error('Live weather forecast service failed to respond.');
  }

  const forecastJson = (await forecastRes.json()) as {
    current: {
      temperature_2m: number;
      relative_humidity_2m: number;
      apparent_temperature: number;
      precipitation: number;
      weather_code: number;
      wind_speed_10m: number;
    };
    daily: {
      time: string[];
      temperature_2m_max: number[];
      temperature_2m_min: number[];
      precipitation_sum: number[];
    };
  };

  const mapped = mapWeatherCode(forecastJson.current.weather_code, lang);
  return {
    locationName: indianMatch.name,
    region: indianMatch.admin1 ? `${indianMatch.admin1}, India` : 'India',
    temperatureC: Math.round(forecastJson.current.temperature_2m),
    apparentTempC: Math.round(forecastJson.current.apparent_temperature),
    humidityPercent: Math.round(forecastJson.current.relative_humidity_2m),
    windKmh: Math.round(forecastJson.current.wind_speed_10m),
    precipitationMm: Number(forecastJson.current.precipitation.toFixed(1)),
    conditionLabel: mapped.label,
    advisory: mapped.tip,
    forecastDays: forecastJson.daily.time.map((date, idx) => ({
      date,
      maxC: Math.round(forecastJson.daily.temperature_2m_max[idx] ?? 0),
      minC: Math.round(forecastJson.daily.temperature_2m_min[idx] ?? 0),
      rainMm: Number((forecastJson.daily.precipitation_sum[idx] ?? 0).toFixed(1)),
    })),
    verifiedAt: new Date().toISOString(),
  };
}

// Live Weather Integration for Agriculture (Open-Meteo public API, no key needed)
app.get('/api/weather', async (req, res) => {
  const signal = createRequestAbortSignal(req, res);
  try {
    const city = typeof req.query.city === 'string' ? req.query.city.trim().slice(0, 80) : '';
    const lang: Language = VALID_LANGUAGES.has(req.query.lang as Language)
      ? (req.query.lang as Language)
      : 'en';

    if (!city) {
      res.status(400).json({ error: 'Please enter a city, town, or district name.' });
      return;
    }

    const weather = await fetchLiveWeatherForCity(city, lang, signal);
    if (!weather) {
      res.status(404).json({ error: `Could not find weather coordinates for "${city}".` });
      return;
    }

    res.json({ weather });
  } catch (err) {
    sendSafeError(res, err);
  }
});

// Hospital Discovery for Healthcare
app.get('/api/hospitals', aiRateLimiter, async (req, res) => {
  const signal = createRequestAbortSignal(req, res);
  try {
    const location =
      typeof req.query.location === 'string' ? req.query.location.trim().slice(0, 100) : '';
    const language: Language = VALID_LANGUAGES.has(req.query.lang as Language)
      ? (req.query.lang as Language)
      : 'en';

    if (!location) {
      res.status(400).json({ error: 'Please enter a city, district, or PIN code.', errorCode: 'BAD_REQUEST' });
      return;
    }

    const result = await lookupHospitals({ location, language, signal });
    res.json({ result });
  } catch (err) {
    sendSafeError(res, err);
  }
});

// 1. MY VILLAGE AI
app.post('/api/village/lookup', aiRateLimiter, async (req, res) => {
  const signal = createRequestAbortSignal(req, res);
  try {
    const state = typeof req.body?.state === 'string' ? req.body.state.trim().slice(0, 80) : '';
    const district = typeof req.body?.district === 'string' ? req.body.district.trim().slice(0, 80) : '';
    const village = typeof req.body?.village === 'string' ? req.body.village.trim().slice(0, 100) : '';
    const language: Language = VALID_LANGUAGES.has(req.body?.language) ? req.body.language : 'en';
    const simpleMode = typeof req.body?.simpleMode === 'boolean' ? req.body.simpleMode : true;

    if (!state || !district || !village) {
      res.status(400).json({
        error: 'Please select a State, District, and enter a Village or Town name.',
        errorCode: 'BAD_REQUEST',
      });
      return;
    }

    const result = await lookupVillageServices({ state, district, village, language, simpleMode, signal });
    res.json({ result });
  } catch (err) {
    sendSafeError(res, err);
  }
});

app.post('/api/village/ask', aiRateLimiter, async (req, res) => {
  const signal = createRequestAbortSignal(req, res);
  try {
    const sessionId = sanitizeSessionId(req.body?.sessionId);
    const state = typeof req.body?.state === 'string' ? req.body.state.trim().slice(0, 80) : '';
    const district = typeof req.body?.district === 'string' ? req.body.district.trim().slice(0, 80) : '';
    const village = typeof req.body?.village === 'string' ? req.body.village.trim().slice(0, 100) : '';
    const question = typeof req.body?.question === 'string' ? req.body.question.trim().slice(0, 1000) : '';
    const language: Language = VALID_LANGUAGES.has(req.body?.language) ? req.body.language : 'en';
    const simpleMode = typeof req.body?.simpleMode === 'boolean' ? req.body.simpleMode : true;

    if (!state || !district || !village || !question) {
      res.status(400).json({
        error: 'Please provide your location and a question.',
        errorCode: 'BAD_REQUEST',
      });
      return;
    }

    const history = getModuleChatMessages(sessionId, 'village', 12);
    const result = await askVillageAssistant({
      state,
      district,
      village,
      question,
      history,
      language,
      simpleMode,
      signal,
    });

    const now = Date.now();
    addModuleChatMessage(sessionId, {
      id: `v_u_${now}_${Math.random().toString(36).slice(2, 6)}`,
      moduleId: 'village',
      role: 'user',
      content: question,
      language,
      createdAt: new Date(now).toISOString(),
    });
    addModuleChatMessage(sessionId, {
      id: `v_a_${now + 1}_${Math.random().toString(36).slice(2, 6)}`,
      moduleId: 'village',
      role: 'assistant',
      content: result.answer,
      language: result.detectedLanguage,
      sources: result.sources,
      createdAt: new Date(now + 1).toISOString(),
    });

    res.json({ result, messages: getModuleChatMessages(sessionId, 'village') });
  } catch (err) {
    sendSafeError(res, err);
  }
});

// 2. SEE & UNDERSTAND (Camera / Image OCR + Follow-up Q&A)
app.post('/api/vision/analyze', aiRateLimiter, async (req, res) => {
  const signal = createRequestAbortSignal(req, res);
  try {
    const fileBase64 = typeof req.body?.fileBase64 === 'string' ? req.body.fileBase64 : '';
    const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim().toLowerCase() : '';
    const fileName =
      typeof req.body?.fileName === 'string' ? req.body.fileName.slice(0, 140) : 'captured_photo.jpg';
    const question = typeof req.body?.question === 'string' ? req.body.question.slice(0, 500) : '';
    const language: Language = VALID_LANGUAGES.has(req.body?.language) ? req.body.language : 'en';
    const simpleMode = typeof req.body?.simpleMode === 'boolean' ? req.body.simpleMode : true;

    if (!fileBase64 || fileBase64.length > 14_000_000) {
      res.status(400).json({
        error: 'Please upload or capture an image/PDF smaller than 10 MB.',
        errorCode: 'BAD_REQUEST',
      });
      return;
    }
    if (!ALLOWED_DOC_MIMES.has(mimeType)) {
      res.status(400).json({
        error: 'Only PNG, JPEG, WebP images or PDF files are supported.',
        errorCode: 'BAD_REQUEST',
      });
      return;
    }

    const analysis = await analyzeVisualInput({
      fileBase64,
      mimeType,
      fileName,
      question,
      language,
      simpleMode,
      signal,
    });
    res.json({ analysis });
  } catch (err) {
    sendSafeError(res, err);
  }
});

app.post('/api/vision/followup', aiRateLimiter, async (req, res) => {
  const signal = createRequestAbortSignal(req, res);
  try {
    const sessionId = sanitizeSessionId(req.body?.sessionId);
    const fileBase64 = typeof req.body?.fileBase64 === 'string' ? req.body.fileBase64 : '';
    const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim().toLowerCase() : '';
    const question = typeof req.body?.question === 'string' ? req.body.question.trim().slice(0, 600) : '';
    const previousSummary =
      typeof req.body?.previousSummary === 'string' ? req.body.previousSummary.slice(0, 1500) : '';
    const rawHistory = Array.isArray(req.body?.history) ? (req.body.history as VisualFollowUpTurn[]) : [];
    const language: Language = VALID_LANGUAGES.has(req.body?.language) ? req.body.language : 'en';
    const simpleMode = typeof req.body?.simpleMode === 'boolean' ? req.body.simpleMode : true;

    if (!fileBase64 || !ALLOWED_DOC_MIMES.has(mimeType) || !question) {
      res.status(400).json({
        error: 'Please upload a valid image and enter a follow-up question.',
        errorCode: 'BAD_REQUEST',
      });
      return;
    }

    const result = await followUpVisualInput({
      fileBase64,
      mimeType,
      question,
      previousSummary,
      history: rawHistory.slice(-4),
      language,
      simpleMode,
      signal,
    });

    const now = Date.now();
    addModuleChatMessage(sessionId, {
      id: `vis_u_${now}_${Math.random().toString(36).slice(2, 6)}`,
      moduleId: 'vision',
      role: 'user',
      content: question,
      language,
      createdAt: new Date(now).toISOString(),
    });
    addModuleChatMessage(sessionId, {
      id: `vis_a_${now + 1}_${Math.random().toString(36).slice(2, 6)}`,
      moduleId: 'vision',
      role: 'assistant',
      content: result.answer,
      language: result.detectedLanguage,
      createdAt: new Date(now + 1).toISOString(),
    });

    res.json({ ...result, messages: getModuleChatMessages(sessionId, 'vision') });
  } catch (err) {
    sendSafeError(res, err);
  }
});

// 3. LIFE EVENT NAVIGATOR
const VALID_JOURNEY_TYPES = new Set<LifeJourneyType>([
  'starting_college',
  'applying_scholarships',
  'searching_job',
  'starting_business',
  'moving_city',
]);

app.get('/api/journeys', (req, res) => {
  try {
    const sessionId = sanitizeSessionId(req.query.sessionId);
    res.json({ journeys: getSavedJourneys(sessionId) });
  } catch (err) {
    sendSafeError(res, err);
  }
});

app.post('/api/journeys/plan', aiRateLimiter, async (req, res) => {
  const signal = createRequestAbortSignal(req, res);
  try {
    const sessionId = sanitizeSessionId(req.body?.sessionId);
    const journeyType = req.body?.journeyType as LifeJourneyType;
    const stateName = typeof req.body?.stateName === 'string' ? req.body.stateName.trim().slice(0, 80) : '';
    const backgroundNote =
      typeof req.body?.backgroundNote === 'string' ? req.body.backgroundNote.trim().slice(0, 400) : '';
    const priorityFocus =
      typeof req.body?.priorityFocus === 'string' ? req.body.priorityFocus.trim().slice(0, 300) : '';
    const language: Language = VALID_LANGUAGES.has(req.body?.language) ? req.body.language : 'en';
    const simpleMode = typeof req.body?.simpleMode === 'boolean' ? req.body.simpleMode : true;
    const saveToSession = req.body?.save !== false;

    if (!VALID_JOURNEY_TYPES.has(journeyType) || !stateName) {
      res.status(400).json({
        error: 'Please select a journey and your State or City.',
        errorCode: 'BAD_REQUEST',
      });
      return;
    }

    const plan = await generateLifeJourneyPlan({
      journeyType,
      stateName,
      backgroundNote,
      priorityFocus,
      language,
      simpleMode,
      signal,
    });

    const saved = saveToSession ? saveLifeJourney(sessionId, plan) : plan;
    res.json({ plan: saved });
  } catch (err) {
    sendSafeError(res, err);
  }
});

app.patch('/api/journeys/:id', (req, res) => {
  try {
    const sessionId = sanitizeSessionId(req.body?.sessionId);
    const journeyId = typeof req.params.id === 'string' ? req.params.id.trim().slice(0, 80) : '';
    const completedStepIds = Array.isArray(req.body?.completedStepIds)
      ? req.body.completedStepIds.filter((x: unknown): x is string => typeof x === 'string')
      : [];

    const updated = updateJourneyStepProgress(sessionId, journeyId, completedStepIds);
    if (!updated) {
      res.status(404).json({ error: 'Saved journey not found.' });
      return;
    }
    res.json({ plan: updated });
  } catch (err) {
    sendSafeError(res, err);
  }
});

app.delete('/api/journeys/:id', (req, res) => {
  try {
    const sessionId = sanitizeSessionId(req.query.sessionId);
    const journeyId = typeof req.params.id === 'string' ? req.params.id.trim().slice(0, 80) : '';
    deleteSavedJourney(sessionId, journeyId);
    res.json({ ok: true });
  } catch (err) {
    sendSafeError(res, err);
  }
});

// 4. DIGITAL SKILLS COACH
const VALID_COACH_MODULES = new Set<DigitalSkillModuleId>([
  'smartphone_basics',
  'using_email',
  'browsing_internet',
  'online_applications',
  'digital_payments_safety',
  'spotting_scams',
  'gov_online_services',
]);

app.get('/api/coach/progress', (req, res) => {
  try {
    const sessionId = sanitizeSessionId(req.query.sessionId);
    res.json({ progress: getCoachProgress(sessionId) });
  } catch (err) {
    sendSafeError(res, err);
  }
});

app.put('/api/coach/progress', (req, res) => {
  try {
    const sessionId = sanitizeSessionId(req.body?.sessionId);
    const completedModuleIds = Array.isArray(req.body?.completedModuleIds)
      ? req.body.completedModuleIds.filter((id: unknown): id is DigitalSkillModuleId =>
          VALID_COACH_MODULES.has(id as DigitalSkillModuleId)
        )
      : undefined;
    const quizScores =
      req.body?.quizScores && typeof req.body.quizScores === 'object' ? req.body.quizScores : undefined;

    const progress = saveCoachProgress(sessionId, { completedModuleIds, quizScores });
    res.json({ progress });
  } catch (err) {
    sendSafeError(res, err);
  }
});

app.post('/api/coach/explain', aiRateLimiter, async (req, res) => {
  const signal = createRequestAbortSignal(req, res);
  try {
    const sessionId = sanitizeSessionId(req.body?.sessionId);
    const moduleTitle =
      typeof req.body?.moduleTitle === 'string' ? req.body.moduleTitle.trim().slice(0, 120) : '';
    const currentStepHeading =
      typeof req.body?.currentStepHeading === 'string'
        ? req.body.currentStepHeading.trim().slice(0, 140)
        : '';
    const userQuestion =
      typeof req.body?.userQuestion === 'string' ? req.body.userQuestion.trim().slice(0, 500) : '';
    const repeatSimply = Boolean(req.body?.repeatSimply);
    const language: Language = VALID_LANGUAGES.has(req.body?.language) ? req.body.language : 'en';

    if (!moduleTitle || (!repeatSimply && !userQuestion)) {
      res.status(400).json({
        error: 'Please choose a lesson or enter a question for the Digital Skills Coach.',
        errorCode: 'BAD_REQUEST',
      });
      return;
    }

    const help = await explainSkillStep({
      moduleTitle,
      currentStepHeading,
      userQuestion,
      repeatSimply,
      language,
      signal,
    });

    const now = Date.now();
    const userPromptText = repeatSimply
      ? `${moduleTitle}${currentStepHeading ? ` — ${currentStepHeading}` : ''} (Simple repeat)`
      : userQuestion;
    addModuleChatMessage(sessionId, {
      id: `c_u_${now}_${Math.random().toString(36).slice(2, 6)}`,
      moduleId: 'coach',
      role: 'user',
      content: userPromptText,
      language,
      createdAt: new Date(now).toISOString(),
    });
    addModuleChatMessage(sessionId, {
      id: `c_a_${now + 1}_${Math.random().toString(36).slice(2, 6)}`,
      moduleId: 'coach',
      role: 'assistant',
      content: help.explanation,
      language,
      extraText: `${help.practiceTip} | ${help.safetyReminder}`,
      createdAt: new Date(now + 1).toISOString(),
    });

    res.json({ help, messages: getModuleChatMessages(sessionId, 'coach') });
  } catch (err) {
    sendSafeError(res, err);
  }
});

// 5. JANAVANI ALERT HUB
const VALID_ALERT_CATEGORIES = new Set<AlertCategory | 'all'>([
  'all',
  'weather',
  'disaster',
  'public_safety',
  'government',
  'education',
  'employment',
]);

app.get('/api/alerts', aiRateLimiter, async (req, res) => {
  const signal = createRequestAbortSignal(req, res);
  try {
    const location =
      typeof req.query.location === 'string' && req.query.location.trim()
        ? req.query.location.trim().slice(0, 80)
        : 'India';
    const rawCat = typeof req.query.category === 'string' ? req.query.category.trim() : 'all';
    const category: AlertCategory | 'all' = VALID_ALERT_CATEGORIES.has(rawCat as AlertCategory | 'all')
      ? (rawCat as AlertCategory | 'all')
      : 'all';
    const language: Language = VALID_LANGUAGES.has(req.query.lang as Language)
      ? (req.query.lang as Language)
      : 'en';
    const simpleMode = req.query.simpleMode !== 'false';

    let weatherSummary: WeatherResult | undefined;
    try {
      const cityQuery = location.toLowerCase() === 'india' || location.toLowerCase() === 'all india' ? 'New Delhi' : location;
      weatherSummary = (await fetchLiveWeatherForCity(cityQuery, language, signal)) ?? undefined;
    } catch {
      weatherSummary = undefined;
    }

    const result = await fetchGroundedPublicAlerts({
      location,
      category,
      weatherSummary,
      language,
      simpleMode,
      signal,
    });
    res.json(result);
  } catch (err) {
    sendSafeError(res, err);
  }
});

app.get('/api/alerts/saved', (req, res) => {
  try {
    const sessionId = sanitizeSessionId(req.query.sessionId);
    res.json({ alerts: getSavedAlerts(sessionId) });
  } catch (err) {
    sendSafeError(res, err);
  }
});

app.post('/api/alerts/saved', (req, res) => {
  try {
    const sessionId = sanitizeSessionId(req.body?.sessionId);
    const alert = req.body?.alert as PublicAlertItem | undefined;
    if (!alert || typeof alert.id !== 'string' || typeof alert.title !== 'string') {
      res.status(400).json({ error: 'Invalid alert item.' });
      return;
    }
    const saved = saveAlertItem(sessionId, {
      ...alert,
      officialUrl:
        typeof alert.officialUrl === 'string' && alert.officialUrl.startsWith('https://')
          ? alert.officialUrl
          : 'https://www.india.gov.in/',
    });
    res.json({ alert: saved, alerts: getSavedAlerts(sessionId) });
  } catch (err) {
    sendSafeError(res, err);
  }
});

app.delete('/api/alerts/saved/:id', (req, res) => {
  try {
    const sessionId = sanitizeSessionId(req.query.sessionId);
    const alertId = typeof req.params.id === 'string' ? req.params.id.trim().slice(0, 120) : '';
    removeSavedAlert(sessionId, alertId);
    res.json({ ok: true, alerts: getSavedAlerts(sessionId) });
  } catch (err) {
    sendSafeError(res, err);
  }
});

// Life Event Navigator & Alert Hub isolated Q&A endpoints
app.post('/api/journeys/ask', aiRateLimiter, async (req, res) => {
  const signal = createRequestAbortSignal(req, res);
  try {
    const sessionId = sanitizeSessionId(req.body?.sessionId);
    const question = typeof req.body?.question === 'string' ? req.body.question.trim().slice(0, 1000) : '';
    const contextSummary =
      typeof req.body?.contextSummary === 'string' ? req.body.contextSummary.trim().slice(0, 1500) : '';
    const language: Language = VALID_LANGUAGES.has(req.body?.language) ? req.body.language : 'en';
    const simpleMode = typeof req.body?.simpleMode === 'boolean' ? req.body.simpleMode : true;

    if (!question) {
      res.status(400).json({ error: 'Please enter a question.', errorCode: 'BAD_REQUEST' });
      return;
    }

    const history = getModuleChatMessages(sessionId, 'journeys', 12);
    const result = await answerModuleFollowUp({
      moduleId: 'journeys',
      question,
      contextSummary,
      history,
      language,
      simpleMode,
      signal,
    });

    const now = Date.now();
    addModuleChatMessage(sessionId, {
      id: `j_u_${now}_${Math.random().toString(36).slice(2, 6)}`,
      moduleId: 'journeys',
      role: 'user',
      content: question,
      language,
      createdAt: new Date(now).toISOString(),
    });
    addModuleChatMessage(sessionId, {
      id: `j_a_${now + 1}_${Math.random().toString(36).slice(2, 6)}`,
      moduleId: 'journeys',
      role: 'assistant',
      content: result.answer,
      language: result.detectedLanguage,
      sources: result.sources,
      createdAt: new Date(now + 1).toISOString(),
    });

    res.json({ result, messages: getModuleChatMessages(sessionId, 'journeys') });
  } catch (err) {
    sendSafeError(res, err);
  }
});

app.post('/api/alerts/ask', aiRateLimiter, async (req, res) => {
  const signal = createRequestAbortSignal(req, res);
  try {
    const sessionId = sanitizeSessionId(req.body?.sessionId);
    const question = typeof req.body?.question === 'string' ? req.body.question.trim().slice(0, 1000) : '';
    const contextSummary =
      typeof req.body?.contextSummary === 'string' ? req.body.contextSummary.trim().slice(0, 1500) : '';
    const language: Language = VALID_LANGUAGES.has(req.body?.language) ? req.body.language : 'en';
    const simpleMode = typeof req.body?.simpleMode === 'boolean' ? req.body.simpleMode : true;

    if (!question) {
      res.status(400).json({ error: 'Please enter a question.', errorCode: 'BAD_REQUEST' });
      return;
    }

    const history = getModuleChatMessages(sessionId, 'alerts', 12);
    const result = await answerModuleFollowUp({
      moduleId: 'alerts',
      question,
      contextSummary,
      history,
      language,
      simpleMode,
      signal,
    });

    const now = Date.now();
    addModuleChatMessage(sessionId, {
      id: `al_u_${now}_${Math.random().toString(36).slice(2, 6)}`,
      moduleId: 'alerts',
      role: 'user',
      content: question,
      language,
      createdAt: new Date(now).toISOString(),
    });
    addModuleChatMessage(sessionId, {
      id: `al_a_${now + 1}_${Math.random().toString(36).slice(2, 6)}`,
      moduleId: 'alerts',
      role: 'assistant',
      content: result.answer,
      language: result.detectedLanguage,
      sources: result.sources,
      createdAt: new Date(now + 1).toISOString(),
    });

    res.json({ result, messages: getModuleChatMessages(sessionId, 'alerts') });
  } catch (err) {
    sendSafeError(res, err);
  }
});

// 6. SMART REMINDER CENTER CRUD
app.get('/api/reminders', (req, res) => {
  try {
    const sessionId = sanitizeSessionId(req.query.sessionId);
    res.json({ reminders: getReminders(sessionId) });
  } catch (err) {
    sendSafeError(res, err);
  }
});

app.post('/api/reminders', (req, res) => {
  try {
    const sessionId = sanitizeSessionId(req.body?.sessionId);
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const dueDate = typeof req.body?.dueDate === 'string' ? req.body.dueDate.trim() : '';
    const category = typeof req.body?.category === 'string' ? req.body.category.trim() : 'task';
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : '';

    if (!title || !dueDate) {
      res.status(400).json({ error: 'Please provide a reminder title and due date.' });
      return;
    }

    const reminder = createReminder(sessionId, { title, dueDate, category, notes });
    res.status(201).json({ reminder, reminders: getReminders(sessionId) });
  } catch (err) {
    sendSafeError(res, err);
  }
});

app.patch('/api/reminders/:id', (req, res) => {
  try {
    const sessionId = sanitizeSessionId(req.body?.sessionId);
    const reminderId = typeof req.params.id === 'string' ? req.params.id.trim().slice(0, 80) : '';
    const updated = updateReminder(sessionId, reminderId, {
      title: req.body?.title,
      dueDate: req.body?.dueDate,
      category: req.body?.category,
      notes: req.body?.notes,
      completed: req.body?.completed,
    });
    if (!updated) {
      res.status(404).json({ error: 'Reminder not found.' });
      return;
    }
    res.json({ reminder: updated, reminders: getReminders(sessionId) });
  } catch (err) {
    sendSafeError(res, err);
  }
});

app.delete('/api/reminders/:id', (req, res) => {
  try {
    const sessionId = sanitizeSessionId(req.query.sessionId);
    const reminderId = typeof req.params.id === 'string' ? req.params.id.trim().slice(0, 80) : '';
    deleteReminder(sessionId, reminderId);
    res.json({ ok: true, reminders: getReminders(sessionId) });
  } catch (err) {
    sendSafeError(res, err);
  }
});

// 7. TRANSLATE / LOCALIZE TEXT TO ANY OF 13 INDIAN LANGUAGES
app.post('/api/translate', aiRateLimiter, async (req, res) => {
  const signal = createRequestAbortSignal(req, res);
  try {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 5000) : '';
    const targetLanguage: Language = VALID_LANGUAGES.has(req.body?.targetLanguage)
      ? req.body.targetLanguage
      : 'en';
    const simpleMode = typeof req.body?.simpleMode === 'boolean' ? req.body.simpleMode : true;

    if (!text) {
      res.status(400).json({ error: 'Text is required for translation.', errorCode: 'BAD_REQUEST' });
      return;
    }

    const result = await translateCitizenText({ text, targetLanguage, simpleMode, signal });
    res.json(result);
  } catch (err) {
    sendSafeError(res, err);
  }
});

// 8. GOVERNMENT SERVICE FINDER
app.post('/api/services/find', aiRateLimiter, async (req, res) => {
  const signal = createRequestAbortSignal(req, res);
  try {
    const query = typeof req.body?.query === 'string' ? req.body.query.trim().slice(0, 400) : '';
    const location = typeof req.body?.location === 'string' ? req.body.location.trim().slice(0, 120) : '';
    const language: Language = VALID_LANGUAGES.has(req.body?.language) ? req.body.language : 'en';
    const simpleMode = typeof req.body?.simpleMode === 'boolean' ? req.body.simpleMode : true;

    if (!query) {
      res.status(400).json({ error: 'Please describe the government service you need.', errorCode: 'BAD_REQUEST' });
      return;
    }

    const result = await discoverGovernmentServices({ query, location, language, simpleMode, signal });
    res.json({ result });
  } catch (err) {
    sendSafeError(res, err);
  }
});

// 9. GRIEVANCE & LETTER ASSISTANT
app.post('/api/grievance/draft', aiRateLimiter, async (req, res) => {
  const signal = createRequestAbortSignal(req, res);
  try {
    const issueType = typeof req.body?.issueType === 'string' ? req.body.issueType.trim().slice(0, 120) : '';
    const recipientOffice =
      typeof req.body?.recipientOffice === 'string' ? req.body.recipientOffice.trim().slice(0, 140) : '';
    const details = typeof req.body?.details === 'string' ? req.body.details.trim().slice(0, 1500) : '';
    const language: Language = VALID_LANGUAGES.has(req.body?.language) ? req.body.language : 'en';
    const simpleMode = typeof req.body?.simpleMode === 'boolean' ? req.body.simpleMode : true;

    if (!issueType || !details) {
      res.status(400).json({
        error: 'Please enter the issue category and details to draft your letter.',
        errorCode: 'BAD_REQUEST',
      });
      return;
    }

    const draft = await draftGrievanceLetter({
      issueType,
      recipientOffice,
      details,
      language,
      simpleMode,
      signal,
    });
    res.json({ draft });
  } catch (err) {
    sendSafeError(res, err);
  }
});

// 10. SCAM AWARENESS ASSISTANT
app.post('/api/scam/analyze', aiRateLimiter, async (req, res) => {
  const signal = createRequestAbortSignal(req, res);
  try {
    const messageText =
      typeof req.body?.messageText === 'string' ? req.body.messageText.trim().slice(0, 2500) : '';
    const imageBase64 = typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64 : '';
    const imageMimeType =
      typeof req.body?.imageMimeType === 'string' ? req.body.imageMimeType.trim().toLowerCase() : '';
    const language: Language = VALID_LANGUAGES.has(req.body?.language) ? req.body.language : 'en';
    const simpleMode = typeof req.body?.simpleMode === 'boolean' ? req.body.simpleMode : true;

    if (!messageText && !imageBase64) {
      res.status(400).json({
        error: 'Please paste a suspicious message or upload a screenshot.',
        errorCode: 'BAD_REQUEST',
      });
      return;
    }
    if (imageBase64) {
      if (imageBase64.length > 14_000_000 || !ALLOWED_DOC_MIMES.has(imageMimeType)) {
        res.status(400).json({
          error: 'Screenshot must be PNG, JPEG, or WebP under 10 MB.',
          errorCode: 'BAD_REQUEST',
        });
        return;
      }
    }

    const analysis = await analyzeScamContent({
      messageText,
      imageBase64: imageBase64 || undefined,
      imageMimeType: imageMimeType || undefined,
      language,
      simpleMode,
      signal,
    });
    res.json({ analysis });
  } catch (err) {
    sendSafeError(res, err);
  }
});

async function startServer() {
  // Prune expired sessions (> 30 days) on startup and every 6 hours
  try {
    pruneExpiredSessions(30);
  } catch {
    // Non-fatal retention cleanup guard
  }
  setInterval(() => {
    try {
      pruneExpiredSessions(30);
    } catch {
      // ignore
    }
  }, 6 * 60 * 60 * 1000).unref();

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`JANAVANI AI server listening on http://localhost:${PORT}`);
  });
}

startServer();
