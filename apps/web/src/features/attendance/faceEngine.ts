/**
 * Turns a face into 128 numbers, on the person's own phone (face-api 1.7.15, MIT; files in public/assets/face-1.7.15).
 * Nothing is sent to an outside service. The script and its models (about 7 MB once, then kept by the browser) are loaded
 * only on the check-in screen and only when the face check is on, so they are no part of the app's own bundle. The comparison is made by the database.
 */
const BASE = "/assets/face-1.7.15";
type Box = Readonly<{ x: number; y: number; width: number; height: number }>;
type Found = Readonly<{ detection: Readonly<{ box: Box; score: number }>; descriptor: Float32Array }>;
type Net = Readonly<{ loadFromUri: (uri: string) => Promise<void> }>;
type Engine = Readonly<{
  tf: Readonly<{ setBackend: (name: string) => Promise<boolean>; ready: () => Promise<void> }>;
  nets: Readonly<{ tinyFaceDetector: Net; faceLandmark68Net: Net & Readonly<{ detectLandmarks: (input: HTMLCanvasElement) => Promise<unknown> }>; faceRecognitionNet: Net & Readonly<{ computeFaceDescriptor: (input: HTMLCanvasElement) => Promise<unknown> }> }>;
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

let engine: Promise<Engine> | null = null;
/** Resolves when the first picture can be read at once: the slow first run is done here, before the button turns on. */
export function loadFaceEngine(): Promise<Engine> {
  engine ??= (async () => {
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = `${BASE}/face-api.js`;
      script.onload = () => resolve();
      script.onerror = () => { script.remove(); reject(new Error("The face check could not be loaded. Check the internet and try again.")); };
      document.head.append(script);
    });
    // The script above defines this global; its shape is described here.
    const loaded = (window as unknown as { faceapi: Engine }).faceapi;
    if (!await loaded.tf.setBackend("webgl").catch(() => false)) await loaded.tf.setBackend("cpu");
    await loaded.tf.ready();
    await Promise.all([loaded.nets.tinyFaceDetector, loaded.nets.faceLandmark68Net, loaded.nets.faceRecognitionNet].map((net) => net.loadFromUri(BASE)));
    // The very first run prepares the phone's graphics and can take many seconds; every later one is quick.
    const blank = document.createElement("canvas");
    blank.width = blank.height = 224;
    blank.getContext("2d")?.fillRect(0, 0, 224, 224);
    await loaded.detectAllFaces(blank, new loaded.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.5 })).withFaceLandmarks().withFaceDescriptors();
    await loaded.nets.faceLandmark68Net.detectLandmarks(blank);
    await loaded.nets.faceRecognitionNet.computeFaceDescriptor(blank);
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

/** One frame of the camera: the face's numbers and a small picture of it. */
export async function readFace(video: HTMLVideoElement): Promise<FaceShot> {
  const loaded = await loadFaceEngine();
  const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
  const frame = document.createElement("canvas");
  frame.width = Math.round(video.videoWidth * scale); frame.height = Math.round(video.videoHeight * scale);
  frame.getContext("2d")?.drawImage(video, 0, 0, frame.width, frame.height);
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
