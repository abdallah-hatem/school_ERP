'use client';

import type { ListItem, ListStagesQuery } from '@school-erp/shared';
import { useEffect, useId, useMemo } from 'react';
import { useController, useWatch, type Control, type FieldValues, type Path } from 'react-hook-form';
import type { ApiResult } from '@/lib/types';
import { FieldShell } from '@/shared/components/form/field-shell';
import { Combobox } from '@/shared/components/ui/combobox';
import { CloseIcon, StageIcon } from '@/shared/components/ui/icons';
import { useTranslation } from '@/shared/providers/i18n-provider';
import { GET_STAGES } from '../apis';
import type { EmployeeFormValues } from '../lib/employee-form';
import { useListItemOptions } from '../lib/list-item-options';

/** A stage chosen in "Also teaches in": its id and its name in the page's language. */
export interface OtherStageChoice {
  id: string;
  label: string;
}

/** The words around the picker, in the page's language. */
export interface OtherStagesTexts {
  label: string;
  hint: string;
  add: string;
  search: string;
  empty: string;
  noMatches: string;
  remove: (stage: string) => string;
}

export interface OtherStagesPickerProps<T extends FieldValues> {
  control: Control<T>;
  /** The form field holding the chosen stages (`OtherStageChoice[]`). */
  name: Path<T>;
  /** The form field holding the main stage's id. */
  mainStageName: Path<T>;
  /** The main stage's "none" value, if the form has one (it is no stage, so nothing is left out for it). */
  noneValue?: string;
  /** The stages search (one page per typed name; `excludeIds` leaves out the chosen ones). */
  loadStages: (query: ListStagesQuery) => Promise<ApiResult<ListItem[]>>;
  texts: OtherStagesTexts;
  disabled?: boolean;
  className?: string;
}

/**
 * "Also teaches in" (§3, owner 2026-11-21; a job's too, owner 2026-12-05): the record's stages
 * besides the main one, as removable tags, and a picker that adds one. The API searches the stages
 * and leaves out the main stage and the ones already listed (`excludeIds`), so neither is offered.
 * Choosing as main stage one that is already listed here drops it from the list. The form's rules
 * (and the API) still refuse the main stage among them. Used by the employee form and, through HR's
 * front door, by recruitment's job form.
 */
export function OtherStagesPicker<T extends FieldValues>({
  control,
  name,
  mainStageName,
  noneValue,
  loadStages,
  texts,
  disabled,
  className = 'sm:col-span-2',
}: OtherStagesPickerProps<T>) {
  const { locale } = useTranslation();
  const id = useId();
  const { field, fieldState } = useController({ control, name });
  const chosen = useMemo(() => (field.value ?? []) as OtherStageChoice[], [field.value]);
  const mainValue = useWatch({ control, name: mainStageName }) as string | undefined;
  const mainStageId = mainValue && mainValue !== noneValue ? mainValue : '';
  const excludeIds = [...(mainStageId ? [mainStageId] : []), ...chosen.map((s) => s.id)];
  const server = useListItemOptions(loadStages, locale, { excludeIds });

  // The main stage just became one of these: it is the main one now, so it leaves this list.
  const { onChange } = field;
  useEffect(() => {
    if (mainStageId && chosen.some((s) => s.id === mainStageId)) {
      onChange(chosen.filter((s) => s.id !== mainStageId));
    }
  }, [mainStageId, chosen, onChange]);

  function add(value: string) {
    if (!value || value === mainStageId || chosen.some((s) => s.id === value)) return;
    const label = server.options.find((o) => o.value === value)?.label ?? value;
    field.onChange([...chosen, { id: value, label }]);
  }

  function remove(value: string) {
    field.onChange(chosen.filter((s) => s.id !== value));
  }

  return (
    <FieldShell
      id={id}
      label={texts.label}
      hint={texts.hint}
      error={fieldState.error?.message ?? (fieldState.error as { root?: { message?: string } } | undefined)?.root?.message}
      className={className}
    >
      {(a11y) => (
        <div className="flex flex-col gap-2.5">
          {chosen.length > 0 ? (
            <ul aria-label={texts.label} className="flex flex-wrap gap-2" data-testid="other-stages">
              {chosen.map((s) => (
                <li
                  key={s.id}
                  className="inline-flex items-center gap-1.5 rounded-full bg-info-soft py-1 ps-3 pe-1 text-sm font-semibold text-info-ink"
                >
                  <StageIcon className="size-4 shrink-0" />
                  <span>{s.label}</span>
                  <button
                    type="button"
                    className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full hover:bg-card/70 disabled:cursor-not-allowed"
                    aria-label={texts.remove(s.label)}
                    onClick={() => remove(s.id)}
                    disabled={disabled}
                  >
                    <CloseIcon className="size-4" />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <Combobox
            {...a11y}
            server={server}
            value=""
            onValueChange={add}
            onClose={field.onBlur}
            disabled={disabled}
            placeholder={texts.add}
            searchPlaceholder={texts.search}
            emptyText={texts.empty}
            noMatchesText={texts.noMatches}
          />
        </div>
      )}
    </FieldShell>
  );
}

/** The employee form's "Also teaches in". */
export function OtherStagesField({ control, disabled }: { control: Control<EmployeeFormValues>; disabled?: boolean }) {
  const { t } = useTranslation();
  return (
    <OtherStagesPicker
      control={control}
      name="otherStages"
      mainStageName="stageId"
      loadStages={GET_STAGES}
      disabled={disabled}
      texts={{
        label: t('employees.fields.otherStages'),
        hint: t('employees.hints.otherStages'),
        add: t('employees.otherStages.add'),
        search: t('employees.otherStages.search'),
        empty: t('employees.noStages'),
        noMatches: t('ui.form.noMatches'),
        remove: (stage) => t('employees.otherStages.remove', { stage }),
      }}
    />
  );
}
