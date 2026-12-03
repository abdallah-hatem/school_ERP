import { NotFoundException } from '@nestjs/common';
import sharp from 'sharp';
import type { SettingsService, FileStorageService } from '../../../core/settings';
import type { ApplicationIntakeService } from '../applications/services/application-intake.service';
import type { JobsService } from '../jobs/services/jobs.service';
import type { WebsiteApiRepository } from './repositories/website-api.repository';
import { WebsiteApiService } from './services/website-api.service';
import { logoAsPng, WEBSITE_LOGO_MAX_PX } from './website-logo';

/*
 * The logo the website gets (plan T9, security review S3): always a PNG of at most 1024 px, drawn
 * through the sign-in logo's own SVG rules (entities refused, density from the declared size), and
 * a logo that can't be drawn is answered 404 without being tried again on every read.
 */

const sizeOf = async (png: Buffer) => {
  const { format, width = 0, height = 0 } = await sharp(png).metadata();
  return { format, width, height };
};

describe('logoAsPng', () => {
  it('an_oversized_svg (declared 100,000 px wide) is drawn at most 1024 px', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="100000" height="50000"><rect width="100000" height="50000" fill="#0a7"/></svg>');
    const out = await sizeOf(await logoAsPng(svg, '/files/logo/logo-a.svg'));
    expect(out.format).toBe('png');
    expect(Math.max(out.width, out.height)).toBeLessThanOrEqual(WEBSITE_LOGO_MAX_PX);
  });

  it('a_huge_jpeg (6000 × 4000) is shrunk to 1024 px, and comes back as PNG', async () => {
    const jpeg = await sharp({ create: { width: 6000, height: 4000, channels: 3, background: { r: 10, g: 120, b: 110 } } }).jpeg().toBuffer();
    const out = await sizeOf(await logoAsPng(jpeg, '/files/logo/logo-b.jpg'));
    expect(out).toMatchObject({ format: 'png', width: 1024 });
    expect(Math.abs(out.height - 683)).toBeLessThanOrEqual(1);
  });

  it('a small logo is never enlarged', async () => {
    const png = await sharp({ create: { width: 64, height: 32, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } } }).png().toBuffer();
    expect(await sizeOf(await logoAsPng(png, '/files/logo/logo-c.png'))).toEqual({ format: 'png', width: 64, height: 32 });
  });

  it('an_svg_with_entity_declarations is refused (the "billion laughs" shape) — by its name or by its bytes', async () => {
    const svg = Buffer.from('<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "aaaaaaaa">]><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><text>&a;</text></svg>');
    await expect(logoAsPng(svg, '/files/logo/logo-d.svg')).rejects.toThrow(/entity/i);
    await expect(logoAsPng(svg, '/files/logo/logo-d.png')).rejects.toThrow(/entity/i);
  });

  it('bytes that are no image are refused', async () => {
    await expect(logoAsPng(Buffer.from('not an image at all'), '/files/logo/logo-e.png')).rejects.toThrow();
  });
});

describe('WebsiteApiService.logo — a logo that can’t be drawn', () => {
  it('a_failed_conversion_is_remembered: 404 every time, the file read once', async () => {
    const readUrl = jest.fn(() => Promise.resolve(Buffer.from('<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "a">]><svg/>')));
    const settings = { getValues: jest.fn(() => Promise.resolve({ 'school.logoUrl': '/files/logo/logo-x.svg' })) };
    const service = new WebsiteApiService(
      {} as WebsiteApiRepository,
      settings as unknown as SettingsService,
      { readUrl } as unknown as FileStorageService,
      {} as JobsService,
      {} as ApplicationIntakeService,
    );
    for (let i = 0; i < 3; i++) await expect(service.logo()).rejects.toBeInstanceOf(NotFoundException);
    expect(readUrl).toHaveBeenCalledTimes(1);
  });

  it('a good logo is converted once, then served from memory until it changes', async () => {
    const png = await sharp({ create: { width: 2000, height: 1000, channels: 3, background: { r: 1, g: 2, b: 3 } } }).png().toBuffer();
    const readUrl = jest.fn(() => Promise.resolve(png));
    let url = '/files/logo/logo-1.png';
    const settings = { getValues: jest.fn(() => Promise.resolve({ 'school.logoUrl': url })) };
    const service = new WebsiteApiService(
      {} as WebsiteApiRepository,
      settings as unknown as SettingsService,
      { readUrl } as unknown as FileStorageService,
      {} as JobsService,
      {} as ApplicationIntakeService,
    );
    const first = await service.logo();
    expect((await sizeOf(first.png)).width).toBe(1024);
    await service.logo();
    expect(readUrl).toHaveBeenCalledTimes(1);
    url = '/files/logo/logo-2.png';
    const second = await service.logo();
    expect(second.version).not.toBe(first.version);
    expect(readUrl).toHaveBeenCalledTimes(2);
  });
});
