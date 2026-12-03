import { plainTextBlocks } from '../lib/plain-text';

/**
 * A job's plain text: paragraphs and "- " bullet lists (design A1: a fine gold rule before each
 * item, `.site-bullets`). React text only — never `dangerouslySetInnerHTML` — so whatever HR typed,
 * markup included, shows as the characters it is. `lang` / `dir`: set when the text is in the other
 * language than the page (a missing translation), so it reads in its own direction.
 */
export function PlainText({ text, lang, dir, className }: { text: string; lang?: string; dir?: 'ltr' | 'rtl'; className?: string }) {
  const blocks = plainTextBlocks(text);
  return (
    <div lang={lang} dir={dir} className={['grid max-w-[66ch] gap-3.5', className].filter(Boolean).join(' ')}>
      {blocks.map((block, i) =>
        block.kind === 'paragraph' ? (
          <p key={i} className="m-0 whitespace-pre-line">
            {block.lines.join('\n')}
          </p>
        ) : (
          <ul key={i} className="site-bullets m-0 grid list-none gap-2.5 p-0">
            {block.items.map((item, j) => (
              <li key={j}>{item}</li>
            ))}
          </ul>
        ),
      )}
    </div>
  );
}
