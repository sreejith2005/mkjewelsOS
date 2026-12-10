import { useCallback, useEffect, useRef, useState } from "react";
import { toTranscriptionWav } from "@/features/tasks/voiceAudio";

/**
 * The browser recorder behind Tasks voice (`VoiceTaskCapture`) and Ask Kiara's
 * mic button. Moved unchanged out of `VoiceTaskCapture` (Ask Kiara Phase 7):
 * one microphone per tap, a live level meter, a hard time limit, the mis-tap
 * and dead-microphone refusals, and the 16 kHz WAV re-encode before upload.
 * Each caller supplies its own wording and its own upload call. Nothing is
 * stored: the clip lives in memory for one request.
 */

/** Matches the ceiling the Edge Functions enforce on the uploaded clip. */
export const VOICE_NOTE_MAX_SECONDS = 60;
/** Anything shorter is a mis-tap, and speech-to-text invents words for it. */
export const VOICE_NOTE_MIN_MILLISECONDS = 1_000;
/**
 * Below this RMS the input is a dead or muted microphone (digital silence), not
 * a quiet voice. Only that is refused here: with noise suppression a normal
 * voice can sit well under 0.02, and the server's own no-speech and word-rate
 * checks catch anything in between.
 */
const DEAD_MIC_LEVEL = 0.003;
const LEVEL_SAMPLE_MILLISECONDS = 100;

export type VoiceRecorderState = "idle" | "starting" | "recording" | "paused" | "processing";

export type VoiceRecorderMessages = Readonly<{
  /** No MediaRecorder or getUserMedia in this browser. */
  unsupported: string;
  /** Shorter than VOICE_NOTE_MIN_MILLISECONDS. */
  tooShort: string;
  /** The upload failed without a message of its own. */
  failed: string;
}>;

export const MIC_BLOCKED_MESSAGE = "Microphone access was blocked. Allow it in the browser and try again.";
export const NOTHING_RECORDED_MESSAGE = "Nothing was recorded. Try again.";
export const DEAD_MIC_MESSAGE = "The microphone sent no sound at all. It may be muted, or the browser may be using a different microphone - check the mic icon in the address bar, then try again.";

function preferredMimeType(): string {
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) ?? "";
}

/**
 * Created synchronously inside the tap, before the permission prompt: an
 * AudioContext created after that await can lose the user gesture and start
 * suspended, and a suspended analyser reads pure silence however loud the
 * speaker is.
 */
function createMeterContext(): AudioContext | null {
  const AudioContextClass = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextClass) return null;
  try {
    const context = new AudioContextClass();
    void context.resume().catch(() => undefined);
    return context;
  } catch {
    return null;
  }
}

/** "unknown" whenever the meter could not really listen, so it never blocks a clip it did not hear. */
type MeterVerdict = "heard" | "silent" | "unknown";
type LevelMeter = Readonly<{ close: () => void; verdict: () => MeterVerdict }>;

/**
 * Samples the microphone level while recording, so the speaker can see the mic
 * is hearing them, and so a dead or muted microphone is caught before upload.
 */
function startLevelMeter(context: AudioContext, stream: MediaStream, onLevel: (level: number) => void): LevelMeter | null {
  let analyser: AnalyserNode;
  try {
    analyser = context.createAnalyser();
    analyser.fftSize = 1_024;
    context.createMediaStreamSource(stream).connect(analyser);
  } catch {
    void context.close().catch(() => undefined);
    return null;
  }
  const samples = new Float32Array(analyser.fftSize);
  let peak = 0;
  let runningSamples = 0;
  const timer = window.setInterval(() => {
    if (context.state !== "running") {
      void context.resume().catch(() => undefined);
      return;
    }
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const sample of samples) sum += sample * sample;
    const rms = Math.sqrt(sum / samples.length);
    peak = Math.max(peak, rms);
    runningSamples += 1;
    // Square root so a quiet but real voice still visibly moves the bar.
    onLevel(Math.min(1, Math.sqrt(rms / 0.1)));
  }, LEVEL_SAMPLE_MILLISECONDS);
  return {
    close: () => {
      window.clearInterval(timer);
      void context.close().catch(() => undefined);
    },
    verdict: () => runningSamples < 3 ? "unknown" : peak < DEAD_MIC_LEVEL ? "silent" : "heard",
  };
}

