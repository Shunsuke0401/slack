import { loadConfig } from "./config.js";

export interface ApiCallOptions {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  path: string;
  body?: unknown;
  authHeader?: string;
  /** Treat 202 as a non-error pending state and return its body. */
  allowPending?: boolean;
}

export interface ApiResponse<T> {
  ok: boolean;
  status: number;
  data: T | { code: string; message: string };
}

export async function callApi<T = unknown>({ method = "GET", path, body, authHeader, allowPending }: ApiCallOptions): Promise<ApiResponse<T>> {
  const config = loadConfig();
  const url = `${config.API_BASE_URL}${path}`;

  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (authHeader) headers["Authorization"] = authHeader;

  const res = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const status = res.status;
  let data: unknown = null;
  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    data = await res.json();
  } else {
    data = { code: "INTERNAL", message: `Unexpected ${status} response` };
  }

  const ok = res.ok || (allowPending === true && status === 202);
  return { ok, status, data: data as T | { code: string; message: string } };
}
