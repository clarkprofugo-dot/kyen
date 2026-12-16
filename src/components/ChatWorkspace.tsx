import React, { useCallback, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileText,
  Globe,
  Mic,
  MicOff,
  Paperclip,
  Send,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  AssistantSettings,
  ChatMessage,
  Conversation,
  LanguageMode,
  OrbState,
  PendingConfirmation,
} from '../types';
import { HolographicOrb } from './HolographicOrb';

interface ChatWorkspaceProps {
  conversation: Conversation | null;
  messages: ChatMessage[];
  settings: AssistantSettings;
  orbState: OrbState;
  setOrbState: (s: OrbState) => void;
  onMessagesUpdated: (msgs: ChatMessage[]) => void;
  onConversationUpdated: () => void;
  onDataMutated: () => void;
  onError: (msg: string) => void;
}

interface AttachedFileChip {
  id: string;
  name: string;
  mime_type: string;
  size: number;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives?: number;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error?: string; message?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
}

type MicPermissionState = 'unknown' | 'granted' | 'prompt' | 'denied' | 'unsupported';

// Tiny 44-byte silent WAV used to unlock HTMLAudioElement inside user tap gestures on Android Chrome
const SILENT_WAV_URI =
  'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';

const STARTER_PROMPTS = [
  'Check my active tasks and summarize what I should prioritize today.',
  'Mag-brainstorm tayo ng content ideas in Taglish for my YouTube channel.',
  'Compute (85000 * 1.06^3) and save a note with the result.',
  'What is today’s date and time, and what memories do you have stored for me?',
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read text file'));
    reader.readAsText(file);
  });
}

function readFileAsBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read binary file'));
    reader.readAsDataURL(file);
  });
}

function getSpeechLocale(lang: LanguageMode): string {
  if (lang === 'fil') return 'fil-PH';
  if (lang === 'taglish' || lang === 'auto') return 'en-PH';
  return 'en-US';
}

function getSupportedRecorderMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const type of candidates) {
    if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }
  return '';
}

