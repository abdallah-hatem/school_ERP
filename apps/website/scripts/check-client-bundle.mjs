#!/usr/bin/env node
// The build check that the ERP's service key never reaches a browser (docs/ARCHITECTURE.md → The
// service key). Run after `next build` (scripts/smoke.sh, deploy/docker/Dockerfile.website): every
// file under .next/static — everything a browser can download — must not contain the key's env
// name, the ERP's address name or its internal path, nor the key itself when one is set in this
// environment (ERP_SERVICE_KEY). Exits 1 naming the file, never printing the key.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = join(import.meta.dirname, '..');
const staticDir = join(root, '.next', 'static');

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

const found = [];
for (const file of all) {
  const text = readFileSync(file, 'utf8');
  for (const needle of needles) if (text.includes(needle.text)) found.push(`${relative(root, file)}: ${needle.name}`);
}
if (found.length > 0) {
  console.error(`check-client-bundle: found in the browser's files:\n  ${found.join('\n  ')}`);
  process.exit(1);
}
console.log(`check-client-bundle: ${all.length} browser files, none names the ERP or its key`);
