import { vi } from 'vitest';
import { HttpResponse, type JsonBodyType } from 'msw';
import {
  can,
  type ApiError,
  type ErrorCode,
  type MemberRole,
  type Permission,
} from '@mirhalgo/shared';

/*
 * Shared pieces of the company API fakes (test-only stand-ins for the REAL API, MW_005 +
 * MW_006): the `{ ok, data }` responses, the Bearer token claims, and the server-side
 * membership + permission check every company endpoint does (MW_006 §3.1, §14).
 */

export const ok = (data: JsonBodyType, status = 200) =>
  HttpResponse.json({ ok: true, data }, { status });
export const fail = (status: number, code: ErrorCode) =>
  HttpResponse.json<ApiError>({ ok: false, error: { code, message: code } }, { status });

/** The JWT-shaped test token: `sub`, `email` and the role (no signature check). */
export function claims(request: Request): { sub: string; email: string; role: unknown } | null {
  const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  const payload = token?.split('.')[1];
  if (!payload) return null;
  try {
    const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as {
      sub?: string;
      email?: string;
      app_metadata?: { role?: unknown };
    };
    return json.sub
      ? { sub: json.sub, email: json.email ?? '', role: json.app_metadata?.role }
      : null;
  } catch {
    return null;
  }
}

export type RouteCtx = { accountId: string; email: string; role: MemberRole };
type Params = Record<string, string | readonly string[] | undefined>;

/**
 * Wraps a company endpoint like the API does: 401 without a token, 403 for a non-company or
 * a member whose role lacks `permission` (the current role is read on every call, so a test
 * can switch it with `helpers.setRole`).
 */
export function companyRoute(
  currentRole: () => MemberRole,
  permission: Permission,
  handler: (
    ctx: RouteCtx,
    request: Request,
    params: Record<string, string>,
  ) => Promise<Response> | Response,
) {
  return ({ request, params }: { request: Request; params: Params }) => {
    const who = claims(request);
    if (!who) return fail(401, 'UNAUTHORIZED');
    if (who.role !== 'company') return fail(403, 'FORBIDDEN');
    const role = currentRole();
    if (!can(role, permission)) return fail(403, 'FORBIDDEN');
    return handler(
      { accountId: who.sub, email: who.email, role },
      request,
      params as Record<string, string>,
    );
  };
}

/**
 * Multipart uploads in jsdom: Node's fetch (undici) cannot serialise jsdom's `File` (it sends
 * "[object Blob]") and its parser rejects files that are not the global `File`. Call this in
 * `beforeAll` of a test that uploads: it swaps in Node's `File` and `FormData` (restore with
 * `vi.unstubAllGlobals()`). user-event's `upload` accepts them as they are.
 */
export async function stubNodeMultipart() {
  const { File: NodeFile } = await import('node:buffer');
  const NodeFormData = (await new Response(new URLSearchParams()).formData()).constructor;
  vi.stubGlobal('File', NodeFile);
  vi.stubGlobal('FormData', NodeFormData);
}

/** The multipart body of an upload endpoint (fields + the optional `file`). */
export async function formOf(request: Request) {
  const form = await request.formData().catch(() => null);
  const field = (name: string) => {
    const value = form?.get(name);
    return typeof value === 'string' ? value : undefined;
  };
  const file = form?.get('file');
  return { field, file: file instanceof File ? file : null };
}
