"use strict";

const { createHash, timingSafeEqual } = require("node:crypto");
const { createServer } = require("node:http");

const MAX_BODY_BYTES = 7 * 1024 * 1024;
const STATUS_PATH = "/api/cloud/status";
const CHAT_PATH = "/api/cloud/chat";
const PROVIDERS = {
  openai: { key: "OPENAI_API_KEY", model: "GEOSTRAT_OPENAI_MODEL", defaultModel: "gpt-5.4-mini", label: "ChatGPT" },
  claude: { key: "ANTHROPIC_API_KEY", model: "GEOSTRAT_CLAUDE_MODEL", defaultModel: "claude-sonnet-5-5", label: "Claude" }
};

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
    if (![STATUS_PATH, CHAT_PATH].includes(request.url)) return sendJson(response, 404, { error: "AI route not found." });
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
      return sendJson(response, 200, { models });
    }
    const payload = await readBody(request);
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

module.exports = { createCloudHandler, STATUS_PATH, CHAT_PATH };
