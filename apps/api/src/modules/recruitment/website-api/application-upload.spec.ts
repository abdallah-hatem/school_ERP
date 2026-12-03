import { CV_UPLOAD, ErrorCode, WEBSITE_APPLICATION_UPLOAD } from '@school-erp/shared';
import type { IncomingHttpHeaders } from 'node:http';
import { Readable } from 'node:stream';
import { CodedException } from '../../../common/errors/coded.exception';
import { readApplicationUpload, UPLOAD_LIMITS, type UploadLimits } from './application-upload';

/*
 * The submission's body, read as a stream (plan T9; spec → Abuse → CV checks, G-12): the whole-body
 * cap (5 MB + 64 KB), the CV kept to one byte past its limit, the JSON part's 64 KB, and every
 * malformed body reported for intake to refuse after the job's checks (G-9).
 */

const BOUNDARY = '----e2eBoundary7MA4YWxkTrZu0gW';

interface Part {
  name: string;
  value: Buffer | string;
  filename?: string;
  type?: string;
}

/** A multipart/form-data body, as a browser's `FormData` (or the website's server) sends it. */
function multipart(parts: Part[], { close = true } = {}): Buffer {
  const chunks: Buffer[] = [];
  for (const p of parts) {
    const disposition = `form-data; name="${p.name}"${p.filename ? `; filename="${p.filename}"` : ''}`;
    const head = `--${BOUNDARY}\r\nContent-Disposition: ${disposition}\r\n${p.type ? `Content-Type: ${p.type}\r\n` : ''}\r\n`;
    chunks.push(Buffer.from(head), Buffer.isBuffer(p.value) ? p.value : Buffer.from(p.value), Buffer.from('\r\n'));
  }
  if (close) chunks.push(Buffer.from(`--${BOUNDARY}--\r\n`));
  return Buffer.concat(chunks);
}

/** A request stream carrying `body` in 64 KB chunks; `withLength`: declare its Content-Length. */
function request(
  body: Buffer,
  { withLength = true, type = `multipart/form-data; boundary=${BOUNDARY}`, length }: { withLength?: boolean; type?: string | null; length?: number } = {},
): Readable & { headers: IncomingHttpHeaders; bytesRead: () => number } {
  let sent = 0;
  const chunks: Buffer[] = [];
  for (let i = 0; i < body.length; i += 64 * 1024) chunks.push(body.subarray(i, i + 64 * 1024));
  const stream = new Readable({
    read() {
      const next = chunks.shift();
      if (next) sent += next.length;
      this.push(next ?? null);
    },
  }) as Readable & { headers: IncomingHttpHeaders; bytesRead: () => number };
  stream.headers = {
    ...(type ? { 'content-type': type } : {}),
    ...(withLength ? { 'content-length': String(length ?? body.length) } : {}),
  };
  stream.bytesRead = () => sent;
  return stream;
}

const APPLICATION = { fullName: 'Nour Hassan', email: 'nour@mail.com', consent: true };
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(1000, 0x20), Buffer.from('\n%%EOF\n')]);

const errorOf = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => e as CodedException,
  );

