# JANAVANI AI

**Your Voice. Your Language. Your Access.**  
*Theme: Everyday Access for All*

JANAVANI AI is a multilingual, voice-first Indian public-service web platform supporting **13 Indian languages**: English, Hindi (`हिन्दी`), Telugu (`తెలుగు`), Tamil (`தமிழ்`), Kannada (`ಕನ್ನಡ`), Malayalam (`മലയാളം`), Bengali (`বাংলা`), Marathi (`मराठी`), Gujarati (`ગુજરાતી`), Punjabi (`ਪੰਜਾਬੀ`), Odia (`ଓଡ଼ିଆ`), Urdu (`اردو` with RTL layout), and Assamese (`অসমীয়া`). It converts complex government schemes, forms, circulars, grievance drafting, scam safety checks, reminders, agricultural weather, and hospital directories into clear, spoken and readable everyday guidance grounded in official public portals.

---

## Core Capabilities

- **13 Indian Languages + Honest Voice Fallback**:
  - Switchable globally in `PreferenceToolbar` or inline inside conversational and tool modules (`POST /api/translate`, `POST /api/voice/transcribe`, `POST /api/voice/tts`), with RTL rendering for Urdu and honest voice-availability fallback notices preserving text interaction.
- **Independent New Chat & Clear Chat Across All 6 Conversational Modules**:
  - **Voice Assistant**, **My Village AI**, **See & Understand**, **Life Event Navigator**, **Digital Skills Coach**, and **JANAVANI Alert Hub** each maintain isolated SQLite history (`DELETE /api/module-chat?sessionId=...&moduleId=...`) with immediate **New Chat** reset and two-step inline confirmation for **Clear Chat**—without deleting saved journeys, progress, alerts, or reminders.
- **Automatic Voice Recording, STT & Multilingual TTS (`VoiceAssistant`)**:
  - Uses browser `MediaRecorder` + Web Audio `AnalyserNode` for a 24-bar live audio waveform, live timer (`00:00 / 01:00`), voice activity detection (~1.75s silence auto-stop), 60-second safety cap, manual Stop/Cancel, and clear error states (`NotAllowedError`, `NotFoundError`, unsupported browser, empty audio).
  - Automatically transcribes speech across supported Indian languages (`POST /api/voice/transcribe`), auto-submits to the AI backend while preserving conversation context, and reads answers aloud (`POST /api/voice/tts` with BCP-47 Web Speech fallback) with a **Stop Speaking** control.
  - Supports hands-free voice navigation across sections (e.g., *"Open Agriculture"*, *"Open Reminders"*, *"Open Scam Checker"*).
- **JANAVANI Action Mode (Guided Citizen Workflow)**:
  - Turns goal-oriented requests into an interactive checklist, quick clarifying follow-up options, matched scheme cards with required documents, and an **explicit user confirmation gate** before opening any external `.gov.in` portal.
- **Six Public-Service Modules + AI Service Finder (`ServiceModules`)**:
  - **Government Services**, **Education**, **Agriculture** (with live Open-Meteo 4-day weather & crop advisory), **Employment**, **Healthcare** (with Ayushman/public hospital discovery, emergency toll-free helplines, and explicit **General Information vs. Medical Advice** notice), and **Small Business**, plus an AI **Government Service Finder** (`POST /api/services/find`) and on-demand card translation.
- **Document & Form Assistant (`DocumentExplainer`, `EligibilityAssistant`, `FormAssistant`)**:
  - Accepts PDF, PNG, JPEG, or WebP files (up to 10 MB) with an explicit consent checkbox before analysis, extracts summaries, key dates/numbers, required documents, `requiredFields`, and `missingInformation` strictly in memory, includes a Clear Document control, matches eligibility across Central/State schemes, and validates practice form fields client-side.
- **Smart Reminder Center (`ReminderCenter`)**:
  - Persistent SQLite CRUD (`/api/reminders`) for deadlines, tasks, and checklists plus honest browser `Notification.permission` status reporting and opt-in request without fake background notifications.
