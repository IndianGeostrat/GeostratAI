"use strict";

const { spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { createReadStream, existsSync } = require("node:fs");
const { createServer } = require("node:http");
const { availableParallelism } = require("node:os");
const path = require("node:path");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { createCloudHandler, STATUS_PATH, CHAT_PATH, GEMINI_PATH, TTS_PATH } = require("./cloud-ai.cjs");
const { phonePairing, deviceAccessToken, wifiAddress, WIFI_PORT } = require("./local-access.cjs");
const { imageReady, imageOptions, generateImage } = require("./local-image.cjs");
const { videoReady, videoOptions, generateVideo } = require("./local-video.cjs");

const host = "127.0.0.1";
const webPort = 8787;
const modelPort = 8788;
const origin = "http://" + host + ":" + webPort;
const cloud = createCloudHandler({ siteOrigin: origin, local: true });
const webHost = host + ":" + webPort;
const modelOrigin = "http://" + host + ":" + modelPort;
const modelKey = randomBytes(32).toString("hex");
const runtime = path.join(process.env.LOCALAPPDATA || __dirname, "GeostratAI");
const binary = path.join(runtime, "bin", "llama-server.exe");
const model = path.join(runtime, "qwen3-1.7b-q8_0.gguf");
let runner;
let modelFailure = "";
let activeTextJob = false;
let activeMediaJob = false;
let restartTimer;
let shuttingDown = false;
let failedStarts = 0;
let wifiStartup;
const generationLimits = new Map([["chat", 768], ["code", 1800], ["web", 2600], ["research", 1200], ["refine", 450], ["presentation", 2400]]);


function restartModel(reason) {
  if (shuttingDown || restartTimer) return;
  modelFailure = reason;
  restartTimer = setTimeout(() => {
    restartTimer = null;
    launchModel();
  }, Math.min(30000, 2500 * 2 ** Math.min(failedStarts, 4)));
  restartTimer.unref();
}

function launchModel() {
  if (runner || shuttingDown) return;
  if (!existsSync(binary) || !existsSync(model)) {
    modelFailure = "The local model or its runtime is missing from the GeostratAI app folder.";
    console.error(modelFailure);
    return;
  }
  modelFailure = "";
  const startedAt = Date.now();
  const launched = spawn(binary, [
    "--model", model, "--alias", "geostrat-local", "--host", host, "--port", String(modelPort),
    "--ctx-size", "8192", "--parallel", "1", "--threads", String(Math.min(availableParallelism(), 6)),
    "--n-gpu-layers", "0", "--jinja", "--no-webui"
  ], {
    cwd: path.dirname(binary), env: { ...process.env, LLAMA_API_KEY: modelKey },
    windowsHide: true, stdio: ["ignore", "inherit", "inherit"]
  });
  runner = launched;
  launched.once("error", error => console.error("Local model process error:", error.message));
  launched.once("close", () => {
    if (runner !== launched) return;
    runner = null;
    failedStarts = Date.now() - startedAt > 30000 ? 0 : failedStarts + 1;
    restartModel("The model stopped and is restarting.");
  });
}

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(body));
}

async function readPayload(request, limit = 128 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { return null; }
}

function readMessages(messages) {
  if (!Array.isArray(messages) || messages.length < 2 || messages.length > 10) return null;
  if (messages.at(-1)?.role !== "user" || !messages.every((item, index) =>
    item?.role === (index === 0 ? "system" : index % 2 === 1 ? "user" : "assistant")
      && typeof item.content === "string" && item.content.trim() && item.content.length <= 12000)) return null;
  return messages.map(({ role, content }) => ({ role, content }));
}

function isLocalJson(request) {
  return request.headers.origin === origin
    && (request.headers["content-type"] || "").split(";")[0].trim() === "application/json";
}

async function wifiGatewayStatus(address, token) {
  const status = await fetch(address + "/api/device/gateway", {
    headers: { Authorization: "Bearer " + token }, signal: AbortSignal.timeout(900)
  }).catch(() => null);
  if (!status) return "stopped";
  await status.body?.cancel().catch(() => {});
  return status.status === 204 && status.headers.get("x-geostrat-pairing") === "1" ? "available" : "old";
}

function launchWifiGateway() {
  const script = path.join(__dirname, "local-access.cjs");
  const args = [script, "--lan"];
  const options = { cwd: __dirname, detached: true, windowsHide: true, stdio: "ignore" };
  const launch = executable => new Promise((resolve, reject) => {
    const child = spawn(executable, args, options);
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
  return process.platform === "win32" ? launch("node.exe").catch(() => launch(process.execPath)) : launch(process.execPath);
}

async function ensureWifiGateway(address, token) {
  const status = await wifiGatewayStatus(address, token);
  if (status === "available") return true;
  if (status === "old") return false;
  if (!wifiStartup) {
    wifiStartup = (async () => {
      await launchWifiGateway();
      for (let attempt = 0; attempt < 12; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 300));
        if (await wifiGatewayStatus(address, token) === "available") return true;
      }
      return false;
    })().finally(() => { wifiStartup = undefined; });
  }
  return wifiStartup;
}

