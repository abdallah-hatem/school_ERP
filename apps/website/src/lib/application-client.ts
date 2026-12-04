import { applyRoute, formTokenRoute, type ApplyAnswer, type FormTokenAnswer } from './apply-contract';

/*
 * The application form's two requests from the browser, to this site's own routes only (CSP
 * `connect-src 'self'`): the form token when the form opens, and the submission. Never throws: a
 * network failure or an answer that isn't the route's JSON is "unavailable" — the form keeps the
 * typed answers and says it couldn't send.
 */

export async function fetchFormToken(publicId: string): Promise<FormTokenAnswer> {
  try {
    const res = await fetch(formTokenRoute(publicId), { cache: 'no-store', credentials: 'same-origin' });
    const body = (await res.json()) as FormTokenAnswer;
    return body && typeof body === 'object' ? body : { result: 'unavailable' };
  } catch {
    return { result: 'unavailable' };
  }
}

const RESULTS = new Set<ApplyAnswer['result']>([
  'received',
  'form-expired',
  'fields',
  'notice-changed',
  'cv',
  'closed',
  'too-many',
  'forbidden',
  'unavailable',
]);

export async function postApplication(publicId: string, body: FormData): Promise<ApplyAnswer> {
  try {
    const res = await fetch(applyRoute(publicId), { method: 'POST', body, cache: 'no-store', credentials: 'same-origin' });
    const answer = (await res.json()) as ApplyAnswer;
    return answer && typeof answer === 'object' && RESULTS.has(answer.result) ? answer : { result: 'unavailable' };
  } catch {
    return { result: 'unavailable' };
  }
}
