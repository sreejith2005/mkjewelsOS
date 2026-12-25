/**
 * Turns a face into 128 numbers, on the person's own phone (face-api 1.7.15, MIT; files in public/assets/face-1.7.15).
 * Nothing is sent to an outside service. The script and its models (about 8 MB once, then kept on the device) are loaded
 * only in Attendance and only when the face check is on, so they are no part of the app's own bundle. The comparison is
 * made by the database.
 *
 * It runs on WebAssembly, not on the phone's graphics (WebGL). WebGL prepared itself again on every opening of the app,
 * which took iPhones and older Androids up to a minute and sometimes never ended ("Getting ready…", owner 2026-12-25).
 * WebAssembly is ready at once and gives the same numbers. Plain JavaScript stands in where a phone has neither.
 */
const BASE = "/assets/face-1.7.15";
const KEPT = "jewelos-face-1.7.15";
type Box = Readonly<{ x: number; y: number; width: number; height: number }>;
type Found = Readonly<{ detection: Readonly<{ box: Box; score: number }>; descriptor: Float32Array }>;
type Net = Readonly<{ loadFromUri: (uri: string) => Promise<void> }>;
type Engine = Readonly<{
  env: Readonly<{ getEnv: () => object; setEnv: (environment: object) => void }>;
  tf: Readonly<{ setBackend: (name: string) => Promise<boolean>; ready: () => Promise<void>; setWasmPaths: (folder: string) => void }>;
  nets: Readonly<{ tinyFaceDetector: Net; faceLandmark68Net: Net; faceRecognitionNet: Net }>;
  TinyFaceDetectorOptions: new (options: Readonly<{ inputSize: number; scoreThreshold: number }>) => object;
  detectAllFaces: (input: HTMLCanvasElement, options: object) => Readonly<{ withFaceLandmarks: () => Readonly<{ withFaceDescriptors: () => Promise<readonly Found[]> }> }>;
}>;

/** Nothing on this screen may wait for ever: a phone can stop answering in the middle of a picture. */
export function within<T>(work: Promise<T>, seconds: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(message)), seconds * 1000);
    work.then(resolve, reject).finally(() => window.clearTimeout(timer));
  });
}

/** How much of the first download on this device has arrived, 0 to 1. */
let arrived = 0;
const watchers = new Set<(part: number) => void>();
export function watchFaceDownload(watch: (part: number) => void): () => void {
  watchers.add(watch); watch(arrived);
  return () => { watchers.delete(watch); };
}
/** The recognition model is nearly all of the download. */
const LARGEST = "face_recognition_model.bin";
async function read(response: Response): Promise<ArrayBuffer> {
  const total = Number(response.headers.get("content-length")) || 6_444_032;
  const reader = response.body?.getReader();
  if (!reader) return response.arrayBuffer();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); size += value.length;
    arrived = Math.min(1, size / total); watchers.forEach((watch) => watch(arrived));
  }
  const whole = new Uint8Array(size);
  let at = 0;
  for (const part of parts) { whole.set(part, at); at += part.length; }
  return whole.buffer;
}
/** A model file, kept on the device in a store of its own: phones empty the browser's ordinary cache often. */
export async function modelFile(url: string): Promise<Response> {
  const store = "caches" in window ? await caches.open(KEPT).catch(() => null) : null;
  const kept = await store?.match(url).catch(() => undefined);
  if (kept) return kept;
  let response: Response | null = null;
  for (let attempt = 0; attempt < 3 && !response?.ok; attempt += 1) {
    if (attempt) await new Promise((resolve) => window.setTimeout(resolve, 600 * attempt));
    response = await fetch(url).catch(() => null);
  }
  if (!response?.ok) throw new Error("The face check could not be loaded. Check the internet and try again.");
  const type = response.headers.get("content-type") ?? "application/octet-stream";
  const body = url.endsWith(LARGEST) ? await read(response) : await response.arrayBuffer();
  const answer = () => new Response(body, { headers: { "content-type": type } });
  await store?.put(url, answer()).catch(() => undefined);
  return answer();
}

