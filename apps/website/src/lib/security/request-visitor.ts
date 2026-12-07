import 'server-only';
import { headers } from 'next/headers';
import { visitorIp } from './visitor-ip';

/** The visitor's IP for the request being rendered (`visitorIp`), for the ERP's `X-Applicant-Ip`. */
export async function requestVisitorIp(): Promise<string | null> {
  return visitorIp(await headers());
}
