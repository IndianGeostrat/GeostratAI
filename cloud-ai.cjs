"use strict";

const { createHash, timingSafeEqual } = require("node:crypto");
const { createServer } = require("node:http");

const MAX_BODY_BYTES = 7 * 1024 * 1024;
const STATUS_PATH = "/api/cloud/status";
const CHAT_PATH = "/api/cloud/chat";
const GEMINI_PATH = "/api/cloud/gemini";
const TTS_PATH = "/api/cloud/tts";
const PROVIDERS = {
  gemini: { key: "GEMINI_API_KEY", model: "GEOSTRAT_GEMINI_MODEL", defaultModel: "gemini-3.8-flash", label: "Gemini" },
  openai: { key: "OPENAI_API_KEY", model: "GEOSTRAT_OPENAI_MODEL", defaultModel: "gpt-5.4-mini", label: "ChatGPT" },
  claude: { key: "ANTHROPIC_API_KEY", model: "GEOSTRAT_CLAUDE_MODEL", defaultModel: "claude-sonnet-5-5", label: "Claude" }
};
const ALLOWED_GEMINI_MODELS = new Set([
  "gemini-3.8-flash", "gemini-4-hydrogen", "gemini-4-neon", "gemini-4-carbon",
  "gemini-3.5-flash-lite", "gemini-3.1-flash-lite",
  "gemini-3.1-flash-image", "gemini-nano-banana-2.1", "gemini-nano-banana-3"
]);
const GEMINI_IMAGE_MODELS = new Set(["gemini-3.1-flash-image", "gemini-nano-banana-2.1", "gemini-nano-banana-3"]);
const GEMINI_TTS_VOICES = new Set(["Kore", "Zephyr", "Puck", "Charon", "Aoede", "Sulafat", "Achird", "Sadaltager"]);

function sendJson(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(body));
}

function hash(value) {
  return createHash("sha256").update(value).digest();
}

async function readBody(request) {
  if (Number(request.headers["content-length"]) > MAX_BODY_BYTES) {
    request.resume();
    return null;
  }
  let bytes = 0;
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > MAX_BODY_BYTES) {
      request.resume();
      return null;
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}

function textWithin(value, limit) {
  return typeof value === "string" && value.length <= limit && Boolean(value.trim());
}

function validPrompt(payload) {
  if (!payload || !Object.hasOwn(PROVIDERS, payload.provider)) return false;
  const { text, instructions, history, images } = payload;
  if (!textWithin(text, 24000) || !textWithin(instructions, 10000)) return false;
  if (!Array.isArray(history) || history.length > 10 || history.length % 2) return false;
  if (!history.every((turn, index) => textWithin(turn?.text, 6000) && turn.role === (index % 2 ? "assistant" : "user"))) return false;
  return Array.isArray(images) && images.length <= 3 && images.every(image =>
    /^(image\/png|image\/jpeg|image\/webp)$/.test(image?.mimeType)
      && typeof image.data === "string" && image.data.length > 0
      && image.data.length <= 5 * 1024 * 1024 && /^[A-Za-z0-9+/]+={0,2}$/.test(image.data)
  );
}

function providerRequest(payload, model, key) {
  const { text, instructions, history, images } = payload;
  if (payload.provider === "gemini") {
    return {
      url: "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent",
      headers: { "x-goog-api-key": key },
      body: {
        systemInstruction: { parts: [{ text: instructions }] },
        contents: [
          ...history.map(({ role, text: turnText }) => ({ role: role === "user" ? "user" : "model", parts: [{ text: turnText }] })),
          { role: "user", parts: [{ text }, ...images.map(({ mimeType, data }) => ({ inlineData: { mimeType, data } }))] }
        ],
        generationConfig: { maxOutputTokens: 6000 }
      }
    };
  }
  if (payload.provider === "openai") {
    return {
      url: "https://api.openai.com/v1/responses",
      headers: { Authorization: "Bearer " + key },
      body: {
        model, instructions, store: false, max_output_tokens: 6000,
        input: [...history.map(({ role, text }) => ({ role, content: text })), {
          role: "user",
          content: [{ type: "input_text", text }, ...images.map(({ mimeType, data }) => ({
            type: "input_image", image_url: "data:" + mimeType + ";base64," + data, detail: "auto"
          }))]
        }]
      }
    };
  }
  return {
    url: "https://api.anthropic.com/v1/messages",
    headers: { "x-api-key": key, "anthropic-version": "2026-10-21" },
    body: {
      model, system: instructions, max_tokens: 6000,
      messages: [...history.map(({ role, text }) => ({ role, content: text })), {
        role: "user",
        content: [{ type: "text", text }, ...images.map(({ mimeType, data }) => ({
          type: "image", source: { type: "base64", media_type: mimeType, data }
        }))]
      }]
    }
  };
}

function answerText(provider, data) {
  if (provider === "gemini") {
    return (data.candidates?.[0]?.content?.parts || [])
      .filter(part => !part.thought && typeof part.text === "string")
      .map(part => part.text)
      .join("\n").trim();
  }
  if (provider === "openai") {
    return (data.output || []).filter(item => item.type === "message")
      .flatMap(item => item.content || [])
      .map(part => part.type === "output_text" ? part.text : part.type === "refusal" ? part.refusal : "")
      .filter(Boolean).join("\n").trim();
  }
  return (data.content || []).filter(part => part.type === "text").map(part => part.text).join("\n").trim();
}

