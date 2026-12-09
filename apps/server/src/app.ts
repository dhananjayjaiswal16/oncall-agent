import "reflect-metadata";
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Module,
  NotFoundException,
  Param,
  Post,
  type DynamicModule,
} from "@nestjs/common";
import type { Store } from "./store.js";
import { InvalidWebhook, parseWebhook, type IncomingAlert } from "./webhook.js";

export interface AppDeps {
  store: Store;
  /** Asks for an incident to be investigated. */
  enqueue(id: number): Promise<unknown>;
  onError(error: Error): void;
}

const DEPS = "deps";

@Controller()
class IncidentController {
  constructor(@Inject(DEPS) private readonly deps: AppDeps) {}

  @Get("health")
  async health() {
    await this.deps.store.pending();
    return { ok: true };
  }

  @Post("webhooks/alertmanager")
  @HttpCode(202)
  async alertmanager(@Body() body: unknown) {
    let alerts: IncomingAlert[];
    try {
      alerts = parseWebhook(body);
    } catch (error) {
      if (error instanceof InvalidWebhook) throw new BadRequestException(error.message);
      throw error;
    }
    const opened = await this.deps.store.ingest(alerts);
    for (const id of opened) {
      // The incident is already saved, and the worker re-queues anything missed here.
      await this.deps.enqueue(id).catch((error: Error) => this.deps.onError(error));
    }
    return { opened };
  }

  @Get("incidents")
  list() {
    return this.deps.store.list();
  }

  @Get("incidents/:id")
  async one(@Param("id") id: string) {
    const incident = /^\d{1,9}$/.test(id) ? await this.deps.store.get(Number(id)) : null;
    if (!incident) throw new NotFoundException("no such incident");
    return incident;
  }
}

@Module({})
export class AppModule {
  static register(deps: AppDeps): DynamicModule {
    return {
      module: AppModule,
      controllers: [IncidentController],
      providers: [{ provide: DEPS, useValue: deps }],
    };
  }
}
