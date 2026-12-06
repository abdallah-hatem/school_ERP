import { errorTunnel } from '@/lib/error-tracking/error-tunnel';

export const dynamic = 'force-dynamic';

/** `POST /error-reports`: the browser's error reports, forwarded to GlitchTip (`lib/error-tracking/error-tunnel.ts`). */
export function POST(req: Request): Promise<Response> {
  return errorTunnel(req);
}
