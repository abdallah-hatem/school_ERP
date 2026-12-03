import { notFound } from 'next/navigation';

/**
 * Any path under `/<lang>/` that no route matches lands here (a catch-all matches last), so it
 * renders `app/[locale]/not-found.tsx` in the address's language, with a 404 status.
 */
export default function MissingPage(): never {
  notFound();
}
