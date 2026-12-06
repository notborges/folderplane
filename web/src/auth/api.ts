import { getJson, invalidResponse, requestJson } from "../api/http";
import { isCSRF } from "../api/session";
import { isRecord } from "../lib/guards";

export interface User {
  id: string;
  username: string;
  role: "admin" | "user";
  status: "pending" | "active" | "disabled";
  mfa: boolean;
}

export interface Session {
  user: User | null;
  sessionId: string;
  kind: "preauth" | "mfa" | "enroll" | "full";
  csrf: string;
  expiresAt: string;
  freshAt: string;
}

export interface AccountContext {
  session: Session;
  grants: Record<string, "read" | "write">;
  mfaPolicy: "optional" | "admins" | "all";
  encrypted: boolean;
}

export function parseUser(value: unknown): User {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.username !== "string" ||
    (value.role !== "admin" && value.role !== "user") ||
    typeof value.mfa !== "boolean" ||
    (value.status !== "pending" && value.status !== "active" && value.status !== "disabled")
  )
    throw invalidResponse("account");
  return { id: value.id, username: value.username, role: value.role, status: value.status, mfa: value.mfa };
}

export function parseSession(value: unknown): Session {
  if (
    !isRecord(value) ||
    (value.kind !== "preauth" && value.kind !== "mfa" && value.kind !== "enroll" && value.kind !== "full") ||
    !isCSRF(value.csrf) ||
    typeof value.sessionId !== "string" ||
    typeof value.expiresAt !== "string" ||
    typeof value.freshAt !== "string"
  )
    throw invalidResponse("session");
  const session: Session = {
    kind: value.kind,
    csrf: value.csrf,
    sessionId: value.sessionId,
    expiresAt: value.expiresAt,
    freshAt: value.freshAt,
    user: value.kind === "preauth" ? null : parseUser(value.user),
  };
  return session;
}

export async function accountContext(signal?: AbortSignal): Promise<AccountContext> {
  const body = await getJson("/api/v1/auth/context", signal);
  if (
    !isRecord(body) ||
    !isRecord(body.grants) ||
    !["optional", "admins", "all"].includes(String(body.mfaPolicy)) ||
    typeof body.encrypted !== "boolean"
  )
    throw invalidResponse("account context");
  const grants: Record<string, "read" | "write"> = {};
  for (const [source, permission] of Object.entries(body.grants)) {
    if (permission !== "read" && permission !== "write") throw invalidResponse("source permissions");
    grants[source] = permission;
  }
  return {
    session: parseSession(body.session),
    grants,
    mfaPolicy: body.mfaPolicy as AccountContext["mfaPolicy"],
    encrypted: body.encrypted,
  };
}

export async function authenticate(
  action: "login" | "activate" | "mfa" | "reauthenticate",
  fields: Record<string, string>,
): Promise<Session> {
  const body = await requestJson("POST", `/api/v1/auth/${action}`, { body: fields });
  if (!isRecord(body)) throw invalidResponse("authentication response");
  return parseSession(body.session);
}

export async function startFactor(): Promise<{ secret: string; uri: string }> {
  const body = await requestJson("POST", "/api/v1/auth/factor/start", { body: {} });
  if (!isRecord(body) || typeof body.secret !== "string" || typeof body.uri !== "string")
    throw invalidResponse("authenticator setup");
  return { secret: body.secret, uri: body.uri };
}

export async function confirmFactor(code: string): Promise<{ session: Session; codes: string[] }> {
  const body = await requestJson("POST", "/api/v1/auth/factor/confirm", { body: { code } });
  if (!isRecord(body) || !Array.isArray(body.codes) || !body.codes.every((code) => typeof code === "string"))
    throw invalidResponse("authenticator confirmation");
  return { session: parseSession(body.session), codes: body.codes as string[] };
}
