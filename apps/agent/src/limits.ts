export interface Limits {
  maxModelCalls: number;
  maxTokens: number;
  maxToolChars: number;
}

export const DEFAULT_LIMITS: Limits = {
  maxModelCalls: 8,
  maxTokens: 100_000,
  maxToolChars: 4000,
};