/** The parts of the browser's Web Speech API used here (Chrome, Edge, Safari). */
type SpeechRecognitionResultLike = Readonly<{ isFinal: boolean; 0?: Readonly<{ transcript: string }> }>;
type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: { resultIndex: number; results: ArrayLike<SpeechRecognitionResultLike> }) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
};
type SpeechRecognitionClass = new () => SpeechRecognitionLike;

function speechRecognitionClass(): SpeechRecognitionClass | null {
  if (typeof window === "undefined") return null;
  // Not in TypeScript's DOM types: the constructor is read off window by name.
  const scope = window as Window & { SpeechRecognition?: SpeechRecognitionClass; webkitSpeechRecognition?: SpeechRecognitionClass };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

/** Errors that mean this browser will not turn speech into text, so the recording is sent instead. */
const SPEECH_UNAVAILABLE = new Set(["not-allowed", "service-not-allowed", "audio-capture", "network", "language-not-supported", "bad-grammar"]);
const SPEECH_FINISH_MILLISECONDS = 1_500;

type LiveSpeech = Readonly<{
  text: () => string;
  failed: () => boolean;
  pause: () => void;
  resume: () => void;
  /** Stops listening and waits (briefly) for the last words. */
  finish: () => Promise<void>;
  abort: () => void;
}>;

/**
 * Free speech-to-text in the browser, alongside the recording. Chrome stops
 * listening after a pause in speech, so it is restarted until the speaker
 * presses stop. Any failure marks it failed and the recording is used.
 */
function startLiveSpeech(Recognition: SpeechRecognitionClass, lang: string): LiveSpeech | null {
  let recognition: SpeechRecognitionLike;
  try {
    recognition = new Recognition();
  } catch {
    return null;
  }
  const finals: string[] = [];
  let wanted = true;
  let running = false;
  let failed = false;
  let ended: (() => void) | null = null;
  const begin = () => {
    try { recognition.start(); running = true; } catch { failed = true; }
  };
  recognition.lang = lang;
  recognition.continuous = true;
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;
  recognition.onresult = (event) => {
    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const result = event.results[index];
      const words = result?.isFinal ? result[0]?.transcript.trim() : "";
      if (words) finals.push(words);
    }
  };
  recognition.onerror = (event) => { if (event.error && SPEECH_UNAVAILABLE.has(event.error)) failed = true; };
  recognition.onend = () => {
    running = false;
    if (wanted && !failed) { begin(); return; }
    ended?.();
  };
  begin();
  if (failed) return null;
  return {
    text: () => finals.join(" ").replace(/\s+/g, " ").trim(),
    failed: () => failed,
    pause: () => { wanted = false; if (running) recognition.stop(); },
    resume: () => { wanted = true; if (!running && !failed) begin(); },
    finish: () => new Promise<void>((resolve) => {
      wanted = false;
      if (!running) { resolve(); return; }
      const timer = window.setTimeout(resolve, SPEECH_FINISH_MILLISECONDS);
      ended = () => { window.clearTimeout(timer); resolve(); };
      try { recognition.stop(); } catch { resolve(); }
    }),
    abort: () => { wanted = false; try { recognition.abort(); } catch { /* already stopped */ } },
  };
}

export type UseVoiceRecorderOptions<T> = Readonly<{
  /** The file name stem: "voice-note" gives voice-note.wav / .webm / .mp4. */
  filenameStem: string;
  messages: VoiceRecorderMessages;
  /** Sends the recording; a thrown Error's message is shown to the speaker. */
  upload: (recording: Blob, filename: string) => Promise<T>;
  /** Receives the result, only while the caller is still mounted. */
  onResult: (result: T) => void;
  /** Runs when a new recording is started, before anything else. */
  onStart?: () => void;
  /**
   * A microphone chosen by the speaker (an external USB or Bluetooth one). When
   * it is no longer connected the browser default is used instead.
   */
  deviceId?: string | null | undefined;
  /**
   * Free first (owner, 2026-12-10): where the browser can turn speech into
   * text itself (Chrome, Edge, Safari), the words are sent with `send` and
   * the recording is not uploaded, so no paid speech-to-text is used. Where
   * it cannot (Android app, Firefox) or it heard nothing, `upload` is used.
   */
  liveText?: Readonly<{ send: (text: string) => Promise<T>; lang?: string }> | undefined;
}>;

