import {
  containerLogs,
  createAppTools,
  Docker,
  Loki,
  lokiLogs,
  Prometheus,
  uploadedLogs,
  type AppSources,
} from "@oncall/agent/connected";
import type { ConnectStore } from "./connect-store.js";
import { fromContainer, type Settings } from "./settings.js";

export interface SourceOptions {
  dockerUrl: string | undefined;
  inContainer: boolean;
}

/** What the settings say to look at. */
export async function appSources(
  settings: Settings,
  store: ConnectStore,
  { dockerUrl, inContainer }: SourceOptions,
): Promise<AppSources> {
  switch (settings.source) {
    case "upload":
      return { logs: uploadedLogs(await store.files()) };
    case "containers": {
      if (!dockerUrl) throw new Error("reading containers is not switched on");
      return { logs: containerLogs(new Docker(dockerUrl), settings.containers) };
    }
    case "monitoring": {
      const { prometheusUrl, lokiUrl } = settings;
      const loki = lokiUrl ? new Loki(fromContainer(lokiUrl, inContainer)) : undefined;
      return {
        prometheus: prometheusUrl
          ? new Prometheus(fromContainer(prometheusUrl, inContainer))
          : undefined,
        logs: loki && lokiLogs(loki),
      };
    }
  }
}

export const appTools = async (settings: Settings, store: ConnectStore, options: SourceOptions) =>
  createAppTools(await appSources(settings, store, options));
