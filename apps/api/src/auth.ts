import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import {
  Body,
  Controller,
  createParamDecorator,
  ExecutionContext,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Post,
  Req,
  Res,
  UnauthorizedException,
  type CanActivate,
} from "@nestjs/common";
import { PrismaService } from "./prisma.service.js";

export const SESSION_COOKIE = "lomilabs_session";
const SESSION_SECONDS = 60 * 60 * 12;
const LOGIN_WINDOW_MS = 15 * 60 * 1_000;
const LOGIN_MAX_FAILURES = 5;
const loginFailures = new Map<string, { count: number; resetAt: number }>();

export interface SessionClaims {
  userId: string;
  workspaceId: string;
  email: string;
  role: string;
  expires: number;
}

interface HeaderResponse { setHeader(name: string, value: string): void; }
interface HttpRequest {
  method: string;
  url: string;
  ip?: string;
  socket?: { remoteAddress?: string };
  headers: { cookie?: string };
  session?: SessionClaims;
}

function secret(): string {
  const value = process.env.AUTH_SECRET;
  if (process.env.NODE_ENV === "production" && (!value || Buffer.byteLength(value) < 32)) {
    throw new Error("AUTH_SECRET must be set to at least 32 bytes in production.");
  }
  return value ?? "local-dev-auth-secret-change-before-deploying";
}

export function hashPassword(password: string, salt = randomBytes(16).toString("hex")): string {
  return `${salt}.${scryptSync(password, salt, 64).toString("hex")}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, expectedHex, extra] = stored.split(".");
  if (!salt || !expectedHex || extra !== undefined) return false;
  const expected = Buffer.from(expectedHex, "hex");
  const actual = scryptSync(password, salt, 64);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function signature(payload: string): string {
  return createHmac("sha256", secret()).update(payload).digest("base64url");
}

function readSession(cookieHeader: string | undefined): SessionClaims | null {
  try {
    const cookie = cookieHeader?.split(";").map((part) => part.trim())
      .find((part) => part.startsWith(`${SESSION_COOKIE}=`));
    if (!cookie) return null;
    const [payload, received, extra] = decodeURIComponent(cookie.slice(SESSION_COOKIE.length + 1)).split(".");
    if (!payload || !received || extra !== undefined) return null;
    const expected = Buffer.from(signature(payload));
    const actual = Buffer.from(received);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as SessionClaims;
    return claims.expires > Date.now() ? claims : null;
  } catch { return null; }
}

function cookieValue(claims: SessionClaims): string {
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `${payload}.${signature(payload)}`;
}

export class SessionGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<HttpRequest>();
    if (request.method === "OPTIONS" || request.url === "/health" || request.url.startsWith("/auth/login")) return true;
    const claims = readSession(request.headers.cookie);
    if (!claims) throw new UnauthorizedException("Sign in to access documents.");
    request.session = claims;
    return true;
  }
}

export const CurrentSession = createParamDecorator((_data: unknown, context: ExecutionContext) =>
  context.switchToHttp().getRequest<HttpRequest>().session,
);

@Controller("auth")
export class AuthController {
  constructor(private readonly prisma: PrismaService) {}

  @Post("login")
  @HttpCode(200)
  async login(
    @Body() body: { email?: unknown; password?: unknown },
    @Req() request: HttpRequest,
    @Res({ passthrough: true }) response: HeaderResponse,
  ) {
    const address = request.ip ?? request.socket?.remoteAddress ?? "unknown";
    const now = Date.now();
    const current = loginFailures.get(address);
    if (current && current.resetAt > now && current.count >= LOGIN_MAX_FAILURES) {
      response.setHeader("Retry-After", String(Math.max(1, Math.ceil((current.resetAt - now) / 1_000))));
      throw new HttpException("Too many sign-in attempts. Try again later.", HttpStatus.TOO_MANY_REQUESTS);
    }
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body?.password === "string" ? body.password : "";
    const user = email ? await this.prisma.db.user.findUnique({ where: { email } }) : null;
    if (!user || !verifyPassword(password, user.passwordHash)) {
      loginFailures.set(address, !current || current.resetAt <= now
        ? { count: 1, resetAt: now + LOGIN_WINDOW_MS }
        : { ...current, count: current.count + 1 });
      throw new UnauthorizedException("Email or password did not match.");
    }
    loginFailures.delete(address);
    const expires = now + SESSION_SECONDS * 1_000;
    const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
    response.setHeader("Set-Cookie", `${SESSION_COOKIE}=${cookieValue({ userId: user.id, workspaceId: user.workspaceId, email: user.email, role: user.role, expires })}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_SECONDS}${secure}`);
    return { authenticated: true, email: user.email, expiresAt: new Date(expires).toISOString() };
  }

  @Get("session")
  session(@CurrentSession() session: SessionClaims) {
    return { authenticated: true, email: session.email, workspaceId: session.workspaceId };
  }

  @Post("logout")
  @HttpCode(200)
  logout(@Res({ passthrough: true }) response: HeaderResponse) {
    const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
    response.setHeader("Set-Cookie", `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`);
    return { authenticated: false };
  }

  @Post("workspaces")
  @HttpCode(201)
  async createWorkspace(
    @Body() body: { name?: unknown; email?: unknown; password?: unknown },
    @Res({ passthrough: true }) response: HeaderResponse,
  ) {
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body?.password === "string" ? body.password : "";
    if (name.length < 2 || name.length > 120 || !/^\S+@\S+\.\S+$/.test(email) || password.length < 12) {
      throw new HttpException("Provide a workspace name, valid email, and password of at least 12 characters.", HttpStatus.BAD_REQUEST);
    }
    const workspace = await this.prisma.db.$transaction(async (tx) => {
      const created = await tx.workspace.create({ data: { name } });
      await tx.user.create({ data: { email, passwordHash: hashPassword(password), role: "owner", workspaceId: created.id } });
      return created;
    });
    response.setHeader("Location", `/auth/workspaces/${workspace.id}`);
    return { workspaceId: workspace.id, name: workspace.name, ownerEmail: email };
  }
}
