import { Module, type DynamicModule } from "@nestjs/common";
import type { Db } from "../database/postgres.js";
import type { ActionQueue } from "./action-queue.js";
import { ActionStore } from "./action-store.js";
import { ActionsController } from "./actions.controller.js";
import { ActionsService } from "./actions.service.js";

export interface ActionsDependencies {
  db: Db;
  actionQueue: ActionQueue;
  onError: (error: Error) => void;
}

@Module({})
export class ActionsModule {
  static register({ db, actionQueue, onError }: ActionsDependencies): DynamicModule {
    const service = new ActionsService(new ActionStore(db), actionQueue, onError);
    return {
      module: ActionsModule,
      controllers: [ActionsController],
      providers: [{ provide: ActionsService, useValue: service }],
    };
  }
}
