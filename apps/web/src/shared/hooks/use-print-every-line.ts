'use client';

import { useEffect, useState } from 'react';

/**
 * Print / PDF of a whole list (an approved month, a statement, a cash list): every row is read from
 * the API first (`load`, pages of 500), handed to the printed table as `rows`, and the browser's
 * print opens once they are drawn — never the page or the search on screen. `rows` stays for a
 * second print. `load` answers null when a page fails (nothing prints).
 */
export function usePrintEveryLine<T>(load: () => Promise<T | null>) {
  const [rows, setRows] = useState<T | null>(null);
  const [busy, setBusy] = useState(false);
  const [due, setDue] = useState(0);
  useEffect(() => {
    if (due > 0) window.print();
  }, [due]);
  async function print() {
    if (busy) return;
    setBusy(true);
    try {
      const all = await load();
      if (!all) return;
      setRows(all);
      setDue((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }
  return { rows, busy, print };
}
