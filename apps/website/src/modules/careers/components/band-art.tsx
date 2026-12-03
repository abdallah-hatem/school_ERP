import type { SchoolProfile } from '@/lib/school-profile';
import { BandCrest } from '@/shared/components/school-mark';

/**
 * The art at the end of the careers band (design A1): the line-drawn gold crest — or, when the
 * school has a logo in the ERP, that logo instead (plan → Design), set on a white medallion inside
 * a fine gold ring so any logo reads on the navy. Decorative: the school's name is in the header.
 */
export function BandArt({ school }: { school: Pick<SchoolProfile, 'logoUrl'> }) {
  if (!school.logoUrl) {
    return (
      <BandCrest className="text-gold me-[30px] w-[250px] justify-self-end max-md:absolute max-md:end-[-6px] max-md:top-3.5 max-md:me-0 max-md:w-[116px] max-md:opacity-55" />
    );
  }
  return (
    <div
      aria-hidden="true"
      className="border-gold me-[30px] grid size-[220px] place-items-center justify-self-end rounded-full border p-2.5 max-md:absolute max-md:end-3 max-md:top-5 max-md:me-0 max-md:size-[92px] max-md:p-1 max-md:opacity-70"
    >
      <div className="bg-card grid size-full place-items-center rounded-full p-8 max-md:p-3">
        {/* The school's logo from this origin at its versioned address; no optimiser. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={school.logoUrl} alt="" width={140} height={140} className="size-full object-contain" />
      </div>
    </div>
  );
}
