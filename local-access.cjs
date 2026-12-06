"use strict";

const { createHash, createHmac, randomBytes, timingSafeEqual } = require("node:crypto");
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const { createServer, request: httpRequest } = require("node:http");
const { networkInterfaces } = require("node:os");
const path = require("node:path");
const { pipeline } = require("node:stream");

const WORKSPACE = new URL("http://127.0.0.1:8787");
const WIFI_PORT = 8791;
const PAIRING_CONTROL_PORT = 8790;
const PAIR_LIFETIME = 10 * 60 * 1000;
const SESSION_LIFETIME = 12 * 60 * 60 * 1000;
const ROUTES = new Map([
  ["/api/device/gateway", ["GET", null]],
  ["/api/device/status", ["GET", "/api/status"]],
  ["/api/device/chat", ["POST", "/api/chat"]],
  ["/api/device/image", ["POST", "/api/image"]],
  ["/api/device/video", ["POST", "/api/video"]]
]);

function hash(value) {
  return createHash("sha256").update(value).digest();
}

function json(res, status, error) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify({ error }));
}

function isPrivateIP(address) {
  return /^10\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\./.test(address);
}

function signPair(payload, origin, token) {
  return createHmac("sha256", token).update("geostrat-wifi\n" + origin + "\n" + payload).digest("base64url");
}

function createPairLink(origin, token) {
  const payload = randomBytes(16).toString("base64url") + "." + (Date.now() + PAIR_LIFETIME);
  const url = new URL("/", origin);
  url.hash = "pair=" + payload + "." + signPair(payload, origin, token);
  return url.href;
}

function phonePairing(origin, token) {
  const url = createPairLink(origin, token);
  const qr = require("./vendor/qrcode-generator.cjs")(0, "M");
  qr.addData(url);
  qr.make();
  return { url, qr: qr.createSvgTag({ cellSize: 5, scalable: true }) };
}

function startPairingControl(lanOrigin, token) {
  const host = "127.0.0.1:" + PAIRING_CONTROL_PORT;
  const server = createServer((req, res) => {
    if (req.url !== "/api/wifi/pair-link" || req.headers.host !== host || req.headers.origin !== WORKSPACE.origin) {
      return json(res, 403, "Open Connect phone in the local Geostrat AI workspace.");
    }
    const cors = { "Access-Control-Allow-Origin": WORKSPACE.origin, Vary: "Origin" };
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        ...cors, "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type"
      });
      return res.end();
    }
    if (req.method !== "POST" || req.headers["content-type"]?.split(";")[0].trim() !== "application/json") {
      return json(res, 405, "Use the Connect phone button to create a link.");
    }
    req.resume();
    res.writeHead(200, { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify(phonePairing(lanOrigin, token)));
  });
  server.on("error", error => console.error("Could not start the phone pairing helper:", error.message));
  server.listen(PAIRING_CONTROL_PORT, "127.0.0.1");
}

async function pairDevice(req, res, origin, token, used, sessions) {
  if (req.method !== "POST" || req.headers["content-type"]?.split(";")[0].trim() !== "application/json") {
    return json(res, 405, "Open the pairing link in Geostrat AI.");
  }
  let body = "";
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    body += chunk.toString();
    if (body.length > 1024) {
      req.resume();
      return json(res, 400, "This pairing link is invalid.");
    }
  }
  const now = Date.now();
  let ticket;
  try { ticket = JSON.parse(body)?.ticket; } catch {}
  const parts = typeof ticket === "string" && ticket.match(/^([A-Za-z0-9_-]{22}\.(\d{13}))\.([A-Za-z0-9_-]{43})$/);
  const expiry = Number(parts?.[2]);
  if (!parts || expiry <= now || expiry > now + PAIR_LIFETIME ||
      !timingSafeEqual(hash(parts[3]), hash(signPair(parts[1], origin, token))) || used.has(parts[1])) {
    return json(res, 410, "This link expired or was already used. Open Connect phone on your computer for a new link.");
  }
  for (const [id, end] of used) if (end <= now) used.delete(id);
  for (const [id, end] of sessions) if (end <= now) sessions.delete(id);
  if (used.size >= 128 || sessions.size >= 64) return json(res, 429, "The Wi-Fi workspace has reached its connection limit.");
  used.set(parts[1], expiry);
  const session = randomBytes(32).toString("base64url");
  sessions.set(session, now + SESSION_LIFETIME);
  res.writeHead(204, {
    "Set-Cookie": "geostrat_device=" + session + "; Path=/api/device/; HttpOnly; SameSite=Strict; Max-Age=" + SESSION_LIFETIME / 1000
  });
  res.end();
}