async function wifiPairLink(request, response) {
  if (!isLocalJson(request)) return json(response, 403, { error: "Create a phone link from the local Geostrat AI workspace." });
  request.resume();
  const ip = wifiAddress();
  if (!ip) return json(response, 503, { error: "Connect this computer to a Wi-Fi network to pair your phone." });
  const address = "http://" + ip + ":" + Number(process.env.GEOSTRAT_DEVICE_PORT || WIFI_PORT);
  const token = deviceAccessToken();
  if (!await ensureWifiGateway(address, token)) return json(response, 503, { error: "Wi-Fi sharing could not start. Close any older Wi-Fi sharing window and try again." });
  return json(response, 200, phonePairing(address, token));
}

async function picture(request, response) {
  if (!isLocalJson(request)) return json(response, 403, { error: "Open Geostrat AI at its local workspace address." });
  const options = imageOptions(await readPayload(request));
  if (!options) return json(response, 400, { error: "Enter a shorter image description and select an available aspect ratio." });
  if (!imageReady()) return json(response, 503, { error: "The local image model has not finished installing." });
  if (activeMediaJob) return json(response, 429, { error: "An image or video is rendering. Wait for it to finish or stop it before starting another." });

  activeMediaJob = true;
  const controller = new AbortController();
  response.once("close", () => controller.abort());
  const timeout = AbortSignal.timeout(300000);
  try {
    const image = await generateImage(options, AbortSignal.any([controller.signal, timeout]));
    response.writeHead(200, { "Content-Type": "image/png", "Content-Length": image.length, "Cache-Control": "no-store" });
    response.end(image);
  } catch (error) {
    if (controller.signal.aborted || response.destroyed) return;
    console.error("Local image generation failed:", error.message);
    const message = timeout.aborted
      ? "Image generation took too long. Try a different aspect ratio or use Gemini in Engine settings."
      : "The local image model could not create this picture. Try again with a shorter English description.";
    json(response, 502, { error: message });
  } finally {
    activeMediaJob = false;
  }
}


async function video(request, response) {
  if (!isLocalJson(request)) return json(response, 403, { error: "Open Geostrat AI at its local workspace address." });
  const options = videoOptions(await readPayload(request, 6_000_000));
  if (!options) return json(response, 400, { error: "Use a shorter prompt and a supported video size, duration, and image." });
  if (!videoReady()) return json(response, 503, { error: "The local MP4 encoder is unavailable." });
  if (!options.image && !imageReady()) return json(response, 503, { error: "The image model is unavailable. Attach an image to create a clip." });
  if (activeMediaJob) return json(response, 429, { error: "An image or video is rendering. Wait for it to finish or stop it before starting another." });

  activeMediaJob = true;
  const controller = new AbortController();
  response.once("close", () => controller.abort());
  const timeout = AbortSignal.timeout(360000);
  try {
    const clip = await generateVideo(options, AbortSignal.any([controller.signal, timeout]));
    if (response.destroyed) return;
    response.writeHead(200, { "Content-Type": "video/mp4", "Content-Length": clip.length, "Cache-Control": "no-store" });
    response.end(clip);
  } catch (error) {
    if (controller.signal.aborted || response.destroyed) return;
    console.error("Local video generation failed:", error.message);
    json(response, 502, { error: timeout.aborted
      ? "Video rendering timed out. Try an uploaded image or a shorter clip."
      : "Could not render this clip. Try a shorter prompt or a different image." });
  } finally {
    activeMediaJob = false;
  }
}

function deckSchema(slideCount) {
  const text = { type: "string" };
  return {
    type: "object", additionalProperties: false,
    properties: {
      title: text, subtitle: text,
      slides: {
        type: "array", minItems: slideCount - 1, maxItems: slideCount - 1,
        items: {
          type: "object", additionalProperties: false,
          properties: {
            title: text,
            points: { type: "array", minItems: 2, maxItems: 4, items: text }
          },
          required: ["title", "points"]
        }
      }
    },
    required: ["title", "subtitle", "slides"]
  };
}

