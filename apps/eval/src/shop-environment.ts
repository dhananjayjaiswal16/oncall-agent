import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import type { Prometheus } from "@oncall/agent/prometheus";
import { FAULT_PORTS, FAULTS, type FaultName } from "@oncall/demo-shop/faults";
import type { Scenario } from "./scenarios.js";

/** Normal traffic recorded before the fault, so that the agent can tell what changed. */
const BASELINE_MS = 120_000;
const ALERT_TIMEOUT_MS = 120_000;
const SETTLE_MS = 15_000;

/** The shop and its monitoring only: the incident API must not record the injected faults. */
const SERVICES = ["traffic", "prometheus", "alertmanager", "loki", "alloy", "alert-sink"];

export class ShopEnvironment {
  constructor(
    private readonly root: string,
    private readonly prometheus: Prometheus,
  ) {}

  build(): void {
    this.compose("build");
  }

  /** Only ever touches this project's containers and volumes. */
  stop(): void {
    try {
      this.compose("--profile", "containers", "down", "-v");
    } catch (error) {
      console.error(`Could not stop the shop: ${(error as Error).message}`);
    }
  }

  async reproduce(scenario: Scenario): Promise<string> {
    this.compose("--profile", "containers", "down", "-v");
    this.compose("up", "-d", "--wait", ...SERVICES);
    await sleep(BASELINE_MS);
    for (const fault of scenario.faults) await this.switchOn(fault);
    return scenario.fakeAlert ?? this.waitForAlert(scenario.alert);
  }

  private compose(...args: string[]): void {
    execFileSync("docker", ["compose", ...args], { cwd: this.root, stdio: "ignore" });
  }

  private async switchOn(fault: FaultName): Promise<void> {
    const port = FAULT_PORTS[FAULTS[fault].service];
    const response = await fetch(`http://127.0.0.1:${port}/admin/faults/${fault}`, {
      method: "POST",
    });
    if (!response.ok) throw new Error(`could not switch on ${fault}: ${response.status}`);
  }

  private async waitForAlert(name: string | undefined): Promise<string> {
    for (const end = Date.now() + ALERT_TIMEOUT_MS; Date.now() < end; await sleep(3000)) {
      const firing = await this.prometheus.firingAlerts();
      if (firing.some((alert) => alert.labels.alertname === name)) {
        await sleep(SETTLE_MS);
        return JSON.stringify(await this.prometheus.firingAlerts());
      }
    }
    throw new Error(`${name} never fired`);
  }
}
