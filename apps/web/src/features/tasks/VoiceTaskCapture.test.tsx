// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { interpretTaskVoiceNote, interpretTaskVoiceText } = vi.hoisted(() => ({ interpretTaskVoiceNote: vi.fn(), interpretTaskVoiceText: vi.fn() }));
vi.mock("./voiceApi", () => ({ interpretTaskVoiceNote, interpretTaskVoiceText }));

const { VoiceTaskCapture } = await import("./VoiceTaskCapture");

class FakeRecorder extends EventTarget {
  static instances: FakeRecorder[] = [];
  static isTypeSupported = () => true;
  state: "inactive" | "recording" = "inactive";
  mimeType = "audio/webm;codecs=opus";
  constructor(readonly stream: MediaStream) {
    super();
    FakeRecorder.instances.push(this);
  }
  start() { this.state = "recording"; }
  stop() {
    this.state = "inactive";
    const data = new Blob(["voice"], { type: this.mimeType });
    this.dispatchEvent(Object.assign(new Event("dataavailable"), { data }));
    this.dispatchEvent(new Event("stop"));
  }
}

/** Feeds the level meter a constant signal: 0 is a dead mic, 0.01 a quiet voice, 0.1 a clear one. */
function installAudioContext(amplitude: number, state: AudioContextState = "running") {
  class FakeAudioContext {
    state = state;
    resume() { return Promise.resolve(); }
    createAnalyser() {
      return { fftSize: 0, getFloatTimeDomainData: (samples: Float32Array) => samples.fill(amplitude) };
    }
    createMediaStreamSource() { return { connect: () => undefined }; }
    close() { return Promise.resolve(); }
  }
  vi.stubGlobal("AudioContext", FakeAudioContext);
}

const stopTrack = vi.fn();
const getUserMedia = vi.fn(() => Promise.resolve({ getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream));

beforeEach(() => {
  vi.useFakeTimers();
  FakeRecorder.instances = [];
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
  interpretTaskVoiceNote.mockResolvedValue({ transcript: "Ask Priya to count stock", draft: {}, gaps: [] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  getUserMedia.mockClear();
  stopTrack.mockClear();
  interpretTaskVoiceNote.mockReset();
  interpretTaskVoiceText.mockReset();
});

/** The browser's Web Speech API: hears `words` (or fails with `error`) and reports them when stopped. */
function installSpeech(words: string, error?: string) {
  class FakeRecognition {
    static instances: FakeRecognition[] = [];
    lang = ""; continuous = false; interimResults = true; maxAlternatives = 0;
    onresult: ((event: unknown) => void) | null = null;
    onerror: ((event: unknown) => void) | null = null;
    onend: (() => void) | null = null;
    constructor() { FakeRecognition.instances.push(this); }
    start() { if (error) queueMicrotask(() => { this.onerror?.({ error }); this.onend?.(); }); }
    stop() {
      queueMicrotask(() => {
        if (!error) this.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: words } }] });
        this.onend?.();
      });
    }
    abort() { this.onend?.(); }
  }
  vi.stubGlobal("webkitSpeechRecognition", FakeRecognition);
  return FakeRecognition;
}

async function record(milliseconds: number) {
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Record a task instruction" })); });
  await act(async () => { vi.advanceTimersByTime(milliseconds); });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Stop recording" })); });
}

describe("VoiceTaskCapture, free first", () => {
  it("sends the browser's own words and never uploads the recording", async () => {
    installAudioContext(0.1);
    const Recognition = installSpeech("Count the display stock by tomorrow 5 pm");
    interpretTaskVoiceText.mockResolvedValue({ transcript: "Count the display stock by tomorrow 5 pm", draft: {}, gaps: [], reader: "free", notice: null });
    const onInterpreted = vi.fn();
    render(<VoiceTaskCapture onInterpreted={onInterpreted} />);
    await record(2_000);
    await act(async () => { await vi.runAllTimersAsync(); });
    expect(Recognition.instances[0]?.lang).toBe("en-IN");
    expect(interpretTaskVoiceText).toHaveBeenCalledWith("Count the display stock by tomorrow 5 pm");
    expect(interpretTaskVoiceNote).not.toHaveBeenCalled();
    expect(onInterpreted).toHaveBeenCalledTimes(1);
  });

  it("uploads the recording when the browser cannot turn speech into text", async () => {
    installAudioContext(0.1);
    installSpeech("", "network");
    render(<VoiceTaskCapture onInterpreted={vi.fn()} />);
    await record(2_000);
    await act(async () => { await vi.runAllTimersAsync(); });
    expect(interpretTaskVoiceText).not.toHaveBeenCalled();
    expect(interpretTaskVoiceNote).toHaveBeenCalledTimes(1);
  });

  it("shows why a complex note was read without AI", async () => {
    installAudioContext(0.1);
    installSpeech("First weigh the chains then tag them");
    interpretTaskVoiceText.mockResolvedValue({ transcript: "First weigh the chains then tag them", draft: {}, gaps: [], reader: "free", notice: "Read without AI (the OpenAI account has no credit left). Check the task before assigning it." });
    render(<VoiceTaskCapture onInterpreted={vi.fn()} />);
    await record(2_000);
    await act(async () => { await vi.runAllTimersAsync(); });
    expect(screen.getByText(/Read without AI \(the OpenAI account has no credit left\)/)).toBeTruthy();
  });
});

