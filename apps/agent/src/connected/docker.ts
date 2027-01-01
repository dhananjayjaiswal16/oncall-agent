import { z } from "zod";
import { getJson } from "../clients/http.js";
import { MAX_LINES, type LogSource } from "./log-source.js";

const containersSchema = z.array(
  z.object({ Names: z.array(z.string()).min(1), Image: z.string(), State: z.string() }),
);

export interface Container {
  name: string;
  image: string;
  state: string;
}

export class DockerOff extends Error {
  constructor() {
    super(
      "reading containers is switched off: start with `docker compose --profile containers up`",
    );
  }
}

/** The proxy's name only resolves when it was started. */
function explain(error: unknown): never {
  const code = (error as { cause?: { code?: string } }).cause?.code;
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") throw new DockerOff();
  throw error;
}

/*
 * No API version in the paths: engines refuse versions that are too old or too new for them, and
 * without one they answer with their own.
 */

/**
 * The two things that are needed of Docker: which containers there are, and what they print. The
 * proxy in front of it allows nothing else.
 */
export class Docker {
  constructor(
    private readonly url: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async containers(): Promise<Container[]> {
    const found = await getJson(
      `${this.url}/containers/json?all=true`,
      containersSchema,
      this.fetchFn,
    ).catch(explain);
    return found
      .map(({ Names, Image, State }) => ({
        name: Names[0]!.replace(/^\//, ""),
        image: Image,
        state: State,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async logs(name: string, sinceSeconds: number): Promise<string[]> {
    const query = `stdout=true&stderr=true&since=${sinceSeconds}&tail=${MAX_LINES}`;
    const url = `${this.url}/containers/${encodeURIComponent(name)}/logs?${query}`;
    const response = await this.fetchFn(url, { signal: AbortSignal.timeout(20_000) }).catch(
      explain,
    );
    if (!response.ok) throw new Error(`Docker answered ${response.status} for ${name}`);
    return demultiplex(Buffer.from(await response.arrayBuffer())).split("\n");
  }
}

/**
 * Without a terminal, Docker sends stdout and stderr in frames with an 8 byte header: the stream,
 * three zeros and the length. With one, it sends the text as it is.
 */
export function demultiplex(data: Buffer): string {
  const framed =
    data.length >= 8 && data[0]! <= 2 && data[1] === 0 && data[2] === 0 && data[3] === 0;
  if (!framed) return data.toString("utf8");
  const payloads: Buffer[] = [];
  for (let at = 0; at + 8 <= data.length;) {
    const length = data.readUInt32BE(at + 4);
    payloads.push(data.subarray(at + 8, at + 8 + length));
    at += 8 + length;
  }
  return Buffer.concat(payloads).toString("utf8");
}

/** Only the containers the operator chose can be read. */
export const containerLogs = (
  docker: Docker,
  chosen: string[],
  now: () => number = Date.now,
): LogSource => ({
  names: async () => chosen,
  read: (name, { minutes }) => docker.logs(name, Math.floor(now() / 1000) - minutes * 60),
});
