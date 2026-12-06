"use strict";

const { spawn } = require("node:child_process");
const { existsSync } = require("node:fs");
const { mkdtemp, readFile, unlink, rmdir, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { generateImage, imageOptions, imageReady } = require("./local-image.cjs");

const binary = path.join(process.env.LOCALAPPDATA || __dirname, "GeostratAI", "video", "ffmpeg.exe");
const sizes = new Map([["16:9", [640, 360]], ["9:16", [360, 640]]]);
const durations = new Set([4, 6, 8]);
const movements = new Set(["push", "pull", "pan"]);
const pngMagic = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function videoReady() {
  return existsSync(binary);
}

function videoOptions(body) {
  if (typeof body?.prompt !== "string" || typeof body?.aspect !== "string" || !sizes.has(body.aspect)
    || !durations.has(body.duration) || !movements.has(body.motion)) return null;
  const prompt = body.prompt.trim();
  if (!prompt || prompt.length > 1600) return null;
  let image;
  if (body.reference) {
    if (typeof body.reference !== "string" || body.reference.length > 5_700_000) return null;
    const imageData = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(body.reference);
    if (!imageData) return null;
    image = Buffer.from(imageData[1], "base64");
    if (image.length < 32 || !image.subarray(0, 8).equals(pngMagic)) return null;
    const width = image.readUInt32BE(16);
    const height = image.readUInt32BE(20);
    if (!width || !height || width > 1024 || height > 1024) return null;
  }
  return { prompt, aspect: body.aspect, duration: body.duration, motion: body.motion, image };
}

function encode(args, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { windowsHide: true, signal, stdio: ["ignore", "ignore", "pipe"] });
    let diagnostic = "";
    let failure;
    child.stderr.on("data", bytes => { diagnostic = (diagnostic + bytes.toString()).slice(-1800); });
    child.on("error", error => { failure = error; });
    child.once("close", code => {
      if (failure) reject(failure);
      else if (code !== 0) reject(new Error("FFmpeg exited with status " + code + ": " + diagnostic));
      else resolve();
    });
  });
}

async function generateVideo(options, signal) {
  signal.throwIfAborted();
  const image = options.image || await generateImage(imageOptions({
    prompt: options.prompt, aspect: "1:1", style: "cinematic framing, centered subject"
  }), signal);
  signal.throwIfAborted();
  const directory = await mkdtemp(path.join(tmpdir(), "geostrat-video-"));
  const source = path.join(directory, "scene.png");
  const output = path.join(directory, "clip.mp4");

  try {
    await writeFile(source, image, { signal });
    const [width, height] = sizes.get(options.aspect);
    const fps = 24;
    const frames = fps * options.duration;
    const progress = "on/" + (frames - 1);
    const easing = "(" + progress + ")*(" + progress + ")*(3-2*(" + progress + "))";
    const centerX = "iw/2-iw/zoom/2";
    const centerY = "ih/2-ih/zoom/2";
    const zoom = { push: "1.025+0.20*(" + easing + ")", pull: "1.225-0.20*(" + easing + ")", pan: "1.18" }[options.motion];
    const x = options.motion === "pan" ? "(iw-iw/zoom)*(0.08+0.84*(" + easing + "))" : centerX;
    const filter = [
      "scale=" + width * 2 + ":" + height * 2 + ":force_original_aspect_ratio=increase",
      "crop=" + width * 2 + ":" + height * 2,
      "setsar=1",
      "zoompan=z='" + zoom + "':x='" + x + "':y='" + centerY + "':d=" + frames + ":s=" + width + "x" + height + ":fps=" + fps
    ].join(",");
    await encode([
      "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-protocol_whitelist", "file",
      "-f", "image2", "-pattern_type", "none", "-i", source,
      "-filter_threads", "2", "-vf", filter, "-frames:v", String(frames), "-an",
      "-c:v", "libx264", "-threads", "3", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p",
      "-movflags", "+faststart", output
    ], signal);
    const clip = await readFile(output, { signal });
    if (clip.toString("ascii", 4, 8) !== "ftyp") throw new Error("The encoder did not create an MP4.");
    return clip;
  } finally {
    await Promise.allSettled([unlink(source), unlink(output)]);
    await rmdir(directory).catch(() => {});
  }
}

module.exports = { videoReady, videoOptions, generateVideo, imageReady };

