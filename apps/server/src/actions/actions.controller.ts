import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import { SHOP_SERVICES } from "@oncall/agent/services";
import { OperatorGuard } from "../auth/operator.guard.js";
import { incidentId } from "../incidents/incident-id.js";
import { REMEDIES, type Proposal } from "./action.js";
import { ActionsService } from "./actions.service.js";

function readProposal(body: unknown): Proposal {
  const { kind, service, attempt } = (body ?? {}) as Record<string, unknown>;
  const known = {
    kind: REMEDIES.find((remedy) => remedy === kind),
    service: SHOP_SERVICES.find((name) => name === service),
  };
  if (!known.kind || !known.service || !Number.isSafeInteger(attempt)) {
    throw new BadRequestException("say which action on which service, from which attempt");
  }
  return { kind: known.kind, service: known.service, attempt: attempt as number };
}

@Controller("incidents/:id/actions")
export class ActionsController {
  constructor(@Inject(ActionsService) private readonly actions: ActionsService) {}

  @Post()
  @HttpCode(202)
  @UseGuards(OperatorGuard)
  async approve(@Param("id") id: string, @Body() body: unknown) {
    const number = incidentId(id);
    if (number === null) throw new NotFoundException("no such incident");
    const action = await this.actions.approve(number, readProposal(body));
    if (!action) throw new ConflictException("this is no longer what the incident proposes");
    return action;
  }
}
