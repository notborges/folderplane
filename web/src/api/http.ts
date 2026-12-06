import { isRecord } from "../lib/guards";
import {
  currentGeneration,
  invalidateSession,
  isCSRF,
  requestScope,
  requestVerification,
  setCSRF,
  withSessionCookie,
} from "./session";

/** A failed API request, carrying the server's error code when it sent one. */
export class RequestError extends Error {
  readonly code: string;
  readonly status: number;
  readonly body: unknown;

  constructor(message: string, code: string, status: number, body: unknown = null) {
    super(message);
    this.name = "RequestError";
    this.code = code;
    this.status = status;
    this.body = body;
  }
}

type Method = "GET" | "POST" | "PUT" | "DELETE";

/**
 * Sends a JSON request and returns the parsed body (null for 204). Network
 * failures and error responses become RequestErrors with readable messages.
 */
export async function requestJson(
  method: Method,
  url: string,
  options: { body?: unknown; signal?: AbortSignal } = {},
): Promise<unknown> {
  return sendJson(method, url, options, true);
}

async function sendJson(
  method: Method,
  url: string,
  options: { body?: unknown; signal?: AbortSignal },
  canVerify: boolean,
): Promise<unknown> {
  const scope = requestScope();
  const signal = options.signal ? AbortSignal.any([options.signal, scope.signal]) : scope.signal;
  const cookieRequest = changesSessionCookie(method, url);
  const receive = async () => {
    signal.throwIfAborted();
    const sentCSRF = requestScope().csrf;
    const headers: Record<string, string> = { Accept: "application/json" };
    if (method !== "GET" && sentCSRF) headers["X-CSRF-Token"] = sentCSRF;
    const init: RequestInit = { method, headers, signal };
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(options.body);
    }
    let response: Response;
    try {
      response = await fetch(url, init);
    } catch (error) {
      if (signal.aborted) throw error;
      throw new RequestError("Couldn't reach the Folderplane server.", "network", 0);
    }
    if (scope.generation !== currentGeneration())
      throw new RequestError("The account session changed.", "session_changed", 401);
    let body: unknown = null;
    if (response.status !== 204) {
      try {
        body = await response.json();
      } catch (error) {
        if (signal.aborted) throw error;
        if (!response.ok) throw unavailableResponse(response.status);
        throw new RequestError(
          "This address isn't serving the Folderplane API. Check the server address and try again.",
          "invalid_response",
          response.status,
        );
      }
    }
    if (scope.generation !== currentGeneration())
      throw new RequestError("The account session changed.", "session_changed", 401);
    if (cookieRequest && response.ok && isRecord(body) && isRecord(body.session) && isCSRF(body.session.csrf))
      setCSRF(body.session.csrf);
    return { response, body, sentCSRF };
  };
  // Release the cookie queue before asking for fresh verification: that flow
  // sends its own request and would otherwise wait behind itself.
  const { response, body, sentCSRF } = await (cookieRequest ? withSessionCookie(signal, receive) : receive());

  if (!response.ok) {
    const error = isRecord(body) && isRecord(body.error) ? body.error : {};
    const message = typeof error.message === "string" ? error.message : unavailableResponse(response.status).message;
    const code = typeof error.code === "string" ? error.code : `http_${response.status}`;
    if (code === "reauthentication_required" && canVerify) {
      const verified = requestVerification(() => sendJson(method, url, options, false));
      if (verified) return verified;
    }
    if (code === "sign_in_required" && sentCSRF === requestScope().csrf) invalidateSession();
    throw new RequestError(message, code, response.status, body);
  }
  if (scope.generation !== currentGeneration())
    throw new RequestError("The account session changed.", "session_changed", 401);
  return body;
}

function changesSessionCookie(method: Method, url: string): boolean {
  return (
    url.startsWith("/api/v1/auth/") ||
    url === "/api/v1/account/activity" ||
    url === "/api/v1/account/password" ||
    (method === "DELETE" && url.startsWith("/api/v1/account/sessions/")) ||
    (method !== "GET" && (url.startsWith("/api/v1/admin/users/") || url === "/api/v1/admin/policy"))
  );
}

function unavailableResponse(status: number): RequestError {
  let message = `The request failed (${status}).`;
  if (status >= 500) message = "Couldn't reach the Folderplane server. Check that it's running, then try again.";
  if (status === 404)
    message =
      "The Folderplane API wasn't found at this address. Check the address and restart the server with the current version.";
  return new RequestError(message, `http_${status}`, status);
}

export function getJson(url: string, signal?: AbortSignal): Promise<unknown> {
  return requestJson("GET", url, signal ? { signal } : {});
}

export function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function invalidResponse(what: string): RequestError {
  return new RequestError(`The server returned an invalid ${what}.`, "invalid_response", 200);
}
