import "server-only";
import type { z } from "zod";

export interface FilePart {
  mimeType: string;
  data: Uint8Array;
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

/**
 * The one place the app talks to an LLM. `task` names the job so the mock
 * provider can return realistic canned output in tests and demo mode.
 */
export interface AIProvider {
  name: string;
  json<S extends z.ZodType>(opts: {
    task: string;
    schema: S;
    system?: string;
    prompt: string;
    files?: FilePart[];
    lite?: boolean; // the Lite model, only for simple jobs: finding topics, grading, hints
    think?: boolean; // the main model thinks unless this is false
  }): Promise<z.infer<S>>;
  text(opts: {
    task: string;
    system?: string;
    prompt: string;
    files?: FilePart[];
    lite?: boolean;
    think?: boolean;
  }): Promise<string>;
  stream(opts: {
    task: string;
    system: string;
    messages: ChatTurn[];
  }): AsyncIterable<string>;
}

let cached: AIProvider | null = null;

// Keys pasted into a dashboard often pick up stray quotes, spaces or a newline,
// which Google rejects as "API key not valid".
export function cleanKey(raw: string) {
  return raw.trim().replace(/^["']+|["']+$/g, "").trim();
}

export async function getAI(): Promise<AIProvider> {
  if (cached) return cached;
  const forced = process.env.AI_PROVIDER;
  const orKey = process.env.OPENROUTER_API_KEY;
  if (forced !== "mock" && orKey) {
    const model = process.env.OPENROUTER_MODEL;
    if (!model) throw new Error("OPENROUTER_MODEL is not set. Copy the model ID from its OpenRouter page.");
    const { createOpenRouterProvider } = await import("./openrouter");
    cached = createOpenRouterProvider(cleanKey(orKey), model.trim());
  } else if (forced === "mock" || (!forced && !process.env.GEMINI_API_KEY)) {
    const { createMockProvider } = await import("./mock");
    cached = createMockProvider();
  } else {
    const { createGeminiProvider } = await import("./gemini");
    cached = createGeminiProvider(cleanKey(process.env.GEMINI_API_KEY!));
  }
  return cached;
}

export function isDemoAI() {
  return process.env.AI_PROVIDER === "mock" ||
    (!process.env.AI_PROVIDER && !process.env.GEMINI_API_KEY && !process.env.OPENROUTER_API_KEY);
}
