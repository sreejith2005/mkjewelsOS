import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { Download, Loader2, Pause, Play, RotateCcw, RotateCw } from "@/components/icons";
import { EVIDENCE_PLAYBACK_MAX_MS, formatAudioOffset, speechBars, type AnalysisTranscriptSegment } from "@jewelos/core";
import { AnalysisActionError, DOWNLOAD_MAX_MS, downloadConversationAudio, fetchEvidenceAudio } from "@jewelos/data";
import { cn } from "@/lib/utils";

export type AudioPlayerHandle = { playFrom: (ms: number) => void };
const RATES = [1, 1.25, 1.5, 2] as const;
type Clip = { url: string; startMs: number };

/**
 * Plays a finished conversation without ever exposing a storage key or signed URL.
 * The server grants one audited, single-use window of up to a minute at a time;
 * the player asks for the next window when one ends. Every listen is audited.
 */
export const AudioPlayer = forwardRef<AudioPlayerHandle, {
  sessionId: string; durationMs: number; segments: readonly AnalysisTranscriptSegment[]; onPosition?: (ms: number) => void; canDownload?: boolean;
}>(function AudioPlayer({ sessionId, durationMs, segments, onPosition, canDownload = false }, ref) {
  const audio = useRef<HTMLAudioElement>(null);
  const [clip, setClip] = useState<Clip | null>(null);
  const pendingSeek = useRef<{ ms: number; play: boolean } | null>(null);
  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rate, setRate] = useState<(typeof RATES)[number]>(1);
  const [volume, setVolume] = useState(1);
  const [scrub, setScrub] = useState<number | null>(null);
  const [saving, setSaving] = useState<number | null>(null);
  const requestToken = useRef(0);

  useEffect(() => () => { if (clip) URL.revokeObjectURL(clip.url); }, [clip]);
  useEffect(() => { setClip(null); setPosition(0); setPlaying(false); setError(null); }, [sessionId]);

  const loadAt = useCallback(async (ms: number, play: boolean) => {
    const token = ++requestToken.current;
    const start = Math.max(0, Math.min(Math.floor(ms), Math.max(0, durationMs - 2000)));
    const end = Math.min(start + EVIDENCE_PLAYBACK_MAX_MS, Math.max(durationMs, start + 2000));
    setLoading(true); setError(null);
    try {
      const result = await fetchEvidenceAudio(sessionId, start, end);
      if (token !== requestToken.current) { URL.revokeObjectURL(result.url); return; }
      pendingSeek.current = { ms: Math.max(ms, result.clipStartMs), play };
      setClip({ url: result.url, startMs: result.clipStartMs });
    } catch (cause) {
      if (token !== requestToken.current) return;
      setPlaying(false);
      setError(cause instanceof AnalysisActionError ? cause.message : "This part could not be played. Try again in a moment.");
    } finally { if (token === requestToken.current) setLoading(false); }
  }, [durationMs, sessionId]);

  const inClip = (ms: number) => {
    const element = audio.current;
    return Boolean(clip && element && Number.isFinite(element.duration) && ms >= clip.startMs && ms < clip.startMs + element.duration * 1000 - 250);
  };
  const seek = useCallback((ms: number, play: boolean) => {
    const target = Math.max(0, Math.min(ms, durationMs));
    setPosition(target); onPosition?.(target);
    const element = audio.current;
    if (element && clip && inClip(target)) {
      element.currentTime = (target - clip.startMs) / 1000;
      if (play) void element.play().catch(() => setPlaying(false));
      return;
    }
    void loadAt(target, play);
    // inClip reads refs/state captured in this render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clip, durationMs, loadAt, onPosition]);

  useImperativeHandle(ref, () => ({ playFrom: (ms: number) => seek(ms, true) }), [seek]);

  const toggle = () => {
    const element = audio.current;
    if (playing && element) { element.pause(); return; }
    if (element && clip && inClip(position)) { void element.play().catch(() => setPlaying(false)); return; }
    void loadAt(position >= durationMs - 500 ? 0 : position, true);
  };
  const onLoaded = () => {
    const element = audio.current; const request = pendingSeek.current;
    if (!element || !clip) return;
    element.playbackRate = rate;
    if (request) { element.currentTime = Math.max(0, (request.ms - clip.startMs) / 1000); if (request.play) void element.play().catch(() => setPlaying(false)); pendingSeek.current = null; }
  };
  const onTime = () => {
    const element = audio.current; if (!element || !clip) return;
    const ms = clip.startMs + element.currentTime * 1000;
    setPosition(ms); onPosition?.(ms);
  };
  const onEnded = () => {
    const element = audio.current; if (!element || !clip) return;
    const end = clip.startMs + element.duration * 1000;
    if (end < durationMs - 500) void loadAt(end, true); else { setPlaying(false); setPosition(durationMs); }
  };
  useEffect(() => { if (audio.current) { audio.current.playbackRate = rate; audio.current.volume = volume; } }, [rate, volume, clip]);
  const download = async () => {
    setSaving(0); setError(null);
    try {
      const url = URL.createObjectURL(await downloadConversationAudio(sessionId, durationMs, setSaving));
      const link = document.createElement("a"); link.href = url; link.download = `conversation-${sessionId.slice(0, 8)}.wav`; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (cause) { setError(cause instanceof AnalysisActionError ? cause.message : "The audio could not be downloaded. Try again in ten minutes."); } finally { setSaving(null); }
  };

  const shown = scrub ?? position; const share = shown / Math.max(durationMs, 1);
  const bars = useMemo(() => speechBars(segments, durationMs), [segments, durationMs]);
  const round = "flex size-11 shrink-0 items-center justify-center rounded-full text-task-text-muted hover:bg-task-muted hover:text-task-text disabled:opacity-50";
  return <div aria-label="Conversation audio" className="space-y-2" role="region">
    <audio className="hidden" onEnded={onEnded} onLoadedMetadata={onLoaded} onPause={() => setPlaying(false)} onPlay={() => setPlaying(true)} onTimeUpdate={onTime} preload="auto" ref={audio} src={clip?.url} />
    {/* The bars are how much was said and by whom; the slider over them moves through the chat. */}
    <div className="relative rounded-lg has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-gold">
      <div aria-hidden className="flex h-14 items-center gap-0.5">{bars.map((bar, index) => <span className={cn("min-w-0 flex-1 rounded-full", bar.speaker === "customer" ? "bg-success" : bar.speaker === "employee" ? "bg-gold" : "bg-task-text-muted", (index + 0.5) / bars.length > share && "opacity-35")} key={index} style={{ height: `${Math.max(6, bar.level * 100)}%` }} />)}</div>
      <span aria-hidden className="absolute inset-y-0 w-0.5 rounded-full bg-task-text" style={{ left: `${Math.min(99.5, share * 100)}%` }} />
      <input aria-label="Position in conversation" aria-valuetext={`${formatAudioOffset(shown)} of ${formatAudioOffset(durationMs)}`} className="absolute inset-0 size-full cursor-pointer opacity-0" max={Math.max(durationMs, 1)} min={0}
        onChange={(event) => { const value = Number(event.target.value); if (scrub === null) seek(value, playing); else setScrub(value); }}
        onKeyUp={() => { if (scrub !== null) { seek(scrub, playing); setScrub(null); } }}
        onPointerDown={() => setScrub(position)} onPointerUp={(event) => { seek(Number((event.target as HTMLInputElement).value), playing); setScrub(null); }}
        step={1000} type="range" value={Math.min(shown, Math.max(durationMs, 1))} />
    </div>
    <div className="flex justify-between text-xs tabular-nums text-task-text-muted"><span>{formatAudioOffset(shown)}</span><span className="flex gap-3"><span><span aria-hidden className="mr-1 inline-block size-2 rounded-full bg-gold" />Salesperson</span><span><span aria-hidden className="mr-1 inline-block size-2 rounded-full bg-success" />Customer</span></span><span>{formatAudioOffset(durationMs)}</span></div>
    <div className="flex items-center justify-center gap-1">
      <button aria-label={`Playback speed ${rate} times. Change speed`} className="min-h-11 min-w-12 shrink-0 rounded-full text-sm font-bold tabular-nums text-task-text hover:bg-task-muted" onClick={() => setRate(RATES[(RATES.indexOf(rate) + 1) % RATES.length]!)} type="button">{rate}×</button>
      <button aria-label="Back 10 seconds" className={round} onClick={() => seek(position - 10_000, playing)} type="button"><RotateCcw aria-hidden className="size-5" /></button>
      <button aria-label={playing ? "Pause" : "Play"} className="flex size-12 shrink-0 items-center justify-center rounded-full bg-gold-sheen text-on-gold transition active:scale-95 disabled:opacity-50" disabled={loading && !playing} onClick={toggle} type="button">
        {loading && !playing ? <Loader2 aria-hidden className="size-5 animate-spin motion-reduce:animate-none" /> : playing ? <Pause aria-hidden className="size-5" weight="fill" /> : <Play aria-hidden className="ml-0.5 size-5" weight="fill" />}
      </button>
      <button aria-label="Forward 10 seconds" className={round} onClick={() => seek(position + 10_000, playing)} type="button"><RotateCw aria-hidden className="size-5" /></button>
      <input aria-label="Volume" className="w-16 accent-gold" max={1} min={0} onChange={(event) => setVolume(Number(event.target.value))} step={0.1} type="range" value={volume} />
      {canDownload ? <button aria-label={saving === null ? "Download audio" : `Preparing the audio, ${Math.round(saving * 100)}%`} className={round} disabled={saving !== null || durationMs > DOWNLOAD_MAX_MS} onClick={() => void download()} title={durationMs > DOWNLOAD_MAX_MS ? "Chats over 55 minutes cannot be downloaded" : "Download audio"} type="button">{saving === null ? <Download aria-hidden className="size-5" /> : <span className="text-xs font-bold tabular-nums">{Math.round(saving * 100)}%</span>}</button> : null}
    </div>
    {error ? <p className="text-sm text-danger" role="alert">{error}</p> : null}
  </div>;
});
