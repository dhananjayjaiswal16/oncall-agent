import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Sse,
} from "@nestjs/common";
import { eventStream } from "../live/event-stream.js";
import { InvalidWebhook, parseWebhook } from "./alertmanager.js";
import { IncidentsService } from "./incidents.service.js";

function readAlerts(body: unknown) {
  try {
    return parseWebhook(body);
  } catch (error) {
    if (error instanceof InvalidWebhook) throw new BadRequestException(error.message);
    throw error;
  }
}

@Controller()
export class IncidentsController {
  constructor(@Inject(IncidentsService) private readonly incidents: IncidentsService) {}

  @Get("health")
  async health() {
    await this.incidents.ping();
    return { ok: true };
  }

  @Post("webhooks/alertmanager")
  @HttpCode(202)
  async alertmanager(@Body() body: unknown) {
    return { opened: await this.incidents.receive(readAlerts(body)) };
  }

  @Get("incidents")
  list() {
    return this.incidents.list();
  }

  @Sse("incidents/events")
  watchList() {
    return eventStream(this.incidents.watchList());
  }

  @Get("incidents/:id")
  one(@Param("id") id: string) {
    return this.find(id);
  }

  @Sse("incidents/:id/events")
  async watch(@Param("id") id: string) {
    const incident = await this.find(id);
    return eventStream(this.incidents.watch(incident.id));
  }

  private async find(id: string) {
    const incident = /^\d{1,9}$/.test(id) ? await this.incidents.get(Number(id)) : null;
    if (!incident) throw new NotFoundException("no such incident");
    return incident;
  }
}
