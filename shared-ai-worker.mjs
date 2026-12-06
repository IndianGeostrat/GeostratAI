const DEFAULT_ORIGIN = "https://indiangeostrat.github.io";
const MAX_REQUEST_BYTES = 2 * 1024 * 1024;

function reply(body, status, headers) {
  return Response.json(body, { status, headers });
}

async function jsonBody(request) {
  if (!request.body || Number(request.headers.get("Content-Length")) > MAX_REQUEST_BYTES) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(text + decoder.decode());
      total += value.length;
      if (total > MAX_REQUEST_BYTES) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function limitedText(value, maxLength) {
  return typeof value === "string" && value.trim() && value.length <= maxLength;
}

function validImage(value) {
  return /^(image\/png|image\/jpeg|image\/webp)$/.test(value?.mimeType)
    && typeof value.data === "string" && /^[\w+/]+={0,2}$/.test(value.data);
}

function validGemini(payload) {
  return Array.isArray(payload?.contents) && payload.contents.length > 0 && payload.contents.length <= 12
    && payload.contents.every(item => ["user", "model"].includes(item?.role) && Array.isArray(item.parts)
      && item.parts.length > 0 && item.parts.length <= 4
      && item.parts.every(part => limitedText(part?.text, 24000) || validImage(part?.inlineData)));
}

async function generateGemini(request, env, model, input, headers) {
  const payload = input.payload;
  if (input.model !== model || !validGemini(payload)) return reply({ error: "Use the configured Gemini model with a shorter prompt." }, 400, headers);
  const instructions = payload.systemInstruction?.parts?.[0]?.text;
  const structured = payload.generationConfig?.responseMimeType === "application/json";
  const body = {
    contents: payload.contents.map(item => ({
      role: item.role,
      parts: item.parts.map(part => limitedText(part.text, 24000) ? { text: part.text } : { inlineData: part.inlineData })
    })),
    ...(limitedText(instructions, 10000) && { systemInstruction: { parts: [{ text: instructions }] } }),
    generationConfig: {
      maxOutputTokens: 3500,
      ...(structured && { responseMimeType: "application/json", responseSchema: payload.generationConfig.responseSchema })
    }
  };
  const stream = input.stream === true && !structured;
  const action = stream ? "streamGenerateContent?alt=sse" : "generateContent";
  const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":" + action, {
    method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
    body: JSON.stringify(body), redirect: "error", signal: request.signal
  });
  if (!response.ok) return providerError(response, "Gemini", headers);
  return new Response(response.body, {
    headers: { ...headers, "Content-Type": stream ? "text/event-stream; charset=utf-8" : "application/json; charset=utf-8" }
  });
}

async function generateOpenAI(request, env, model, input, headers) {
  const history = input.history;
  const images = input.images;
  if (input.provider !== "openai" || !limitedText(input.text, 24000) || !limitedText(input.instructions, 10000)
      || !Array.isArray(history) || history.length > 10 || !history.every(turn =>
        ["user", "assistant"].includes(turn?.role) && limitedText(turn.text, 6000))
      || !Array.isArray(images) || images.length > 3 || !images.every(validImage)) {
    return reply({ error: "Use a shorter question or fewer attachments." }, 400, headers);
  }
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + env.OPENAI_API_KEY },
    body: JSON.stringify({
      model, instructions: input.instructions, store: false, max_output_tokens: 3500,
      input: [...history.map(({ role, text }) => ({ role, content: text })), {
        role: "user", content: [{ type: "input_text", text: input.text }, ...images.map(({ mimeType, data }) => ({
          type: "input_image", image_url: "data:" + mimeType + ";base64," + data, detail: "low"
        }))]
      }]
    }), redirect: "error", signal: request.signal
  });
  if (!response.ok) return providerError(response, "ChatGPT", headers);
  const data = await response.json();
  const text = (data.output || []).filter(item => item.type === "message").flatMap(item => item.content || [])
    .map(part => part.type === "output_text" ? part.text : part.type === "refusal" ? part.refusal : "").filter(Boolean).join("\n").trim();
  return text ? reply({ text, model }, 200, headers) : reply({ error: "ChatGPT did not return an answer." }, 502, headers);
}

async function providerError(response, name, headers) {
  await response.body?.cancel().catch(() => {});
  if (response.status === 402) return reply({ error: name + " has a billing or prepaid-credit problem." }, 402, headers);
  if (response.status === 429) return reply({ error: name + " has reached its quota. Try again later." }, 429, headers);
  if ([401, 403, 404].includes(response.status)) return reply({ error: name + " access needs to be checked by the site owner." }, 502, headers);
  return reply({ error: name + " could not answer this request." }, 502, headers);
}

export default {
  async fetch(request, env) {
    const origin = env.SITE_ORIGIN || DEFAULT_ORIGIN;
    if (request.headers.get("Origin") !== origin) {
      return reply({ error: "Open the Geostrat AI website to use this service." }, 403, { "Cache-Control": "no-store" });
    }
    const headers = { "Access-Control-Allow-Origin": origin, Vary: "Origin", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
    const route = new URL(request.url).pathname;
    if (!["/api/cloud/status", "/api/cloud/gemini", "/api/cloud/chat"].includes(route)) return reply({ error: "Route unavailable." }, 404, headers);
    if (request.method === "OPTIONS") return new Response(null, {
      status: 204, headers: { ...headers, "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type" }
    });
    if (request.method !== "POST" || request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/json") {
      return reply({ error: "Send a JSON POST request." }, 405, headers);
    }
    if (!env.VISITOR_BUDGET || !env.SITE_BUDGET) return reply({ error: "Shared AI limits have not been configured." }, 503, headers);
    const models = {
      ...(env.GEMINI_API_KEY && { gemini: env.GEMINI_MODEL || "gemini-3.8-flash" }),
      ...(env.OPENAI_API_KEY && { openai: env.OPENAI_MODEL || "gpt-5.4-mini" })
    };
    if (route.endsWith("/status")) return reply({ models }, 200, headers);
    const provider = route.endsWith("/gemini") ? "gemini" : "openai";
    if (!models[provider]) return reply({ error: "This provider is unavailable on the shared website." }, 503, headers);
    try {
      const visitor = request.headers.get("CF-Connecting-IP") || "anonymous";
      const burst = await env.VISITOR_BUDGET.limit({ key: visitor });
      const total = burst.success && await env.SITE_BUDGET.limit({ key: "all" });
      if (!burst.success || !total.success) return reply({ error: "Shared AI is busy. Try again shortly." }, 429, { ...headers, "Retry-After": "60" });
      const input = await jsonBody(request);
      if (!input || typeof input !== "object") return reply({ error: "Use a smaller JSON request." }, 400, headers);
      return provider === "gemini" ? await generateGemini(request, env, models.gemini, input, headers)
        : await generateOpenAI(request, env, models.openai, input, headers);
    } catch {
      return reply({ error: "The provider did not finish this request. Try again." }, 502, headers);
    }
  }
};