function upstreamError(status, label) {
  if ([401, 403].includes(status)) return [502, label + " denied access. Check the API key and model permissions on the AI server."];
  if (status === 404) return [502, label + " could not find the configured model. Check the model ID on the AI server."];
  if (status === 402) return [402, label + " requires billing for this request."];
  if (status === 429) return [429, label + " reached an API rate limit or quota. Try again later."];
  if (status === 400) return [400, label + " rejected the request. Try fewer attachments or a shorter prompt."];
  return [502, label + " could not complete the request. Try again."];
}

function createCloudHandler({ siteOrigin, accessToken, local = false, env = process.env, fetchProvider = fetch }) {
  if (!local && !accessToken) throw new Error("Set GEOSTRAT_RELAY_TOKEN before starting the hosted AI server.");
  const expected = local ? null : hash("Bearer " + accessToken);
  let active = 0;
  let recent = [];

  return async function handleCloud(request, response) {
    if (![STATUS_PATH, CHAT_PATH, GEMINI_PATH, TTS_PATH].includes(request.url)) return sendJson(response, 404, { error: "AI route not found." });
    if (request.headers.origin !== siteOrigin) return sendJson(response, 403, { error: "This site is not allowed to use the AI server." });
    response.setHeader("X-Content-Type-Options", "nosniff");
    if (!local) {
      response.setHeader("Access-Control-Allow-Origin", siteOrigin);
      response.setHeader("Vary", "Origin");
      if (request.method === "OPTIONS") {
        response.writeHead(204, {
          "Access-Control-Allow-Methods": "POST",
          "Access-Control-Allow-Headers": "Authorization, Content-Type",
          "Access-Control-Max-Age": "600"
        });
        return response.end();
      }
      if (!timingSafeEqual(hash(request.headers.authorization || ""), expected)) {
        return sendJson(response, 401, { error: "Check the AI server access token." });
      }
    }
    if (request.method !== "POST" || request.headers["content-type"]?.split(";")[0].trim() !== "application/json") {
      return sendJson(response, 405, { error: "Use a JSON POST request." });
    }
    const models = Object.fromEntries(Object.entries(PROVIDERS).filter(([, settings]) => env[settings.key]?.trim())
      .map(([provider, settings]) => [provider, env[settings.model]?.trim() || settings.defaultModel]));
    if (request.url === STATUS_PATH) {
      request.resume();
      return sendJson(response, 200, {
        models,
        capabilities: { geminiImage: Boolean(models.gemini), geminiTts: Boolean(models.gemini) }
      });
    }
    const payload = await readBody(request);
    if (request.url === GEMINI_PATH) {
      const configured = models.gemini;
      if (!configured) return sendJson(response, 503, { error: "Gemini has no API key configured on the AI server." });
      const inner = payload?.payload;
      const requestedModel = typeof payload?.model === "string" && (payload.model === configured || ALLOWED_GEMINI_MODELS.has(payload.model))
        ? payload.model : configured;
      if (!inner || !Array.isArray(inner.contents) || !inner.contents.length || inner.contents.length > 12) {
        return sendJson(response, 400, { error: "Use a valid Gemini prompt." });
      }
      const isImage = GEMINI_IMAGE_MODELS.has(requestedModel);
      const structured = !isImage && inner.generationConfig?.responseMimeType === "application/json";
      const aspectRatio = inner.generationConfig?.imageConfig?.aspectRatio;
      const validAspect = typeof aspectRatio === "string" && /^(?:1:1|16:9|9:16|4:3|3:4)$/.test(aspectRatio);
      const useSearch = !isImage && !structured && Array.isArray(inner.tools) && inner.tools.some(t => t?.google_search);
      const stream = payload.stream === true && !structured && !isImage;
      const action = stream ? "streamGenerateContent?alt=sse" : "generateContent";
      const controller = new AbortController();
      response.once("close", () => controller.abort());
      const timeout = AbortSignal.timeout(82000);
      try {
        const upstream = await fetchProvider(
          "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(requestedModel) + ":" + action,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-goog-api-key": env[PROVIDERS.gemini.key].trim() },
            body: JSON.stringify({
              contents: inner.contents,
              ...(inner.systemInstruction && { systemInstruction: inner.systemInstruction }),
              ...(useSearch && { tools: [{ google_search: {} }] }),
              generationConfig: isImage
                ? { responseModalities: ["IMAGE"], ...(validAspect && { imageConfig: { aspectRatio } }) }
                : {
                    maxOutputTokens: 6000,
                    ...(structured && { responseMimeType: "application/json", responseSchema: inner.generationConfig.responseSchema })
                  }
            }),
            signal: AbortSignal.any([controller.signal, timeout])
          }
        );
        if (!upstream.ok) {
          await upstream.body?.cancel();
          const [status, error] = upstreamError(upstream.status, "Gemini");
          return sendJson(response, status, { error });
        }
        response.writeHead(200, {
          "Content-Type": stream ? "text/event-stream; charset=utf-8" : "application/json; charset=utf-8",
          "Cache-Control": "no-store"
        });
        const reader = upstream.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          response.write(value);
        }
        return response.end();
      } catch {
        if (controller.signal.aborted || response.destroyed) return;
        return sendJson(response, timeout.aborted ? 504 : 502, {
          error: timeout.aborted ? "Gemini took too long to reply." : "Could not reach Gemini. Try again shortly."
        });
      }
    }
    if (request.url === TTS_PATH) {
      if (!models.gemini) return sendJson(response, 503, { error: "Gemini has no API key configured on the AI server." });
      if (!textWithin(payload?.text, 3500)) return sendJson(response, 400, { error: "Use shorter text for speech synthesis." });
      const voice = GEMINI_TTS_VOICES.has(payload.voice) ? payload.voice : "Kore";
      const style = typeof payload.style === "string" && payload.style.trim() && payload.style.length <= 120
        ? payload.style.trim() : "clear and natural";
      const controller = new AbortController();
      response.once("close", () => controller.abort());
      const timeout = AbortSignal.timeout(45000);
      try {
        const upstream = await fetchProvider("https://generativelanguage.googleapis.com/v1beta/interactions", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": env[PROVIDERS.gemini.key].trim() },
          body: JSON.stringify({
            model: "gemini-3.8-flash-tts",
            input: [{ type: "user_input", content: [{ type: "text", text: payload.text.trim(), annotations: [{ type: "speech_metadata", style }] }] }],
            response_format: { type: "audio" },
            generation_config: { speech_config: [{ voice }] }
          }),
          signal: AbortSignal.any([controller.signal, timeout])
        });
        if (!upstream.ok) {
          await upstream.body?.cancel();
          const [status, error] = upstreamError(upstream.status, "Gemini");
          return sendJson(response, status, { error });
        }
        const data = await upstream.json();
        const audioPart = (data.steps || [])
          .filter(step => step.type === "model_output")
          .flatMap(step => step.content || [])
          .findLast(item => item.type === "audio" && typeof item.data === "string");
        if (!audioPart?.data || audioPart.data.length > 25_000_000) {
          return sendJson(response, 502, { error: "Gemini TTS did not return playable audio." });
        }
        return sendJson(response, 200, { data: audioPart.data, mimeType: audioPart.mime_type || "audio/wav" });
      } catch {
        if (controller.signal.aborted || response.destroyed) return;
        return sendJson(response, timeout.aborted ? 504 : 502, {
          error: timeout.aborted ? "Gemini took too long to reply." : "Could not reach Gemini. Try again shortly."
        });
      }
    }
    if (!validPrompt(payload)) return sendJson(response, 400, { error: "Use a shorter question and up to three PNG, JPEG, or WebP images under 5 MB combined." });
    const { provider } = payload;
    const model = models[provider];
    const { label, key } = PROVIDERS[provider];
    if (!model) return sendJson(response, 503, { error: label + " has no API key configured on the AI server." });

    const now = Date.now();
    recent = recent.filter(time => time > now - 60000);
    if (active >= 4 || recent.length >= 12) {
      return sendJson(response, 429, { error: "The AI server is busy. Wait a moment before trying again." });
    }
    active++;
    recent.push(now);
    const controller = new AbortController();
    response.once("close", () => controller.abort());
    const timeout = AbortSignal.timeout(82000);
    try {
      const { url, headers, body } = providerRequest(payload, model, env[key].trim());
      const upstream = await fetchProvider(url, {
        method: "POST", headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(body), signal: AbortSignal.any([controller.signal, timeout])
      });
      if (!upstream.ok) {
        await upstream.body?.cancel();
        const [status, error] = upstreamError(upstream.status, label);
        return sendJson(response, status, { error });
      }
      const text = answerText(provider, await upstream.json());
      if (!text) return sendJson(response, 502, { error: label + " returned an empty reply. Try rephrasing your question." });
      return sendJson(response, 200, { text, model });
    } catch {
      if (controller.signal.aborted || response.destroyed) return;
      return sendJson(response, timeout.aborted ? 504 : 502, {
        error: timeout.aborted ? label + " took too long to reply." : "Could not reach " + label + ". Try again shortly."
      });
    } finally {
      active--;
    }
  };
}

if (require.main === module) {
  const siteOrigin = new URL(process.env.GEOSTRAT_SITE_ORIGIN || "https://indiangeostrat.github.io").origin;
  const handler = createCloudHandler({ siteOrigin, accessToken: process.env.GEOSTRAT_RELAY_TOKEN });
  const server = createServer((request, response) => {
    handler(request, response).catch(() => {
      if (!response.headersSent && !response.destroyed) sendJson(response, 500, { error: "The AI server could not process the request." });
    });
  });
  server.listen(Number(process.env.PORT || 8080), "0.0.0.0", () => console.log("Geostrat AI server is ready."));
}

module.exports = { createCloudHandler, STATUS_PATH, CHAT_PATH, GEMINI_PATH, TTS_PATH };
