import { randomUUID } from "node:crypto";
import { Docker, DockerOff, mask } from "@oncall/agent/connected";
import type { Sessions } from "../auth/sessions.js";
import type { AlertIntake } from "../incidents/alert-intake.js";
import type { IncomingAlert } from "../incidents/alertmanager.js";
import type { InvestigationQueue } from "../investigations/queue.js";
import { appTools, type SourceOptions } from "./app-sources.js";
import { MAX_UPLOADS, type ConnectStore } from "./connect-store.js";
import { hashPassword, passwordMatches } from "./password.js";
import type { Settings } from "./settings.js";

/** Refused for a reason that the operator can act on. */
export class ConnectRefused extends Error {}

export interface ConnectOptions extends SourceOptions {
  hasEnvKey: boolean;
}

export class ConnectService {
  constructor(
    private readonly store: ConnectStore,
    private readonly sessions: Sessions,
    private readonly intake: AlertIntake,
    private readonly queue: InvestigationQueue,
    private readonly options: ConnectOptions,
    private readonly onError: (error: Error) => void,
  ) {}

  /** Makes a password that was chosen earlier count again after a restart. */
  async restorePassword(): Promise<void> {
    const { passwordHash } = await this.store.read();
    if (passwordHash) this.sessions.adopt((given) => passwordMatches(given, passwordHash));
  }

  async choosePassword(password: string, client: string) {
    if (this.sessions.enabled || !(await this.store.setPassword(hashPassword(password)))) {
      throw new ConnectRefused("a password has already been chosen");
    }
    await this.restorePassword();
    return this.sessions.signIn(password, client);
  }

  /** What anyone may know. */
  async summary() {
    const { geminiKey } = await this.store.read();
    return {
      hasPassword: this.sessions.enabled,
      hasKey: Boolean(geminiKey) || this.options.hasEnvKey,
    };
  }

  /** What only the operator may see. The key itself never leaves the server. */
  async details() {
    const { settings, geminiKey } = await this.store.read();
    return {
      settings,
      keyHint: geminiKey ? `…${geminiKey.slice(-4)}` : null,
      uploads: await this.store.uploads(),
      containers: await this.containers(),
    };
  }

  /** null when reading containers is not switched on, or Docker does not answer. */
  private async containers() {
    if (!this.options.dockerUrl) return null;
    return new Docker(this.options.dockerUrl).containers().catch((error: Error) => {
      if (!(error instanceof DockerOff)) this.onError(error);
      return null;
    });
  }

  save(settings: Settings, geminiKey?: string) {
    return this.store.save(settings, geminiKey);
  }

  async upload(name: string, content: string): Promise<void> {
    if (!(await this.store.addUpload(name, mask(content)))) {
      throw new ConnectRefused(`remove a file first: ${MAX_UPLOADS} is the most`);
    }
  }

  removeUpload(name: string) {
    return this.store.removeUpload(name);
  }

  /** Looks at the data as an investigation would, and says what it found. */
  async test() {
    const { settings } = await this.store.read();
    try {
      const { tools, services } = await appTools(settings, this.store, this.options);
      const metrics = tools.find((tool) => tool.name === "list_metrics");
      const found = metrics && ((await metrics.run({})) as { metrics: string[]; more?: number });
      return {
        services,
        metrics: found ? found.metrics.length + (found.more ?? 0) : null,
      };
    } catch (error) {
      throw new ConnectRefused(readable(error as Error));
    }
  }

  async investigate(problem: string): Promise<number> {
    const { hasKey } = await this.summary();
    if (!hasKey) throw new ConnectRefused("add a Gemini API key first");
    // Fails here, where it can be put right, rather than in the worker.
    await this.test();

    const text = mask(problem);
    const alert: IncomingAlert = {
      fingerprint: `reported-${randomUUID()}`,
      status: "firing",
      startsAt: new Date().toISOString(),
      endsAt: null,
      labels: { alertname: "Reported problem" },
      annotations: { summary: text },
    };
    const id = await this.intake.report(alert, title(text));
    await this.queue.enqueue(id, 0).catch(this.onError);
    return id;
  }
}

const title = (problem: string) => {
  const line = problem.split("\n")[0]!.trim();
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
};

const readable = (error: Error) => {
  const cause = error.cause as Error | undefined;
  return error.message === "fetch failed" && cause
    ? `the address cannot be reached (${cause.message})`
    : error.message;
};
