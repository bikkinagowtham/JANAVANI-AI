import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Camera,
  CheckCircle2,
  Eye,
  Loader2,
  Mic,
  RotateCcw,
  Send,
  ShieldCheck,
  Square,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { getLanguageMeta } from '../data/languages';
import type { UIStrings } from '../data/translations';
import { useVoiceCapture } from '../hooks/useVoiceCapture';
import type {
  Language,
  ModuleChatMessage,
  VisualUnderstandingResult,
} from '../types';
import { fetchWithNetworkRetry, formatCachedTime } from '../utils/offlineCache';
import { blobToBase64, fileToBase64 } from '../utils/session';
import { ModuleChatControls } from './ModuleChatControls';
import { SafeText } from './SafeText';

interface SeeAndUnderstandProps {
  t: UIStrings;
  sessionId: string;
  language: Language;
  onChangeLanguage: (lang: Language) => void;
  simpleMode: boolean;
  lowInternetMode: boolean;
  moduleMessages: ModuleChatMessage[];
  onModuleMessagesChange: (messages: ModuleChatMessage[]) => void;
  speak: (text: string, lang: Language, id?: string | null) => Promise<void>;
  stopSpeaking: () => void;
  isSpeaking: boolean;
  speakingId: string | null;
}

const ACCEPTED_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
]);