describe('reading a submission’s multipart body', () => {
  it('the JSON part as a text field, then the CV: both read as sent', async () => {
    const body = multipart([
      { name: 'application', value: JSON.stringify(APPLICATION) },
      { name: 'cv', value: PDF, filename: 'cv.pdf', type: 'application/pdf' },
    ]);
    const upload = await readApplicationUpload(request(body));
    expect(upload.applicationProblem).toBeNull();
    expect(upload.application).toEqual(APPLICATION);
    expect(upload.cv?.equals(PDF)).toBe(true);
  });

  it('the JSON part as a file part of JSON (FormData with a Blob) is read the same', async () => {
    const body = multipart([
      { name: 'application', value: JSON.stringify(APPLICATION), filename: 'blob', type: 'application/json' },
      { name: 'cv', value: PDF, filename: 'cv.pdf', type: 'application/pdf' },
    ]);
    const upload = await readApplicationUpload(request(body));
    expect(upload).toMatchObject({ application: APPLICATION, applicationProblem: null });
    expect(upload.cv?.equals(PDF)).toBe(true);
  });

  it('no CV part, or an empty one → cv null (intake refuses it as the field `cv`)', async () => {
    const none = await readApplicationUpload(request(multipart([{ name: 'application', value: '{}' }])));
    expect(none.cv).toBeNull();
    const empty = await readApplicationUpload(
      request(multipart([{ name: 'application', value: '{}' }, { name: 'cv', value: Buffer.alloc(0), filename: 'cv.pdf' }])),
    );
    expect(empty.cv).toBeNull();
  });

  it('other parts are read and dropped; a second CV is ignored', async () => {
    const body = multipart([
      { name: 'application', value: JSON.stringify(APPLICATION) },
      { name: 'cv', value: PDF, filename: 'cv.pdf' },
      { name: 'cv', value: Buffer.from('second'), filename: 'other.pdf' },
      { name: 'photo', value: Buffer.alloc(5000, 1), filename: 'me.png' },
      { name: 'company_website', value: 'http://spam.example' },
    ]);
    const upload = await readApplicationUpload(request(body));
    expect(upload.application).toEqual(APPLICATION);
    expect(upload.cv?.equals(PDF)).toBe(true);
  });

  describe('the CV’s limit (G-12: 5 MB = 5,242,880 bytes)', () => {
    it('cv_of_exactly_5_242_880_bytes_is_read_whole', async () => {
      const cv = Buffer.alloc(CV_UPLOAD.maxBytes, 0x41);
      const upload = await readApplicationUpload(request(multipart([{ name: 'application', value: '{}' }, { name: 'cv', value: cv, filename: 'cv.pdf' }])));
      expect(upload.cv?.length).toBe(5_242_880);
    });

    it('cv_one_byte_too_large_is_kept_to_one_byte_past_the_limit — intake answers 413 in G-9’s order', async () => {
      const cv = Buffer.alloc(CV_UPLOAD.maxBytes + 1, 0x41);
      const upload = await readApplicationUpload(request(multipart([{ name: 'application', value: '{}' }, { name: 'cv', value: cv, filename: 'cv.pdf' }])));
      expect(upload.cv?.length).toBe(CV_UPLOAD.maxBytes + 1);
      expect(UPLOAD_LIMITS.cvKeepBytes).toBe(5_242_881);
    });
  });

  describe('the whole body’s cap (5 MB + 64 KB)', () => {
    it('the cap is the CV’s limit plus 64 KB', () => {
      expect(UPLOAD_LIMITS.bodyMaxBytes).toBe(5 * 1024 * 1024 + 64 * 1024);
      expect(WEBSITE_APPLICATION_UPLOAD.bodyMaxBytes).toBe(UPLOAD_LIMITS.bodyMaxBytes);
    });

    it('content_length_over_the_cap_is_413_before_a_byte_is_read', async () => {
      const req = request(Buffer.alloc(10), { length: UPLOAD_LIMITS.bodyMaxBytes + 1 });
      const e = await errorOf(readApplicationUpload(req));
      expect(e).toBeInstanceOf(CodedException);
      expect([e?.getStatus(), e?.code]).toEqual([413, ErrorCode.FILE_TOO_LARGE]);
      expect(req.bytesRead()).toBe(0);
    });

    it('a_body_streamed_past_the_cap_without_a_length_stops_being_read_there: 413', async () => {
      const small: UploadLimits = { ...UPLOAD_LIMITS, bodyMaxBytes: 200 * 1024 };
      const body = multipart([{ name: 'application', value: '{}' }, { name: 'cv', value: Buffer.alloc(1024 * 1024, 1), filename: 'cv.pdf' }]);
      const req = request(body, { withLength: false });
      const e = await errorOf(readApplicationUpload(req, small));
      expect([e?.getStatus(), e?.code]).toEqual([413, ErrorCode.FILE_TOO_LARGE]);
      // Stopped near the cap, never the whole megabyte.
      expect(req.bytesRead()).toBeLessThan(400 * 1024);
    });

    it('a Content-Length that lies (smaller than the body) is caught while streaming', async () => {
      const small: UploadLimits = { ...UPLOAD_LIMITS, bodyMaxBytes: 200 * 1024 };
      const body = multipart([{ name: 'cv', value: Buffer.alloc(1024 * 1024, 1), filename: 'cv.pdf' }]);
      const e = await errorOf(readApplicationUpload(request(body, { length: 100 }), small));
      expect(e?.getStatus()).toBe(413);
    });
  });

  describe('the JSON part (at most 64 KB)', () => {
    it('json_part_over_64_kb_is_too_large — as a field or as a file part', async () => {
      const big = JSON.stringify({ note: 'x'.repeat(64 * 1024) });
      const asField = await readApplicationUpload(request(multipart([{ name: 'application', value: big }])));
      expect(asField).toMatchObject({ application: undefined, applicationProblem: 'too-large' });
      const asFile = await readApplicationUpload(
        request(multipart([{ name: 'application', value: big, filename: 'blob', type: 'application/json' }])),
      );
      expect(asFile).toMatchObject({ application: undefined, applicationProblem: 'too-large' });
    });

    it('64 KB of JSON exactly is read', async () => {
      const prefix = '{"note":"';
      const json = `${prefix}${'x'.repeat(64 * 1024 - prefix.length - 2)}"}`;
      expect(Buffer.byteLength(json)).toBe(64 * 1024);
      const upload = await readApplicationUpload(request(multipart([{ name: 'application', value: json }])));
      expect(upload.applicationProblem).toBeNull();
    });

    it('not JSON → invalid; no JSON part → missing', async () => {
      const invalid = await readApplicationUpload(request(multipart([{ name: 'application', value: '{"fullName": ' }])));
      expect(invalid.applicationProblem).toBe('invalid');
      const missing = await readApplicationUpload(request(multipart([{ name: 'cv', value: PDF, filename: 'cv.pdf' }])));
      expect(missing.applicationProblem).toBe('missing');
      expect(missing.cv?.equals(PDF)).toBe(true);
    });
  });

  describe('busboy’s count limits (fields 4, files 4, parts 8): what comes past them is dropped', () => {
    const junkFields = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `junk${i}`, value: 'x' }));
    const junkFiles = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `file${i}`, value: Buffer.from('x'), filename: `f${i}.txt` }));

    it('parts_past_the_limits_are_dropped: the form’s own parts after 8 others (4 fields, 4 files) count as missing', async () => {
      const body = multipart([...junkFields(3), ...junkFiles(3), ...junkFields(1), ...junkFiles(1), { name: 'application', value: '{}' }, { name: 'cv', value: PDF, filename: 'cv.pdf' }]);
      const upload = await readApplicationUpload(request(body));
      expect(upload).toMatchObject({ applicationProblem: 'missing', cv: null });
    });

    it('fields_past_the_4th_are_dropped: the JSON part after 4 other fields is missing; within them it is read', async () => {
      const after = await readApplicationUpload(request(multipart([...junkFields(4), { name: 'application', value: '{}' }])));
      expect(after.applicationProblem).toBe('missing');
      const within = await readApplicationUpload(request(multipart([...junkFields(3), { name: 'application', value: '{}' }])));
      expect(within.applicationProblem).toBeNull();
    });

    it('files_past_the_4th_are_dropped: the CV after 4 other files is missing', async () => {
      const upload = await readApplicationUpload(request(multipart([{ name: 'application', value: '{}' }, ...junkFiles(4), { name: 'cv', value: PDF, filename: 'cv.pdf' }])));
      expect(upload.applicationProblem).toBeNull();
      expect(upload.cv).toBeNull();
    });
  });

  it('an_aborted_body (the caller went away mid-upload) → rejected, nothing kept', async () => {
    const body = multipart([{ name: 'application', value: JSON.stringify(APPLICATION) }, { name: 'cv', value: Buffer.alloc(512 * 1024, 1), filename: 'cv.pdf' }]);
    let sent = 0;
    const stream = new Readable({
      read() {
        if (sent >= 128 * 1024) {
          // Half way: the connection drops (the request stream fails, as Node's does on a reset).
          setImmediate(() => this.destroy(new Error('aborted')));
          return;
        }
        this.push(body.subarray(sent, sent + 64 * 1024));
        sent += 64 * 1024;
      },
    }) as Readable & { headers: IncomingHttpHeaders };
    stream.headers = { 'content-type': `multipart/form-data; boundary=${BOUNDARY}`, 'content-length': String(body.length) };
    const e = await errorOf(readApplicationUpload(stream));
    expect(e).toBeInstanceOf(CodedException);
    expect([e?.getStatus(), e?.code]).toEqual([400, ErrorCode.VALIDATION_FAILED]);
  });

  describe('bodies that aren’t a well-formed multipart form', () => {
    it('json_body_instead_of_multipart_is_read_and_reported_missing (refused after the job’s checks)', async () => {
      const upload = await readApplicationUpload(request(Buffer.from(JSON.stringify(APPLICATION)), { type: 'application/json' }));
      expect(upload).toEqual({ application: undefined, applicationProblem: 'missing', cv: null });
    });

    it('no Content-Type, or multipart without a boundary → missing', async () => {
      expect((await readApplicationUpload(request(Buffer.from('x'), { type: null }))).applicationProblem).toBe('missing');
      expect((await readApplicationUpload(request(Buffer.from('x'), { type: 'multipart/form-data' }))).applicationProblem).toBe(
        'missing',
      );
    });

    it('a_truncated_multipart_body_is_invalid_and_nothing_read_from_it_is_kept', async () => {
      const body = multipart(
        [
          { name: 'application', value: JSON.stringify(APPLICATION) },
          { name: 'cv', value: PDF, filename: 'cv.pdf' },
        ],
        { close: false },
      );
      const upload = await readApplicationUpload(request(body.subarray(0, body.length - 200)));
      expect(upload).toEqual({ application: undefined, applicationProblem: 'invalid', cv: null });
    });
  });
});
