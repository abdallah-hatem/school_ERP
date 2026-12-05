import type { ComponentProps } from 'react';
import { SearchIcon } from '@/shared/components/ui/icons';
import { controlClasses } from '@/shared/components/ui/input';
import { cn } from '@/shared/lib/utils';

/**
 * The search box at the top of a picker's popover (Combobox, the employee picker, the activity
 * people filter): a leading magnifier and an input that searches as you type. A list's own search
 * box is `SearchInput` (form/filter-controls). Pass `aria-label` and a translated `placeholder`.
 * The `local/no-raw-search-input` lint rule sends every other search box here or to `SearchInput`.
 */
export function PickerSearch({
  className,
  wrapperClassName,
  ...props
}: Omit<ComponentProps<'input'>, 'type'> & { wrapperClassName?: string }) {
  return (
    <div className={cn('relative shrink-0', wrapperClassName)}>
      <SearchIcon className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-muted-foreground" />
      <input
        type="search"
        dir="auto"
        autoComplete="off"
        {...props}
        className={cn(controlClasses, 'h-11 ps-9 text-start [&::-webkit-search-cancel-button]:appearance-none', className)}
      />
    </div>
  );
}