- **Grievance & Official Letter Assistant (`GrievanceAssistant`)**:
  - Drafts polite complaint and public-service letters (`POST /api/grievance/draft`) in any of the 13 languages, translates drafts across languages, supports inline editing/copying, and links official portals (`pgportal.gov.in`, `consumerhelpline.gov.in`).
- **Scam Awareness Assistant (`ScamChecker`)**:
  - Inspects suspicious SMS/WhatsApp text or uploaded screenshots (`POST /api/scam/analyze`), highlights red flags and safe next steps, links `cybercrime.gov.in`, `1930`, and `sancharsaathi.gov.in`, and displays a mandatory non-guarantee safety disclaimer.
- **Personal Progress Dashboard (`ProgressDashboard`)**:
  - Aggregates saved journeys, completed Digital Coach lessons & quiz scores, saved alerts, active/completed reminders, and genuine session activity in one workspace.
- **My Village AI, See & Understand, Life Event Navigator, Digital Skills Coach & Alert Hub**:
  - Local public-service discovery, camera/image OCR & follow-up Q&A, saved life milestone checklists, interactive 7-module digital skills curriculum, and grounded weather/civic alerts.

---

## Architecture

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4 (`@tailwindcss/vite`), Lucide Icons
- **Backend**: Express (`server.ts`) serving Vite middleware in development and `dist/` in production
- **Persistence**: SQLite (`better-sqlite3`, stored in `data/janavani.db` with automatic 30-day expiry pruning)
- **AI & External Services**:
  - `@google/genai` SDK (text/grounding via `gemini-4-hydrogen` / `gemini-3.1-flash-lite`, speech-to-text via `gemini-3.5-transcribe` on `v1beta`, speech synthesis via `gemini-3.8-flash-lite-tts` / `gemini-3.8-flash-tts` on `v1beta`)
  - Optional OpenAI-compatible fallback (`FALLBACK_AI_API_KEY`)
  - Open-Meteo public Geocoding & Forecast APIs for live agricultural weather (no key required)

---

## Environment & API Configuration

Configure secrets securely on the **server side only** (never expose API keys in `VITE_*` variables or client UI):

| Variable | Required | Description |
| --- | --- | --- |
| `GEMINI_API_KEY` | Yes (for live AI/voice) | Google Gemini API key injected into server runtime |
| `FALLBACK_AI_API_KEY` | Optional | API key for an OpenAI-compatible fallback provider |
| `FALLBACK_AI_BASE_URL` | Optional | Base URL (default: `https://api.openai.com/v1`) |
| `FALLBACK_AI_MODEL` | Optional | Chat model name (default: `gpt-4o-mini`) |
| `FALLBACK_STT_MODEL` | Optional | Audio transcription model (default: `whisper-1`) |
| `APP_URL` | Runtime | Public URL where the app is hosted |

See `/.env.example` for the template (no secrets are committed to version control).

---

## Local Development & Verification

```bash
# 1. Install dependencies
npm install

# 2. Start the development server (Express + Vite on port 3000)
npm run dev

# 3. Typecheck / Lint
npm run lint

# 4. Production build
npm run build
```

---

## Deployment

```bash
# Build client assets into dist/
npm run build

# Start production Express server on port 3000
NODE_ENV=production npm start
```

Ensure `GEMINI_API_KEY` (and optional fallback credentials) are configured in your hosting environment secrets before starting the server.

---

## Honest Known Limitations

- **Internet Requirement for Live AI & Voice**: Low Internet Mode preserves access to the verified citizen service catalog, emergency helplines, unfinished chat drafts, and previously fetched weather/hospital/eligibility/form snapshots with explicit `Last updated` timestamps. Live AI reasoning, document analysis, speech-to-text, and Gemini TTS require an active network connection.
- **Official Portal Submissions**: JANAVANI AI never submits forms, collects Aadhaar credentials, or stores uploaded documents permanently. Users always confirm and complete official applications directly on the relevant `.gov.in` portal.
- **Headless Browser Testing in Sandbox**: Automated checks verify TypeScript compilation, Vite production bundle output, SQLite persistence/deletion, rate limiting, AI resilience/failover, and live multilingual voice/API endpoints via Express. Interactive `MediaRecorder` microphone hardware capture depends on a real user browser with microphone permission.
