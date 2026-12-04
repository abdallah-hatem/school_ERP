import Link from 'next/link';
import type { WebsiteJobDetail } from '@school-erp/shared';
import { PRIMARY_BUTTON } from '@/shared/components/status-page';
import type { Locale } from '@/shared/i18n';
import { TickIcon } from '../components/icons';
import { careersTranslator } from '../i18n';
import { listPath } from '../lib/jobs';

/**
 * `/<lang>/careers/<job>/thanks` — the confirmation (design A1 "Success"; spec → F2 step 5): a card
 * with the navy band, a gold tick and "Application received", then what happens next and the way
 * back to the open jobs. **No reference number and no tracking** (spec), so the mockup's reference
 * ticket and its emailed copy are left out. The job's title when the job is still answered;
 * without it (closed over 30 days, or a bot thanked for nothing) the same words without the title.
 */
export function ThanksPage({ job, locale }: { job: WebsiteJobDetail | null; locale: Locale }) {
  const t = careersTranslator(locale);
  return (
    <main id="main" tabIndex={-1} className="site-wrap outline-none">
      <div className="mx-auto max-w-[620px] pt-14 pb-[72px] max-md:pt-6 max-md:pb-12">
        <div data-testid="thanks" className="bg-card shadow-card overflow-hidden rounded-md text-center">
          <div className="bg-primary px-6 pt-10 pb-9 shadow-[inset_0_-3px_0_var(--accent)]">
            <span className="border-gold text-gold mx-auto grid size-[84px] place-items-center rounded-full border">
              <TickIcon className="size-[42px]" />
            </span>
            <h1 className="font-display text-on-primary mt-[22px] mb-0 text-[36px] leading-[1.15] font-medium max-md:text-[27px] rtl:leading-[1.4] rtl:font-bold">
              {t('careers.thanks.title')}
            </h1>
          </div>
          <div className="px-8 pt-7 pb-2 max-md:px-5">
            <p data-testid="thanks-body" className="m-0 text-[17px] [overflow-wrap:anywhere]">
              {job ? t('careers.thanks.body', { job: job.title[locale] }) : t('careers.thanks.bodyNoJob')}
            </p>
            <p className="text-muted-foreground m-0 mt-3">{t('careers.thanks.next')}</p>
          </div>
          <div className="flex flex-wrap justify-center gap-2.5 px-6 pt-5 pb-8">
            <Link href={listPath(locale)} data-testid="thanks-more" className={PRIMARY_BUTTON}>
              {t('careers.thanks.more')}
            </Link>
          </div>
        </div>
      </div>
    </main>
  );
}
