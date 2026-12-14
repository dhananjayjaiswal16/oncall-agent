import "reflect-metadata";
import { Module, type DynamicModule } from "@nestjs/common";
import type { Db } from "../database/postgres.js";
import type { InvestigationQueue } from "../investigations/queue.js";
import { AlertIntake } from "./alert-intake.js";
import { IncidentQueries } from "./incident-queries.js";
import { IncidentsController } from "./incidents.controller.js";
import { IncidentsService } from "./incidents.service.js";

export interface IncidentsDependencies {
  db: Db;
  queue: InvestigationQueue;
  onError: (error: Error) => void;
}

@Module({})
export class IncidentsModule {
  static register({ db, queue, onError }: IncidentsDependencies): DynamicModule {
    const service = new IncidentsService(
      new AlertIntake(db),
      new IncidentQueries(db),
      queue,
      onError,
    );
    return {
      module: IncidentsModule,
      controllers: [IncidentsController],
      providers: [{ provide: IncidentsService, useValue: service }],
    };
  }
}
