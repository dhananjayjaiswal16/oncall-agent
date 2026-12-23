import {
  Controller,
  Get,
  HttpCode,
  HttpException,
  Inject,
  NotFoundException,
  Param,
  Post,
} from "@nestjs/common";
import { DemoService } from "./demo.service.js";
import { DEMO_FAULTS } from "./faults.js";

export const DEMO = Symbol("demo");

/** Open to anyone, which is why it offers so little. */
@Controller("demo")
export class DemoController {
  constructor(@Inject(DEMO) private readonly demo: DemoService | null) {}

  @Get()
  state() {
    return this.demo ? this.demo.state() : { enabled: false };
  }

  @Post("faults/:name")
  @HttpCode(202)
  async start(@Param("name") name: string) {
    const fault = DEMO_FAULTS.find((known) => known.name === name);
    if (!this.demo || !fault) throw new NotFoundException("no such fault");
    const outcome = await this.demo.start(fault).catch(() => {
      throw new HttpException("the demo shop cannot be reached", 502);
    });
    if (outcome === "wait") {
      throw new HttpException("another fault was switched on recently; try again later", 429);
    }
  }
}