export const SeeAndUnderstand: React.FC<SeeAndUnderstandProps> = ({
  t,
  sessionId,
  language,
  onChangeLanguage,
  simpleMode,
  lowInternetMode,
  moduleMessages,
  onModuleMessagesChange,
  speak,
  stopSpeaking,
  isSpeaking,
  speakingId,
}) => {
  const mv = t.modules.vision;

  const [mediaBase64, setMediaBase64] = useState<string | null>(null);
  const [mediaMime, setMediaMime] = useState<string>('');
  const [mediaName, setMediaName] = useState<string>('');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [question, setQuestion] = useState('');
  const [loadingAnalyze, setLoadingAnalyze] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [result, setResult] = useState<VisualUnderstandingResult | null>(null);

  const [followUpInput, setFollowUpInput] = useState('');
  const [loadingFollowUp, setLoadingFollowUp] = useState(false);
  const [followUpError, setFollowUpError] = useState<string | null>(null);
  const [chatNotice, setChatNotice] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const stopCameraStream = () => {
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
    setCameraOpen(false);
  };

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
      }
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const setLoadedFile = async (file: File | undefined) => {
    setAnalyzeError(null);
    setCameraError(null);
    setChatNotice(null);
    if (!file) return;
    if (!ACCEPTED_TYPES.has(file.type)) {
      setAnalyzeError('Please select a PNG, JPEG, WebP image or PDF file.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setAnalyzeError('File size must be 10 MB or smaller.');
      return;
    }

    stopCameraStream();
    const base64 = await fileToBase64(file);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const nextUrl = file.type.startsWith('image/') ? URL.createObjectURL(file) : null;

    setMediaBase64(base64);
    setMediaMime(file.type);
    setMediaName(file.name);
    setPreviewUrl(nextUrl);
    setResult(null);
  };

  const openCamera = async () => {
    setCameraError(null);
    setAnalyzeError(null);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError(mv.cameraUnavailable);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
      });
      streamRef.current = stream;
      setCameraOpen(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => undefined);
        }
      });
    } catch {
      setCameraError(mv.cameraUnavailable);
    }
  };

  const captureFromCamera = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.9)
    );
    if (!blob) return;

    const base64 = await blobToBase64(blob);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const nextUrl = URL.createObjectURL(blob);

    stopCameraStream();
    setMediaBase64(base64);
    setMediaMime('image/jpeg');
    setMediaName('captured_notice.jpg');
    setPreviewUrl(nextUrl);
    setResult(null);
  };

  const clearSelection = () => {
    stopCameraStream();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setMediaBase64(null);
    setMediaMime('');
    setMediaName('');
    setResult(null);
    setAnalyzeError(null);
  };

  const resetVisionChat = async (notice: string, clearImageToo = false) => {
    stopSpeaking();
    setFollowUpError(null);
    setFollowUpInput('');
    if (clearImageToo) {
      clearSelection();
    }
    try {
      await fetch(
        `/api/module-chat?sessionId=${encodeURIComponent(sessionId)}&moduleId=vision`,
        { method: 'DELETE' }
      );
      onModuleMessagesChange([]);
      setChatNotice(notice);
    } catch {
      setFollowUpError('Could not reset See & Understand chat.');
    }
  };

  const runAnalyze = async () => {
    if (!mediaBase64 || !mediaMime) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoadingAnalyze(true);
    setAnalyzeError(null);
    setChatNotice(null);
    stopSpeaking();

    try {
      const res = await fetchWithNetworkRetry('/api/vision/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileBase64: mediaBase64,
          mimeType: mediaMime,
          fileName: mediaName || 'captured_notice.jpg',
          question,
          language,
          simpleMode,
        }),
        signal: controller.signal,
      });

      const data = (await res.json()) as {
        analysis?: VisualUnderstandingResult;
        error?: string;
      };
      if (!res.ok || !data.analysis) {
        if (res.status >= 400 && res.status < 500 && data.error) {
          setAnalyzeError(data.error);
          return;
        }
        throw new Error(data.error || t.assistant.friendlyFailure);
      }
      setResult(data.analysis);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setAnalyzeError(t.assistant.friendlyFailure);
    } finally {
      setLoadingAnalyze(false);
    }
  };

  const submitFollowUp = async (rawQuestion: string, langOverride?: Language) => {
    const q = rawQuestion.trim();
    if (!q || !mediaBase64 || !mediaMime || loadingFollowUp) return;

    setLoadingFollowUp(true);
    setFollowUpError(null);
    setChatNotice(null);
    const targetLang = langOverride ?? language;

    try {
      // Build compact pairs from moduleMessages
      const recentHistory: Array<{ question: string; answer: string; createdAt: string }> = [];
      for (let i = 0; i < moduleMessages.length - 1; i += 1) {
        if (moduleMessages[i].role === 'user' && moduleMessages[i + 1]?.role === 'assistant') {
          recentHistory.push({
            question: moduleMessages[i].content,
            answer: moduleMessages[i + 1].content,
            createdAt: moduleMessages[i + 1].createdAt,
          });
        }
      }

      const res = await fetchWithNetworkRetry('/api/vision/followup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          fileBase64: mediaBase64,
          mimeType: mediaMime,
          question: q,
          previousSummary: result?.plainSummary ?? '',
          history: recentHistory.slice(-4),
          language: targetLang,
          simpleMode,
        }),
      });
      const data = (await res.json()) as {
        answer?: string;
        detectedLanguage?: Language;
        messages?: ModuleChatMessage[];
        error?: string;
      };
      if (!res.ok || !data.answer) {
        setFollowUpError(data.error || t.assistant.friendlyFailure);
        return;
      }

      if (Array.isArray(data.messages)) {
        onModuleMessagesChange(data.messages);
      } else {
        const now = Date.now();
        onModuleMessagesChange([
          ...moduleMessages,
          {
            id: `vis_u_${now}`,
            moduleId: 'vision',
            role: 'user',
            content: q,
            language: targetLang,
            createdAt: new Date(now).toISOString(),
          },
          {
            id: `vis_a_${now + 1}`,
            moduleId: 'vision',
            role: 'assistant',
            content: data.answer,
            language: data.detectedLanguage ?? targetLang,
            createdAt: new Date(now + 1).toISOString(),
          },
        ]);
      }
      setFollowUpInput('');
    } catch {
      setFollowUpError(t.assistant.friendlyFailure);
    } finally {
      setLoadingFollowUp(false);
    }
  };

  const {
    isRecording,
    isTranscribing,
    recordingSeconds,
    micError,
    startRecording,
    stopRecording,
  } = useVoiceCapture(language, (transcript, detectedLang) => {
    setFollowUpInput(transcript);
    void submitFollowUp(transcript, detectedLang);
  });

  const visionSpeaking = isSpeaking && speakingId === 'vision-summary';

  return (
    <section
      id="vision"
      aria-labelledby="vision-heading"
      className="border-t border-slate-200 bg-slate-50 py-12 dark:border-slate-800 dark:bg-slate-950"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-3xl">
            <h2
              id="vision-heading"
              className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-white"
            >
              {mv.title}
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600 sm:text-base dark:text-slate-300">
              {mv.subtitle}
            </p>
          </div>

          <ModuleChatControls
            t={t}
            language={language}
            onChangeLanguage={onChangeLanguage}
            hasMessages={moduleMessages.length > 0 || result !== null}
            onNewChat={() => resetVisionChat(t.chatControls.newChatNotice, true)}
            onClearChat={() => resetVisionChat(t.chatControls.clearedNotice, false)}
            selectId="vision-module-lang"
          />
        </div>

        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left 5 cols: Camera + Upload */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runAnalyze();
            }}
            className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 lg:col-span-5"
          >
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,application/pdf"
                  onChange={(e) => void setLoadedFile(e.target.files?.[0])}
                  className="sr-only"
                  id="vision-file-input"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-3 py-3 text-xs font-semibold text-slate-900 transition-colors hover:border-orange-600 hover:bg-orange-50/40 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:hover:border-amber-400"
                >
                  <Upload className="h-4 w-4 text-orange-700 dark:text-amber-400" />
                  <span>{mv.uploadButton}</span>
                </button>

                <button
                  type="button"
                  onClick={() => (cameraOpen ? stopCameraStream() : void openCamera())}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-3 py-3 text-xs font-semibold text-slate-900 transition-colors hover:border-orange-600 hover:bg-orange-50/40 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:hover:border-amber-400"
                >
                  <Camera className="h-4 w-4 text-orange-700 dark:text-amber-400" />
                  <span>{cameraOpen ? mv.stopCamera : mv.cameraButton}</span>
                </button>
              </div>

              {cameraError && (
                <p
                  role="alert"
                  className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100"
                >
                  {cameraError}
                </p>
              )}

              {cameraOpen && (
                <div className="space-y-3 rounded-xl border border-slate-300 bg-slate-950 p-3 dark:border-slate-700">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="aspect-video w-full rounded-lg bg-black object-cover"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => void captureFromCamera()}
                      className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-orange-700 px-4 py-2 text-xs font-semibold text-white hover:bg-orange-800 dark:bg-amber-500 dark:text-slate-950"
                    >
                      <Camera className="h-4 w-4" />
                      <span>{mv.capturePhoto}</span>
                    </button>
                    <button
                      type="button"
                      onClick={stopCameraStream}
                      className="inline-flex items-center justify-center rounded-lg border border-slate-600 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )}

              {mediaBase64 && !cameraOpen && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
                  {previewUrl ? (
                    <img
                      src={previewUrl}
                      alt={mediaName || 'Uploaded notice preview'}
                      className="max-h-56 w-full rounded-lg bg-slate-100 object-contain dark:bg-slate-900"
                    />
                  ) : (
                    <p className="py-4 text-center font-mono text-xs text-slate-700 dark:text-slate-300">
                      {mediaName}
                    </p>
                  )}
                  <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="truncate font-mono">{mediaName}</span>
                    <button
                      type="button"
                      onClick={clearSelection}
                      className="font-semibold text-slate-700 hover:text-red-700 dark:text-slate-300 dark:hover:text-red-300"
                    >
                      {mv.retakeButton}
                    </button>
                  </div>
                </div>
              )}

              <div>
                <label
                  htmlFor="vision-question-input"
                  className="block text-sm font-medium text-slate-800 dark:text-slate-200"
                >
                  {mv.questionLabel}
                </label>
                <input
                  id="vision-question-input"
                  type="text"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder={mv.questionPlaceholder}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>

              <p className="flex items-start gap-2 text-xs text-slate-500 dark:text-slate-400">
                <ShieldCheck
                  className="mt-0.5 h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400"
                  aria-hidden="true"
                />
                <span>{t.documents.privacyNotice}</span>
              </p>

              {analyzeError && (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100"
                >
                  <span className="flex items-center gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
                    <span>{analyzeError}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void runAnalyze()}
                    className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white dark:bg-amber-500 dark:text-slate-950"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>{t.assistant.retryButton}</span>
                  </button>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={!mediaBase64 || loadingAnalyze || lowInternetMode}
              className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-orange-700 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-orange-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
            >
              {loadingAnalyze && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{loadingAnalyze ? mv.analyzing : mv.analyzeButton}</span>
            </button>
          </form>

          {/* Right 7 cols: OCR + Plain Explanation + Isolated Follow-Up Q&A */}
          <div className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 lg:col-span-7">
            {chatNotice && (
              <p
                role="status"
                className="mb-4 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300"
              >
                {chatNotice}
              </p>
            )}

            {!result ? (
              <div className="space-y-6">
                <div className="flex min-h-[220px] flex-col items-center justify-center text-center">
                  <Eye className="h-10 w-10 text-slate-400" aria-hidden="true" />
                  <p className="mt-3 max-w-md text-sm text-slate-600 dark:text-slate-400">
                    {mv.emptyState}
                  </p>
                </div>

                {moduleMessages.length > 0 && (
                  <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
                    <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                      {mv.followupTitle}
                    </h4>
                    <div className="mt-3 space-y-2.5">
                      {moduleMessages.map((msg) => (
                        <div
                          key={msg.id}
                          dir={getLanguageMeta(msg.language).rtl ? 'rtl' : 'ltr'}
                          className={`rounded-xl border p-3.5 text-sm ${
                            msg.role === 'user'
                              ? 'border-orange-200 bg-orange-50/70 dark:border-amber-500/30 dark:bg-amber-950/20'
                              : 'border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950'
                          }`}
                        >
                          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                            {msg.role === 'user' ? 'You' : 'See & Understand'}
                          </p>
                          <div className="mt-1 text-slate-800 dark:text-slate-200">
                            {msg.role === 'user' ? msg.content : <SafeText text={msg.content} />}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-6">
                {result.readability !== 'clear' && (
                  <div
                    role="alert"
                    className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
                  >
                    <p className="flex items-center gap-1.5 font-bold">
                      <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
                      <span>
                        {result.readability === 'unreadable'
                          ? mv.unreadableWarning
                          : 'Partially readable image'}
                      </span>
                    </p>
                    {result.readabilityMessage && (
                      <p className="mt-1">{result.readabilityMessage}</p>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
                  <div>
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {result.documentCategory} · {result.detectedTextLanguage} ·{' '}
                      {formatCachedTime(result.extractedAt)}
                    </p>
                    <h3 className="mt-1 font-display text-xl font-bold text-slate-900 dark:text-white">
                      {mv.summaryHeading}
                    </h3>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      if (visionSpeaking) {
                        stopSpeaking();
                      } else {
                        const text = `${result.plainSummary}. ${result.instructions.join('. ')}`;
                        void speak(text, language, 'vision-summary');
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                  >
                    {visionSpeaking ? (
                      <>
                        <VolumeX className="h-4 w-4 text-red-600" />
                        <span>{t.assistant.stopSpeaking}</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="h-4 w-4 text-orange-700 dark:text-amber-400" />
                        <span>{t.documents.readAloud}</span>
                      </>
                    )}
                  </button>
                </div>

                <p className="text-sm leading-relaxed text-slate-800 sm:text-base dark:text-slate-200">
                  {result.plainSummary}
                </p>

                {result.extractedText && (
                  <details className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
                    <summary className="cursor-pointer font-display text-xs font-bold text-slate-900 dark:text-white">
                      {mv.ocrHeading}
                    </summary>
                    <pre className="mt-3 whitespace-pre-wrap font-mono text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                      {result.extractedText}
                    </pre>
                  </details>
                )}

                {result.visibleDates.length > 0 && (
                  <div>
                    <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                      {mv.datesHeading}
                    </h4>
                    <dl className="mt-2 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-slate-50 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-950">
                      {result.visibleDates.map((item, idx) => (
                        <div
                          key={`${item.label}-${idx}`}
                          className="flex flex-col gap-1 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
                            {item.label}
                          </dt>
                          <dd className="font-mono text-xs font-semibold text-slate-900 dark:text-white">
                            {item.value}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                )}

                {result.instructions.length > 0 && (
                  <div>
                    <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                      {mv.instructionsHeading}
                    </h4>
                    <ul className="mt-2 space-y-2">
                      {result.instructions.map((step, idx) => (
                        <li
                          key={idx}
                          className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-200"
                        >
                          <CheckCircle2
                            className="mt-0.5 h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400"
                            aria-hidden="true"
                          />
                          <span>{step}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {result.requiredDocuments.length > 0 && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
                      <h4 className="font-display text-xs font-bold text-slate-900 dark:text-white">
                        {mv.docsHeading}
                      </h4>
                      <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-slate-700 dark:text-slate-300">
                        {result.requiredDocuments.map((doc, idx) => (
                          <li key={idx}>{doc}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {result.warnings.length > 0 && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900/60 dark:bg-amber-950/30">
                      <h4 className="flex items-center gap-1.5 font-display text-xs font-bold text-amber-900 dark:text-amber-300">
                        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{mv.warningsHeading}</span>
                      </h4>
                      <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-amber-900 dark:text-amber-200">
                        {result.warnings.map((w, idx) => (
                          <li key={idx}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                {/* Follow-Up Q&A on the uploaded image */}
                <div className="border-t border-slate-200 pt-5 dark:border-slate-800">
                  <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                    {mv.followupTitle}
                  </h4>

                  {moduleMessages.length > 0 && (
                    <div className="mt-3 space-y-3">
                      {moduleMessages.map((msg) => {
                        const fuId = `vision-msg-${msg.id}`;
                        const fuSpeaking = isSpeaking && speakingId === fuId;
                        const isUser = msg.role === 'user';
                        return (
                          <div
                            key={msg.id}
                            dir={getLanguageMeta(msg.language).rtl ? 'rtl' : 'ltr'}
                            className={`rounded-xl border p-3.5 ${
                              isUser
                                ? 'border-orange-200 bg-orange-50/70 dark:border-amber-500/30 dark:bg-amber-950/20'
                                : 'border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950'
                            }`}
                          >
                            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                              {isUser ? 'You' : 'See & Understand'}
                            </p>
                            <div className="mt-1 text-sm text-slate-800 dark:text-slate-200">
                              {isUser ? msg.content : <SafeText text={msg.content} />}
                            </div>
                            {!isUser && (
                              <button
                                type="button"
                                onClick={() =>
                                  fuSpeaking
                                    ? stopSpeaking()
                                    : void speak(msg.content, msg.language, fuId)
                                }
                                className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-orange-700 hover:underline dark:text-amber-400"
                              >
                                {fuSpeaking ? (
                                  <>
                                    <VolumeX className="h-3.5 w-3.5 text-red-600" />
                                    <span>{t.assistant.stopSpeaking}</span>
                                  </>
                                ) : (
                                  <>
                                    <Volume2 className="h-3.5 w-3.5" />
                                    <span>{t.assistant.listenButton}</span>
                                  </>
                                )}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {(followUpError || micError) && (
                    <p role="alert" className="mt-2 text-xs text-amber-800 dark:text-amber-300">
                      {followUpError || micError}
                    </p>
                  )}

                  {isRecording && (
                    <div className="mt-3 flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-900 dark:border-red-900/70 dark:bg-red-950/40 dark:text-red-200">
                      <span>
                        {t.assistant.micRecording} · {recordingSeconds}s
                      </span>
                      <button
                        type="button"
                        onClick={() => stopRecording('manual')}
                        className="rounded-md bg-red-700 px-2.5 py-1 font-semibold text-white"
                      >
                        {t.assistant.stopRecording}
                      </button>
                    </div>
                  )}

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void submitFollowUp(followUpInput);
                    }}
                    className="mt-3 flex items-center gap-2"
                  >
                    <button
                      type="button"
                      disabled={loadingFollowUp || isTranscribing || lowInternetMode}
                      onClick={() =>
                        isRecording ? stopRecording('manual') : void startRecording()
                      }
                      aria-label={
                        isRecording ? t.assistant.stopRecording : t.assistant.tapToSpeak
                      }
                      className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-colors ${
                        isRecording
                          ? 'bg-red-600 text-white'
                          : 'border border-slate-300 bg-slate-50 text-orange-700 hover:bg-orange-50 dark:border-slate-700 dark:bg-slate-950 dark:text-amber-400'
                      } disabled:opacity-50`}
                    >
                      {isTranscribing ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : isRecording ? (
                        <Square className="h-4 w-4 fill-current" />
                      ) : (
                        <Mic className="h-4 w-4" />
                      )}
                    </button>

                    <input
                      type="text"
                      value={followUpInput}
                      onChange={(e) => setFollowUpInput(e.target.value)}
                      placeholder={mv.followupPlaceholder}
                      disabled={loadingFollowUp || lowInternetMode}
                      className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />

                    <button
                      type="submit"
                      disabled={!followUpInput.trim() || loadingFollowUp || lowInternetMode}
                      className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
                    >
                      {loadingFollowUp ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                      <span>{mv.followupButton}</span>
                    </button>
                  </form>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
