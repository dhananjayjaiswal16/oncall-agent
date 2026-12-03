export interface Part {
  text?: string;
  functionCall?: { id?: string; name: string; args?: Record<string, unknown> };
  functionResponse?: { id?: string; name: string; response: Record<string, unknown> };
  /** Opaque value that Gemini expects to get back unchanged. */
  thoughtSignature?: string;
}

export interface Content {
  role: "user" | "model";
  parts: Part[];
}

export interface ToolDeclaration {
  name: string;
  description: string;
  parameters?: Record<string, unknown>;
}

export interface ModelReply {
  content: Content;
  tokens: number;
}

export interface Model {
  /** `mustCall` forces the reply to be a call of that tool. */
  generate(
    system: string,
    history: Content[],
    tools: ToolDeclaration[],
    mustCall?: string,
  ): Promise<ModelReply>;
}
