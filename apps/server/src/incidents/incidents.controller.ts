import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Sse,
  UseGuards,
} from "@nestjs/common";
import { OperatorGuard } from "../auth/operator.guard.js";
import { eventStream } from "../live/event-stream.js";
import { InvalidWebhook, parseWebhook } from "./alertmanager.js";
import { incidentId } from "./incident-id.js";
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

  @Post("incidents/:id/rating")
  @HttpCode(204)
  @UseGuards(OperatorGuard)
  async rate(@Param("id") id: string, @Body() body: unknown) {
    const { attempt, rating } = (body ?? {}) as Record<string, unknown>;
    if (!Number.isSafeInteger(attempt) || (rating !== "correct" && rating !== "wrong")) {
      throw new BadRequestException("rate an attempt as correct or wrong");
    }
    const number = incidentId(id);
    if (number === null || !(await this.incidents.rate(number, attempt as number, rating))) {
      throw new ConflictException("there is no such report to rate");
    }
  }

  private async find(id: string) {
    const number = incidentId(id);
    const incident = number === null ? null : await this.incidents.get(number);
    if (!incident) throw new NotFoundException("no such incident");
    return incident;
  }
}
