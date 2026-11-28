import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Compass,
  ExternalLink,
  Info,
  Loader2,
  Mic,
  Navigation,
  RotateCcw,
  Send,
  ShieldCheck,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { getLanguageMeta } from '../data/languages';
import type { UIStrings } from '../data/translations';
import type { ChatMessage, Language, ServiceCategoryId, VoiceState } from '../types';
import {
  fetchWithNetworkRetry,
  formatCachedTime,
  readCachedSnapshot,
  removeCachedSnapshot,
  writeCachedSnapshot,
} from '../utils/offlineCache';
import { blobToBase64, isSafeHttpUrl } from '../utils/session';
import { ModuleChatControls } from './ModuleChatControls';
import { SafeText } from './SafeText';

interface VoiceAssistantProps {
  t: UIStrings;
  sessionId: string;
  language: Language;
  onChangeLanguage: (lang: Language) => void;
  simpleMode: boolean;
  autoSpeak: boolean;
  lowInternetMode: boolean;
  isOnline: boolean;
  activeCategory?: ServiceCategoryId;
  messages: ChatMessage[];
  onMessagesChange: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  onVoiceNavigate: (target: string) => void;
  speak: (text: string, lang: Language, id?: string | null) => Promise<void>;
  stopSpeaking: () => void;
  isSpeaking: boolean;
  speakingId: string | null;
  queuedPrompt: { text: string; category?: ServiceCategoryId; nonce: number } | null;
  micTriggerNonce: number;
}

const MAX_RECORDING_SECONDS = 60;
const SILENCE_AUTO_STOP_MS = 1750;
const MIN_RECORDING_FOR_AUTO_STOP_MS = 700;
const WAVEFORM_BAR_COUNT = 24;
const IDLE_WAVEFORM = Array.from({ length: WAVEFORM_BAR_COUNT }, () => 0.14);

function formatTimer(seconds: number): string {
  const clamped = Math.max(0, Math.min(MAX_RECORDING_SECONDS, Math.floor(seconds)));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function selectSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
    'audio/aac',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
}