async function answer(request, response) {
  if (!isLocalJson(request)) {
    return json(response, 403, { error: "Open Geostrat AI from its local workspace address." });
  }
  if (modelFailure) return json(response, 503, { error: modelFailure, retryable: Boolean(restartTimer) });
  const payload = await readPayload(request);
  const messages = readMessages(payload?.messages);
  const mode = payload?.mode || "chat";
  const limit = generationLimits.get(mode);
  const slideCount = payload?.slideCount;
  if (mode === "presentation" && (!Number.isInteger(slideCount) || slideCount < 3 || slideCount > 12)) {
    return json(response, 400, { error: "Choose between 3 and 12 total slides." });
  }
  if (!messages || !limit) return json(response, 400, { error: "The message is too large or invalid. Try a shorter prompt." });
  if (activeTextJob) return json(response, 429, { error: "The local model is finishing another text request. Wait for it to finish or stop it." });
  activeTextJob = true;
  const controller = new AbortController();
  response.once("close", () => controller.abort());
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(235000)]);
  try {
    const upstream = await fetch(modelOrigin + "/v1/chat/completions", {
      method: "POST", headers: { "Content-Type": "application/json", "Authorization": "Bearer " + modelKey },
      body: JSON.stringify({
        model: "geostrat-local", messages, stream: true, max_tokens: limit,
        temperature: ["web", "code", "presentation"].includes(mode) ? 0.25 : 0.65,
        ...(mode === "presentation" ? { response_format: { type: "json_object", schema: deckSchema(slideCount) } } : {}),
        chat_template_kwargs: { enable_thinking: false }
      }), signal
    });
    if (!upstream.ok) {
      await upstream.body?.cancel();
      if (upstream.status === 503) return json(response, 503, { error: "The local model is still loading.", retryable: true });
      if (upstream.status === 400) return json(response, 400, { error: "The conversation is too long for the local model. Try a shorter question or start a new conversation." });
      return json(response, 502, { error: "The local model could not complete the request." });
    }
    response.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store" });
    await pipeline(Readable.fromWeb(upstream.body), response);
  } catch {
    if (controller.signal.aborted || response.destroyed) return;
    if (!response.headersSent) json(response, 503, { error: "Local AI is starting or timed out. Try again in a moment.", retryable: !runner || Boolean(restartTimer) });
  } finally {
    activeTextJob = false;
  }
}

async function respond(request, response) {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-Frame-Options", "DENY");
  if (request.headers.host !== webHost) return json(response, 403, { error: "Use the local workspace address." });
  if (request.method === "GET" && ["/", "/index.html"].includes(request.url)) {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    return pipeline(createReadStream(path.join(__dirname, "index.html")), response);
  }
  if (request.method === "GET" && request.url === "/api/status") {
    if (modelFailure) return json(response, 503, { ready: false, imageReady: imageReady(), videoReady: videoReady(), error: modelFailure });
    const check = await fetch(modelOrigin + "/health", { signal: AbortSignal.timeout(1500) }).catch(() => null);
    const ready = check?.ok === true;
    await check?.body?.cancel();
    return json(response, ready ? 200 : 503, { ready, imageReady: imageReady(), videoReady: videoReady() });
  }
  if (request.method === "POST" && request.url === "/api/chat") return answer(request, response);
  if (request.method === "POST" && request.url === "/api/wifi/pair-link") return wifiPairLink(request, response);
  if ([STATUS_PATH, CHAT_PATH, GEMINI_PATH, TTS_PATH].includes(request.url)) return cloud(request, response);
  if (request.method === "POST" && request.url === "/api/image") return picture(request, response);
  if (request.method === "POST" && request.url === "/api/video") return video(request, response);
  return json(response, 404, { error: "Page unavailable." });
}

function openWorkspace() {
  if (!process.argv.includes("--open")) return;
  const browser = spawn("explorer.exe", [origin + "/"], { detached: true, stdio: "ignore", windowsHide: true });
  browser.on("error", () => console.log("Open " + origin + "/ in your browser."));
  browser.unref();
}

const server = createServer((request, response) => {
  respond(request, response).catch(() => {
    if (!response.headersSent && !response.destroyed) json(response, 500, { error: "The local workspace could not complete the request." });
  });
});
server.on("error", async error => {
  if (error.code === "EADDRINUSE" && process.argv.includes("--open")) {
    const existing = await fetch(origin + "/api/status", { signal: AbortSignal.timeout(1500) }).catch(() => null);
    const status = await existing?.json().catch(() => null);
    if (typeof status?.ready === "boolean") return openWorkspace();
  }
  console.error("Could not start Geostrat AI:", error.message);
  process.exitCode = 1;
});
server.listen(webPort, host, () => {
  launchModel();
  console.log("Geostrat AI is available at " + origin + "/");
  openWorkspace();
});
process.on("exit", () => runner?.kill());
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    shuttingDown = true;
    clearTimeout(restartTimer);
    runner?.kill();
    server.closeAllConnections();
    server.close();
  });
}

