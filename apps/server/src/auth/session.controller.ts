import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpException,
  Inject,
  Post,
  Req,
} from "@nestjs/common";
import { bearerToken, type Authorised } from "./bearer.js";
import { Sessions, SignInRefused } from "./sessions.js";

const STATUS = { off: 503, wrong: 401, throttled: 429 } as const;

@Controller("session")
export class SessionController {
  constructor(@Inject(Sessions) private readonly sessions: Sessions) {}

  @Get()
  state(@Req() request: Authorised) {
    return {
      enabled: this.sessions.enabled,
      signedIn: this.sessions.verify(bearerToken(request)),
    };
  }

  @Post()
  @HttpCode(200)
  signIn(
    @Body() body: { password?: unknown } | undefined,
    // Set by the web app, the only way in from outside.
    @Headers("x-client-address") client = "direct",
  ) {
    if (typeof body?.password !== "string") throw new BadRequestException("password is missing");
    try {
      return this.sessions.signIn(body.password, client);
    } catch (error) {
      if (error instanceof SignInRefused) {
        throw new HttpException(error.message, STATUS[error.reason]);
      }
      throw error;
    }
  }
}
