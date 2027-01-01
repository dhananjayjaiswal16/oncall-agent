import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const KEY_BYTES = 32;

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  return `${salt.toString("base64")}:${scryptSync(password, salt, KEY_BYTES).toString("base64")}`;
}

export function passwordMatches(password: string, stored: string): boolean {
  const [salt = "", key = ""] = stored.split(":");
  const expected = Buffer.from(key, "base64");
  if (expected.length !== KEY_BYTES) return false;
  return timingSafeEqual(scryptSync(password, Buffer.from(salt, "base64"), KEY_BYTES), expected);
}
