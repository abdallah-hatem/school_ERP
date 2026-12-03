/*
 * A job's text as the website shows it (spec → Job post → "Why plain text"): HR types plain text in
 * the ERP; an empty line starts a new paragraph, and lines starting with "- " are bullets (one list
 * for consecutive ones). The same rules as the ERP's preview (`apps/web` →
 * `modules/recruitment/lib/job-text.ts`, `plainTextBlocks`), so HR sees what applicants will.
 *
 * Nobody's HTML is ever rendered: the blocks become React text nodes (`components/plain-text.tsx`),
 * so `<script>` in a description is shown as those characters.
 */

/** A block of text: a paragraph (its lines, kept as typed), or a bulleted list (its items). */
export type TextBlock = { kind: 'paragraph'; lines: string[] } | { kind: 'bullets'; items: string[] };

const BULLET = /^\s*-\s+/;

export function plainTextBlocks(text: string | null | undefined): TextBlock[] {
  const blocks: TextBlock[] = [];
  for (const chunk of (text ?? '').replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
    let current: TextBlock | null = null;
    for (const raw of chunk.split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      const bullet = BULLET.test(raw) ? raw.replace(BULLET, '').trim() : null;
      if (bullet !== null) {
        if (current?.kind !== 'bullets') blocks.push((current = { kind: 'bullets', items: [] }));
        current.items.push(bullet);
      } else {
        if (current?.kind !== 'paragraph') blocks.push((current = { kind: 'paragraph', lines: [] }));
        current.lines.push(line);
      }
    }
  }
  return blocks;
}

/** The text as one plain line (for a meta description): blocks joined, at most `max` characters, cut at a word. */
export function plainTextSummary(text: string | null | undefined, max = 160): string {
  const flat = plainTextBlocks(text)
    .flatMap((b) => (b.kind === 'paragraph' ? b.lines : b.items))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