export const VoiceAssistant: React.FC<VoiceAssistantProps> = ({
  t,
  sessionId,
  language,
  onChangeLanguage,
  simpleMode,
  autoSpeak,
  lowInternetMode,
  isOnline,
  activeCategory,
  messages,
  onMessagesChange,
  onVoiceNavigate,
  speak,
  stopSpeaking,
  isSpeaking,
  speakingId,
  queuedPrompt,
  micTriggerNonce,
}) => {
  const draftKey = `draft_${sessionId}`;
  const [input, setInput] = useState(() => {
    const saved = readCachedSnapshot<string>(draftKey);
    return typeof saved?.data === 'string' ? saved.data : '';
  });
  const [draftRestored, setDraftRestored] = useState(() => {
    const saved = readCachedSnapshot<string>(draftKey);
    return Boolean(saved?.data && saved.data.trim().length > 0);
  });
  const [actionMode, setActionMode] = useState(false);
  const [completedActionSteps, setCompletedActionSteps] = useState<Record<string, boolean>>({});
  const [pendingPortalKey, setPendingPortalKey] = useState<string | null>(null);
  const [voiceState, setVoiceState] = useState<VoiceState>('idle');
  const [thinkingStageIdx, setThinkingStageIdx] = useState(0);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [waveformBars, setWaveformBars] = useState<number[]>(IDLE_WAVEFORM);
  const [recognizedPreview, setRecognizedPreview] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [failedRequest, setFailedRequest] = useState<{
    text: string;
    category?: ServiceCategoryId;
    spokenLanguage?: Language;
  } | null>(null);
  const [retryKind, setRetryKind] = useState<'chat' | 'transcribe' | 'record' | null>(null);
  const [navNotice, setNavNotice] = useState<string | null>(null);
  const [chatStatusNotice, setChatStatusNotice] = useState<string | null>(null);
  const [audioLevel, setAudioLevel] = useState(0);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const rafRef = useRef<number | null>(null);
  const monitorIntervalRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const stopReasonRef = useRef<'manual' | 'auto-silence' | 'max-duration' | 'cancelled' | null>(null);
  const isSubmittingRef = useRef(false);

  const recordingStartedAtRef = useRef<number>(0);
  const lastSpeechAtRef = useRef<number>(0);
  const hasDetectedSpeechRef = useRef<boolean>(false);
  const noiseFloorRef = useRef<number>(0.012);

  const lastRecordedAudioRef = useRef<{
    audioBase64: string;
    mimeType: string;
    preferredLanguage: Language;
  } | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const lastProcessedNonceRef = useRef<number>(0);
  const lastMicNonceRef = useRef<number>(0);
  const requestAbortRef = useRef<AbortController | null>(null);
  const sendingStageTimerRef = useRef<number | null>(null);

  const cleanupRecordingResources = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (monitorIntervalRef.current !== null) {
      window.clearInterval(monitorIntervalRef.current);
      monitorIntervalRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore track stop failure
        }
      });
      mediaStreamRef.current = null;
    }
    setAudioLevel(0);
    setWaveformBars(IDLE_WAVEFORM);
  }, []);

  useEffect(() => {
    return () => {
      stopReasonRef.current = 'cancelled';
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore unmount stop failure
        }
      }
      mediaRecorderRef.current = null;
      cleanupRecordingResources();
      requestAbortRef.current?.abort();
      if (sendingStageTimerRef.current !== null) {
        window.clearTimeout(sendingStageTimerRef.current);
      }
    };
  }, [cleanupRecordingResources]);

  // Sync VoiceState cleanly when audio playback starts or completes
  useEffect(() => {
    if (isSpeaking) {
      setVoiceState((prev) =>
        prev === 'recording' || prev === 'processing' || prev === 'sending' || prev === 'thinking'
          ? prev
          : 'speaking'
      );
    } else {
      setVoiceState((prev) => (prev === 'speaking' ? 'idle' : prev));
    }
  }, [isSpeaking]);

  // Cycle friendly status messages while thinking
  useEffect(() => {
    if (voiceState !== 'thinking') {
      setThinkingStageIdx(0);
      return;
    }
    const timer = window.setInterval(() => {
      setThinkingStageIdx((idx) => (idx + 1) % t.assistant.thinkingStages.length);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [voiceState, t.assistant.thinkingStages.length]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length, voiceState]);

  // Persist unfinished input draft locally for Low Internet / interrupted sessions
  useEffect(() => {
    if (input.trim().length > 0) {
      writeCachedSnapshot(draftKey, input);
    } else {
      removeCachedSnapshot(draftKey);
    }
  }, [draftKey, input]);

  const stopRecording = useCallback(
    (reason: 'manual' | 'auto-silence' | 'max-duration' | 'cancelled' = 'manual') => {
      if (stopReasonRef.current === 'cancelled' && reason !== 'cancelled') {
        return;
      }
      stopReasonRef.current = reason;

      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (monitorIntervalRef.current !== null) {
        window.clearInterval(monitorIntervalRef.current);
        monitorIntervalRef.current = null;
      }

      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          cleanupRecordingResources();
          mediaRecorderRef.current = null;
          setVoiceState('idle');
        }
      } else {
        cleanupRecordingResources();
        mediaRecorderRef.current = null;
        if (reason === 'cancelled') {
          setVoiceState('idle');
        }
      }
    },
    [cleanupRecordingResources]
  );

  const cancelPendingRequest = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      stopRecording('cancelled');
    }
    if (sendingStageTimerRef.current !== null) {
      window.clearTimeout(sendingStageTimerRef.current);
      sendingStageTimerRef.current = null;
    }
    if (requestAbortRef.current) {
      requestAbortRef.current.abort();
      requestAbortRef.current = null;
    }
    isSubmittingRef.current = false;
    setRecognizedPreview(null);
    setVoiceState('idle');
  }, [stopRecording]);

  const sendMessage = useCallback(
    async (
      rawText: string,
      overrideCategory?: ServiceCategoryId,
      spokenLanguage?: Language
    ) => {
      const trimmed = rawText.trim();
      if (!trimmed || isSubmittingRef.current) return;

      isSubmittingRef.current = true;
      requestAbortRef.current?.abort();
      const controller = new AbortController();
      requestAbortRef.current = controller;

      setErrorMsg(null);
      setFailedRequest(null);
      setRetryKind(null);
      setNavNotice(null);
      setChatStatusNotice(null);
      setDraftRestored(false);
      setInput('');
      removeCachedSnapshot(draftKey);
      stopSpeaking();
      setVoiceState('sending');

      if (sendingStageTimerRef.current !== null) {
        window.clearTimeout(sendingStageTimerRef.current);
      }
      sendingStageTimerRef.current = window.setTimeout(() => {
        if (!controller.signal.aborted) {
          setVoiceState((prev) => (prev === 'sending' ? 'thinking' : prev));
        }
      }, 450);

      const targetCategory = overrideCategory ?? activeCategory;
      const effectiveLanguage = spokenLanguage ?? language;
      const tempId = `temp_u_${Date.now()}`;
      const optimisticUser: ChatMessage = {
        id: tempId,
        role: 'user',
        content: trimmed,
        language: effectiveLanguage,
        category: targetCategory,
        createdAt: new Date().toISOString(),
      };
      onMessagesChange((prev) => [...prev, optimisticUser]);

      try {
        const res = await fetchWithNetworkRetry(
          '/api/chat',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              sessionId,
              message: trimmed,
              language: effectiveLanguage,
              simpleMode,
              actionMode,
              category: targetCategory,
            }),
            signal: controller.signal,
          },
          lowInternetMode ? 2 : 1
        );

        const data = (await res.json()) as {
          error?: string;
          userMessage?: ChatMessage;
          assistantMessage?: ChatMessage;
        };

        if (!res.ok || !data.assistantMessage) {
          const clientValidationError =
            res.status >= 400 && res.status < 500 && data.error ? data.error : null;
          throw Object.assign(new Error(data.error || t.assistant.friendlyFailure), {
            clientValidationError,
          });
        }

        if (sendingStageTimerRef.current !== null) {
          window.clearTimeout(sendingStageTimerRef.current);
          sendingStageTimerRef.current = null;
        }

        const confirmedUser = data.userMessage ?? optimisticUser;
        const assistantMsg = data.assistantMessage;

        onMessagesChange((prev) => [
          ...prev.filter((m) => m.id !== tempId),
          confirmedUser,
          assistantMsg,
        ]);
        setRecognizedPreview(null);
        lastRecordedAudioRef.current = null;

        if (assistantMsg.navigationTarget) {
          setNavNotice(assistantMsg.navigationTarget);
          onVoiceNavigate(assistantMsg.navigationTarget);
        }

        // Release submission lock before voice playback so the user can interrupt or ask immediately after
        isSubmittingRef.current = false;

        if (autoSpeak || spokenLanguage !== undefined) {
          setVoiceState('speaking');
          await speak(assistantMsg.content, assistantMsg.language, assistantMsg.id);
          setVoiceState((prev) => (prev === 'speaking' ? 'idle' : prev));
        } else {
          setVoiceState('idle');
        }
      } catch (err) {
        if (sendingStageTimerRef.current !== null) {
          window.clearTimeout(sendingStageTimerRef.current);
          sendingStageTimerRef.current = null;
        }
        isSubmittingRef.current = false;
        onMessagesChange((prev) => prev.filter((m) => m.id !== tempId));

        if ((err as Error)?.name === 'AbortError') {
          setInput((prev) => prev || trimmed);
          setVoiceState('idle');
          return;
        }

        const validationMsg = (err as { clientValidationError?: string | null })
          ?.clientValidationError;
        // Preserve user question so Retry re-sends immediately
        setFailedRequest({ text: trimmed, category: targetCategory, spokenLanguage });
        setRetryKind('chat');
        setInput((prev) => prev || trimmed);
        setErrorMsg(validationMsg || t.assistant.friendlyFailure);
        setVoiceState('error');
      } finally {
        if (requestAbortRef.current === controller) {
          requestAbortRef.current = null;
        }
      }
    },
    [
      actionMode,
      activeCategory,
      autoSpeak,
      draftKey,
      language,
      lowInternetMode,
      onMessagesChange,
      onVoiceNavigate,
      sessionId,
      simpleMode,
      speak,
      stopSpeaking,
      t.assistant.friendlyFailure,
    ]
  );

  useEffect(() => {
    if (queuedPrompt && queuedPrompt.nonce !== lastProcessedNonceRef.current) {
      lastProcessedNonceRef.current = queuedPrompt.nonce;
      void sendMessage(queuedPrompt.text, queuedPrompt.category);
    }
  }, [queuedPrompt, sendMessage]);

  const transcribeAndSend = useCallback(
    async (payload: { audioBase64: string; mimeType: string; preferredLanguage: Language }) => {
      if (isSubmittingRef.current) return;

      requestAbortRef.current?.abort();
      const controller = new AbortController();
      requestAbortRef.current = controller;
      const timeoutId = window.setTimeout(() => controller.abort(), 30_000);

      setVoiceState('processing');
      setErrorMsg(null);
      setRetryKind(null);
      lastRecordedAudioRef.current = payload;

      try {
        const res = await fetchWithNetworkRetry('/api/voice/transcribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            audioBase64: payload.audioBase64,
            mimeType: payload.mimeType,
            language: payload.preferredLanguage,
          }),
          signal: controller.signal,
        });

        const data = (await res.json()) as {
          transcript?: string;
          detectedLanguage?: Language;
          error?: string;
          errorCode?: string;
        };

        window.clearTimeout(timeoutId);

        if (!res.ok || !data.transcript?.trim()) {
          if (res.status === 400 && data.errorCode === 'BAD_REQUEST') {
            lastRecordedAudioRef.current = null;
            setRetryKind('record');
            setErrorMsg(data.error || t.assistant.micNoSpeech);
            setVoiceState('error');
            return;
          }
          throw new Error(data.error || t.assistant.friendlyFailure);
        }

        const recognizedText = data.transcript.trim();
        const detectedLang = data.detectedLanguage ?? payload.preferredLanguage;

        // Briefly show recognized text and automatically send to JANAVANI AI
        setRecognizedPreview(recognizedText);
        lastRecordedAudioRef.current = null;
        await sendMessage(recognizedText, undefined, detectedLang);
      } catch (err) {
        window.clearTimeout(timeoutId);
        if ((err as Error)?.name === 'AbortError') {
          setRecognizedPreview(null);
          setVoiceState('idle');
          return;
        }
        setRetryKind('transcribe');
        setErrorMsg(err instanceof Error ? err.message : t.assistant.friendlyFailure);
        setVoiceState('error');
      } finally {
        if (requestAbortRef.current === controller) {
          requestAbortRef.current = null;
        }
      }
    },
    [sendMessage, t.assistant.friendlyFailure, t.assistant.micNoSpeech]
  );

  const startRecording = useCallback(async () => {
    if (
      voiceState === 'recording' ||
      voiceState === 'processing' ||
      voiceState === 'sending' ||
      voiceState === 'thinking' ||
      isSubmittingRef.current
    ) {
      return;
    }

    setErrorMsg(null);
    setFailedRequest(null);
    setRetryKind(null);
    setRecognizedPreview(null);
    setChatStatusNotice(null);
    stopSpeaking();

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setRetryKind('record');
      setErrorMsg(t.assistant.micUnsupported);
      setVoiceState('error');
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      const errName = (err as { name?: string })?.name ?? '';
      setRetryKind('record');
      if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        setErrorMsg(
          language === 'te'
            ? 'మైక్రోఫోన్ కనుగొనబడలేదు. దయచేసి మైక్ కనెక్ట్ చేయండి లేదా కింద టైప్ చేయండి.'
            : language === 'hi'
              ? 'कोई माइक्रोफ़ोन नहीं मिला। कृपया माइक जोड़ें या नीचे टाइप करें।'
              : 'No microphone was found on this device. Please connect a microphone or type below.'
        );
      } else {
        setErrorMsg(t.assistant.micPermissionDenied);
      }
      setVoiceState('error');
      return;
    }

    mediaStreamRef.current = stream;

    // Initialize Web Audio analyser for real-time waveform + VAD silence detection
    let analyser: AnalyserNode | null = null;
    let timeData: Uint8Array<ArrayBuffer> | null = null;
    let freqData: Uint8Array<ArrayBuffer> | null = null;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => undefined);
      }
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);
      timeData = new Uint8Array(new ArrayBuffer(analyser.fftSize));
      freqData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
    } catch {
      analyser = null;
    }

    // Create MediaRecorder with best supported MIME type
    let recorder: MediaRecorder;
    const preferredMime = selectSupportedMimeType();
    try {
      recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);
    } catch {
      try {
        recorder = new MediaRecorder(stream);
      } catch {
        cleanupRecordingResources();
        setRetryKind('record');
        setErrorMsg(t.assistant.micUnsupported);
        setVoiceState('error');
        return;
      }
    }

    audioChunksRef.current = [];
    stopReasonRef.current = null;
    const now = Date.now();
    recordingStartedAtRef.current = now;
    lastSpeechAtRef.current = now;
    hasDetectedSpeechRef.current = false;
    noiseFloorRef.current = 0.012;
    setRecordingSeconds(0);

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        audioChunksRef.current.push(e.data);
      }
    };

    recorder.onerror = () => {
      cleanupRecordingResources();
      mediaRecorderRef.current = null;
      setRetryKind('record');
      setErrorMsg(
        language === 'te'
          ? 'ఆడియో రికార్డింగ్‌లో లోపం వచ్చింది. దయచేసి మళ్ళీ ప్రయత్నించండి.'
          : language === 'hi'
            ? 'ऑडियो रिकॉर्डिंग में समस्या आई। कृपया पुनः प्रयास करें।'
            : 'Audio recording encountered an error. Please try again.'
      );
      setVoiceState('error');
    };

    recorder.onstop = async () => {
      const reason = stopReasonRef.current;
      cleanupRecordingResources();
      mediaRecorderRef.current = null;

      if (reason === 'cancelled') {
        audioChunksRef.current = [];
        setVoiceState('idle');
        return;
      }

      const chunks = audioChunksRef.current;
      audioChunksRef.current = [];
      const rawMime = recorder.mimeType || preferredMime || 'audio/webm';
      const cleanMime = rawMime.split(';')[0].trim().toLowerCase() || 'audio/webm';
      const blob = new Blob(chunks, { type: cleanMime });

      if (chunks.length === 0 || blob.size < 600) {
        setRetryKind('record');
        setErrorMsg(t.assistant.micNoSpeech);
        setVoiceState('error');
        return;
      }

      try {
        const audioBase64 = await blobToBase64(blob);
        await transcribeAndSend({
          audioBase64,
          mimeType: cleanMime,
          preferredLanguage: language,
        });
      } catch {
        setRetryKind('record');
        setErrorMsg(t.assistant.friendlyFailure);
        setVoiceState('error');
      }
    };

    mediaRecorderRef.current = recorder;
    recorder.start(250);
    setVoiceState('recording');

    const sampleVadLevel = (): number => {
      if (!analyser || !timeData) return 0;
      analyser.getByteTimeDomainData(timeData);
      let sumSquares = 0;
      for (let i = 0; i < timeData.length; i += 1) {
        const centered = (timeData[i] - 128) / 128;
        sumSquares += centered * centered;
      }
      const rms = Math.sqrt(sumSquares / timeData.length);

      if (!hasDetectedSpeechRef.current && rms < 0.035) {
        noiseFloorRef.current = Math.min(
          0.025,
          Math.max(0.008, noiseFloorRef.current * 0.9 + rms * 0.1)
        );
      }
      const speechThreshold = Math.max(0.018, Math.min(0.055, noiseFloorRef.current * 2.3));
      if (rms >= speechThreshold) {
        hasDetectedSpeechRef.current = true;
        lastSpeechAtRef.current = Date.now();
      }
      return rms;
    };

    // Smooth 60fps waveform animation driven by live microphone audio
    const drawWaveform = () => {
      if (!mediaRecorderRef.current || mediaRecorderRef.current.state !== 'recording') {
        return;
      }
      const rms = sampleVadLevel();
      setAudioLevel(Math.min(1, rms * 8));

      if (analyser && freqData) {
        analyser.getByteFrequencyData(freqData);
        const step = Math.max(1, Math.floor(freqData.length / WAVEFORM_BAR_COUNT));
        const nextBars: number[] = [];
        for (let i = 0; i < WAVEFORM_BAR_COUNT; i += 1) {
          const val = freqData[Math.min(freqData.length - 1, i * step)] / 255;
          const boosted = Math.min(1, Math.max(0.12, val * 1.35 + rms * 2.5));
          nextBars.push(boosted);
        }
        setWaveformBars(nextBars);
      } else {
        setWaveformBars(
          Array.from({ length: WAVEFORM_BAR_COUNT }, (_, idx) =>
            0.22 + 0.35 * Math.abs(Math.sin(Date.now() / 160 + idx * 0.5))
          )
        );
      }
      rafRef.current = requestAnimationFrame(drawWaveform);
    };
    rafRef.current = requestAnimationFrame(drawWaveform);

    // Background-safe 100ms timer for live recording counter, silence auto-stop, and 60s max cap
    monitorIntervalRef.current = window.setInterval(() => {
      if (!mediaRecorderRef.current || mediaRecorderRef.current.state !== 'recording') {
        return;
      }
      const ts = Date.now();
      const elapsedMs = ts - recordingStartedAtRef.current;
      setRecordingSeconds(Math.min(MAX_RECORDING_SECONDS, Math.floor(elapsedMs / 1000)));

      sampleVadLevel();

      if (elapsedMs >= MAX_RECORDING_SECONDS * 1000) {
        stopRecording('max-duration');
        return;
      }

      if (
        hasDetectedSpeechRef.current &&
        elapsedMs >= MIN_RECORDING_FOR_AUTO_STOP_MS &&
        ts - lastSpeechAtRef.current >= SILENCE_AUTO_STOP_MS
      ) {
        stopRecording('auto-silence');
      }
    }, 100);
  }, [
    cleanupRecordingResources,
    language,
    stopRecording,
    stopSpeaking,
    t.assistant.friendlyFailure,
    t.assistant.micNoSpeech,
    t.assistant.micPermissionDenied,
    t.assistant.micUnsupported,
    transcribeAndSend,
    voiceState,
  ]);

  useEffect(() => {
    if (micTriggerNonce > 0 && micTriggerNonce !== lastMicNonceRef.current) {
      lastMicNonceRef.current = micTriggerNonce;
      if (voiceState === 'idle' || voiceState === 'error') {
        void startRecording();
      }
    }
  }, [micTriggerNonce, startRecording, voiceState]);

  const handleMicClick = () => {
    if (voiceState === 'recording') {
      stopRecording('manual');
      return;
    }
    if (voiceState === 'processing' || voiceState === 'sending' || voiceState === 'thinking') {
      return;
    }
    if (isSpeaking || voiceState === 'speaking') {
      stopSpeaking();
    }
    void startRecording();
  };

  const handleRetry = () => {
    if (retryKind === 'chat' && failedRequest) {
      void sendMessage(failedRequest.text, failedRequest.category, failedRequest.spokenLanguage);
      return;
    }
    if (retryKind === 'transcribe' && lastRecordedAudioRef.current) {
      void transcribeAndSend(lastRecordedAudioRef.current);
      return;
    }
    void startRecording();
  };

  const resetAssistantThread = async (noticeMessage: string) => {
    cancelPendingRequest();
    stopSpeaking();
    setFailedRequest(null);
    setRetryKind(null);
    setErrorMsg(null);
    setInput('');
    setDraftRestored(false);
    removeCachedSnapshot(draftKey);
    lastRecordedAudioRef.current = null;
    try {
      await fetch(`/api/chat?sessionId=${encodeURIComponent(sessionId)}`, {
        method: 'DELETE',
      });
      onMessagesChange([]);
      setNavNotice(null);
      setChatStatusNotice(noticeMessage);
    } catch {
      setErrorMsg('Could not reset conversation history.');
    }
  };

  const handleClearChat = () => resetAssistantThread(t.chatControls.clearedNotice);
  const handleNewChat = () => resetAssistantThread(t.chatControls.newChatNotice);

  const friendlyThinkingLabel =
    t.assistant.thinkingStages[thinkingStageIdx] || t.assistant.micThinking;

  const effectiveState: VoiceState =
    voiceState === 'idle' && isSpeaking ? 'speaking' : voiceState;

  const statusLabel = (() => {
    switch (effectiveState) {
      case 'recording':
        return t.assistant.micRecording;
      case 'processing':
        return t.assistant.micProcessing;
      case 'sending':
        return t.assistant.micSending;
      case 'thinking':
        return friendlyThinkingLabel;
      case 'speaking':
        return t.assistant.micSpeaking;
      case 'error':
        return t.assistant.micError;
      default:
        return t.assistant.micIdle;
    }
  })();

  const isBusy =
    effectiveState === 'processing' ||
    effectiveState === 'sending' ||
    effectiveState === 'thinking';

  return (
    <section
      id="assistant"
      aria-labelledby="assistant-heading"
      className="py-10 sm:py-12"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2
              id="assistant-heading"
              className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-white"
            >
              {t.assistant.sectionTitle}
            </h2>
            <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-slate-600 sm:text-base dark:text-slate-300">
              {t.assistant.sectionSubtitle}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {(isSpeaking || effectiveState === 'speaking') && (
              <button
                type="button"
                onClick={() => {
                  stopSpeaking();
                  setVoiceState('idle');
                }}
                className="inline-flex items-center gap-2 rounded-lg border border-red-300 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-800 transition-colors hover:bg-red-100 dark:border-red-800 dark:bg-red-950/60 dark:text-red-200 whitespace-nowrap shrink-0"
              >
                <VolumeX className="h-4 w-4" aria-hidden="true" />
                <span>{t.assistant.stopSpeaking}</span>
              </button>
            )}

            <ModuleChatControls
              t={t}
              language={language}
              onChangeLanguage={onChangeLanguage}
              hasMessages={messages.length > 0}
              onNewChat={handleNewChat}
              onClearChat={handleClearChat}
              selectId="assistant-module-lang"
            />
          </div>
        </div>

        {/* Main Conversational Workspace Grid */}
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Voice Console */}
          <div className="lg:col-span-4">
            <div className="flex h-full flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-col items-center text-center">
                {/* Explicit State Header */}
                <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-slate-600 dark:text-slate-300">
                  {effectiveState === 'recording' && (
                    <span
                      aria-hidden="true"
                      className="inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-red-600"
                    />
                  )}
                  <span>
                    {getLanguageMeta(language).nativeName} · {statusLabel}
                  </span>
                </div>

                {/* Animated Microphone Control */}
                <div className="relative mt-6 flex items-center justify-center">
                  <div
                    aria-hidden="true"
                    className={`absolute h-32 w-32 rounded-full transition-transform duration-100 ${
                      effectiveState === 'recording'
                        ? 'bg-red-500/20 dark:bg-red-500/25'
                        : effectiveState === 'speaking'
                          ? 'bg-teal-500/15 dark:bg-teal-400/20'
                          : isBusy
                            ? 'bg-orange-500/15 dark:bg-amber-400/20'
                            : 'bg-slate-100 dark:bg-slate-800/60'
                    }`}
                    style={{
                      transform:
                        effectiveState === 'recording'
                          ? `scale(${1 + audioLevel * 0.45})`
                          : effectiveState === 'speaking'
                            ? 'scale(1.12)'
                            : 'scale(1)',
                    }}
                  />

                  <button
                    type="button"
                    onClick={handleMicClick}
                    disabled={isBusy}
                    aria-label={
                      effectiveState === 'recording'
                        ? t.assistant.tapToStop
                        : t.assistant.tapToSpeak
                    }
                    className={`relative z-10 flex h-24 w-24 items-center justify-center rounded-full border-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-orange-600 ${
                      effectiveState === 'recording'
                        ? 'border-red-600 bg-red-600 text-white hover:bg-red-700'
                        : isBusy
                          ? 'cursor-wait border-slate-300 bg-slate-200 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                          : effectiveState === 'speaking'
                            ? 'border-teal-700 bg-teal-700 text-white hover:bg-teal-800 dark:border-teal-400 dark:bg-teal-500 dark:text-slate-950'
                            : 'border-orange-700 bg-orange-700 text-white hover:bg-orange-800 dark:border-amber-400 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400'
                    }`}
                  >
                    {isBusy ? (
                      <Loader2 className="h-9 w-9 animate-spin" aria-hidden="true" />
                    ) : effectiveState === 'recording' ? (
                      <Square className="h-8 w-8 fill-current" aria-hidden="true" />
                    ) : effectiveState === 'speaking' ? (
                      <Volume2 className="h-9 w-9 animate-pulse" aria-hidden="true" />
                    ) : (
                      <Mic className="h-9 w-9" aria-hidden="true" />
                    )}
                  </button>
                </div>

                {/* Primary State Label */}
                <p className="mt-5 font-display text-base font-semibold text-slate-900 dark:text-white">
                  {effectiveState === 'recording'
                    ? t.assistant.micRecording
                    : effectiveState === 'processing'
                      ? t.assistant.micProcessing
                      : effectiveState === 'sending'
                        ? t.assistant.micSending
                        : effectiveState === 'thinking'
                          ? friendlyThinkingLabel
                          : effectiveState === 'speaking'
                            ? t.assistant.micSpeaking
                            : t.assistant.tapToSpeak}
                </p>

                {/* Active Recording Live Timer + Waveform + Manual Stop */}
                {effectiveState === 'recording' && (
                  <div className="mt-4 w-full rounded-xl border border-red-200 bg-red-50/70 p-3.5 dark:border-red-900/70 dark:bg-red-950/30">
                    <div className="flex items-center justify-between text-xs font-semibold text-red-700 dark:text-red-300">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2 w-2 animate-ping rounded-full bg-red-600" />
                        <span>REC</span>
                      </span>
                      <span className="font-mono tabular-nums">
                        {formatTimer(recordingSeconds)} / 01:00
                      </span>
                    </div>

                    {/* Real-Time Audio Waveform */}
                    <div
                      aria-hidden="true"
                      className="mt-3 flex h-10 items-center justify-center gap-1"
                    >
                      {waveformBars.map((bar, idx) => (
                        <span
                          key={idx}
                          className="w-1 rounded-full bg-red-600 transition-all duration-75 dark:bg-red-400"
                          style={{
                            height: `${Math.round(Math.max(15, Math.min(100, bar * 100)))}%`,
                          }}
                        />
                      ))}
                    </div>

                    <p className="mt-2.5 text-[11px] text-red-700/80 dark:text-red-200/80">
                      {t.assistant.silenceAutoHint}
                    </p>

                    <button
                      type="button"
                      onClick={() => stopRecording('manual')}
                      className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-red-700"
                    >
                      <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                      <span>{t.assistant.stopRecording}</span>
                    </button>
                  </div>
                )}

                {/* Speaking Console Action */}
                {effectiveState === 'speaking' && (
                  <div className="mt-4 w-full rounded-xl border border-teal-200 bg-teal-50/70 p-3.5 dark:border-teal-900 dark:bg-teal-950/40">
                    <button
                      type="button"
                      onClick={() => {
                        stopSpeaking();
                        setVoiceState('idle');
                      }}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-red-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-red-700"
                    >
                      <VolumeX className="h-4 w-4" aria-hidden="true" />
                      <span>{t.assistant.stopSpeaking}</span>
                    </button>
                  </div>
                )}

                {/* Briefly Displayed Recognized Speech Preview */}
                {recognizedPreview && (effectiveState === 'sending' || effectiveState === 'thinking') && (
                  <div className="mt-3 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-left text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200">
                    <span className="font-semibold text-slate-500 dark:text-slate-400">
                      {t.assistant.recognizedLabel}{' '}
                    </span>
                    <span>“{recognizedPreview}”</span>
                  </div>
                )}
              </div>

              {/* Starter Prompts */}
              <div className="mt-6 border-t border-slate-200 pt-5 dark:border-slate-800">
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  {t.assistant.startersLabel}
                </p>
                <div className="mt-2.5 flex flex-col gap-2">
                  {t.assistant.starters.map((starter) => (
                    <button
                      key={starter}
                      type="button"
                      disabled={isBusy || effectiveState === 'recording'}
                      onClick={() => void sendMessage(starter)}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-left text-xs font-medium text-slate-700 transition-colors hover:border-orange-300 hover:bg-orange-50/60 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200 dark:hover:border-amber-500/40 dark:hover:bg-slate-800"
                    >
                      {starter}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Right Conversation Thread & Input */}
          <div className="flex flex-col rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 lg:col-span-8">
            {/* Voice Navigation Notification */}
            {navNotice && (
              <div
                role="status"
                className="flex items-center gap-2 border-b border-teal-200 bg-teal-50 px-4 py-2.5 text-xs font-medium text-teal-900 dark:border-teal-800 dark:bg-teal-950/60 dark:text-teal-200"
              >
                <Navigation className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {t.assistant.voiceNavNotice}{' '}
                  <strong className="font-semibold">{navNotice.replace(':', ' · ')}</strong>
                </span>
              </div>
            )}

            {chatStatusNotice && (
              <div
                role="status"
                className="border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300"
              >
                {chatStatusNotice}
              </div>
            )}

            {errorMsg && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100"
              >
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
                  <div>
                    <p>{errorMsg}</p>
                    {failedRequest && (
                      <p className="mt-1 text-xs text-amber-800 dark:text-amber-200">
                        “{failedRequest.text}”
                      </p>
                    )}
                  </div>
                </div>
                {retryKind && (
                  <button
                    type="button"
                    onClick={handleRetry}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400 whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t.assistant.retryButton}</span>
                  </button>
                )}
              </div>
            )}

            {/* Message History */}
            <div className="flex-1 space-y-5 overflow-y-auto p-5 sm:p-6 max-h-[520px] min-h-[340px]">
              {messages.length === 0 ? (
                <div className="flex h-full min-h-[260px] flex-col items-center justify-center text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-orange-700 dark:bg-slate-800 dark:text-amber-400">
                    <Mic className="h-6 w-6" aria-hidden="true" />
                  </div>
                  <h3 className="mt-4 font-display text-lg font-semibold text-slate-900 dark:text-white">
                    {t.assistant.emptyTitle}
                  </h3>
                  <p className="mt-1.5 max-w-md text-sm text-slate-600 dark:text-slate-400">
                    {t.assistant.emptySubtitle}
                  </p>
                </div>
              ) : (
                messages.map((msg) => {
                  const isUser = msg.role === 'user';
                  const msgSpeaking = isSpeaking && speakingId === msg.id;
                  return (
                    <article
                      key={msg.id}
                      dir={getLanguageMeta(msg.language).rtl ? 'rtl' : 'ltr'}
                      className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                    >
                      <div className="mb-1 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-semibold text-slate-700 dark:text-slate-200">
                          {isUser ? 'You' : 'JANAVANI AI'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{getLanguageMeta(msg.language).nativeName}</span>
                        {msg.category && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="capitalize">{msg.category}</span>
                          </>
                        )}
                      </div>

                      <div
                        className={`max-w-[92%] rounded-2xl px-4 py-3.5 text-sm sm:text-base ${
                          isUser
                            ? 'bg-slate-900 text-white dark:bg-amber-500 dark:text-slate-950'
                            : 'border border-slate-200 bg-slate-50 text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100'
                        }`}
                      >
                        {isUser ? (
                          <p className="leading-relaxed">{msg.content}</p>
                        ) : (
                          <SafeText text={msg.content} />
                        )}

                        {!isUser && (
                          <div className="mt-3 space-y-3 border-t border-slate-200/80 pt-3 dark:border-slate-800">
                            {/* JANAVANI Action Mode Guided Workflow */}
                            {msg.actionPlan && (
                              <div className="rounded-xl border border-teal-700/20 bg-white p-3.5 dark:border-teal-500/30 dark:bg-slate-900">
                                <div className="flex items-center gap-2 text-xs font-bold text-teal-800 dark:text-teal-300">
                                  <Compass className="h-4 w-4 shrink-0" aria-hidden="true" />
                                  <span>{t.assistant.actionPlanTitle}</span>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-medium text-slate-700 dark:text-slate-200">
                                    {msg.actionPlan.goal}
                                  </span>
                                </div>

                                {msg.actionPlan.steps.length > 0 && (
                                  <div className="mt-3">
                                    <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                                      {t.assistant.actionStepsLabel}
                                    </p>
                                    <ul className="mt-1.5 space-y-1.5">
                                      {msg.actionPlan.steps.map((step, sIdx) => {
                                        const stepKey = `${msg.id}_step_${sIdx}`;
                                        const checked = Boolean(completedActionSteps[stepKey]);
                                        return (
                                          <li key={stepKey}>
                                            <label className="flex cursor-pointer items-start gap-2 text-xs text-slate-800 dark:text-slate-200">
                                              <input
                                                type="checkbox"
                                                checked={checked}
                                                onChange={() =>
                                                  setCompletedActionSteps((prev) => ({
                                                    ...prev,
                                                    [stepKey]: !prev[stepKey],
                                                  }))
                                                }
                                                className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 accent-teal-700"
                                              />
                                              <span className={checked ? 'line-through opacity-60' : ''}>
                                                {step}
                                              </span>
                                            </label>
                                          </li>
                                        );
                                      })}
                                    </ul>
                                  </div>
                                )}

                                {msg.actionPlan.clarifyingQuestions.length > 0 && (
                                  <div className="mt-3">
                                    <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                                      {t.assistant.actionClarifyLabel}
                                    </p>
                                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                                      {msg.actionPlan.clarifyingQuestions.map((q) => (
                                        <button
                                          key={q}
                                          type="button"
                                          disabled={isBusy || effectiveState === 'recording'}
                                          onClick={() => void sendMessage(q)}
                                          className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-left text-xs font-medium text-slate-700 hover:border-orange-300 hover:bg-orange-50/50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                                        >
                                          {q}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                )}

                                {msg.actionPlan.matchedSchemes.length > 0 && (
                                  <div className="mt-3 space-y-2 border-t border-slate-200 pt-2.5 dark:border-slate-800">
                                    <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                                      {t.assistant.actionMatchedLabel}
                                    </p>
                                    {msg.actionPlan.matchedSchemes.map((scheme, mIdx) => {
                                      const portalKey = `${msg.id}_scheme_${mIdx}`;
                                      const awaitingConfirm = pendingPortalKey === portalKey;
                                      return (
                                        <div
                                          key={portalKey}
                                          className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs dark:border-slate-800 dark:bg-slate-950"
                                        >
                                          <p className="font-semibold text-slate-900 dark:text-white">
                                            {scheme.name}
                                          </p>
                                          {scheme.eligibilitySummary && (
                                            <p className="mt-0.5 text-slate-600 dark:text-slate-300">
                                              {scheme.eligibilitySummary}
                                            </p>
                                          )}
                                          {scheme.documents.length > 0 && (
                                            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                                              {t.services.documentsLabel}: {scheme.documents.join(', ')}
                                            </p>
                                          )}

                                          {isSafeHttpUrl(scheme.officialUrl) && (
                                            <div className="mt-2">
                                              {!awaitingConfirm ? (
                                                <button
                                                  type="button"
                                                  onClick={() => setPendingPortalKey(portalKey)}
                                                  className="inline-flex items-center gap-1 text-xs font-semibold text-teal-800 underline dark:text-teal-300"
                                                >
                                                  <span>{t.services.officialPortal}</span>
                                                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                                                </button>
                                              ) : (
                                                <div className="mt-1.5 space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-100">
                                                  <p className="text-[11px]">
                                                    {t.assistant.approvalConfirmPrompt}
                                                  </p>
                                                  <div className="flex flex-wrap items-center gap-2">
                                                    <a
                                                      href={scheme.officialUrl}
                                                      target="_blank"
                                                      rel="noopener noreferrer"
                                                      onClick={() => setPendingPortalKey(null)}
                                                      className="inline-flex items-center gap-1 rounded-md bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-800 dark:bg-teal-500 dark:text-slate-950"
                                                    >
                                                      <span>{t.assistant.approvalOpenPortal}</span>
                                                      <ExternalLink className="h-3 w-3" />
                                                    </a>
                                                    <button
                                                      type="button"
                                                      onClick={() => setPendingPortalKey(null)}
                                                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                                                    >
                                                      {t.assistant.cancelButton}
                                                    </button>
                                                  </div>
                                                </div>
                                              )}
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            )}

                            {/* Trust & Safety Metadata + Listen Control */}
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  if (msgSpeaking) {
                                    stopSpeaking();
                                  } else {
                                    void speak(msg.content, msg.language, msg.id);
                                  }
                                }}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                              >
                                {msgSpeaking ? (
                                  <>
                                    <VolumeX className="h-3.5 w-3.5 text-red-600" aria-hidden="true" />
                                    <span>{t.assistant.stopSpeaking}</span>
                                  </>
                                ) : (
                                  <>
                                    <Volume2 className="h-3.5 w-3.5 text-orange-700 dark:text-amber-400" aria-hidden="true" />
                                    <span>{t.assistant.listenButton}</span>
                                  </>
                                )}
                              </button>

                              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                <ShieldCheck className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" aria-hidden="true" />
                                <span>
                                  {msg.sourceTier === 'official_gov'
                                    ? t.assistant.trustVerifiedOfficial
                                    : msg.sourceTier === 'mixed'
                                      ? t.assistant.trustMixedSources
                                      : t.assistant.trustGeneralGuidance}
                                  {msg.verifiedAt ? ` · ${formatCachedTime(msg.verifiedAt)}` : ''}
                                </span>
                              </span>
                            </div>

                            {msg.uncertaintyNotice && (
                              <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-amber-800 dark:text-amber-300">
                                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                <span>{msg.uncertaintyNotice}</span>
                              </p>
                            )}

                            {msg.sources && msg.sources.length > 0 && (
                              <div>
                                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                                  {t.assistant.sourcesTitle}
                                </p>
                                <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1.5">
                                  {msg.sources
                                    .filter((s) => isSafeHttpUrl(s.url))
                                    .map((source) => (
                                      <li key={source.url}>
                                        <a
                                          href={source.url}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-1 text-xs font-medium text-teal-800 underline decoration-teal-600/40 underline-offset-2 hover:text-teal-950 dark:text-teal-300 dark:hover:text-teal-200"
                                        >
                                          <span className="max-w-[240px] truncate">{source.title}</span>
                                          <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                                        </a>
                                      </li>
                                    ))}
                                </ul>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })
              )}

              {(effectiveState === 'processing' ||
                effectiveState === 'sending' ||
                effectiveState === 'thinking') && (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
                  <div className="flex items-center gap-2.5">
                    <Loader2 className="h-4 w-4 animate-spin text-orange-700 dark:text-amber-400" />
                    <span>
                      {effectiveState === 'processing'
                        ? t.assistant.micProcessing
                        : effectiveState === 'sending'
                          ? t.assistant.micSending
                          : friendlyThinkingLabel}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={cancelPendingRequest}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t.assistant.cancelButton}</span>
                  </button>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>

            {/* Action Mode Toggle + Text Input Form */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!isBusy && effectiveState !== 'recording' && input.trim()) {
                  void sendMessage(input);
                }
              }}
              className="border-t border-slate-200 p-4 dark:border-slate-800"
            >
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setActionMode((v) => !v)}
                  aria-pressed={actionMode}
                  title={t.assistant.actionModeHint}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                    actionMode
                      ? 'border-teal-700/40 bg-teal-50 text-teal-900 dark:border-teal-400/50 dark:bg-teal-950/60 dark:text-teal-200'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                  }`}
                >
                  <Compass className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t.assistant.actionModeLabel}</span>
                </button>

                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {draftRestored
                    ? t.assistant.draftRestored
                    : actionMode
                      ? t.assistant.actionModeHint
                      : isOnline
                        ? ''
                        : t.assistant.cachedBanner}
                </span>
              </div>

              <div className="flex items-center gap-2.5">
                <label htmlFor="janavani-chat-input" className="sr-only">
                  {t.assistant.inputPlaceholder}
                </label>
                <input
                  id="janavani-chat-input"
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder={t.assistant.inputPlaceholder}
                  disabled={isBusy || effectiveState === 'recording'}
                  className="flex-1 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:placeholder:text-slate-500 dark:focus:border-amber-400"
                />
                <button
                  type="submit"
                  disabled={isBusy || effectiveState === 'recording' || !input.trim()}
                  className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400 whitespace-nowrap shrink-0"
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                  <span>{t.assistant.sendButton}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </section>
  );
};
