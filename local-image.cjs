"use strict";

const { spawn } = require("node:child_process");
const { randomInt } = require("node:crypto");
const { existsSync } = require("node:fs");
const { mkdtemp, readFile, rm, rmdir } = require("node:fs/promises");
const { availableParallelism, tmpdir } = require("node:os");
const path = require("node:path");

const runtime = path.join(process.env.LOCALAPPDATA || __dirname, "GeostratAI", "image");
const binary = path.join(runtime, "bin", "sd-cli.exe");
const model = path.join(runtime, "sd_turbo_q4_0.gguf");
const aspects = new Set(["1:1", "16:9", "9:16", "4:3"]);

function imageReady() {
  return existsSync(binary) && existsSync(model);
}

function imageOptions(body) {
  if (!aspects.has(body?.aspect) || typeof body?.prompt !== "string" || typeof body?.style !== "string") return null;
  const prompt = body.prompt.replace(/[<>\u0000-\u001f]/g, " ").trim();
  const style = body.style.replace(/[<>\u0000-\u001f]/g, " ").trim();
  if (!prompt || prompt.length > 1600 || style.length > 180) return null;
  return { prompt: [prompt, style].filter(Boolean).join(", ") };
}

function runDiffusion(args, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, {
      cwd: runtime, signal, windowsHide: true, stdio: ["ignore", "pipe", "pipe"]
    });
    let output = "";
    for (const stream of [child.stdout, child.stderr]) {
      stream.on("data", data => { output = (output + data.toString()).slice(-3200); });
    }
    let failure;
    child.on("error", error => { failure = error; });
    child.once("close", code => {
      if (failure) reject(failure);
      else if (code !== 0) reject(new Error("SD-Turbo exited with status " + code + "\n" + output));
      else resolve();
    });
  });
}

async function generateImage({ prompt }, signal) {
  signal.throwIfAborted();
  const directory = await mkdtemp(path.join(tmpdir(), "geostrat-image-"));
  const output = path.join(directory, "image.png");
  try {
    const seed = randomInt(1, 2147483647);
    await runDiffusion([
      "-m", model, "-p", prompt, "--cfg-scale", "1.0", "--prediction", "eps",
      // SD-Turbo uses epsilon prediction and a trailing, two-step Euler schedule.
      "--sampling-method", "euler", "--sigmas", "14.614641,1.612886,0", "-W", "512", "-H", "512",
      "--seed", String(seed), "-t", String(Math.min(availableParallelism(), 6)), "-o", output
    ], signal);
    const bytes = await readFile(output);
    if (!bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
      throw new Error("SD-Turbo did not produce a PNG.");
    }
    return bytes;
  } finally {
    await rm(output, { force: true }).catch(() => {});
    await rmdir(directory).catch(() => {});
  }
}

module.exports = { imageReady, imageOptions, generateImage };

