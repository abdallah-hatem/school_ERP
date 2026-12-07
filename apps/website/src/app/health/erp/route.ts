import { erpHealth } from '@/lib/erp/erp-health';

export const dynamic = 'force-dynamic';

/**
 * `/health/erp`: the website reaches the ERP with its key and gets a valid answer (the uptime
 * monitor). 200 `{ status: 'ok' }`, else 503 `{ status: 'unavailable' }` — the reason is logged,
 * never shown.
 */
export async function GET(): Promise<Response> {
  const ok = await erpHealth();
  return Response.json(
    { status: ok ? 'ok' : 'unavailable' },
    { status: ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } },
  );
}
