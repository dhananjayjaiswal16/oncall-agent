import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { Throttle } from "./throttle.js";

const LIFETIME_MS = 12 * 60 * 60 * 1000;
export const MIN_PASSWORD_CHARS = 12;

export class SignInRefused extends Error {
  constructor(readonly reason: "off" | "wrong" | "throttled") {
    super(
      {
        off: "actions are switched off",
        wrong: "wrong password",
        throttled: "too many wrong passwords; wait a minute",
      }[reason],
    );
  }
}

const digest = (text: string) => createHash("sha256").update(text).digest();
const equal = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

/**
 * One operator, one password. Sessions are signed rather than stored, with a key that is made at
 * start, so a restart signs everyone out.
 */
export class Sessions {
  private readonly key = randomBytes(32);
  private readonly throttle: Throttle;

  private matches: ((password: string) => boolean) | undefined;

  constructor(
    password: string | undefined,
    private readonly now: () => number = Date.now,
  ) {
    this.throttle = new Throttle(now);
    if (password && password.length < MIN_PASSWORD_CHARS) {
      throw new Error(`OPERATOR_PASSWORD must be at least ${MIN_PASSWORD_CHARS} characters`);
    }
    if (password) this.matches = (given) => equal(given, password);
  }

  /** For a password that was chosen in the web page. One from the environment wins. */
  adopt(matches: (password: string) => boolean): void {
    this.matches ??= matches;
  }

  /** Without a password nobody can approve anything: this is the off switch. */
  get enabled(): boolean {
    return Boolean(this.matches);
  }

  signIn(password: string, client: string): { token: string; expiresAt: Date } {
    if (!this.matches) throw new SignInRefused("off");
    if (this.throttle.blocked(client)) throw new SignInRefused("throttled");
    if (!this.matches(password)) {
      this.throttle.fail(client);
      throw new SignInRefused("wrong");
    }
    const expires = this.now() + LIFETIME_MS;
    return { token: `${expires}.${this.sign(expires)}`, expiresAt: new Date(expires) };
  }

  verify(token: string): boolean {
    const [expires = "", signature = ""] = token.split(".");
    return this.enabled && equal(signature, this.sign(expires)) && Number(expires) > this.now();
  }

  private sign(expires: number | string): string {
    return createHmac("sha256", this.key).update(String(expires)).digest("base64url");
  }
}
