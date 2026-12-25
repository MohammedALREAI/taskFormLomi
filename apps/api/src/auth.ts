import { createHmac, timingSafeEqual } from "node:crypto";
import {
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  HttpCode,
  Post,
  Req,
  Res,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";

export const SESSION_COOKIE = "lomilabs_session";
const SESSION_SECONDS = 60 * 60 * 12;
const LOGIN_WINDOW_MS = 15 * 60 * 1_000;
const LOGIN_MAX_FAILURES = 5;
const loginFailures = new Map<string, { count: number; resetAt: number }>();
interface HeaderResponse {
  setHeader(name: string, value: string): void;
}
interface LoginRequest {
  ip?: string;
  socket?: { remoteAddress?: string };
}

function configuredPassword(): string {
  const password = process.env.APP_PASSWORD;
  if (process.env.NODE_ENV === "production" && (!password || password.length < 12)) {
    throw new Error("APP_PASSWORD must be set to at least 12 characters in production.");
  }
  return password ?? "local-dev-change-this-password";
}

function configuredSecret(): string {
  const secret = process.env.AUTH_SECRET;
  if (process.env.NODE_ENV === "production" && (!secret || Buffer.byteLength(secret) < 32)) {
    throw new Error("AUTH_SECRET must be set to at least 32 bytes in production.");
  }
  return secret ?? "local-dev-auth-secret-change-before-deploying";
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function sign(expires: number): string {
  return createHmac("sha256", configuredSecret()).update(String(expires)).digest("base64url");
}

export function isValidSession(cookieHeader: string | undefined): boolean {
  try {
    const cookie = cookieHeader?.split(";").map((part) => part.trim())
      .find((part) => part.startsWith(`${SESSION_COOKIE}=`));
    if (!cookie) return false;
    const token = decodeURIComponent(cookie.slice(SESSION_COOKIE.length + 1));
    const [rawExpiry, signature, extra] = token.split(".");
    const expires = Number(rawExpiry);
    return extra === undefined && Number.isSafeInteger(expires) && expires > Date.now()
      && !!signature && safeEqual(signature, sign(expires));
  } catch {
    return false;
  }
}

export class SessionGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{
      method: string;
      url: string;
      headers: { cookie?: string };
    }>();
    if (request.method === "OPTIONS" || request.url === "/health" || request.url.startsWith("/auth/login")) {
      return true;
    }
    if (!isValidSession(request.headers.cookie)) {
      throw new UnauthorizedException("Sign in to access documents.");
    }
    return true;
  }
}

@Controller("auth")
export class AuthController {
  @Post("login")
  @HttpCode(200)
  login(
    @Body() body: { password?: unknown },
    @Req() request: LoginRequest,
    @Res({ passthrough: true }) response: HeaderResponse,
  ) {
    const address = request.ip ?? request.socket?.remoteAddress ?? "unknown";
    const now = Date.now();
    const current = loginFailures.get(address);
    if (current && current.resetAt > now && current.count >= LOGIN_MAX_FAILURES) {
      const retryAfter = Math.max(1, Math.ceil((current.resetAt - now) / 1_000));
      response.setHeader("Retry-After", String(retryAfter));
      throw new HttpException("Too many sign-in attempts. Try again later.", HttpStatus.TOO_MANY_REQUESTS);
    }
    if (typeof body?.password !== "string" || !safeEqual(body.password, configuredPassword())) {
      const record = !current || current.resetAt <= now
        ? { count: 1, resetAt: now + LOGIN_WINDOW_MS }
        : { ...current, count: current.count + 1 };
      loginFailures.set(address, record);
      if (loginFailures.size > 10_000) {
        for (const [key, value] of loginFailures) if (value.resetAt <= now) loginFailures.delete(key);
      }
      throw new UnauthorizedException("Incorrect password.");
    }
    loginFailures.delete(address);
    const expires = Date.now() + SESSION_SECONDS * 1_000;
    const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
    response.setHeader(
      "Set-Cookie",
      `${SESSION_COOKIE}=${expires}.${sign(expires)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_SECONDS}${secure}`,
    );
    return { authenticated: true, expiresAt: new Date(expires).toISOString() };
  }

  @Get("session")
  session() {
    return { authenticated: true };
  }

  @Post("logout")
  @HttpCode(200)
  logout(@Res({ passthrough: true }) response: HeaderResponse) {
    const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
    response.setHeader(
      "Set-Cookie",
      `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`,
    );
    return { authenticated: false };
  }
}
