// Typed HTTP client against the read-only API. Base URL configurable via
// VITE_API_BASE. Default `/api`: the Vite dev server proxies /api -> the real
// API (see vite.config.ts). This way the frontend uses its own origin and works
// the same locally as from another LAN device, with no CORS or hardcoded IP.

export const API_BASE: string =
  import.meta.env.VITE_API_BASE ?? "/api";

export type QueryParams = Record<
  string,
  string | number | boolean | null | undefined
>;

export function buildQuery(params: QueryParams): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === null || v === undefined || v === "") continue;
    sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

/** A failed API call, with the HTTP status and the server's explanation. */
export class ApiError extends Error {
  status: number;
  detail: string;
  constructor(status: number, detail: string, path: string) {
    super(`HTTP ${status} on ${path}${detail ? ` — ${detail}` : ""}`);
    this.status = status;
    this.detail = detail;
  }
}

/**
 * What to tell the analyst when a request fails: the cause in plain words.
 * Validation messages from the server (4xx with a detail) are specific to what
 * they asked, so they are shown as is; server and network failures are not.
 */
export function errorText(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status >= 500) return "The server couldn't load this. Try again in a moment.";
    if (error.detail) return error.detail;
    return error.status === 404 ? "This isn't available." : "This request wasn't accepted.";
  }
  if (error instanceof TypeError) return "Can't reach the server. Check the connection and try again.";
  return "Something went wrong loading this. Try again.";
}

export async function getJSON<T>(path: string): Promise<T> {
  const res = await fetch(API_BASE + path);
  if (!res.ok) {
    let detail = "";
    try {
      const body = await res.json();
      detail = typeof body?.detail === "string" ? body.detail : JSON.stringify(body?.detail ?? "");
    } catch {
      /* no JSON body */
    }
    throw new ApiError(res.status, detail, path);
  }
  return res.json() as Promise<T>;
}
