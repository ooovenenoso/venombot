const REPOSITORY_URL = 'https://github.com/ooovenenoso/VenomBot';
const configuredPublicBase = process.env.VENOM_PUBLIC_BASE_URL?.trim().replace(/\/+$/, '') ?? '';
const PUBLIC_BASE_URL = configuredPublicBase || REPOSITORY_URL;
const hostedUrl = (path: string, fallback: string): string =>
  configuredPublicBase ? `${configuredPublicBase}${path}` : fallback;

export const BRAND = Object.freeze({
  name: 'VenomBot',
  shortName: 'venom',
  categoryName: 'venombot',
  footer: 'VenomBot • Rust Console server management',
  description: 'Open-source Discord control and automation for GPORTAL Rust Console Edition community servers.',
  primaryColor: 0x39ff14,
  successColor: 0x20c997,
  warningColor: 0xffc857,
  dangerColor: 0xff3b5c,
  infoColor: 0x25b8ff,
  neutralColor: 0x8b95a5,
  userAgent: 'VenomBot/0.1',
  publicBaseUrl: PUBLIC_BASE_URL,
  landingUrl: hostedUrl('/venom/', REPOSITORY_URL),
  supportEmail: process.env.VENOM_SUPPORT_EMAIL?.trim() || 'support@example.com',
  termsUrl: hostedUrl('/venom/legal/terms/', `${REPOSITORY_URL}/blob/main/LICENSE`),
  privacyUrl: hostedUrl('/venom/legal/privacy/', `${REPOSITORY_URL}/blob/main/SECURITY.md`),
  refundUrl: hostedUrl('/venom/legal/refund/', REPOSITORY_URL),
  acceptableUseUrl: hostedUrl('/venom/legal/acceptable-use/', `${REPOSITORY_URL}/blob/main/SECURITY.md`),
  avatarUrl: hostedUrl('/venom/assets/avatar.jpg', `${REPOSITORY_URL}/raw/main/assets/branding/venombot-avatar-256.jpg`),
  bannerUrl: hostedUrl('/venom/assets/banner.jpg', `${REPOSITORY_URL}/raw/main/assets/branding/venombot-banner-1280x720.jpg`),
  webhookNames: Object.freeze({
    audit: 'VenomBot Audit',
    console: 'VenomBot Console',
    killfeed: 'VenomBot Killfeed',
    welcome: 'VenomBot Welcome',
  }),
});

export type BrandWebhookKind = keyof typeof BRAND.webhookNames;
