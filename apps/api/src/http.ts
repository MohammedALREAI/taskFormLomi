import {
  BadRequestException,
  HttpException,
  HttpStatus,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import { parseRequest, type RequestSchema } from "@app/core";

export const MAX_PDF_BYTES = 10 * 1024 * 1024;
const UPLOAD_WINDOW_MS = 15 * 60 * 1_000;
const MAX_UPLOADS_PER_WINDOW = 12;
const uploadAttempts = new Map<string, { count: number; resetAt: number }>();

interface RequestAddress {
  ip?: string;
  socket?: { remoteAddress?: string };
}

/** Rejects upload requests before Multer buffers the file in memory. */
export class UploadRateGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<RequestAddress>();
    const response = context.switchToHttp().getResponse<{ setHeader(name: string, value: string): void }>();
  const address = request.ip ?? request.socket?.remoteAddress ?? "unknown";
  const now = Date.now();
  const current = uploadAttempts.get(address);
  if (current && current.resetAt > now && current.count >= MAX_UPLOADS_PER_WINDOW) {
    response.setHeader("Retry-After", String(Math.max(1, Math.ceil((current.resetAt - now) / 1_000))));
    throw new HttpException("Upload limit reached. Try again later.", HttpStatus.TOO_MANY_REQUESTS);
  }
  uploadAttempts.set(address, !current || current.resetAt <= now
    ? { count: 1, resetAt: now + UPLOAD_WINDOW_MS }
    : { ...current, count: current.count + 1 });
  if (uploadAttempts.size > 10_000) {
    for (const [key, value] of uploadAttempts) if (value.resetAt <= now) uploadAttempts.delete(key);
  }
    return true;
  }
}

/** The parts of a multer upload this API uses. */
export interface UploadedPdf {
  originalname: string;
  buffer: Buffer;
  size: number;
}

export function requireBody<T>(schema: RequestSchema<T>, body: unknown): T {
  const parsed = parseRequest(schema, body ?? {});
  if (!parsed.ok) throw new BadRequestException(parsed.error);
  return parsed.data;
}

/** Checks that an upload is present and is a PDF, and returns bytes Prisma can store. */
export function requirePdf(file: UploadedPdf | undefined): { fileName: string; pdf: Uint8Array<ArrayBuffer> } {
  if (!file || file.size === 0) throw new BadRequestException('Attach a PDF in the "file" field.');
  if (file.buffer.subarray(0, 5).toString("latin1") !== "%PDF-") {
    throw new BadRequestException(`${file.originalname} is not a PDF.`);
  }
  const fileName = Array.from(file.originalname)
    .filter((character) => {
      const code = character.charCodeAt(0);
      return code > 0x1f && code !== 0x7f;
    })
    .join("")
    .replace(/[\\/]/g, "_")
    .trim()
    .slice(-180) || "document.pdf";
  return { fileName, pdf: new Uint8Array(file.buffer) };
}

export function parseVersion(raw: string | undefined): number | undefined {
  if (raw === undefined || raw === "") return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) throw new BadRequestException("version must be a positive integer.");
  return n;
}
