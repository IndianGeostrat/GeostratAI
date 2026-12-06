import { env, pipeline, TextStreamer } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1";

const model = "HuggingFaceTB/SmolLM2-135M-Instruct";
const revision = "12fd25f77366fa6b3b4b768ec3050bf629380bac";
env.allowLocalModels = false;
env.backends.onnx.wasm.numThreads = 1;

let generator;

self.addEventListener("message", async ({ data }) => {
  try {
    generator ??= pipeline("text-generation", model, {
      revision, device: "wasm", dtype: "q4",
      progress_callback(progress) {
        if (progress.status === "progress" && progress.file?.endsWith(".onnx") && Number.isFinite(progress.progress)) {
          self.postMessage({ type: "progress", percent: Math.max(0, Math.min(100, Math.floor(progress.progress))) });
        }
      }
    }).catch(error => {
      generator = undefined;
      throw error;
    });
    const generate = await generator;
    self.postMessage({ type: "ready" });
    let text = "";
    const streamer = new TextStreamer(generate.tokenizer, {
      skip_prompt: true,
      skip_special_tokens: true,
      callback_function(chunk) {
        text += chunk;
        self.postMessage({ type: "text", text });
      }
    });
    const result = await generate(data.messages, {
      max_new_tokens: 160, do_sample: false, repetition_penalty: 1.12,
      return_full_text: false, streamer
    });
    const answer = (text.trim() || (typeof result[0]?.generated_text === "string" && result[0].generated_text.trim()));
    if (!answer) throw new Error("The browser model returned an empty reply.");
    self.postMessage({ type: "done", text: answer, model: model.split("/")[1] });
  } catch {
    self.postMessage({ type: "error" });
  }
});
