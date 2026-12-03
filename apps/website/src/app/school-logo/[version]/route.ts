import type { NextRequest } from 'next/server';
import { logoResponse, serveSchoolLogo } from '@/lib/school-logo';
import { visitorIp } from '@/lib/visitor-ip';

export const dynamic = 'force-dynamic';

/** `/school-logo-<version>.png` (rewritten here by next.config.ts): the school's logo, `lib/school-logo.ts`. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ version: string }> }): Promise<Response> {
  const { version } = await params;
  return logoResponse(await serveSchoolLogo(version, visitorIp(req.headers)));
}
