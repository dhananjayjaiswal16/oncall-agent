import { Module, type DynamicModule } from "@nestjs/common";
import { OperatorGuard } from "./operator.guard.js";
import { SessionController } from "./session.controller.js";
import { Sessions } from "./sessions.js";

@Module({})
export class AuthModule {
  static register(sessions: Sessions): DynamicModule {
    return {
      module: AuthModule,
      global: true,
      controllers: [SessionController],
      providers: [{ provide: Sessions, useValue: sessions }, OperatorGuard],
      exports: [Sessions, OperatorGuard],
    };
  }
}
