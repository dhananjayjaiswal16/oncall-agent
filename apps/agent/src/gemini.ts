import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { QuotaExhausted, RequestRejected } from "./errors.js";
import type { Content, Model, ModelReply, ToolDeclaration } from "./model.js";

export interface GeminiOptions {
  apiKey: string;
  model: string;
  attempts?: number;
  retryMs?: number;
  fetchFn?: typeof fetch;
  baseUrl?: string;
  minIntervalMs?: number;
  beforeRequest?: () => Promise<unknown>;
}

class TransientError extends Error {}

// Loose objects keep fields such as thoughtSignature, which have to be sent back as received.
const partSchema = z.looseObject({
  functionCall: z
    .looseObject({ name: z.string(), args: z.record(z.string(), z.unknown()).optional() })
    .optional(),
});

const replySchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z.looseObject({ parts: z.array(partSchema).min(1) }).optional(),
        finishReason: z.string().optional(),
      }),
    )
    .optional(),
  usageMetadata: z.object({ totalTokenCount: z.number().optional() }).optional(),
});

export class Gemini implements Model {
  private lastRequest = 0;

  constructor(private readonly options: GeminiOptions) {}

  async generate(
    system: string,
    history: Content[],
    tools: ToolDeclaration[],
    mustCall?: string,
  ): Promise<ModelReply> {
    const { attempts = 3, retryMs = 20_000 } = this.options;
    const request = JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: history,
      tools: [{ functionDeclarations: tools }],
      ...(mustCall
        ? {
            toolConfig: {
              functionCallingConfig: { mode: "ANY", allowedFunctionNames: [mustCall] },
            },
          }
        : {}),
    });

    for (let attempt = 1; ; attempt++) {
      try {
        return await this.send(request);
      } catch (error) {
        if (!(error instanceof TransientError) || attempt >= attempts) throw error;
        await sleep(retryMs * attempt);
      }
    }
  }

  private async send(body: string): Promise<ModelReply> {
    const { status, text } = await this.post(body);

    if (status !== 200) {
      const message = `Gemini request failed with ${status}: ${text.slice(0, 500)}`;
      if (status === 429 && text.includes("PerDay")) throw new QuotaExhausted(message);
      if (status === 429 || status >= 500) throw new TransientError(message);
      throw new RequestRejected(message);
    }
    return parseReply(text);
  }

  private async post(body: string): Promise<{ status: number; text: string }> {
    const { apiKey, model, fetchFn = fetch, minIntervalMs = 0, beforeRequest } = this.options;
    const { baseUrl = "https://generativelanguage.googleapis.com" } = this.options;

    const wait = this.lastRequest + minIntervalMs - Date.now();
    if (wait > 0) await sleep(wait);
    await beforeRequest?.();
    this.lastRequest = Date.now();

    try {
      const response = await fetchFn(`${baseUrl}/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
        body,
        signal: AbortSignal.timeout(90_000),
      });
      return { status: response.status, text: await response.text() };
    } catch (error) {
      throw new TransientError(`Gemini could not be reached: ${String(error)}`);
    }
  }
}

function parseReply(text: string): ModelReply {
  let parsed;
  try {
    parsed = replySchema.parse(JSON.parse(text));
  } catch (cause) {
    throw new TransientError("Gemini sent a reply that could not be read", { cause });
  }
  const candidate = parsed.candidates?.[0];
  if (!candidate?.content) {
    const reason = candidate?.finishReason ?? "unknown";
    throw new TransientError(`Gemini returned no content (${reason})`);
  }
  return {
    content: candidate.content as unknown as Content,
    tokens: parsed.usageMetadata?.totalTokenCount ?? 0,
  };
}
