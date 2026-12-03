import type { SchoolProfile } from '@/lib/school-profile';
import { BandCrest } from '@/shared/components/school-mark';
import type { Locale } from '@/shared/i18n';
import { careersTranslator } from '../i18n';

/**
 * The careers page before jobs exist (T15): design A1's navy band with the eyebrow, heading, intro
 * and crest, then the list heading and the empty state. T17 replaces the empty state with the open
 * jobs from the ERP and the intro with the school's own.
 */
export function CareersPlaceholderPage({ locale }: { locale: Locale; school: SchoolProfile }) {
  const t = careersTranslator(locale);
  return (
    <>
      <section className="site-band" aria-labelledby="careers-title">
        <div className="site-wrap relative grid items-center gap-6 pt-[60px] pb-[100px] md:grid-cols-[1.1fr_.9fr] max-md:pt-[30px] max-md:pb-[84px]">
          <div className="relative">
            <p className="site-eyebrow m-0 text-[15px]">{t('careers.eyebrow')}</p>
            <h1
              id="careers-title"
              className="mt-[18px] mb-[18px] font-display text-[clamp(44px,5.8vw,72px)] leading-[1.02] font-medium tracking-[-0.015em] text-on-primary rtl:leading-[1.3] rtl:font-bold rtl:tracking-normal max-md:text-[44px]"
            >
              {t('careers.title')}
            </h1>
            <p className="m-0 max-w-[52ch] text-[17.5px] text-on-primary-muted max-md:text-[15.5px]">{t('careers.intro')}</p>
          </div>
          <BandCrest className="me-[30px] w-[250px] justify-self-end text-gold max-md:absolute max-md:end-[-6px] max-md:top-3.5 max-md:me-0 max-md:w-[116px] max-md:opacity-55" />
        </div>
      </section>

      <main id="main" tabIndex={-1} className="site-wrap pb-16 outline-none">
        <div className="mt-9 mb-3.5 flex items-baseline justify-between max-md:mt-[22px] max-md:mb-2.5">
          <h2 className="m-0 font-display text-[26px] font-medium rtl:font-bold max-md:text-[22px]">
            {t('careers.openPositions', { count: 0 })}
          </h2>
        </div>
        <div data-testid="careers-empty" className="rounded-md bg-card px-6 py-14 text-center shadow-card">
          <h3 className="m-0 mb-2 font-display text-[28px] font-medium rtl:font-bold">{t('careers.emptyTitle')}</h3>
          <p className="mx-auto mb-0 max-w-[44ch] text-muted-foreground">{t('careers.emptyBody')}</p>
        </div>
      </main>
    </>
  );
}
