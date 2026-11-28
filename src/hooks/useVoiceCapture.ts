import { useCallback, useEffect, useRef, useState } from 'react';
import { getLanguageMeta } from '../data/languages';
import type { Language } from '../types';
import { fetchWithNetworkRetry } from '../utils/offlineCache';
import { blobToBase64 } from '../utils/session';

const SILENCE_AUTO_STOP_MS = 1750;
const MIN_RECORDING_MS = 700;
const MAX_RECORDING_SECONDS = 45;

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
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

export function useVoiceCapture(
  language: Language,
  onTranscript: (text: string, detectedLanguage: Language) => void
) {
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const intervalRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const stopReasonRef = useRef<'manual' | 'auto-silence' | 'max' | 'cancel' | null>(null);
  const startedAtRef = useRef(0);
  const lastSpeechAtRef = useRef(0);
  const hasSpeechRef = useRef(false);
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;

  const cleanup = useCallback(() => {
    if (intervalRef.current !== null) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopReasonRef.current = 'cancel';
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      cleanup();
    };
  }, [cleanup]);

  const stopRecording = useCallback(
    (reason: 'manual' | 'auto-silence' | 'max' | 'cancel' = 'manual') => {
      stopReasonRef.current = reason;
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop();
        } catch {
          cleanup();
          setIsRecording(false);
        }
      } else {
        cleanup();
        setIsRecording(false);
      }
    },
    [cleanup]
  );

  const startRecording = useCallback(async () => {
    if (isRecording || isTranscribing) return;
    setMicError(null);
    const langMeta = getLanguageMeta(language);

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setMicError(
        language === 'te'
          ? 'ఈ బ్రౌజర్‌లో మైక్రోఫోన్ రికార్డింగ్ సపోర్ట్ లేదు. దయచేసి కింద టైప్ చేయండి.'
          : language === 'hi'
            ? 'इस ब्राउज़र में माइक्रोफ़ोन रिकॉर्डिंग समर्थित नहीं है। कृपया नीचे टाइप करें।'
            : `Audio recording is not supported in this browser for ${langMeta.englishName}. You can type your question below.`
      );
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch {
      setMicError(
        language === 'te'
          ? 'మైక్రోఫోన్ అనుమతి నిరాకరించబడింది. దయచేసి మైక్ అనుమతించండి లేదా టైప్ చేయండి.'
          : language === 'hi'
            ? 'माइक्रोफ़ोन अनुमति नहीं मिली। कृपया माइक अनुमति दें या टाइप करें।'
            : 'Microphone permission denied. Please allow microphone access or type below.'
      );
      return;
    }

    streamRef.current = stream;
    let analyser: AnalyserNode | null = null;
    let timeData: Uint8Array<ArrayBuffer> | null = null;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined);
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      timeData = new Uint8Array(new ArrayBuffer(analyser.fftSize));
    } catch {
      analyser = null;
    }

    const mime = selectSupportedMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    } catch {
      cleanup();
      setMicError('Could not start audio recording. Please type your question below.');
      return;
    }

    recorderRef.current = recorder;
    chunksRef.current = [];
    stopReasonRef.current = null;
    startedAtRef.current = Date.now();
    lastSpeechAtRef.current = Date.now();
    hasSpeechRef.current = false;
    setRecordingSeconds(0);
    setIsRecording(true);

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
    };

    recorder.onstop = async () => {
      cleanup();
      setIsRecording(false);
      if (stopReasonRef.current === 'cancel') return;

      const blobType = recorder.mimeType || mime || 'audio/webm';
      const audioBlob = new Blob(chunksRef.current, { type: blobType });
      chunksRef.current = [];

      if (audioBlob.size < 450) {
        setMicError(
          language === 'te'
            ? 'స్పష్టమైన మాటలు వినిపించలేదు. మళ్ళీ ప్రయత్నించండి.'
            : language === 'hi'
              ? 'स्पष्ट आवाज़ नहीं सुनाई दी। कृपया दोबारा बोलें।'
              : 'No clear speech was detected. Please try speaking again or type below.'
        );
        return;
      }

      setIsTranscribing(true);
      try {
        const audioBase64 = await blobToBase64(audioBlob);
        const res = await fetchWithNetworkRetry('/api/voice/transcribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            audioBase64,
            mimeType: blobType.split(';')[0].trim(),
            language,
          }),
        });
        const data = (await res.json()) as {
          transcript?: string;
          detectedLanguage?: Language;
          error?: string;
        };
        if (!res.ok || !data.transcript?.trim()) {
          setMicError(
            data.error ||
              `Voice recognition was unavailable for ${langMeta.nativeName}. Please try again or type below.`
          );
          return;
        }
        onTranscriptRef.current(data.transcript.trim(), data.detectedLanguage ?? language);
      } catch {
        setMicError(
          `Could not transcribe ${langMeta.nativeName} voice right now. Full text input remains available.`
        );
      } finally {
        setIsTranscribing(false);
      }
    };

    recorder.start(250);

    intervalRef.current = window.setInterval(() => {
      const now = Date.now();
      const elapsedSec = (now - startedAtRef.current) / 1000;
      setRecordingSeconds(Math.floor(elapsedSec));

      if (elapsedSec >= MAX_RECORDING_SECONDS) {
        stopRecording('max');
        return;
      }

      if (analyser && timeData) {
        analyser.getByteTimeDomainData(timeData);
        let sumSq = 0;
        for (let i = 0; i < timeData.length; i += 1) {
          const sample = (timeData[i] - 128) / 128;
          sumSq += sample * sample;
        }
        const rms = Math.sqrt(sumSq / timeData.length);
        if (rms > 0.025) {
          hasSpeechRef.current = true;
          lastSpeechAtRef.current = now;
        } else if (
          hasSpeechRef.current &&
          now - startedAtRef.current > MIN_RECORDING_MS &&
          now - lastSpeechAtRef.current >= SILENCE_AUTO_STOP_MS
        ) {
          stopRecording('auto-silence');
        }
      }
    }, 150);
  }, [cleanup, isRecording, isTranscribing, language, stopRecording]);

  return {
    isRecording,
    isTranscribing,
    recordingSeconds,
    micError,
    setMicError,
    startRecording,
    stopRecording,
  };
}
