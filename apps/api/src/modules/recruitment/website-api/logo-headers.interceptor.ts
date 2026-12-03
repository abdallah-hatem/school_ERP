import { CallHandler, ExecutionContext, Injectable, NestInterceptor, StreamableFile } from '@nestjs/common';
import { WEBSITE_LOGO_VERSION_HEADER } from '@school-erp/shared';
import type { Response } from 'express';
import { map, type Observable } from 'rxjs';
import type { WebsiteLogo } from './services/website-api.service';

/**
 * `GET /school/logo`'s answer: the PNG bytes as the body, and the version they are in `ETag` and
 * `X-Logo-Version` — so the website files them under the right `/school-logo-<version>.png` even
 * when the logo changed between its `GET /school` and this call.
 */
@Injectable()
export class LogoHeadersInterceptor implements NestInterceptor<WebsiteLogo, StreamableFile> {
  intercept(context: ExecutionContext, next: CallHandler<WebsiteLogo>): Observable<StreamableFile> {
    const res = context.switchToHttp().getResponse<Response>();
    return next.handle().pipe(
      map((logo) => {
        res.setHeader('ETag', `"${logo.version}"`);
        res.setHeader(WEBSITE_LOGO_VERSION_HEADER, logo.version);
        return new StreamableFile(logo.png, { type: 'image/png', length: logo.png.length });
      }),
    );
  }
}
