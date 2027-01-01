import { z } from "zod";

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]);

/** An address typed by the operator. In a container, "localhost" has to mean their computer. */
export function reachableUrl(address: string): string {
  const url = new URL(address);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("the address must start with http:// or https://");
  }
  return url.href.replace(/\/+$/, "");
}

export function fromContainer(address: string, inContainer: boolean): string {
  const url = new URL(address);
  if (!inContainer || !LOCAL.has(url.hostname)) return address;
  url.hostname = "host.docker.internal";
  return url.href.replace(/\/+$/, "");
}

const address = z
  .string()
  .trim()
  .max(300)
  .transform((value, context) => {
    if (!value) return "";
    try {
      return reachableUrl(value);
    } catch {
      context.addIssue({ code: "custom", message: "addresses must look like http://host:port" });
      return z.NEVER;
    }
  });

export const settingsSchema = z.object({
  description: z.string().trim().max(2000).default(""),
  source: z.enum(["upload", "containers", "monitoring"]).default("upload"),
  containers: z
    .array(z.string().regex(/^[\w.-]{1,128}$/))
    .max(20)
    .default([]),
  prometheusUrl: address.default(""),
  lokiUrl: address.default(""),
});

export type Settings = z.infer<typeof settingsSchema>;