export const ChatWorkspace: React.FC<ChatWorkspaceProps> = ({
  conversation,
  messages,
  settings,
  orbState,
  setOrbState,
  onMessagesUpdated,
  onConversationUpdated,
  onDataMutated,
  onError,
}) => {
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [webSearch, setWebSearch] = useState(settings.web_search_default);
  const [language, setLanguage] = useState<LanguageMode>(conversation?.language || settings.language_mode);
  const [attachments, setAttachments] = useState<AttachedFileChip[]>([]);
  const [uploadingFile, setUploadingFile] = useState(false);

  // Voice Assistant state
  const [listening, setListening] = useState(false);
  const [recordingFallback, setRecordingFallback] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [autoSendVoice, setAutoSendVoice] = useState(true);
  const [muted, setMuted] = useState(false);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [micPermission, setMicPermission] = useState<MicPermissionState>('unknown');
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);

  const [resolvedConfirmIds, setResolvedConfirmIds] = useState<Record<string, 'confirmed' | 'cancelled'>>({});
  const [confirmBusyId, setConfirmBusyId] = useState<string | null>(null);
  const [liveClock, setLiveClock] = useState(() => new Date());

  // Refs to prevent stale closures in SpeechRecognition / MediaRecorder callbacks
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<BlobPart[]>([]);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const finalTranscriptRef = useRef('');
  const latestTranscriptRef = useRef('');
  const baseInputRef = useRef('');
  const autoSendVoiceRef = useRef(autoSendVoice);
  const mutedRef = useRef(muted);
  const languageRef = useRef(language);
  const sendingRef = useRef(sending);
  const messagesRef = useRef(messages);

  autoSendVoiceRef.current = autoSendVoice;
  mutedRef.current = muted;
  languageRef.current = language;
  sendingRef.current = sending;
  messagesRef.current = messages;

  const speechRecCtor =
    typeof window !== 'undefined'
      ? (window as unknown as {
          SpeechRecognition?: new () => SpeechRecognitionInstance;
          webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
        }).SpeechRecognition ||
        (window as unknown as {
          webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
        }).webkitSpeechRecognition
      : undefined;

  const hasMediaRecorder =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined';

  const voiceSupported = Boolean(speechRecCtor || hasMediaRecorder);

  useEffect(() => {
    setWebSearch(settings.web_search_default);
  }, [settings.web_search_default]);

  useEffect(() => {
    if (conversation) {
      setLanguage(conversation.language);
    } else {
      setLanguage(settings.language_mode);
    }
  }, [conversation, settings.language_mode]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending]);

  useEffect(() => {
    const timer = setInterval(() => setLiveClock(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Inspect microphone permission state cleanly if supported
  useEffect(() => {
    if (!voiceSupported) {
      setMicPermission('unsupported');
      return;
    }
    let permStatus: PermissionStatus | null = null;
    let active = true;
    if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'microphone' as PermissionName })
        .then((status) => {
          if (!active) return;
          permStatus = status;
          setMicPermission(status.state as MicPermissionState);
          status.onchange = () => {
            if (active) setMicPermission(status.state as MicPermissionState);
          };
        })
        .catch(() => {
          // Safari / Firefox do not support permissions.query('microphone')
        });
    }
    return () => {
      active = false;
      if (permStatus) permStatus.onchange = null;
    };
  }, [voiceSupported]);

  const stopAllMicCapture = useCallback(() => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore already stopped recognition
    }
    recognitionRef.current = null;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore
      }
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    setListening(false);
    setRecordingFallback(false);
  }, []);

  const stopSpeaking = useCallback(() => {
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.currentTime = 0;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    utteranceRef.current = null;
    setSpeakingMsgId(null);
    setOrbState('idle');
  }, [setOrbState]);

  useEffect(() => {
    return () => {
      stopSpeaking();
      stopAllMicCapture();
    };
  }, [stopSpeaking, stopAllMicCapture]);

  // Synchronously unlock audio playback inside a user tap gesture (critical for Android Chrome)
  const unlockAudioPlayback = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (!audioElRef.current) {
      audioElRef.current = new Audio();
    }
    const el = audioElRef.current;
    if (el.paused) {
      el.src = SILENT_WAV_URI;
      el.volume = 0.01;
      el.play().catch(() => {});
    }
  }, []);

  const speakMessage = useCallback(
    async (msgId: string, text: string, forceUnmute = false) => {
      if (mutedRef.current && !forceUnmute) return;
      if (speakingMsgId === msgId) {
        stopSpeaking();
        return;
      }

      unlockAudioPlayback();
      stopSpeaking();
      setSpeakingMsgId(msgId);
      setOrbState('speaking');

      const fallbackBrowserSpeak = () => {
        if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
          setSpeakingMsgId(null);
          setOrbState('idle');
          setVoiceNotice('Voice output is unavailable on this device.');
          return;
        }
        try {
          window.speechSynthesis.cancel();
          const clean = text
            .replace(/```[\s\S]*?```/g, ' Code snippet omitted. ')
            .replace(/[*_`#>-]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          if (!clean) {
            setSpeakingMsgId(null);
            setOrbState('idle');
            return;
          }
          const utterance = new SpeechSynthesisUtterance(clean);
          utterance.lang = getSpeechLocale(languageRef.current);
          utterance.rate = 0.98;
          utteranceRef.current = utterance;

          // Safety guard if browser speechSynthesis drops onend event
          const maxDurationMs = Math.min(Math.max(clean.length * 85, 6000), 60000);
          const safetyTimer = setTimeout(() => {
            if (utteranceRef.current === utterance) {
              setSpeakingMsgId(null);
              setOrbState('idle');
            }
          }, maxDurationMs);

          utterance.onend = () => {
            clearTimeout(safetyTimer);
            utteranceRef.current = null;
            setSpeakingMsgId(null);
            setOrbState('idle');
          };
          utterance.onerror = () => {
            clearTimeout(safetyTimer);
            utteranceRef.current = null;
            setSpeakingMsgId(null);
            setOrbState('idle');
          };
          window.speechSynthesis.speak(utterance);
        } catch {
          setSpeakingMsgId(null);
          setOrbState('idle');
        }
      };

      if (settings.tts_engine === 'browser') {
        fallbackBrowserSpeak();
        return;
      }

      try {
        const { base64Wav, mimeType } = await api.synthesizeSpeech({
          text,
          voice: settings.tts_voice,
          language: languageRef.current,
        });

        if (mutedRef.current && !forceUnmute) {
          setSpeakingMsgId(null);
          setOrbState('idle');
          return;
        }

        if (!audioElRef.current) {
          audioElRef.current = new Audio();
        }
        const audio = audioElRef.current;
        audio.volume = 1;
        audio.src = `data:${mimeType};base64,${base64Wav}`;
        audio.onended = () => {
          setSpeakingMsgId(null);
          setOrbState('idle');
        };
        audio.onerror = () => {
          fallbackBrowserSpeak();
        };
        await audio.play();
      } catch {
        // Fall back to browser speech synthesis if cloud TTS fails or autoplay blocked
        fallbackBrowserSpeak();
      }
    },
    [settings.tts_engine, settings.tts_voice, speakingMsgId, stopSpeaking, setOrbState, unlockAudioPlayback]
  );

  const handleSend = useCallback(
    async (overrideText?: string, triggeredByVoice = false) => {
      const text = (overrideText ?? input).trim();
      if (!text || sendingRef.current || !conversation) return;

      unlockAudioPlayback();
      setSending(true);
      setOrbState('thinking');
      setVoiceNotice(null);
      if (!overrideText) setInput('');

      const currentMessages = messagesRef.current;
      const optimisticUser: ChatMessage = {
        id: `temp-${Date.now()}`,
        conversation_id: conversation.id,
        role: 'user',
        content: text,
        attachments: attachments.map((a) => ({ ...a })),
        created_at: new Date().toISOString(),
      };
      onMessagesUpdated([...currentMessages, optimisticUser]);

      const attachedIds = attachments.map((a) => a.id);
      setAttachments([]);

      try {
        const { userMessage, assistantMessage } = await api.sendChat({
          conversationId: conversation.id,
          message: text,
          enableWebSearch: webSearch,
          language: languageRef.current,
          attachmentIds: attachedIds,
        });

        const nextMessages = [...currentMessages, userMessage, assistantMessage];
        onMessagesUpdated(nextMessages);
        onConversationUpdated();
        onDataMutated();
        setOrbState('idle');

        const shouldSpeak =
          !mutedRef.current && (settings.auto_speak || triggeredByVoice) && assistantMessage.content;
        if (shouldSpeak) {
          speakMessage(assistantMessage.id, assistantMessage.content);
        }
      } catch (err) {
        onMessagesUpdated(currentMessages);
        if (!overrideText) setInput(text);
        setOrbState('error');
        onError(err instanceof Error ? err.message : 'Failed to reach Anthony systems.');
      } finally {
        setSending(false);
      }
    },
    [
      attachments,
      conversation,
      input,
      onConversationUpdated,
      onDataMutated,
      onError,
      onMessagesUpdated,
      setOrbState,
      settings.auto_speak,
      speakMessage,
      unlockAudioPlayback,
      webSearch,
    ]
  );

  const startMediaRecorderVoice = useCallback(
    async (existingStream?: MediaStream) => {
      if (!hasMediaRecorder) {
        setOrbState('error');
        setVoiceNotice('Audio recording is not supported in this browser. You can type your message below.');
        return;
      }

      try {
        const stream =
          existingStream || (await navigator.mediaDevices.getUserMedia({ audio: true }));
        mediaStreamRef.current = stream;
        setMicPermission('granted');

        const mimeType = getSupportedRecorderMimeType();
        const recorder = mimeType
          ? new MediaRecorder(stream, { mimeType })
          : new MediaRecorder(stream);

        audioChunksRef.current = [];
        recorder.ondataavailable = (e) => {
          if (e.data.size > 0) audioChunksRef.current.push(e.data);
        };

        recorder.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          mediaStreamRef.current = null;
          setListening(false);
          setRecordingFallback(false);

          const finalMime = recorder.mimeType || mimeType || 'audio/webm';
          const blob = new Blob(audioChunksRef.current, { type: finalMime });
          if (blob.size < 250) {
            setOrbState('idle');
            return;
          }

          setTranscribing(true);
          setOrbState('thinking');
          setVoiceNotice('Transcribing speech...');
          try {
            const base64Audio = await readFileAsBase64(blob);
            const { transcript } = await api.transcribeAudio({
              base64Audio,
              mimeType: finalMime.split(';')[0],
              languageHint: languageRef.current,
            });
            setVoiceNotice(null);
            const cleaned = transcript.trim();
            if (!cleaned) {
              setOrbState('idle');
              setVoiceNotice('No speech detected. Please try speaking again.');
              return;
            }
            if (autoSendVoiceRef.current) {
              await handleSend(cleaned, true);
            } else {
              setInput((prev) => (prev ? `${prev.trim()} ${cleaned}` : cleaned));
              setOrbState('idle');
            }
          } catch (err) {
            setOrbState('error');
            const msg = err instanceof Error ? err.message : 'Voice transcription failed.';
            setVoiceNotice(msg);
            onError(msg);
          } finally {
            setTranscribing(false);
          }
        };

        mediaRecorderRef.current = recorder;
        recorder.start();
        setListening(true);
        setRecordingFallback(true);
        setOrbState('listening');
        setVoiceNotice('Recording voice... Tap mic or orb when done speaking.');
      } catch (err) {
        const errName = err instanceof DOMException ? err.name : '';
        if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
          setMicPermission('denied');
          setOrbState('error');
          setVoiceNotice(
            'Microphone permission denied. Allow Microphone access in browser site settings, or type your message below.'
          );
        } else if (errName === 'NotFoundError') {
          setOrbState('error');
          setVoiceNotice('No microphone hardware found. Text chat remains available.');
        } else {
          setOrbState('error');
          setVoiceNotice(err instanceof Error ? err.message : 'Could not start microphone recording.');
        }
      }
    },
    [handleSend, hasMediaRecorder, onError, setOrbState]
  );

  const toggleMicrophone = async () => {
    unlockAudioPlayback();

    // Stop active recording or recognition if already listening
    if (listening) {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          stopAllMicCapture();
        }
      } else if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      } else {
        stopAllMicCapture();
      }
      return;
    }

    if (speakingMsgId) {
      stopSpeaking();
    }

    if (!voiceSupported) {
      setOrbState('error');
      setVoiceNotice('Voice input is not supported in this browser. Please use text chat below.');
      return;
    }

    if (micPermission === 'denied') {
      setOrbState('error');
      setVoiceNotice(
        'Microphone permission is blocked. Enable Microphone in Chrome Site Settings and try again, or use text chat.'
      );
      return;
    }

    setVoiceNotice(null);

    // Ensure microphone permission is granted first (reliable on Android Chrome)
    let grantedStream: MediaStream | undefined;
    if (navigator.mediaDevices?.getUserMedia) {
      try {
        grantedStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        setMicPermission('granted');
      } catch (err) {
        const errName = err instanceof DOMException ? err.name : '';
        if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
          setMicPermission('denied');
          setOrbState('error');
          setVoiceNotice(
            'Microphone access was denied. Allow Microphone permission in your browser to use voice, or continue with text chat.'
          );
          return;
        }
        if (errName === 'NotFoundError') {
          setOrbState('error');
          setVoiceNotice('No microphone detected on this device. Text chat is ready.');
          return;
        }
        if (errName === 'NotReadableError' || errName === 'AbortError') {
          setOrbState('error');
          setVoiceNotice('Microphone is busy in another app or tab. Close the other app or use text chat.');
          return;
        }
        if (errName === 'SecurityError') {
          setMicPermission('denied');
          setOrbState('error');
          setVoiceNotice('Microphone capture requires HTTPS and iframe mic permission. Text chat remains active.');
          return;
        }
      }
    }

    if (speechRecCtor) {
      // Release getUserMedia stream before starting SpeechRecognition so Android Chrome mic is not locked
      if (grantedStream) {
        grantedStream.getTracks().forEach((t) => t.stop());
      }

      try {
        const rec = new speechRecCtor();
        rec.lang = getSpeechLocale(languageRef.current);
        rec.interimResults = true;
        rec.continuous = false;
        rec.maxAlternatives = 1;

        baseInputRef.current = autoSendVoiceRef.current ? '' : input.trim();
        finalTranscriptRef.current = '';
        latestTranscriptRef.current = '';
        let fallingBackToRecorder = false;

        rec.onresult = (event) => {
          let finalPart = '';
          let interimPart = '';
          for (let i = 0; i < event.results.length; i++) {
            const res = event.results[i];
            const piece = res[0]?.transcript || '';
            if (res.isFinal) {
              finalPart += piece;
            } else {
              interimPart += piece;
            }
          }
          const combined = (finalPart + ' ' + interimPart).replace(/\s+/g, ' ').trim();
          finalTranscriptRef.current = finalPart.trim();
          latestTranscriptRef.current = combined;
          if (!autoSendVoiceRef.current) {
            const prefix = baseInputRef.current ? `${baseInputRef.current} ` : '';
            setInput(prefix + combined);
          } else {
            setInput(combined);
          }
        };

        rec.onerror = (ev) => {
          const code = ev.error || '';
          if (code === 'aborted' || code === 'no-speech') {
            setListening(false);
            setOrbState('idle');
            if (code === 'no-speech') {
              setVoiceNotice('No speech heard. Tap the mic or orb and try again.');
            }
            return;
          }
          if (code === 'not-allowed') {
            setMicPermission('denied');
            setListening(false);
            setOrbState('error');
            setVoiceNotice(
              'Microphone permission denied. Allow Microphone access in site settings or use text chat.'
            );
            return;
          }
          // Network, language-not-supported, audio-capture, or service-not-allowed -> fall back cleanly to MediaRecorder + Gemini transcription
          if (
            hasMediaRecorder &&
            ['network', 'service-not-allowed', 'language-not-supported', 'audio-capture'].includes(code)
          ) {
            fallingBackToRecorder = true;
            recognitionRef.current = null;
            setListening(false);
            startMediaRecorderVoice();
            return;
          }
          setListening(false);
          setOrbState('error');
          setVoiceNotice(`Voice recognition error (${code || 'unknown'}). Text chat remains active.`);
        };

        rec.onend = () => {
          recognitionRef.current = null;
          setListening(false);
          if (fallingBackToRecorder) return;

          const spoken = (finalTranscriptRef.current || latestTranscriptRef.current).trim();
          if (spoken && autoSendVoiceRef.current) {
            setInput('');
            handleSend(spoken, true);
          } else {
            setOrbState('idle');
          }
        };

        recognitionRef.current = rec;
        rec.start();
        setListening(true);
        setRecordingFallback(false);
        setOrbState('listening');
        return;
      } catch {
        // Fall through to MediaRecorder fallback
      }
    }

    await startMediaRecorderVoice(grantedStream);
  };

  const toggleMute = () => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    mutedRef.current = nextMuted;
    if (nextMuted) {
      stopSpeaking();
    } else {
      unlockAudioPlayback();
    }
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (file.size > 15 * 1024 * 1024) {
      onError('File exceeds the 15 MB limit.');
      return;
    }

    const isText =
      file.type.startsWith('text/') ||
      /\.(txt|md|csv|json|ts|tsx|js|py|log|xml|yaml|yml)$/i.test(file.name);
    const isSupportedBinary =
      file.type.startsWith('image/') || file.type === 'application/pdf';

    if (!isText && !isSupportedBinary) {
      onError('Supported file types: TXT, MD, CSV, JSON, PDF, PNG, JPG, and WEBP.');
      return;
    }

    setUploadingFile(true);
    try {
      const textContent = isText ? await readFileAsText(file) : null;
      const base64Data = isText ? null : await readFileAsBase64(file);

      const { document } = await api.uploadDocument({
        name: file.name,
        mimeType: file.type || (isText ? 'text/plain' : 'application/octet-stream'),
        size: file.size,
        textContent,
        base64Data,
        autoAnalyze: false,
      });

      setAttachments((prev) => [
        ...prev,
        { id: document.id, name: document.name, mime_type: document.mime_type, size: document.size },
      ]);
      onDataMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to attach file.');
    } finally {
      setUploadingFile(false);
    }
  };

  const handlePendingConfirmation = async (pending: PendingConfirmation, approve: boolean) => {
    if (!approve) {
      setResolvedConfirmIds((prev) => ({ ...prev, [pending.id]: 'cancelled' }));
      return;
    }
    setConfirmBusyId(pending.id);
    try {
      const targetId = String(pending.payload.id || '');
      await api.confirmAction({
        action: pending.action,
        id: targetId,
        confirmed: true,
      });
      setResolvedConfirmIds((prev) => ({ ...prev, [pending.id]: 'confirmed' }));
      onDataMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setConfirmBusyId(null);
    }
  };

  const formattedClock = (() => {
    try {
      return new Intl.DateTimeFormat('en-US', {
        timeZone: settings.timezone || 'Asia/Manila',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }).format(liveClock);
    } catch {
      return liveClock.toLocaleTimeString();
    }
  })();

  const formattedDate = (() => {
    try {
      return new Intl.DateTimeFormat('en-US', {
        timeZone: settings.timezone || 'Asia/Manila',
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      }).format(liveClock);
    } catch {
      return liveClock.toDateString();
    }
  })();

  const handleLanguageChange = async (nextLang: LanguageMode) => {
    setLanguage(nextLang);
    if (conversation) {
      try {
        await api.updateConversation(conversation.id, { language: nextLang });
        onConversationUpdated();
      } catch {
        // Non-blocking preference sync
      }
    }
  };

  const orbStatusLabel =
    listening
      ? recordingFallback
        ? 'Recording (tap to send)'
        : 'Listening...'
      : transcribing
        ? 'Transcribing...'
        : orbState === 'thinking'
          ? 'Processing...'
          : orbState === 'speaking'
            ? 'Speaking...'
            : orbState === 'error'
              ? 'Attention'
              : 'Ready';

  return (
    <div className="flex h-full flex-col">
      {/* Compact HUD Command Strip */}
      <div className="border-b border-slate-800/80 bg-[#070D19]/90 px-4 py-3 sm:px-6">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3.5 min-w-0">
            <HolographicOrb
              state={orbState}
              size="sm"
              onClick={toggleMicrophone}
              label={undefined}
            />
            <div className="min-w-0">
              <h2 className="truncate text-base sm:text-lg font-semibold text-slate-100">
                {conversation?.title || 'Command Center'}
              </h2>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                <span className="font-mono-data text-cyan-300/90">{formattedClock}</span>
                <span aria-hidden="true">·</span>
                <span>{formattedDate}</span>
                <span aria-hidden="true">·</span>
                <span
                  className={
                    orbState === 'error'
                      ? 'text-amber-300 font-medium'
                      : orbState === 'idle'
                        ? 'text-slate-400'
                        : 'text-cyan-300 font-medium'
                  }
                >
                  {orbStatusLabel}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Language Mode Selector */}
            <div
              className="flex items-center rounded-xl border border-slate-800 bg-[#0A111F] p-1"
              role="group"
              aria-label="Response language"
            >
              {(
                [
                  { id: 'auto', label: 'Auto' },
                  { id: 'en', label: 'EN' },
                  { id: 'fil', label: 'FIL' },
                  { id: 'taglish', label: 'Taglish' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleLanguageChange(opt.id)}
                  className={`min-h-[34px] px-2.5 py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                    language === opt.id
                      ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/30'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Voice Mute Toggle */}
            <button
              type="button"
              onClick={toggleMute}
              aria-pressed={muted}
              aria-label={muted ? 'Unmute voice responses' : 'Mute voice responses'}
              className={`min-h-[40px] flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                muted
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                  : 'border-slate-800 bg-[#0A111F] text-slate-300 hover:text-cyan-200'
              }`}
            >
              {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              <span>{muted ? 'Muted' : 'Voice On'}</span>
            </button>

            {/* Voice Auto-Send Toggle */}
            {voiceSupported && (
              <button
                type="button"
                onClick={() => setAutoSendVoice((v) => !v)}
                aria-pressed={autoSendVoice}
                className={`min-h-[40px] hidden sm:flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  autoSendVoice
                    ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
                    : 'border-slate-800 bg-[#0A111F] text-slate-400 hover:text-slate-200'
                }`}
              >
                <Mic className="h-3.5 w-3.5" />
                <span>{autoSendVoice ? 'Auto-Send Voice' : 'Dictate Mode'}</span>
              </button>
            )}

            {/* Web Search Grounding Toggle */}
            <button
              type="button"
              onClick={() => setWebSearch((v) => !v)}
              aria-pressed={webSearch}
              className={`min-h-[40px] flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                webSearch
                  ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
                  : 'border-slate-800 bg-[#0A111F] text-slate-400 hover:text-slate-200'
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
              <span>Web Search</span>
            </button>
          </div>
        </div>
      </div>

      {/* Voice Notice / Permission Banner */}
      {voiceNotice && (
        <div className="flex items-center justify-between gap-3 border-b border-amber-500/30 bg-amber-950/40 px-4 py-2 text-xs text-amber-200 sm:px-6">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span>{voiceNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setVoiceNotice(null)}
            aria-label="Dismiss voice notice"
            className="shrink-0 text-amber-300 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Message Stream */}
      <div className="flex-1 overflow-y-auto px-4 py-5 sm:px-6">
        <div className="mx-auto max-w-4xl space-y-5">
          {messages.length <= 1 && (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-800/80 bg-[#0A111F]/70 p-6 text-center">
              <HolographicOrb
                state={orbState}
                size="lg"
                onClick={toggleMicrophone}
                label={
                  !voiceSupported
                    ? 'Text chat ready'
                    : listening
                      ? recordingFallback
                        ? 'Tap to finish & send'
                        : 'Listening... tap to stop'
                      : 'Tap core to speak'
                }
              />
              <p className="mt-4 max-w-xl text-sm text-slate-300 leading-relaxed">
                Ask in English, Filipino, or Taglish. Anthony can manage tasks and notes, store long-term memories, run calculations, analyze uploaded documents, and optionally search the web.
              </p>
              <div className="mt-5 grid w-full grid-cols-1 gap-2 sm:grid-cols-2">
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => handleSend(prompt)}
                    className="min-h-[44px] rounded-xl border border-slate-800 bg-[#070D19] px-4 py-2.5 text-left text-xs font-medium text-slate-300 hover:border-cyan-500/40 hover:text-cyan-200 transition-colors"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((msg) => {
            const isUser = msg.role === 'user';
            return (
              <div
                key={msg.id}
                className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[90%] sm:max-w-[82%] rounded-2xl px-4 py-3.5 border ${
                    isUser
                      ? 'bg-[#0F2442] border-blue-500/30 text-slate-100'
                      : 'bg-[#0A111F] border-slate-800/90 text-slate-200'
                  }`}
                >
                  <div className="mb-1.5 flex items-center justify-between gap-4 text-xs text-slate-400">
                    <span className="font-medium text-cyan-300/90">
                      {isUser ? 'You' : settings.assistant_name || 'Anthony'}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono-data">
                        {new Date(msg.created_at).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      {!isUser && (
                        <button
                          type="button"
                          onClick={() => speakMessage(msg.id, msg.content, true)}
                          aria-label={speakingMsgId === msg.id ? 'Stop speaking' : 'Read response aloud'}
                          className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-cyan-300 transition-colors"
                        >
                          {speakingMsgId === msg.id ? (
                            <Square className="h-3.5 w-3.5 fill-cyan-300 text-cyan-300" />
                          ) : (
                            <Volume2 className="h-3.5 w-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  {msg.attachments && msg.attachments.length > 0 && (
                    <div className="mb-2.5 flex flex-wrap gap-2">
                      {msg.attachments.map((att) => (
                        <div
                          key={att.id}
                          className="flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#070D19] px-2.5 py-1 text-xs text-slate-300"
                        >
                          <FileText className="h-3.5 w-3.5 text-cyan-400" />
                          <span className="max-w-[180px] truncate">{att.name}</span>
                          <span className="font-mono-data text-slate-400">{formatBytes(att.size)}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="prose prose-invert prose-sm max-w-none prose-p:leading-relaxed prose-a:text-cyan-300 prose-code:text-cyan-200 prose-pre:bg-[#050911] prose-pre:border prose-pre:border-slate-800">
                    <ReactMarkdown
                      remarkPlugins={[remarkGfm]}
                      components={{
                        a: ({ href, children }) => (
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-cyan-300 underline decoration-cyan-500/40 hover:text-cyan-200"
                          >
                            {children}
                          </a>
                        ),
                      }}
                    >
                      {msg.content}
                    </ReactMarkdown>
                  </div>

                  {/* Tool Events & Action Confirmations */}
                  {msg.tool_events && msg.tool_events.length > 0 && (
                    <div className="mt-3 space-y-2 border-t border-slate-800/80 pt-2.5">
                      {msg.tool_events.map((ev, idx) => {
                        const pending = ev.pendingAction;
                        const resolution = pending ? resolvedConfirmIds[pending.id] : undefined;
                        return (
                          <div key={`${ev.name}-${idx}`} className="text-xs text-slate-300">
                            <div className="flex items-center gap-2">
                              <CheckCircle2
                                className={`h-3.5 w-3.5 shrink-0 ${
                                  ev.status === 'failed'
                                    ? 'text-red-400'
                                    : ev.status === 'requires_confirmation'
                                      ? 'text-amber-400'
                                      : 'text-cyan-400'
                                }`}
                              />
                              <span>{ev.summary}</span>
                            </div>

                            {pending && !resolution && (
                              <div className="mt-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3">
                                <p className="font-medium text-amber-200">{pending.title}</p>
                                <p className="mt-1 text-slate-300">{pending.description}</p>
                                <div className="mt-2.5 flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={confirmBusyId === pending.id}
                                    onClick={() => handlePendingConfirmation(pending, true)}
                                    className="min-h-[36px] rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 transition-colors disabled:opacity-50"
                                  >
                                    {confirmBusyId === pending.id ? 'Executing...' : 'Confirm Action'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={confirmBusyId === pending.id}
                                    onClick={() => handlePendingConfirmation(pending, false)}
                                    className="min-h-[36px] rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 transition-colors"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            )}

                            {pending && resolution && (
                              <p className="mt-1 text-xs text-slate-400">
                                {resolution === 'confirmed'
                                  ? 'Action confirmed and completed.'
                                  : 'Action cancelled.'}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Grounded Web Search Citations */}
                  {msg.sources && msg.sources.length > 0 && (
                    <div className="mt-3 border-t border-slate-800/80 pt-2.5">
                      <p className="mb-1.5 text-xs font-medium text-slate-400">Verified Sources</p>
                      <div className="flex flex-wrap gap-2">
                        {msg.sources.map((src) => (
                          <a
                            key={src.url}
                            href={src.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-[#070D19] px-2.5 py-1 text-xs text-cyan-300 hover:border-cyan-500/40 hover:text-cyan-200 transition-colors"
                          >
                            <ExternalLink className="h-3 w-3 shrink-0" />
                            <span className="max-w-[200px] truncate">{src.title || src.url}</span>
                          </a>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {sending && (
            <div className="flex justify-start">
              <div className="rounded-2xl border border-slate-800 bg-[#0A111F] px-4 py-3 text-sm text-cyan-300">
                Anthony is processing your request...
              </div>
            </div>
          )}
          <div ref={bottomRef} />
        </div>
      </div>

      {/* Composer Dock */}
      <div className="border-t border-slate-800/80 bg-[#070D19]/95 px-4 py-3 sm:px-6">
        <div className="mx-auto max-w-4xl">
          {attachments.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              {attachments.map((file) => (
                <div
                  key={file.id}
                  className="flex items-center gap-2 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1 text-xs text-cyan-200"
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span className="max-w-[160px] truncate">{file.name}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${file.name}`}
                    onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== file.id))}
                    className="text-cyan-300 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-end gap-2 rounded-2xl border border-slate-800 bg-[#0A111F] p-2 focus-within:border-cyan-500/50 transition-colors">
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.md,.csv,.json,.pdf,.png,.jpg,.jpeg,.webp,.log"
              onChange={handleFilePick}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadingFile || sending}
              aria-label="Attach document or image"
              className="min-h-[44px] min-w-[44px] shrink-0 flex items-center justify-center rounded-xl text-slate-300 hover:bg-slate-800/80 hover:text-cyan-300 transition-colors disabled:opacity-50"
            >
              <Paperclip className="h-5 w-5" />
            </button>

            <button
              type="button"
              onClick={toggleMicrophone}
              disabled={sending || transcribing}
              aria-label={listening ? 'Stop voice input' : 'Start voice input'}
              title={
                !voiceSupported
                  ? 'Voice unsupported in this browser — use text chat'
                  : micPermission === 'denied'
                    ? 'Microphone permission denied'
                    : listening
                      ? 'Stop voice input'
                      : 'Speak to Anthony'
              }
              className={`min-h-[44px] min-w-[44px] shrink-0 flex items-center justify-center rounded-xl transition-colors disabled:opacity-50 ${
                listening
                  ? 'bg-cyan-500 text-slate-950'
                  : micPermission === 'denied' || !voiceSupported
                    ? 'text-slate-500 hover:bg-slate-800/80 hover:text-amber-300'
                    : 'text-slate-300 hover:bg-slate-800/80 hover:text-cyan-300'
              }`}
            >
              {listening ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
            </button>

            <textarea
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder={
                uploadingFile
                  ? 'Uploading file...'
                  : transcribing
                    ? 'Transcribing voice...'
                    : listening
                      ? recordingFallback
                        ? 'Recording... tap microphone to send'
                        : 'Listening... speak in English, Filipino, or Taglish'
                      : 'Message Anthony (English, Filipino, or Taglish)...'
              }
              className="max-h-36 min-h-[44px] flex-1 resize-none bg-transparent px-2 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
            />

            <button
              type="button"
              onClick={() => handleSend()}
              disabled={!input.trim() || sending}
              aria-label="Send message"
              className="min-h-[44px] min-w-[44px] shrink-0 flex items-center justify-center rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-4 text-sm font-semibold text-slate-950 hover:from-cyan-400 hover:to-blue-500 transition-all disabled:opacity-40"
            >
              <Send className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
