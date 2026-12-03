import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { aJob } from '../lib/fixtures.test-util';
import { JobPage } from './job-page';

/*
 * The job page's two states (plan T17): open — the deadline and Apply; closed (shown for 30 days) —
 * when it stopped accepting applications, no Apply. And a text missing in the page's language.
 */

const render = (job = aJob(), locale: 'en' | 'ar' = 'en') => renderToStaticMarkup(<JobPage job={job} locale={locale} today="2026-12-03" />);

describe('JobPage', () => {
  it('open: the title, the facts, the deadline with days left, and Apply to the form’s address', () => {
    const html = render();
    expect(html).toContain('<h1 id="job-title"');
    expect(html).toContain('Maths teacher');
    expect(html).toContain('Apply by Sunday 20 December 2026');
    expect(html).toContain('17 days left');
    expect(html).toContain('href="/en/careers/ab12cd34-maths-teacher/apply"');
    expect(html).toContain('data-testid="job-apply"');
    expect(html).not.toContain('data-testid="job-closed"');
    // The facts, as the contract gives them.
    for (const fact of ['Mathematics', 'Primary', 'Full-time', '>2<', '1 Dec 2026']) expect(html).toContain(fact);
  });

  it('closed: says when it stopped accepting (12-hour time, school clock), offers the open jobs, no Apply', () => {
    const html = render(aJob({ status: 'CLOSED', closedAt: '2026-12-03T14:07:00.000Z' }));
    expect(html).toContain('data-testid="job-closed"');
    expect(html).toContain('data-testid="job-closed-badge"');
    expect(html).toContain('This job is closed');
    expect(html).toContain('It stopped accepting applications on 3 Dec 2026, 4:07 PM.');
    expect(html).not.toContain('/apply"');
    expect(html).not.toContain('days left');
    expect(html).toContain('href="/en/careers"');
  });

  it('no deadline: says so instead of a date', () => {
    const html = render(aJob({ deadline: null }));
    expect(html).toContain('No closing date');
    expect(html).not.toContain('Apply by');
  });

  it('a text missing in Arabic is shown in English, marked, left to right', () => {
    const html = render(aJob({ requirements: { en: '- A degree', ar: null } }), 'ar');
    expect(html).toContain('مكتوب بالإنجليزية فقط');
    expect(html).toMatch(/<div lang="en" dir="ltr"[^>]*>.*A degree/);
    // The Arabic description is the page's own: no marking.
    expect(html).toMatch(/<div class="grid[^"]*"><p[^>]*>ندرّس الرياضيات\.<\/p>/);
  });

  it('HR’s text never becomes markup', () => {
    const html = render(aJob({ description: { en: '<script>alert(1)</script>', ar: null }, title: { en: '<img src=x>', ar: 'x' } }));
    expect(html).not.toMatch(/<script>|<img src=x>/);
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });
});
