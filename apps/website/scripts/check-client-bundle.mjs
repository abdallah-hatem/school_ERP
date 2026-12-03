#!/usr/bin/env node
// The build check that the ERP's service key never reaches a browser (docs/ARCHITECTURE.md → The
// service key). Run after `next build`, with the same ERP_SERVICE_KEY the build had
// (scripts/smoke.sh builds with the smoke's key; deploy/docker/Dockerfile.website with a random
// throwaway one, so a key read at build time would show): every file a browser can download —
// everything under .next/static, and the prerendered pages' HTML and RSC payloads under
// .next/server/app (*.html, *.rsc, *.body, *.meta and the *.segments folders; none is fine) — must
// not contain the key's env name, the ERP's address name or its internal path, nor the key itself
// when one is set (ERP_SERVICE_KEY). Exits 1 naming the file, never printing the key.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = join(import.meta.dirname, '..');
const staticDir = join(root, '.next', 'static');
const prerenderDir = join(root, '.next', 'server', 'app');
const PRERENDERED = /\.(html|rsc|body|meta)$/;

const needles = [
  { name: 'the key’s env name', text: 'ERP_SERVICE_KEY' },
  { name: 'the ERP address’s env name', text: 'ERP_INTERNAL_URL' },
  { name: 'the ERP’s internal path', text: '/internal/website' },
];
const key = process.env.ERP_SERVICE_KEY?.trim();
if (key) needles.push({ name: 'the service key itself', text: key });

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

let all;
try {
  all = files(staticDir);
} catch {
  console.error(`check-client-bundle: no ${relative(root, staticDir)} — run next build first`);
  process.exit(1);
}
if (all.length === 0) {
  console.error('check-client-bundle: the build has no static files');
  process.exit(1);
}
let prerendered = [];
try {
  prerendered = files(prerenderDir).filter((file) => {
    const rel = relative(prerenderDir, file);
    return PRERENDERED.test(rel) || rel.split(/[\\/]/).some((part) => part.endsWith('.segments'));
  });
} catch {
  // No server/app: nothing prerendered.
}
all = [...all, ...prerendered];

const found = [];
for (const file of all) {
  const text = readFileSync(file, 'utf8');
  for (const needle of needles) if (text.includes(needle.text)) found.push(`${relative(root, file)}: ${needle.name}`);
}
if (found.length > 0) {
  console.error(`check-client-bundle: found in the browser's files:\n  ${found.join('\n  ')}`);
  process.exit(1);
}
console.log(
  `check-client-bundle: ${all.length - prerendered.length} browser files and ${prerendered.length} prerendered ones, none names the ERP or its key`,
);
