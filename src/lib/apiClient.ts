let inMemoryBearerToken: string | null = null;
let inMemoryTokenExpiresAt = 0;

export function setApiSessionToken(token: string | null, expiresInSeconds = 3600): void {
  inMemoryBearerToken = token;
  inMemoryTokenExpiresAt = token ? Date.now() + expiresInSeconds * 1000 : 0;
}

export function clearApiSessionToken(): void {
  inMemoryBearerToken = null;
  inMemoryTokenExpiresAt = 0;
}

export function getApiSessionToken(): string | null {
  if (!inMemoryBearerToken) return null;
  if (inMemoryTokenExpiresAt && Date.now() >= inMemoryTokenExpiresAt - 15_000) {
    return null;
  }
  return inMemoryBearerToken;
}

export function getApiAuthHeaders(extraHeaders?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extraHeaders || {}) };
  const token = getApiSessionToken();
  if (token && !headers.Authorization && !headers.authorization) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export async function apiFetch(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  const mergedHeaders = getApiAuthHeaders(
    (init.headers as Record<string, string> | undefined) || undefined
  );
  return fetch(input, {
    ...init,
    headers: mergedHeaders,
  });
}

export async function establishApiSession(params: {
  idToken?: string;
  demoRole?: string;
  demoUid?: string;
  branchId?: string;
}, storeToken = true): Promise<{ ok: boolean; token?: string; role?: string; branchId?: string; expiresInSeconds?: number; error?: string }> {
  try {
    const resp = await fetch('/api/auth/session', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Paanagam-Source': 'paanagam-pos-ui',
      },
      body: JSON.stringify(params),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      token?: string;
      expiresInSeconds?: number;
      role?: string;
      branchId?: string;
      error?: string;
    };
    if (resp.ok && data.ok && data.token) {
      if (storeToken) setApiSessionToken(data.token, data.expiresInSeconds || 3600);
      return { ok: true, token: data.token, role: data.role, branchId: data.branchId, expiresInSeconds: data.expiresInSeconds };
    }
    return { ok: false, error: data.error || `HTTP ${resp.status}` };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to establish API session',
    };
  }
}
