import type { NextRequest } from 'next/server';
import { logoResponse, serveSchoolLogo } from '@/lib/erp/school-logo';
import { visitorIp } from '@/lib/security/visitor-ip';

export const dynamic = 'force-dynamic';

/** `/school-logo-<version>.png` (rewritten here by next.config.ts): the school's logo, `lib/erp/school-logo.ts`. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ version: string }> }): Promise<Response> {
  const { version } = await params;
  return logoResponse(await serveSchoolLogo(version, visitorIp(req.headers)));
}
