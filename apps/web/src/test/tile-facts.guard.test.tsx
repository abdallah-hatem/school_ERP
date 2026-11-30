// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { JOINED_FACTS, StatTile, TileFacts } from '@/shared/components/ui/stat-tile';

/*
 * Owner rule (review of #335): a tile with several facts lists them one per bullet (`TileFacts`),
 * never joined into one line with "·" or ";". Two guards keep it:
 *
 * 1. `StatTile` throws (outside production) when its `sub` is a string joining facts.
 * 2. This scan of every locale file fails on a tile string (any key under a `tiles` object) that
 *    joins facts — the text a tile's sub line is built from.
 *
 * A row's meta line under a name ("EMP-0001 · Science · Cash") is not a tile and isn't scanned.
 */

const LOCALES = join(__dirname, '..', '..', '..', '..', 'packages', 'shared', 'locales');

type Tree = { [key: string]: string | Tree };

/** Every string under a `tiles` object, with its path. */
function tileStrings(tree: Tree, path = '', inTiles = false): [string, string][] {
  return Object.entries(tree).flatMap(([key, value]) => {
    const here = path ? `${path}.${key}` : key;
    if (typeof value === 'string') return inTiles ? [[here, value] as [string, string]] : [];
    return tileStrings(value, here, inTiles || key === 'tiles');
  });
}

describe('tile facts guard', () => {
  it.each(['en', 'ar'])('%s: no tile string joins several facts with "·" or ";"', (lang) => {
    const joined: string[] = [];
    for (const file of readdirSync(join(LOCALES, lang)).filter((f) => f.endsWith('.json'))) {
      const tree = JSON.parse(readFileSync(join(LOCALES, lang, file), 'utf8')) as Tree;
      for (const [path, text] of tileStrings(tree)) if (JOINED_FACTS.test(text)) joined.push(`${file}:${path} → ${text}`);
    }
    expect(joined).toEqual([]);
  });

  it('StatTile refuses a sub line that joins facts', () => {
    expect(() => render(<StatTile label="Deductions" value="10" sub="Penalties 5 · Lateness 5" />)).toThrow(/TileFacts/);
    expect(() => render(<StatTile label="Taxes" value="10" sub="Income tax 5; Martyrs' fund 5" />)).toThrow(/TileFacts/);
  });

  it('TileFacts lists one fact per bullet', () => {
    const { container } = render(<StatTile label="Deductions" value="10" sub={<TileFacts facts={['Penalties 5', 'Lateness 5']} />} />);
    expect([...container.querySelectorAll('[data-tile-facts] li')].map((li) => li.textContent)).toEqual(['•Penalties 5', '•Lateness 5']);
  });
});
