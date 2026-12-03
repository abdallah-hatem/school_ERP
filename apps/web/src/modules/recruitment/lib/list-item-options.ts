'use client';

import type { ListItem, ListStagesQuery, NamedRef } from '@school-erp/shared';
import type { ApiResult } from '@/lib/types';
import type { ServerOptions } from '@/shared/components/ui/combobox';
import { PICKER_PAGE, useServerOptions } from '@/shared/hooks/use-server-options';
import { localName, type Locale } from '@/shared/lib/i18n';

/**
 * A department / stage / job title picker or filter whose choices the API searches (one page of
 * `PICKER_PAGE` for the typed name). `selected` is the chosen item, so its name shows before any
 * answer holds it; `includeHidden` for filters (a hidden stage can still have jobs, G-20).
 */
export function useListItemOptions<T extends ListItem>(
  load: (query: ListStagesQuery) => Promise<ApiResult<T[]>>,
  locale: Locale,
  { includeHidden = false, selected }: { includeHidden?: boolean; selected?: NamedRef | null } = {},
): ServerOptions {
  return useServerOptions<T>({
    load: (search) => load({ includeHidden, search, limit: PICKER_PAGE }),
    toOption: (item) => ({ value: item.id, label: localName(item, locale) }),
    selected: selected ? { value: selected.id, label: localName(selected, locale) } : null,
  });
}