function createDeviceAccess({ token, siteOrigin, lanOrigin = "", workspace = WORKSPACE }) {
  if (!token || token.length < 24) throw new Error("Use an access code of at least 24 characters.");
  const expected = hash("Bearer " + token);
  const lanHost = lanOrigin && new URL(lanOrigin).host;
  const pairedSessions = new Map();
  const usedLinks = new Map();

  return createServer((req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Geostrat-Pairing", "1");
    const fromLAN = Boolean(lanHost && req.headers.host === lanHost);
    if (fromLAN && req.method === "GET" && ["/", "/index.html"].includes(req.url)) {
      try {
        const html = readFileSync(path.join(__dirname, "index.html"), "utf8");
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        return res.end(html.replace("</head>", '<meta name="geostrat-device-access" content="enabled">\n</head>'));
      } catch {
        return json(res, 503, "The Geostrat AI workspace file is unavailable.");
      }
    }
    if (req.url === "/api/device/pair") {
      if (!fromLAN || req.headers.origin !== lanOrigin) return json(res, 403, "Open the pairing link directly on your Wi-Fi device.");
      pairDevice(req, res, lanOrigin, token, usedLinks, pairedSessions).catch(() => {
        if (!res.headersSent && !res.destroyed) json(res, 400, "The Wi-Fi device could not be paired.");
      });
      return;
    }
    const route = ROUTES.get(req.url);
    if (!route) return json(res, 404, "Local AI route not found.");
    const origin = req.headers.origin;
    const direct = fromLAN && (origin === lanOrigin || (!origin && route[0] === "GET"));
    if (!direct && origin !== siteOrigin) return json(res, 403, "This site cannot use the Local AI connection.");
    if (!direct) {
      res.setHeader("Access-Control-Allow-Origin", siteOrigin);
      res.setHeader("Vary", "Origin");
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          "Access-Control-Allow-Methods": "GET, POST",
          "Access-Control-Allow-Headers": "Authorization, Content-Type",
          "Access-Control-Allow-Private-Network": "true",
          "Access-Control-Max-Age": "600"
        });
        return res.end();
      }
    }
    const session = direct && req.headers.cookie?.match(/(?:^|;\s*)geostrat_device=([A-Za-z0-9_-]{43})(?:;|$)/)?.[1];
    const paired = session && pairedSessions.get(session) > Date.now();
    if (!paired && !timingSafeEqual(hash(req.headers.authorization || ""), expected)) {
      return json(res, 401, "Pair this device using Connect phone on the computer running Geostrat AI.");
    }
    if (req.method !== route[0]) return json(res, 405, "This request method is unavailable.");
    if (!route[1]) {
      res.writeHead(204);
      return res.end();
    }
    const headers = { Origin: workspace.origin };
    if (req.method === "POST") {
      if (req.headers["content-type"]?.split(";")[0].trim() !== "application/json") return json(res, 415, "Send a JSON request.");
      if (Number(req.headers["content-length"]) > 6_000_000) return json(res, 413, "Use a smaller attachment.");
      headers["Content-Type"] = "application/json";
      if (req.headers["content-length"]) headers["Content-Length"] = req.headers["content-length"];
    }
    const upstream = httpRequest(new URL(route[1], workspace), { method: req.method, headers }, response => {
      const contentType = response.headers["content-type"] || "application/octet-stream";
      res.writeHead(response.statusCode, { "Content-Type": contentType });
      pipeline(response, res, () => {});
    });
    upstream.on("error", () => {
      if (!res.headersSent && !res.destroyed) json(res, 503, "Run Start Geostrat AI.cmd on the computer hosting Local AI.");
    });
    res.once("close", () => upstream.destroy());
    req.once("error", () => upstream.destroy());
    req.pipe(upstream);
  });
}

function wifiAddress() {
  const interfaces = Object.entries(networkInterfaces());
  interfaces.sort(([name], [other]) => Number(/wi-?fi|wireless/i.test(other)) - Number(/wi-?fi|wireless/i.test(name)));
  return interfaces.flatMap(([, addresses]) => addresses || [])
    .find(({ address, family, internal }) => family === "IPv4" && !internal && isPrivateIP(address))?.address;
}

function deviceAccessToken() {
  if (process.env.GEOSTRAT_DEVICE_TOKEN) return process.env.GEOSTRAT_DEVICE_TOKEN;
  const localDirectory = path.join(process.env.LOCALAPPDATA || require("node:os").homedir(), "GeostratAI");
  const codeFile = path.join(localDirectory, "wifi-access-code.txt");
  mkdirSync(localDirectory, { recursive: true });
  if (!existsSync(codeFile)) {
    try { writeFileSync(codeFile, randomBytes(24).toString("base64url") + "\n", { mode: 0o600, flag: "wx" }); }
    catch (error) { if (error.code !== "EEXIST") throw error; }
  }
  return readFileSync(codeFile, "utf8").trim();
}

function start() {
  const lan = process.argv.includes("--lan");
  const host = lan ? wifiAddress() : "127.0.0.1";
  if (!host) throw new Error("Connect this computer to a private Wi-Fi network first.");
  const port = Number(process.env.GEOSTRAT_DEVICE_PORT || WIFI_PORT);
  const token = deviceAccessToken();
  const lanOrigin = lan ? "http://" + host + ":" + port : "";
  const siteOrigin = new URL(process.env.GEOSTRAT_SITE_ORIGIN || "https://indiangeostrat.github.io").origin;
  const server = createDeviceAccess({ token, siteOrigin, lanOrigin });
  server.on("error", error => {
    console.error("Could not start Local AI access:", error.message);
    process.exitCode = 1;
  });
  server.listen(port, host, () => {
    if (lan && process.argv.includes("--pairing-control")) startPairingControl(lanOrigin, token);
    console.log(lan ? "Use Connect phone in Geostrat AI to pair a Wi-Fi device." : "Local AI access is listening on " + host + ":" + port + ".");
  });
}

if (require.main === module) start();

module.exports = { createDeviceAccess, createPairLink, phonePairing, deviceAccessToken, wifiAddress, WIFI_PORT };
