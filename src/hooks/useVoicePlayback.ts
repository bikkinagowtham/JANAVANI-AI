import { useCallback, useEffect, useRef, useState } from 'react';
import { getLanguageMeta } from '../data/languages';
import type { Language } from '../types';

export function useVoicePlayback() {
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [voiceNoticeLang, setVoiceNoticeLang] = useState<Language | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const dismissVoiceNotice = useCallback(() => {
    setVoiceNoticeLang(null);
  }, []);

  const stopSpeaking = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = '';
      audioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
    setSpeakingId(null);
  }, []);

  useEffect(() => {
    return () => {
      stopSpeaking();
    };
  }, [stopSpeaking]);

  const speakWithBrowserFallback = useCallback(
    (text: string, language: Language, id: string | null): Promise<void> => {
      return new Promise((resolve) => {
        if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
          setVoiceNoticeLang(language);
          setIsSpeaking(false);
          setSpeakingId(null);
          resolve();
          return;
        }

        const meta = getLanguageMeta(language);
        const langPrefix = meta.bcp47.split('-')[0].toLowerCase();
        const voices = window.speechSynthesis.getVoices();
        if (voices.length > 0) {
          const matchingVoice = voices.find((v) =>
            v.lang.toLowerCase().startsWith(langPrefix)
          );
          if (!matchingVoice && language !== 'en') {
            setVoiceNoticeLang(language);
            setIsSpeaking(false);
            setSpeakingId(null);
            resolve();
            return;
          }
        }

        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(
          text.replace(/[*_`#>]/g, ' ').replace(/https?:\/\/\S+/g, '').slice(0, 1500)
        );
        utterance.lang = meta.bcp47;
        utterance.rate = 0.96;
        let done = false;
        const finish = (errored = false) => {
          if (done) return;
          done = true;
          if (errored) {
            setVoiceNoticeLang(language);
          }
          setIsSpeaking(false);
          setSpeakingId(null);
          resolve();
        };
        utterance.onend = () => finish(false);
        utterance.onerror = () => finish(true);
        setIsSpeaking(true);
        setSpeakingId(id);
        window.speechSynthesis.speak(utterance);
      });
    },
    []
  );

  const speak = useCallback(
    async (text: string, language: Language, id: string | null = 'global') => {
      stopSpeaking();
      setVoiceNoticeLang(null);
      const clean = text.trim();
      if (!clean) return;

      const controller = new AbortController();
      abortRef.current = controller;
      setIsSpeaking(true);
      setSpeakingId(id);

      try {
        const res = await fetch('/api/voice/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: clean, language }),
          signal: controller.signal,
        });

        if (!res.ok) {
          throw new Error('TTS request failed');
        }

        const data = (await res.json()) as { audioBase64?: string; mimeType?: string };
        if (controller.signal.aborted) return;

        if (!data.audioBase64) {
          throw new Error('Missing audio payload');
        }

        const audio = new Audio(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
        audioRef.current = audio;

        await new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            audio.onended = null;
            audio.onerror = null;
            audio.onpause = null;
            if (audioRef.current === audio) {
              audioRef.current = null;
            }
            setIsSpeaking(false);
            setSpeakingId(null);
            resolve();
          };

          const onAbort = () => {
            audio.pause();
            finish();
          };
          controller.signal.addEventListener('abort', onAbort, { once: true });

          audio.onended = () => {
            controller.signal.removeEventListener('abort', onAbort);
            finish();
          };
          audio.onerror = () => {
            controller.signal.removeEventListener('abort', onAbort);
            if (audioRef.current === audio) {
              audioRef.current = null;
            }
            settled = true;
            void speakWithBrowserFallback(clean, language, id).finally(resolve);
          };

          void audio.play().catch(() => {
            controller.signal.removeEventListener('abort', onAbort);
            if (audioRef.current === audio) {
              audioRef.current = null;
            }
            settled = true;
            void speakWithBrowserFallback(clean, language, id).finally(resolve);
          });
        });
      } catch (err) {
        if ((err as Error)?.name === 'AbortError' || controller.signal.aborted) {
          setIsSpeaking(false);
          setSpeakingId(null);
          return;
        }
        await speakWithBrowserFallback(clean, language, id);
      }
    },
    [speakWithBrowserFallback, stopSpeaking]
  );

  return {
    isSpeaking,
    speakingId,
    voiceNoticeLang,
    dismissVoiceNotice,
    speak,
    stopSpeaking,
  };
}
