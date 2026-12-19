const ENCODER_URL = new URL("./vendor/h264-mp4-encoder.web.js", import.meta.url).href;
const CDN_ENCODER_URL = "https://cdn.jsdelivr.net/npm/h264-mp4-encoder@1.0.12/embuild/dist/h264-mp4-encoder.web.js";
const ENCODER_INTEGRITY = "sha384-6NZ5RcUgpHzi0/ouwZRpgRLOXAWfPdQlDj+KVSTn18Zds1Igbs/gVio8A8NG97x1";
const SIZES = {
  standard: { "16:9": [640, 360], "9:16": [360, 640] },
  hd: { "16:9": [1280, 720], "9:16": [720, 1280] }
};
const FPS = 24;
let encoderLibrary;

function loadEncoderScript(url) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = url;
    script.integrity = ENCODER_INTEGRITY;
    script.crossOrigin = "anonymous";
    script.onload = () => {
      if (typeof window.HME?.createH264MP4Encoder === "function") resolve(window.HME);
      else reject(new Error("This browser could not initialize the video encoder."));
    };
    script.onerror = () => {
      script.remove();
      reject(new Error("The video encoder could not load. Check your internet connection and try again."));
    };
    document.head.append(script);
  });
}

function loadEncoder() {
  encoderLibrary ??= loadEncoderScript(ENCODER_URL).catch(() => loadEncoderScript(CDN_ENCODER_URL)).catch(error => {
    encoderLibrary = undefined;
    throw error;
  });
  return encoderLibrary;
}

async function videoImage(blob) {
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(blob).catch(() => null);
    if (bitmap) return bitmap;
  }
  const url = URL.createObjectURL(blob);
  const image = new Image();
  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error("Use a PNG, JPEG, or WebP image for the video reference."));
      image.src = url;
    });
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function drawFrame(context, bitmap, width, height, step, motion) {
  const easing = step * step * (3 - 2 * step);
  const zoom = motion === "pan" ? 1.19 : 1.025 + 0.2 * (motion === "pull" ? 1 - easing : easing);
  const scale = Math.max(width / bitmap.width, height / bitmap.height) * zoom;
  const drawWidth = bitmap.width * scale;
  const drawHeight = bitmap.height * scale;
  const x = (width - drawWidth) * (motion === "pan" ? 0.1 + 0.8 * easing : 0.5);
  const y = (height - drawHeight) / 2;
  context.fillStyle = "#090f1a";
  context.fillRect(0, 0, width, height);
  context.drawImage(bitmap, x, y, drawWidth, drawHeight);
}

async function addSoundtrack(video, duration, signal) {
  const [module, response] = await Promise.all([
    import("./vendor/encode-mp4/remux.js"),
    fetch(new URL("./soundtracks/ambient-" + duration + ".m4a", import.meta.url), { signal })
  ]);
  if (!response.ok) throw new Error("The soundtrack could not load. Choose Silent to export without audio.");
  const score = new Uint8Array(await response.arrayBuffer());
  signal.throwIfAborted();
  return module.remux(video, score);
}

export async function renderMotionClip(image, { aspect, duration, motion, quality = "standard", soundtrack = "none" }, signal, onProgress) {
  if (!Object.hasOwn(SIZES, quality) || !Object.hasOwn(SIZES[quality], aspect) || ![4, 6, 8].includes(duration) || !["push", "pull", "pan"].includes(motion)) {
    throw new Error("Choose a supported duration, orientation, and camera motion.");
  }
  signal.throwIfAborted();
  const bitmap = await videoImage(image);
  let encoder;
  const filename = "geostrat-" + crypto.randomUUID() + ".mp4";
  try {
    signal.throwIfAborted();
    const [width, height] = SIZES[quality][aspect];
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
    if (!context) throw new Error("This browser could not prepare the video canvas.");
    const library = await loadEncoder();
    signal.throwIfAborted();
    encoder = await library.createH264MP4Encoder();
    encoder.outputFilename = filename;
    encoder.width = width;
    encoder.height = height;
    encoder.frameRate = FPS;
    encoder.initialize();
    const frames = duration * FPS;
    for (let frame = 0; frame < frames; frame++) {
      signal.throwIfAborted();
      drawFrame(context, bitmap, width, height, frame / (frames - 1), motion);
      const pixels = context.getImageData(0, 0, width, height).data;
      encoder.addFrameRgba(new Uint8Array(pixels.buffer));
      if (frame % 8 === 7) {
        onProgress(Math.floor((frame + 1) * 100 / frames));
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    }
    signal.throwIfAborted();
    encoder.finalize();
    const data = encoder.FS.readFile(filename);
    if (data.length < 16 || String.fromCharCode(...data.subarray(4, 8)) !== "ftyp") {
      throw new Error("The video encoder returned an invalid MP4.");
    }
    const output = soundtrack === "ambient" ? await addSoundtrack(data, duration, signal) : data;
    return new Blob([output], { type: "video/mp4" });
  } finally {
    bitmap.close?.();
    if (encoder) {
      try { encoder.FS.unlink(filename); } catch {}
      encoder.delete();
    }
  }
}
