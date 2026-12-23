import "reflect-metadata";
import { Module, type DynamicModule } from "@nestjs/common";
import { ActionsModule, type ActionsDependencies } from "./actions/actions.module.js";
import { AuthModule } from "./auth/auth.module.js";
import type { Sessions } from "./auth/sessions.js";
import { DemoModule } from "./demo/demo.module.js";
import type { DemoService } from "./demo/demo.service.js";
import { IncidentsModule, type IncidentsDependencies } from "./incidents/incidents.module.js";

export type ApiDependencies = IncidentsDependencies &
  ActionsDependencies & { sessions: Sessions; demo?: DemoService };

@Module({})
export class ApiModule {
  static register(dependencies: ApiDependencies): DynamicModule {
    return {
      module: ApiModule,
      imports: [
        AuthModule.register(dependencies.sessions),
        IncidentsModule.register(dependencies),
        ActionsModule.register(dependencies),
        DemoModule.register(dependencies.demo ?? null),
      ],
    };
  }
}
