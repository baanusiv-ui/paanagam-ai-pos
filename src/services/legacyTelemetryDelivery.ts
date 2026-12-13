export type LegacyTelemetryDelivery =
  | { ok: true; statusCode: 200; deliveryStatus: 'acknowledged' }
  | { ok: false; statusCode: 502 | 503; deliveryStatus: 'unconfigured' | 'rejected' | 'unconfirmed'; error: string };

export async function deliverLegacyTelemetry(params: {
  endpointUrl: string;
  configured: boolean;
  headers: Record<string, string>;
  body: string;
}, transport: typeof fetch = fetch): Promise<LegacyTelemetryDelivery> {
  if (!params.configured || !params.endpointUrl.trim()) {
    return { ok: false, statusCode: 503, deliveryStatus: 'unconfigured', error: 'Intelligence telemetry destination or signing credential is not configured.' };
  }
  let target: URL;
  try {
    const origin = new URL(params.endpointUrl);
    if (origin.protocol !== 'https:' || origin.username || origin.password || origin.search || origin.hash || origin.pathname !== '/') throw new Error('Invalid origin');
    target = new URL('/api/hub/telemetry', origin);
  } catch {
    return { ok: false, statusCode: 503, deliveryStatus: 'unconfigured', error: 'Intelligence telemetry requires an HTTPS origin.' };
  }
  try {
    // An ambiguous POST response is not safe to retry without durable idempotency.
    const response = await transport(target, { method: 'POST', headers: params.headers, body: params.body, redirect: 'error', signal: AbortSignal.timeout(15000), cache: 'no-store' });
    if (!response.ok) return { ok: false, statusCode: 502, deliveryStatus: 'rejected', error: 'Intelligence telemetry destination returned HTTP ' + response.status + '.' };
    const acknowledgement: unknown = await response.json().catch(() => null);
    if (!acknowledgement || typeof acknowledgement !== 'object' || (acknowledgement as Record<string, unknown>).ok !== true) {
      return { ok: false, statusCode: 502, deliveryStatus: 'unconfirmed', error: 'Intelligence telemetry destination did not explicitly acknowledge the request.' };
    }
    return { ok: true, statusCode: 200, deliveryStatus: 'acknowledged' };
  } catch {
    return { ok: false, statusCode: 503, deliveryStatus: 'unconfirmed', error: 'Intelligence telemetry delivery could not be confirmed; no automatic resend was attempted.' };
  }
}