describe("VoiceTaskCapture", () => {
  it("opens one microphone however many times the mic is tapped while it starts", async () => {
    render(<VoiceTaskCapture onInterpreted={vi.fn()} />);
    const mic = screen.getByRole("button", { name: "Record a task instruction" });
    await act(async () => {
      fireEvent.click(mic);
      fireEvent.click(mic);
    });
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(FakeRecorder.instances).toHaveLength(1);
  });

  it("sends a clip in which a voice was heard and hands back the interpretation", async () => {
    installAudioContext(0.1);
    const onInterpreted = vi.fn();
    render(<VoiceTaskCapture onInterpreted={onInterpreted} />);
    await record(2_000);
    expect(interpretTaskVoiceNote).toHaveBeenCalledTimes(1);
    expect(onInterpreted).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("voice-transcript").textContent).toContain("Ask Priya to count stock");
    expect(stopTrack).toHaveBeenCalled();
  });

  it("uploads the recording re-encoded as 16 kHz mono WAV", async () => {
    installAudioContext(0.1);
    class FakeOfflineAudioContext {
      decodeAudioData() {
        return Promise.resolve({ length: 16_000, numberOfChannels: 1, sampleRate: 16_000, getChannelData: () => new Float32Array(16_000).fill(0.3) });
      }
    }
    vi.stubGlobal("OfflineAudioContext", FakeOfflineAudioContext);
    // jsdom's Blob lacks arrayBuffer(); every browser with MediaRecorder has it.
    Object.defineProperty(Blob.prototype, "arrayBuffer", { configurable: true, value: () => Promise.resolve(new ArrayBuffer(8)) });
    render(<VoiceTaskCapture onInterpreted={vi.fn()} />);
    await record(2_000);
    const [sent, filename] = interpretTaskVoiceNote.mock.calls[0] as [Blob, string];
    expect(filename).toBe("voice-note.wav");
    expect(sent.type).toBe("audio/wav");
    expect(sent.size).toBe(44 + 16_000 * 2);
    Reflect.deleteProperty(Blob.prototype, "arrayBuffer");
  });

  it("sends a quiet voice that noise suppression has turned down", async () => {
    installAudioContext(0.01);
    render(<VoiceTaskCapture onInterpreted={vi.fn()} />);
    await record(3_000);
    expect(interpretTaskVoiceNote).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/no sound/)).toBeNull();
  });

  it("never refuses a clip the meter could not listen to because audio stayed suspended", async () => {
    installAudioContext(0, "suspended");
    render(<VoiceTaskCapture onInterpreted={vi.fn()} />);
    await record(3_000);
    expect(interpretTaskVoiceNote).toHaveBeenCalledTimes(1);
  });

  it("refuses a dead or muted microphone instead of letting speech-to-text invent words", async () => {
    installAudioContext(0);
    render(<VoiceTaskCapture onInterpreted={vi.fn()} />);
    await record(3_000);
    expect(interpretTaskVoiceNote).not.toHaveBeenCalled();
    expect(screen.getByText(/sent no sound at all/)).toBeTruthy();
  });

  it("refuses a mis-tap shorter than a second", async () => {
    installAudioContext(0.1);
    render(<VoiceTaskCapture onInterpreted={vi.fn()} />);
    await record(300);
    expect(interpretTaskVoiceNote).not.toHaveBeenCalled();
    expect(screen.getByText(/too short/)).toBeTruthy();
  });

  it("does not write into a composer that closed while the note was interpreted", async () => {
    installAudioContext(0.1);
    let resolve: (value: unknown) => void = () => undefined;
    interpretTaskVoiceNote.mockReturnValue(new Promise((next) => { resolve = next; }));
    const onInterpreted = vi.fn();
    const { unmount } = render(<VoiceTaskCapture onInterpreted={onInterpreted} />);
    await record(2_000);
    unmount();
    await act(async () => { resolve({ transcript: "late", draft: {}, gaps: [] }); });
    expect(onInterpreted).not.toHaveBeenCalled();
  });

  it("shows what to say, in order, before and while recording, and steps aside once interpreted", async () => {
    installAudioContext(0.1);
    render(<VoiceTaskCapture onInterpreted={vi.fn()} />);
    const guide = () => screen.queryByTestId("voice-speaking-guide");
    expect(guide()?.textContent).toContain("What to say");
    const labels = [...guide()!.querySelectorAll("li")].map((item) => item.textContent ?? "");
    expect(labels[0]).toMatch(/^1Task.*Required/);
    expect(labels[1]).toMatch(/^2Details.*Optional/);
    expect(labels[2]).toMatch(/^3Assign to.*Required/);
    expect(labels[3]).toMatch(/^4Deadline.*Required/);
    expect(guide()?.textContent).not.toContain("What needs to be done");
    expect(guide()?.textContent).not.toContain("Any extra instructions");
    expect(guide()?.textContent).toContain("Example:");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Record a task instruction" })); });
    expect(guide()?.textContent).toContain("Speak in this order");
    await act(async () => { vi.advanceTimersByTime(2_000); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Stop recording" })); });
    expect(screen.getByTestId("voice-transcript")).toBeTruthy();
    expect(guide()).toBeNull();
  });
});
