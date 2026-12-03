import sharp from 'sharp';
import { SVG_LOGO_MAX_PX, svgToPng } from '../../../core/settings';

/** The website's logo is at most this many pixels on its longest side (the sign-in logo's rule). */
export const WEBSITE_LOGO_MAX_PX = SVG_LOGO_MAX_PX;

/** An SVG by its stored name, or by its first bytes (a logo stored before uploads were converted). */
function isSvg(bytes: Buffer, url: string): boolean {
  if (/\.svg$/i.test(url)) return true;
  const head = bytes.subarray(0, 256).toString('utf8').trimStart();
  return head.startsWith('<svg') || head.startsWith('<?xml');
}

/**
 * The school's logo as the website gets it: a PNG at most 1024 px on its longest side. An SVG goes
 * through `svgToPng` (entity declarations refused, the density picked from its declared size,
 * capped at 1024 px); a raster (PNG, JPEG) is shrunk to fit — never enlarged. sharp's own input
 * limit (268 megapixels) refuses a decompression bomb. Throws when the logo can't be drawn; the
 * caller answers 404 and doesn't try again for that logo.
 */
export async function logoAsPng(bytes: Buffer, url: string): Promise<Buffer> {
  if (isSvg(bytes, url)) return svgToPng(bytes);
  return sharp(bytes)
    .resize(WEBSITE_LOGO_MAX_PX, WEBSITE_LOGO_MAX_PX, { fit: 'inside', withoutEnlargement: true })
    .png()
    .toBuffer();
}