let engine: Promise<Engine> | null = null;
/** Resolves when a picture can be read at once. Attendance Home calls it early, so the camera screen need not wait. */
export function loadFaceEngine(): Promise<Engine> {
  engine ??= (async () => {
    if (!("faceapi" in window)) await new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = `${BASE}/face-api.js`;
      script.onload = () => resolve();
      script.onerror = () => { script.remove(); reject(new Error("The face check could not be loaded. Check the internet and try again.")); };
      document.head.append(script);
    });
    // The script above defines this global; its shape is described here.
    const loaded = (window as unknown as { faceapi: Engine }).faceapi;
    // setEnv, not monkeyPatch: that one replaces how the library makes a canvas, and browsers refuse its way.
    loaded.env.setEnv({ ...loaded.env.getEnv(), fetch: modelFile });
    loaded.tf.setWasmPaths(`${BASE}/`);
    const chosen = await within(loaded.tf.setBackend("wasm"), 20, "slow").catch(() => false);
    if (!chosen) await loaded.tf.setBackend("cpu");
    await loaded.tf.ready();
    await Promise.all([loaded.nets.tinyFaceDetector, loaded.nets.faceLandmark68Net, loaded.nets.faceRecognitionNet].map((net) => net.loadFromUri(BASE)));
    return loaded;
  })().catch((cause: unknown) => { engine = null; throw cause; });
  return engine;
}

/** How different two pictures are; the database compares them again and decides. */
export const faceDistance = (a: readonly number[], b: readonly number[]): number => Math.sqrt(a.reduce((sum, value, index) => sum + (value - (b[index] ?? 0)) ** 2, 0));

export type FaceShot = Readonly<{ descriptor: readonly number[]; photo: string }>;
/** What to tell the person when the picture cannot be used, or null when it can. */
export function faceProblem(faces: readonly Pick<Found, "detection">[], width: number): string | null {
  if (!faces.length) return "No face found. Look straight at the camera, in good light.";
  const sizes = faces.map((face) => face.detection.box.width).sort((a, b) => b - a);
  if (sizes[1] && sizes[1] > (sizes[0] ?? 0) * 0.6) return "Only you should be in the picture.";
  if ((sizes[0] ?? 0) < width * 0.18) return "Come a little closer to the camera.";
  return null;
}

/** The picture is taken the moment the button is pressed; reading it may wait for the engine. */
export function takeFrame(video: HTMLVideoElement): HTMLCanvasElement {
  const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
  const frame = document.createElement("canvas");
  frame.width = Math.round(video.videoWidth * scale); frame.height = Math.round(video.videoHeight * scale);
  frame.getContext("2d")?.drawImage(video, 0, 0, frame.width, frame.height);
  return frame;
}

/** The face's numbers and a small picture of it. */
export async function readFace(frame: HTMLCanvasElement): Promise<FaceShot> {
  const loaded = await loadFaceEngine();
  // Smallest first: it is the quickest and the best with a face this close; a larger one finds a face further away.
  let faces: readonly Found[] = [];
  for (const inputSize of [224, 320, 160]) {
    faces = await loaded.detectAllFaces(frame, new loaded.TinyFaceDetectorOptions({ inputSize, scoreThreshold: 0.5 })).withFaceLandmarks().withFaceDescriptors();
    if (faces.length) break;
  }
  const problem = faceProblem(faces, frame.width);
  if (problem) throw new Error(problem);
  const face = [...faces].sort((a, b) => b.detection.box.width - a.detection.box.width)[0] as Found;
  const { box } = face.detection;
  const side = Math.min(frame.width, frame.height, Math.max(box.width, box.height) * 1.9);
  const clamp = (value: number, most: number) => Math.min(Math.max(value, 0), most);
  const picture = document.createElement("canvas");
  picture.width = picture.height = 320;
  picture.getContext("2d")?.drawImage(frame, clamp(box.x + box.width / 2 - side / 2, frame.width - side), clamp(box.y + box.height / 2 - side / 2, frame.height - side), side, side, 0, 0, 320, 320);
  return { descriptor: Array.from(face.descriptor, (value) => Math.round(value * 1e6) / 1e6), photo: picture.toDataURL("image/jpeg", 0.82).split(",")[1] ?? "" };
}
