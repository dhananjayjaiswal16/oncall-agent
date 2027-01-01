import { Module, type DynamicModule } from "@nestjs/common";
import { ConnectController } from "./connect.controller.js";
import { ConnectService } from "./connect.service.js";

@Module({})
export class ConnectModule {
  /** Without a service there is nothing to connect to: the routes do not exist. */
  static register(service: ConnectService | null): DynamicModule {
    return {
      module: ConnectModule,
      controllers: service ? [ConnectController] : [],
      providers: service ? [{ provide: ConnectService, useValue: service }] : [],
    };
  }
}
