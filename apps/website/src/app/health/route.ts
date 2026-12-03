export const dynamic = 'force-dynamic';

/** `/health`: the website itself is up (Coolify's health check). Doesn't reach the ERP — `/health/erp` does. */
export function GET(): Response {
  return Response.json({ status: 'ok' }, { headers: { 'Cache-Control': 'no-store' } });
}
