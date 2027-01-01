import { Module, type DynamicModule } from "@nestjs/common";
import type { Db } from "../database/postgres.js";
import type { InvestigationQueue } from "../investigations/queue.js";
import type { ChangeFeed } from "../live/change-feed.js";
import { AlertIntake } from "./alert-intake.js";
import { IncidentQueries } from "./incident-queries.js";
import { IncidentsController } from "./incidents.controller.js";
import { IncidentsService } from "./incidents.service.js";
import { Ratings } from "./ratings.js";

export interface IncidentsDependencies {
  db: Db;
  queue: InvestigationQueue;
  feed: ChangeFeed;
  onError: (error: Error) => void;
}

@Module({})
export class IncidentsModule {
  static register({ db, queue, feed, onError }: IncidentsDependencies): DynamicModule {
    const service = new IncidentsService(
      new AlertIntake(db),
      new IncidentQueries(db),
      new Ratings(db),
      queue,
      feed,
      onError,
    );
    return {
      module: IncidentsModule,
      controllers: [IncidentsController],
      providers: [{ provide: IncidentsService, useValue: service }],
      exports: [IncidentsService],
      global: true,
    };
  }
}
