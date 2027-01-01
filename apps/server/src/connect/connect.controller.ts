import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  UseGuards,
} from "@nestjs/common";
import { z } from "zod";
import { OperatorGuard } from "../auth/operator.guard.js";
import { MIN_PASSWORD_CHARS } from "../auth/sessions.js";
import { InvalidWebhook, parseWebhook } from "../incidents/alertmanager.js";
import { IncidentsService } from "../incidents/incidents.service.js";
import { ConnectRefused, ConnectService } from "./connect.service.js";
import { settingsSchema } from "./settings.js";

export const MAX_UPLOAD_CHARS = 2_000_000;

const passwordSchema = z.object({
  password: z
    .string({ error: "password is missing" })
    .min(MIN_PASSWORD_CHARS, `use at least ${MIN_PASSWORD_CHARS} characters`)
    .max(200, "that password is too long"),
});
const saveSchema = settingsSchema.extend({
  geminiKey: z
    .string()
    .trim()
    .regex(/^[\w.-]{10,200}$/, "that does not look like an API key")
    .optional(),
});
const uploadSchema = z.object({
  name: z.string().regex(/^[\w .()-]{1,100}$/, "use a plain file name"),
  content: z
    .string()
    .min(1, "the log is empty")
    .max(MAX_UPLOAD_CHARS, "the log is over 2 MB: upload the part around the problem"),
});
const problemSchema = z.object({
  problem: z.string().trim().min(5, "describe the problem in a few words").max(2000),
});

function read<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) throw new BadRequestException(parsed.error.issues[0]!.message);
  return parsed.data;
}

const refusable = <T>(work: Promise<T>) =>
  work.catch((error: unknown) => {
    if (error instanceof ConnectRefused) throw new ConflictException(error.message);
    throw error;
  });

@Controller()
export class ConnectController {
  constructor(
    @Inject(ConnectService) private readonly connect: ConnectService,
    @Inject(IncidentsService) private readonly incidents: IncidentsService,
  ) {}

  @Get("connect")
  summary() {
    return this.connect.summary();
  }

  @Post("connect/password")
  @HttpCode(200)
  password(@Body() body: unknown, @Headers("x-client-address") client = "direct") {
    return refusable(this.connect.choosePassword(read(passwordSchema, body).password, client));
  }

  @Get("connect/details")
  @UseGuards(OperatorGuard)
  details() {
    return this.connect.details();
  }

  @Put("connect/settings")
  @HttpCode(204)
  @UseGuards(OperatorGuard)
  async save(@Body() body: unknown) {
    const { geminiKey, ...settings } = read(saveSchema, body);
    await this.connect.save(settings, geminiKey);
  }

  @Post("connect/uploads")
  @HttpCode(204)
  @UseGuards(OperatorGuard)
  async upload(@Body() body: unknown) {
    const { name, content } = read(uploadSchema, body);
    await refusable(this.connect.upload(name, content));
  }

  @Delete("connect/uploads/:name")
  @HttpCode(204)
  @UseGuards(OperatorGuard)
  async removeUpload(@Param("name") name: string) {
    await this.connect.removeUpload(name);
  }

  @Post("connect/test")
  @HttpCode(200)
  @UseGuards(OperatorGuard)
  test() {
    return refusable(this.connect.test());
  }

  @Post("connect/investigations")
  @HttpCode(202)
  @UseGuards(OperatorGuard)
  async investigate(@Body() body: unknown) {
    return { id: await refusable(this.connect.investigate(read(problemSchema, body).problem)) };
  }

  /** Alerts from the operator's own Alertmanager. */
  @Post("webhooks/app")
  @HttpCode(202)
  async alerts(@Body() body: unknown) {
    try {
      return { opened: await this.incidents.receive(parseWebhook(body), "app") };
    } catch (error) {
      if (error instanceof InvalidWebhook) throw new BadRequestException(error.message);
      throw error;
    }
  }
}
