import { HttpStatus } from '@nestjs/common';
import { CV_UPLOAD, ErrorCode, WEBSITE_APPLICATION_UPLOAD } from '@school-erp/shared';
import busboy from 'busboy';
import type { IncomingHttpHeaders } from 'node:http';
import { Transform, type Readable, type TransformCallback } from 'node:stream';
import { CodedException } from '../../../common/errors/coded.exception';

/*
 * The submission's multipart body (spec → `POST /jobs/:publicId/applications`), read as a stream:
 * the JSON part `application` (a text field, or a file part of JSON — what `FormData` with a `Blob`
 * sends) and the file part `cv`. Nothing touches the disk here: the intake service stores the CV
 * once every check passed.
 *
 * Caps, without ever holding more than they allow in memory:
 * - **the whole body**: at most the CV's 5 MB + 64 KB. A larger `Content-Length` is refused before
 *   a byte is read; a body that grows past it while streaming (no length, or a wrong one) stops
 *   being read there. Both → 413 `FILE_TOO_LARGE` at once: a transport limit, like the website's
 *   own `Content-Length` check, that no honest submission reaches;
 * - **the CV**: kept up to 5,242,880 + 1 bytes — enough for intake to answer 413 for one byte too
 *   many **in G-9's order** (after the job's 404 / 409), never more;
 * - **the JSON part**: at most 64 KB; more, or not JSON → `applicationProblem` (400 on `application`,
 *   again after the job's checks).
 * A body that isn't multipart, or is malformed, is read to its end (within the cap) and reported
 * as `applicationProblem: 'missing'` / `'invalid'`, so it too is refused after the job's checks.
 */

export const UPLOAD_LIMITS = {
  bodyMaxBytes: WEBSITE_APPLICATION_UPLOAD.bodyMaxBytes,
  applicationMaxBytes: WEBSITE_APPLICATION_UPLOAD.applicationMaxBytes,
  /** One byte past the CV's limit: enough to know it is too large. */
  cvKeepBytes: CV_UPLOAD.maxBytes + 1,
} as const;

/** What went wrong with the JSON part, if anything. */
export type ApplicationProblem = 'missing' | 'invalid' | 'too-large';

/** The body as read: the parsed JSON part (or why there is none) and the CV's bytes. */
export interface ApplicationUpload {
  application: unknown;
  applicationProblem: ApplicationProblem | null;
  /** Null: no CV part (or an empty one). At most `cvKeepBytes` long. */
  cv: Buffer | null;
}

export type UploadLimits = { [K in keyof typeof UPLOAD_LIMITS]: number };

/** The 413 for a body past the whole-body cap. */
export function bodyTooLarge(): CodedException {
  return new CodedException(HttpStatus.PAYLOAD_TOO_LARGE, ErrorCode.FILE_TOO_LARGE);
}

/** The declared `Content-Length`, or null when absent or not a plain number. */
export function declaredLength(headers: IncomingHttpHeaders): number | null {
  const raw = headers['content-length'];
  return typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : null;
}

/** Collects a stream's bytes up to `keep`; the rest is read and dropped. */
class Collector {
  private readonly chunks: Buffer[] = [];
  private bytes = 0;
  overflowed = false;

  constructor(private readonly keep: number) {}

  push(chunk: Buffer): void {
    const room = this.keep - this.bytes;
    if (room <= 0) {
      this.overflowed = true;
      return;
    }
    const part = chunk.length > room ? chunk.subarray(0, room) : chunk;
    if (part.length < chunk.length) this.overflowed = true;
    this.chunks.push(part);
    this.bytes += part.length;
  }

  buffer(): Buffer {
    return Buffer.concat(this.chunks, this.bytes);
  }
}

/** Counts the bytes flowing through and fails the stream once they pass `max`. */
class ByteCap extends Transform {
  private seen = 0;
  constructor(private readonly max: number) {
    super();
  }
  override _transform(chunk: Buffer, _enc: BufferEncoding, done: TransformCallback): void {
    this.seen += chunk.length;
    if (this.seen > this.max) done(bodyTooLarge());
    else done(null, chunk);
  }
}

function parseJson(text: Buffer | string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(typeof text === 'string' ? text : text.toString('utf8')) as unknown };
  } catch {
    // not reported: JSON the applicant's website sent malformed is their 400, not our bug.
    return { ok: false };
  }
}

/**
 * Reads the submission's body from `req` (see the file's comment). Resolves with what it found;
 * rejects with 413 `FILE_TOO_LARGE` past the whole-body cap, and with 400 `VALIDATION_FAILED` when
 * the caller went away mid-body (nobody is left to answer then).
 */
