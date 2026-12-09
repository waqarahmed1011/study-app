import "server-only";
import type { AIProvider, FilePart } from "./provider";
import { toGeminiSchema } from "./gemini";

const URL = "https://openrouter.ai/api/v1/chat/completions";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Part = Record<string, unknown>;

function toContent(prompt: string, files?: FilePart[]): string | Part[] {
  if (!files?.length) return prompt;
  const parts: Part[] = files.map((f, i) => {
    const url = `data:${f.mimeType};base64,${Buffer.from(f.data).toString("base64")}`;
    if (f.mimeType.startsWith("image/")) return { type: "image_url", image_url: { url } };
    return { type: "file", file: { filename: `upload-${i}`, file_data: url } };
  });
  parts.push({ type: "text", text: prompt });
  return parts;
}

function isRetryable(status: number) {
  return status === 429 || status >= 500;
}

async function call(apiKey: string, body: Record<string, unknown>, attempts = 5): Promise<Response> {
  let delay = 2000;
  for (let i = 0; ; i++) {
    const res = await fetch(URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) return res;
    if (i >= attempts - 1 || !isRetryable(res.status)) {
      throw new Error(`OpenRouter ${res.status}: ${(await res.text()).slice(0, 400)}`);
    }
    await sleep(delay + Math.random() * 500);
    delay *= 2;
  }
}

function stripFences(s: string) {
  return s.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "");
}

export function createOpenRouterProvider(apiKey: string, model: string): AIProvider {
  const complete = async (messages: unknown[], extra: Record<string, unknown> = {}) => {
    const res = await call(apiKey, { model, messages, ...extra });
    const json = await res.json();
    const text = json?.choices?.[0]?.message?.content;
    if (typeof text !== "string") throw new Error(`OpenRouter returned no text: ${JSON.stringify(json).slice(0, 300)}`);
    return text;
  };

  return {
    name: `openrouter (${model})`,

    async json({ schema, system, prompt, files }) {
      const jsonSchema = JSON.stringify(toGeminiSchema(schema));
      const sys = `${system ? system + "\n\n" : ""}Reply with ONLY valid JSON (no markdown) that matches this JSON Schema:\n${jsonSchema}`;
      let lastErr: unknown;
      for (let attempt = 0; attempt < 2; attempt++) {
        const extra = attempt === 0 ? "" : `\n\nYour previous reply was invalid: ${String(lastErr).slice(0, 500)}. Return valid JSON only.`;
        const text = await complete(
          [
            { role: "system", content: sys },
            { role: "user", content: toContent(prompt + extra, files) },
          ],
          { temperature: 0.4, response_format: { type: "json_object" } },
        );
        try {
          return schema.parse(JSON.parse(stripFences(text)));
        } catch (err) {
          lastErr = err;
        }
      }
      throw new Error(`The AI returned malformed output: ${String(lastErr).slice(0, 300)}`);
    },

    async text({ system, prompt, files }) {
      return complete(
        [
          ...(system ? [{ role: "system", content: system }] : []),
          { role: "user", content: toContent(prompt, files) },
        ],
        { temperature: 0.3 },
      );
    },

    async *stream({ system, messages }) {
      const res = await call(apiKey, {
        model,
        stream: true,
        temperature: 0.5,
        messages: [{ role: "system", content: system }, ...messages],
      });
      const reader = res.body!.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const line of lines) {
          const l = line.trim();
          if (!l.startsWith("data:")) continue;
          const data = l.slice(5).trim();
          if (data === "[DONE]") return;
          try {
            const delta = JSON.parse(data)?.choices?.[0]?.delta?.content;
            if (delta) yield delta as string;
          } catch {
            // keep-alive comments or partial frames
          }
        }
      }
    },
  };
}