export type VoiceRecorder = Readonly<{
  state: VoiceRecorderState;
  secondsLeft: number;
  level: number;
  error: string | null;
  start: () => Promise<void>;
  stop: () => void;
  /** Pauses a recording; the time limit stops counting while paused. */
  pause: () => void;
  resume: () => void;
  /** Stops and throws the recording away: nothing is uploaded. */
  cancel: () => void;
}>;

export function useVoiceRecorder<T>(options: UseVoiceRecorderOptions<T>): VoiceRecorder {
  const [state, setState] = useState<VoiceRecorderState>("idle");
  const [secondsLeft, setSecondsLeft] = useState(VOICE_NOTE_MAX_SECONDS);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const stateRef = useRef<VoiceRecorderState>("idle");
  const recorderRef = useRef<MediaRecorder | null>(null);
  const meterRef = useRef<LevelMeter | null>(null);
  const liveRef = useRef<LiveSpeech | null>(null);
  const stopTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const discardRef = useRef(false);
  // Callers re-create their callbacks as their fields change; the latest ones
  // must receive a result that arrives after those changes.
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const moveTo = useCallback((next: VoiceRecorderState) => {
    stateRef.current = next;
    if (mountedRef.current) setState(next);
  }, []);

  const releaseRecorder = useCallback(() => {
    if (stopTimerRef.current !== null) window.clearInterval(stopTimerRef.current);
    stopTimerRef.current = null;
    meterRef.current?.close();
    meterRef.current = null;
    recorderRef.current?.stream.getTracks().forEach((track) => track.stop());
    recorderRef.current = null;
    liveRef.current?.abort();
    liveRef.current = null;
  }, []);

  // A recorder left running would keep the microphone open after the caller
  // closes, and a late result must not write into a closed screen.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      releaseRecorder();
    };
  }, [releaseRecorder]);

  const start = useCallback(async () => {
    // A second tap while the permission prompt is open would open a second
    // microphone stream that nothing ever stops.
    if (stateRef.current !== "idle") return;
    setError(null);
    optionsRef.current.onStart?.();
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setError(optionsRef.current.messages.unsupported);
      return;
    }
    moveTo("starting");
    discardRef.current = false;
    const meterContext = createMeterContext();
    let stream: MediaStream;
    const audio: MediaTrackConstraints = { autoGainControl: true, echoCancellation: true, noiseSuppression: true };
    const { deviceId } = optionsRef.current;
    try {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: deviceId ? { ...audio, deviceId: { exact: deviceId } } : audio });
      } catch (caught) {
        // A chosen microphone that was unplugged: fall back to the default one.
        if (!deviceId || (caught instanceof DOMException && caught.name === "NotAllowedError")) throw caught;
        stream = await navigator.mediaDevices.getUserMedia({ audio });
      }
    } catch {
      void meterContext?.close().catch(() => undefined);
      moveTo("idle");
      if (mountedRef.current) setError(MIC_BLOCKED_MESSAGE);
      return;
    }
    if (!mountedRef.current || discardRef.current) {
      stream.getTracks().forEach((track) => track.stop());
      void meterContext?.close().catch(() => undefined);
      discardRef.current = false;
      moveTo("idle");
      return;
    }
    let recorder: MediaRecorder;
    try {
      const mimeType = preferredMimeType();
      recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    } catch {
      stream.getTracks().forEach((track) => track.stop());
      void meterContext?.close().catch(() => undefined);
      moveTo("idle");
      setError(optionsRef.current.messages.unsupported);
      return;
    }
    const chunks: Blob[] = [];
    const startedAt = Date.now();
    recorder.addEventListener("dataavailable", (event) => { if (event.data.size > 0) chunks.push(event.data); });
    recorder.addEventListener("stop", () => {
      const verdict = meterRef.current?.verdict() ?? "unknown";
      // Kept out of releaseRecorder, which would throw the heard words away.
      const live = liveRef.current;
      liveRef.current = null;
      releaseRecorder();
      if (mountedRef.current) setLevel(0);
      const dropLive = () => live?.abort();
      if (!mountedRef.current) { dropLive(); return; }
      if (discardRef.current) {
        dropLive();
        discardRef.current = false;
        moveTo("idle");
        return;
      }
      const recording = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
      if (recording.size === 0) {
        dropLive();
        moveTo("idle");
        setError(NOTHING_RECORDED_MESSAGE);
        return;
      }
      if (Date.now() - startedAt < VOICE_NOTE_MIN_MILLISECONDS) {
        dropLive();
        moveTo("idle");
        setError(optionsRef.current.messages.tooShort);
        return;
      }
      if (verdict === "silent") {
        dropLive();
        moveTo("idle");
        setError(DEAD_MIC_MESSAGE);
        return;
      }
      moveTo("processing");
      const { filenameStem } = optionsRef.current;
      const uploadRecording = () => toTranscriptionWav(recording)
        .then((wav) => wav
          ? optionsRef.current.upload(wav, `${filenameStem}.wav`)
          : optionsRef.current.upload(recording, `${filenameStem}.${recording.type.includes("mp4") ? "mp4" : "webm"}`));
      // The browser's own words when it heard any (free); otherwise the recording.
      (live ? live.finish().then(() => live.failed() ? "" : live.text()) : Promise.resolve(""))
        .then((spoken) => {
          const send = optionsRef.current.liveText?.send;
          return spoken && send ? send(spoken) : uploadRecording();
        })
        .then((result) => {
          if (!mountedRef.current) return;
          optionsRef.current.onResult(result);
        })
        .catch((caught: unknown) => {
          if (mountedRef.current) setError(caught instanceof Error ? caught.message : optionsRef.current.messages.failed);
        })
        .finally(() => moveTo("idle"));
    });

    recorderRef.current = recorder;
    // A microphone unplugged mid-recording ends its track: finish with what was
    // heard so far rather than leaving the recorder waiting forever.
    // (Guarded: a test double or an old WebView may offer only getTracks.)
    const audioTracks = typeof stream.getAudioTracks === "function" ? stream.getAudioTracks() : [];
    audioTracks.forEach((track) => track.addEventListener("ended", () => {
      if (recorderRef.current === recorder && recorder.state !== "inactive") recorder.stop();
    }));
    meterRef.current = meterContext ? startLevelMeter(meterContext, stream, (next) => { if (mountedRef.current) setLevel(next); }) : null;
    recorder.start();
    const Recognition = optionsRef.current.liveText ? speechRecognitionClass() : null;
    liveRef.current = Recognition ? startLiveSpeech(Recognition, optionsRef.current.liveText?.lang ?? "en-IN") : null;
    moveTo("recording");
    setSecondsLeft(VOICE_NOTE_MAX_SECONDS);
    let remaining = VOICE_NOTE_MAX_SECONDS;
    stopTimerRef.current = window.setInterval(() => {
      if (recorderRef.current?.state === "paused") return;
      remaining -= 1;
      setSecondsLeft(Math.max(remaining, 0));
      if (remaining <= 0 && recorderRef.current?.state === "recording") recorderRef.current.stop();
    }, 1_000);
  }, [moveTo, releaseRecorder]);

  const stop = useCallback(() => {
    const state = recorderRef.current?.state;
    if (state === "recording" || state === "paused") recorderRef.current?.stop();
  }, []);

  const pause = useCallback(() => {
    const recorder = recorderRef.current;
    if (recorder?.state !== "recording" || typeof recorder.pause !== "function") return;
    recorder.pause();
    liveRef.current?.pause();
    moveTo("paused");
  }, [moveTo]);

  const resume = useCallback(() => {
    const recorder = recorderRef.current;
    if (recorder?.state !== "paused") return;
    recorder.resume();
    liveRef.current?.resume();
    moveTo("recording");
  }, [moveTo]);

  const cancel = useCallback(() => {
    const recorder = recorderRef.current;
    setError(null);
    if (recorder && recorder.state !== "inactive") {
      discardRef.current = true;
      recorder.stop();
      return;
    }
    // Still waiting on the permission prompt: the mounted check after it closes the stream.
    if (stateRef.current === "starting") {
      discardRef.current = true;
    }
  }, []);

  return { state, secondsLeft, level, error, start, stop, pause, resume, cancel };
}
