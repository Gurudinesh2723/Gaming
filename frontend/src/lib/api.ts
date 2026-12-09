/** Thin API client. All official data comes from the backend; never compute results client-side. */
const TOKEN_KEY = 'vortrix.token';

export function getToken(): string | null {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
}
export function setToken(t: string | null) {
  try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string, public details?: any) { super(message); }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; timeoutMs?: number } = {}): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  // never let a hung request leave a page stuck on a spinner: abort after a timeout → error + retry UI
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), opts.timeoutMs ?? (opts.body || (opts.method && opts.method !== 'GET') ? 60000 : 20000)) : undefined;
  let res: Response;
  let text: string;
  try {
    res = await fetch(`/api${path}`, {
      method: opts.method ?? (opts.body ? 'POST' : 'GET'),
      headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      signal: ctrl?.signal,
    });
    text = await res.text();
  } catch (e) {
    if (ctrl?.signal.aborted) throw new ApiError(0, 'The server took too long to respond. Please try again.');
    throw new ApiError(0, 'Network error. Check your connection and try again.');
  } finally {
    if (timer) clearTimeout(timer);
  }
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch {
    // e.g. an HTML error page from a proxy while the API restarts
    throw new ApiError(res.status, res.ok ? 'Unexpected response from the server.' : `Server unavailable (${res.status}). Please try again.`);
  }
  if (!res.ok) throw new ApiError(res.status, data?.error ?? res.statusText, data?.code, data?.details);
  return data as T;
}

/** Subscribe to a server-sent-events endpoint. Returns unsubscribe. */
export function sse(path: string, handlers: Record<string, (data: any) => void>): () => void {
  const es = new EventSource(`/api${path}`);
  for (const [evt, fn] of Object.entries(handlers)) {
    es.addEventListener(evt, (e) => fn(JSON.parse((e as MessageEvent).data)));
  }
  return () => es.close();
}
