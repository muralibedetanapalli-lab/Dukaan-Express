"use client";

import { noteSlow } from "./slow-log";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

type Body = object | FormData | null | undefined;

/** No answer in time. Not an ApiError: the server may or may not have received the request. */
export class SlowError extends Error {}

/** Typed fetch for /api/v1 that unwraps `{ data }` and throws ApiError for `{ error }`. */
export async function api<T = unknown>(
  path: string,
  opts: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: Body; headers?: Record<string, string>; /** Give up after this long. Reading data: 45 s. Sending has no limit unless set. */ timeoutMs?: number } = {},
): Promise<T> {
  const method = opts.method ?? (opts.body ? "POST" : "GET");
  const timeoutMs = opts.timeoutMs ?? (method === "GET" ? 45_000 : null);
  if (!timeoutMs) return request<T>(path, method, opts);
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), timeoutMs);
  try {
    return await request<T>(path, method, opts, stop.signal);
  } catch (e) {
    if (!stop.signal.aborted) throw e;
    noteSlow({ id: `${Date.now()}-${path}`, what: "request", path: path.split("?")[0], ms: timeoutMs, done: false });
    throw new SlowError("The internet is too slow. Please try again");
  } finally {
    clearTimeout(timer);
  }
}

async function request<T>(path: string, method: string, opts: { body?: Body; headers?: Record<string, string> }, signal?: AbortSignal): Promise<T> {
  const isForm = opts.body instanceof FormData;
  const res = await fetch(`/api/v1${path}`, {
    method,
    signal,
    headers: { ...(isForm || !opts.body ? {} : { "Content-Type": "application/json" }), ...(opts.headers ?? {}) },
    body: isForm ? (opts.body as FormData) : opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: "same-origin",
  });
  const json = (await res.json().catch((e) => {
    if (signal?.aborted) throw e;
    return null;
  })) as { data?: T; error?: { code: string; message: string; details?: unknown } } | null;
  if (!res.ok || json?.error) {
    if (res.status === 401 && typeof window !== "undefined" && !path.startsWith("/auth")) {
      const next = encodeURIComponent(window.location.pathname + window.location.search);
      const staff = window.location.pathname.startsWith("/admin") || window.location.pathname.startsWith("/shop");
      window.location.href = `${staff ? "/login/staff" : "/login"}?next=${next}`;
    }
    throw new ApiError(res.status, json?.error?.code ?? "HTTP_ERROR", json?.error?.message ?? `Request failed (${res.status})`, json?.error?.details);
  }
  return json?.data as T;
}

export function errorMessage(e: unknown) {
  return e instanceof Error ? e.message : "Something went wrong";
}