export function readApplicationUpload(
  req: Readable & { headers: IncomingHttpHeaders },
  limits: UploadLimits = UPLOAD_LIMITS,
): Promise<ApplicationUpload> {
  const length = declaredLength(req.headers);
  if (length !== null && length > limits.bodyMaxBytes) return Promise.reject(bodyTooLarge());

  return new Promise<ApplicationUpload>((resolve, reject) => {
    const cap = new ByteCap(limits.bodyMaxBytes);
    let settled = false;
    const finish = (outcome: { ok: true; value: ApplicationUpload } | { ok: false; error: unknown }) => {
      if (settled) return;
      settled = true;
      req.unpipe(cap);
      if (outcome.ok) resolve(outcome.value);
      else reject(outcome.error instanceof Error ? outcome.error : new Error(String(outcome.error)));
    };
    cap.on('error', (error) => finish({ ok: false, error }));
    // The caller went away mid-body: nobody is left to answer, but the guard still ends cleanly.
    const goneAway = () =>
      finish({ ok: false, error: new CodedException(HttpStatus.BAD_REQUEST, ErrorCode.VALIDATION_FAILED) });
    req.on('aborted', goneAway);
    req.on('error', goneAway);

    const notMultipart = () => {
      // Not multipart (or no boundary): read it to its end within the cap, then refuse it later. A
      // JSON or form body was already read by the app's body parser: nothing is left to read.
      if (req.readableEnded) {
        finish({ ok: true, value: { application: undefined, applicationProblem: 'missing', cv: null } });
        return;
      }
      cap.on('end', () => finish({ ok: true, value: { application: undefined, applicationProblem: 'missing', cv: null } }));
      req.pipe(cap);
      cap.resume();
    };
    const type = req.headers['content-type'];
    if (typeof type !== 'string' || !/^multipart\/form-data\s*;/i.test(type)) {
      notMultipart();
      return;
    }

    let parser: busboy.Busboy;
    try {
      parser = busboy({
        headers: req.headers,
        limits: {
          // One byte past the limit: busboy flags a value of exactly its limit as truncated.
          fieldSize: limits.applicationMaxBytes + 1,
          fields: 4,
          files: 4,
          parts: 8,
          headerPairs: 20,
          fileSize: Math.max(limits.cvKeepBytes, limits.applicationMaxBytes + 1),
        },
      });
    } catch {
      // not reported: a body that isn't multipart is answered 400.
      notMultipart();
      return;
    }

    let application: unknown;
    let applicationProblem: ApplicationProblem | null = 'missing';
    let cv: Collector | null = null;
    let malformed = false;
    const pending: Promise<void>[] = [];

    const takeApplication = (raw: Buffer | string, truncated: boolean) => {
      if (applicationProblem !== 'missing') return; // the first one counts
      if (truncated) {
        applicationProblem = 'too-large';
        return;
      }
      const parsed = parseJson(raw);
      if (parsed.ok) {
        application = parsed.value;
        applicationProblem = null;
      } else {
        applicationProblem = 'invalid';
      }
    };

    parser.on('field', (name, value, info) => {
      if (name === WEBSITE_APPLICATION_UPLOAD.applicationPart) takeApplication(value, info.valueTruncated || Buffer.byteLength(value) > limits.applicationMaxBytes);
    });

    parser.on('file', (name, stream) => {
      // A malformed body fails the part's stream too: the parser's own error answers it.
      stream.on('error', () => undefined);
      if (name === WEBSITE_APPLICATION_UPLOAD.cvPart && !cv) {
        const collector = new Collector(limits.cvKeepBytes);
        cv = collector;
        stream.on('data', (chunk: Buffer) => collector.push(chunk));
        pending.push(new Promise<void>((done) => stream.on('close', () => done())));
        return;
      }
      if (name === WEBSITE_APPLICATION_UPLOAD.applicationPart) {
        const collector = new Collector(limits.applicationMaxBytes);
        stream.on('data', (chunk: Buffer) => collector.push(chunk));
        pending.push(
          new Promise<void>((done) =>
            stream.on('close', () => {
              takeApplication(collector.buffer(), collector.overflowed);
              done();
            }),
          ),
        );
        return;
      }
      stream.resume(); // any other part is read and dropped
    });

    parser.on('error', () => {
      // A malformed body: nothing read from it is trusted. The rest is read and dropped (within the
      // cap), then it is refused — after the job's checks, like any other bad field.
      malformed = true;
      cap.unpipe(parser);
      const invalid = () =>
        finish({ ok: true, value: { application: undefined, applicationProblem: 'invalid', cv: null } });
      if (cap.readableEnded) invalid();
      else {
        cap.once('end', invalid);
        cap.resume();
      }
    });

    parser.on('close', () => {
      if (malformed) return; // answered by the error's drain above
      // eslint-disable-next-line local/no-detached-promise -- a stream callback: this chain only settles the upload's own promise, which the guard awaits
      Promise.all(pending)
        .then(() => {
          const kept = cv ? cv.buffer() : null;
          finish({
            ok: true,
            value: { application, applicationProblem, cv: kept && kept.length > 0 ? kept : null },
          });
        })
        // Never expected (the parts' promises only resolve): the upload rejects with it, the request
        // answers 500 and error tracking reports it there.
        // not reported: handed to the upload's own rejection, reported as the request's 500
        .catch((error: unknown) => finish({ ok: false, error }));
    });

    req.pipe(cap).pipe(parser);
  });
}
