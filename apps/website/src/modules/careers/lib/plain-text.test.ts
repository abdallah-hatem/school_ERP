import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PlainText } from '../components/plain-text';
import { plainTextBlocks, plainTextSummary } from './plain-text';

/*
 * The plain-text renderer (spec → Job post → "Why plain text"; plan T17): paragraphs split by an
 * empty line, "- " lines as bullets, and nobody's HTML ever rendered.
 */

describe('plainTextBlocks', () => {
  it('splits paragraphs at an empty line and keeps a paragraph’s own line breaks', () => {
    expect(plainTextBlocks('We teach maths.\nGrades 7 to 9.\n\nA friendly team.')).toEqual([
      { kind: 'paragraph', lines: ['We teach maths.', 'Grades 7 to 9.'] },
      { kind: 'paragraph', lines: ['A friendly team.'] },
    ]);
  });

  it('turns consecutive "- " lines into one list, between paragraphs', () => {
    expect(plainTextBlocks('You will:\n- plan lessons\n- mark work\nAnd more.')).toEqual([
      { kind: 'paragraph', lines: ['You will:'] },
      { kind: 'bullets', items: ['plan lessons', 'mark work'] },
      { kind: 'paragraph', lines: ['And more.'] },
    ]);
  });

  it('an empty line between bullets starts a second list', () => {
    expect(plainTextBlocks('- a\n- b\n\n- c')).toEqual([
      { kind: 'bullets', items: ['a', 'b'] },
      { kind: 'bullets', items: ['c'] },
    ]);
  });

  it('reads Windows line ends, indented bullets and extra blank lines; a dash without a space is text', () => {
    expect(plainTextBlocks('\r\n\r\n  - one\r\n-two\r\n\r\n\r\n\r\nend  ')).toEqual([
      { kind: 'bullets', items: ['one'] },
      { kind: 'paragraph', lines: ['-two'] },
      { kind: 'paragraph', lines: ['end'] },
    ]);
  });

  it('nothing for empty or missing text', () => {
    expect(plainTextBlocks('')).toEqual([]);
    expect(plainTextBlocks(null)).toEqual([]);
    expect(plainTextBlocks(' \n \n')).toEqual([]);
  });

  it('Arabic text and bullets', () => {
    expect(plainTextBlocks('نبحث عن معلم.\n\n- خبرة سنتين\n- شهادة جامعية')).toEqual([
      { kind: 'paragraph', lines: ['نبحث عن معلم.'] },
      { kind: 'bullets', items: ['خبرة سنتين', 'شهادة جامعية'] },
    ]);
  });
});

describe('PlainText (rendered)', () => {
  const html = (text: string, props: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(PlainText, { text, ...props }));

  it('renders paragraphs and a list', () => {
    const out = html('Intro line.\n\n- first\n- second');
    expect(out).toContain('<p class="m-0 whitespace-pre-line">Intro line.</p>');
    expect(out).toMatch(/<ul class="site-bullets[^"]*"><li>first<\/li><li>second<\/li><\/ul>/);
  });

  it('shows markup as text: <script> and tags never become elements', () => {
    const out = html('<script>alert(1)</script>\n\n- <b>bold</b> & <img src=x onerror=alert(1)>');
    expect(out).not.toMatch(/<script|<b>|<img/i);
    expect(out).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(out).toContain('<li>&lt;b&gt;bold&lt;/b&gt; &amp; &lt;img src=x onerror=alert(1)&gt;</li>');
  });

  it('a text in the other language carries its own lang and dir', () => {
    const out = html('Only English.', { lang: 'en', dir: 'ltr' });
    expect(out).toMatch(/^<div lang="en" dir="ltr"/);
    expect(html('Text.')).not.toMatch(/lang=|dir=/);
  });
});

describe('plainTextSummary (meta description)', () => {
  it('joins the blocks on one line', () => {
    expect(plainTextSummary('We teach.\n\n- plan\n- mark')).toBe('We teach. plan mark');
  });

  it('cuts a long text at a word, with an ellipsis', () => {
    const text = 'word '.repeat(60);
    const out = plainTextSummary(text, 40);
    expect(out.length).toBeLessThanOrEqual(40);
    expect(out.endsWith('word…')).toBe(true);
  });
});
