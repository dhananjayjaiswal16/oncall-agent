import {
  Inject,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import { bearerToken, type Authorised } from "./bearer.js";
import { Sessions } from "./sessions.js";

/** Lets through only a signed-in operator. */
@Injectable()
export class OperatorGuard implements CanActivate {
  constructor(@Inject(Sessions) private readonly sessions: Sessions) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Authorised>();
    if (!this.sessions.verify(bearerToken(request))) {
      throw new UnauthorizedException("sign in first");
    }
    return true;
  }
}
