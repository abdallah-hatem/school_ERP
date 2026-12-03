/** The limits in force (`AppConfig.rateLimit`). A token, so an e2e test can set its own. */
export const RATE_LIMITS = Symbol('RATE_LIMITS');

/** The `website` bucket's env limits (`AppConfig.websiteRateLimit`). A token, so an e2e test can set its own. */
export const WEBSITE_RATE_LIMITS = Symbol('WEBSITE_RATE_LIMITS');

/**
 * Where the `website` bucket reads Settings → Recruitment's G-22 limits (`WebsiteLimitSettings`):
 * provided by the recruitment module, which owns those settings.
 */
export const WEBSITE_LIMIT_SETTINGS = Symbol('WEBSITE_LIMIT_SETTINGS');
