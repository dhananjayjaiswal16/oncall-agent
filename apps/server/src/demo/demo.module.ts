import { Module, type DynamicModule } from "@nestjs/common";
import { DEMO, DemoController } from "./demo.controller.js";
import type { DemoService } from "./demo.service.js";

@Module({})
export class DemoModule {
  static register(demo: DemoService | null): DynamicModule {
    return {
      module: DemoModule,
      controllers: [DemoController],
      providers: [{ provide: DEMO, useValue: demo }],
    };
  }
}
