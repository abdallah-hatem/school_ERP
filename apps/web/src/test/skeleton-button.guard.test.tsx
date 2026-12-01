// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Button, BUTTON_VARIANTS } from '@/shared/components/ui/button';
import { SkeletonButton } from '@/shared/components/ui/skeleton';

/*
 * A skeleton button is exactly as wide as the loaded one (smoke, 2026-12-01). `SkeletonButton`
 * always drew a 1px border, so it stood 2px wider than a borderless loaded button (primary, soft,
 * ghost…). Approved payroll's header — title, pill and four buttons — only just fit on one line
 * for "December 2026" in Arabic: the loaded buttons fitted beside the title, the skeleton's wrapped
 * under it, and the header was 36px taller. November's longer name wrapped both, so the skeleton
 * check only failed once the month changed.
 *
 * Whatever a variant's border, height, padding and gap do to a button's box, its skeleton does too.
 */

const tokens = (el: Element) => (el.getAttribute('class') ?? '').split(/\s+/);
/** The classes that size a box: border width, height, horizontal padding, gap. */
const BOX = /^(border(-[xse])?(-\d+)?|h-\S+|px-\S+|ps-\S+|pe-\S+|gap-\S+)$/;
const box = (el: Element) => tokens(el).filter((t) => BOX.test(t)).sort();

describe('skeleton button guard', () => {
  for (const variant of BUTTON_VARIANTS) {
    for (const size of ['sm', 'md'] as const) {
      it(`${variant} ${size}: the skeleton draws the loaded button's box (border, height, padding, gap)`, () => {
        const { container, unmount } = render(
          <>
            <Button variant={variant} size={size}>
              Save
            </Button>
            <SkeletonButton variant={variant} size={size}>
              Save
            </SkeletonButton>
          </>,
        );
        // Within this render only (the suite doesn't clean up between tests).
        const skeleton = container.querySelector('[data-slot="skeleton"]');
        const button = container.querySelector('button');
        expect(skeleton).not.toBeNull();
        expect(button).not.toBeNull();
        expect(box(skeleton!)).toEqual(box(button!));
        unmount();
      });
    }
  }
});
