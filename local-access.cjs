"use strict";

const { createHash, randomBytes, timingSafeEqual } = require("node:crypto");
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const { createServer, request: httpRequest } = require("node:http");
const { networkInterfaces } = require("node:os");
const path = require("node:path");
const { pipeline } = require("node:stream");

const WORKSPACE = new URL("http://127.0.0.1:8787");
const ROUTES = new Map([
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

function createDeviceAccess({ token, siteOrigin, lanOrigin = "", workspace = WORKSPACE }) {
  if (!token || token.length < 24) throw new Error("Use an access code of at least 24 characters.");
  const expected = hash("Bearer " + token);
  const lanHost = lanOrigin && new URL(lanOrigin).host;

  return createServer((req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Cache-Control", "no-store");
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
    if (!timingSafeEqual(hash(req.headers.authorization || ""), expected)) {
      return json(res, 401, "Enter the Local AI access code from the computer running Geostrat AI.");
    }
    if (req.method !== route[0]) return json(res, 405, "This request method is unavailable.");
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

function start() {
  const lan = process.argv.includes("--lan");
  const host = lan ? wifiAddress() : "127.0.0.1";
  if (!host) throw new Error("Connect this computer to a private Wi-Fi network first.");
  const port = Number(process.env.GEOSTRAT_DEVICE_PORT || 8789);
  const localDirectory = path.join(process.env.LOCALAPPDATA || require("node:os").homedir(), "GeostratAI");
  const codeFile = path.join(localDirectory, "wifi-access-code.txt");
  mkdirSync(localDirectory, { recursive: true });
  const token = process.env.GEOSTRAT_DEVICE_TOKEN || (existsSync(codeFile) ? readFileSync(codeFile, "utf8").trim() : randomBytes(24).toString("base64url"));
  if (!process.env.GEOSTRAT_DEVICE_TOKEN && !existsSync(codeFile)) writeFileSync(codeFile, token + "\n", { mode: 0o600, flag: "wx" });
  const lanOrigin = lan ? "http://" + host + ":" + port : "";
  const siteOrigin = new URL(process.env.GEOSTRAT_SITE_ORIGIN || "https://indiangeostrat.github.io").origin;
  const server = createDeviceAccess({ token, siteOrigin, lanOrigin });
  server.on("error", error => {
    console.error("Could not start Local AI access:", error.message);
    process.exitCode = 1;
  });
  server.listen(port, host, () => {
    console.log(lan ? "Open " + lanOrigin + "/ on your Wi-Fi device." : "Local AI access is listening on " + host + ":" + port + ".");
    if (!process.env.GEOSTRAT_DEVICE_TOKEN) console.log("The Local AI access code is in " + codeFile + ".");
  });
}

if (require.main === module) start();

module.exports = { createDeviceAccess };
