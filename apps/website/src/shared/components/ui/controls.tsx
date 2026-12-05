import type { InputHTMLAttributes, ReactNode } from 'react';

/*
 * The website's small UI kit of native form controls (design A1's apply form): the one place a
 * native checkbox, radio or file input is written (lint bans them elsewhere). Native on purpose —
 * a public form with no component library, keyboard and screen readers handled by the browser.
 */

type NativeProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'className'>;

/** A checkbox in A1's navy (`accent-color`), 20px, aligned with the first line of its label. */
export function Checkbox(props: NativeProps) {
  return <input type="checkbox" {...props} className="accent-primary mt-0.5 size-5 shrink-0" />;
}

/**
 * One option of a choice (radio) as A1's pill: a bordered label around a native radio, navy when
 * picked.
 */
export function ChoicePill({ children, ...props }: NativeProps & { children: ReactNode }) {
  return (
    <label className="border-input-border has-checked:border-primary has-checked:bg-primary-soft has-checked:text-primary has-focus-visible:outline-accent inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-sm border px-3.5 py-2 text-[14.5px] font-semibold has-disabled:cursor-not-allowed has-focus-visible:outline-2 has-focus-visible:outline-offset-2">
      <input type="radio" {...props} className="accent-primary m-0" />
      {children}
    </label>
  );
}

/**
 * A visually hidden native file input, for a drop zone that is its `<label>`: the browser's own
 * picker and keyboard access, A1's look around it.
 */
export function HiddenFileInput(props: NativeProps) {
  return <input type="file" {...props} className="peer sr-only" />;
}
