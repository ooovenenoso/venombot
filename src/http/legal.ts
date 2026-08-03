import { BRAND } from '../brand.js';

export type LegalDocument = 'terms' | 'privacy' | 'refund' | 'acceptable-use';

const effectiveDate = 'July 19, 2026';
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);

const documents: Record<LegalDocument, { title: string; sections: Array<[string, string]> }> = {
  terms: {
    title: 'Terms of Service',
    sections: [
      ['The service', `${BRAND.name} is a hosted Discord service for administering and automating Rust Console Edition gameservers. These Terms apply to guild owners and administrators who install or purchase the service.`],
      ['Authority and account security', 'You must be authorized to manage each Discord guild and gameserver you connect. You are responsible for Discord permissions, authorized operators, accurate server information, and protecting access to your Discord and gameserver accounts.'],
      ['Subscription', 'The launch plan is $15 USD per connected gameserver slot per month, with all currently available VenomBot modules included. Eligible new subscriptions receive a seven-day trial. Stripe processes subscription payments. Quantities, renewals, cancellations, and invoices are managed through VenomBot Billing and the Stripe Customer Portal.'],
      ['Acceptable use', 'You may not use VenomBot to access a server without permission, evade platform restrictions, distribute malware, harass users, commit fraud, interfere with service operation, or violate Discord, Stripe, Rust Console Edition, or applicable law.'],
      ['Service changes and availability', 'We may maintain, secure, modify, suspend, or discontinue features. No uninterrupted-availability or response-time guarantee is offered unless a separate written agreement states otherwise.'],
      ['Third-party services', 'VenomBot depends on Discord, Stripe, gameserver connectivity, and other configured providers. Their terms, availability, and processing practices also apply. VenomBot is not affiliated with or endorsed by Facepunch Studios, Double Eleven, Discord, or Stripe.'],
      ['Suspension and termination', 'We may suspend access for nonpayment, security threats, abuse, unauthorized access, or violations of these Terms. You may cancel through the Billing controls. Cancellation does not erase records that must be retained for security, billing, fraud prevention, backup integrity, or legal obligations.'],
      ['Disclaimers and liability', 'The service is provided as available. To the maximum extent permitted by law, the operator of this VenomBot deployment is not liable for indirect, incidental, special, consequential, or punitive damages, lost profits, lost game data, or actions performed by authorized guild operators.'],
      ['Contact', 'Questions, account requests, or legal notices may be sent to the support address below.'],
    ],
  },
  privacy: {
    title: 'Privacy Policy',
    sections: [
      ['Data we process', 'VenomBot processes Discord user, guild, role, channel, message, interaction, and webhook identifiers; gameserver labels, endpoints, status, player and event data; configuration, audit, entitlement, and usage records; and Stripe customer, subscription, invoice, and event identifiers. RCON credentials and persisted Discord webhook URLs are encrypted with authenticated encryption and external key material.'],
      ['Payment data', 'Stripe processes payment-card and billing details. VenomBot does not store complete card numbers or card security codes. Stripe sends VenomBot the billing identifiers and status required to manage subscriptions and gameserver slots.'],
      ['How data is used', 'Data is used to provide Discord and gameserver operations, authenticate requests, enforce permissions and paid capacity, fulfill configured automation, diagnose incidents, prevent abuse, support customers, reconcile payments, restore backups, and comply with legal obligations.'],
      ['Sharing', 'Data is shared only as needed with configured processors and infrastructure providers such as Discord and Stripe, with operators you authorize in your guild, when required by law, or to protect users and the service. VenomBot does not sell personal information.'],
      ['Security', 'Production runs as a restricted non-root service. Sensitive persisted credentials use versioned AES-256-GCM encryption. Logs use centralized secret redaction, backups are encrypted and authenticated, and readiness checks validate persisted ciphertext. No system can guarantee absolute security.'],
      ['Retention and deletion', 'Operational, security, billing, audit, and backup records are retained only as reasonably necessary for the purposes described above. Guild owners may request access or deletion through support. Some records may be retained where required for billing, fraud prevention, dispute resolution, backup integrity, or legal compliance.'],
      ['Your choices', 'Guild owners can remove gameservers, cancel billing, remove VenomBot from a guild, or contact support for data requests. Removing the bot does not automatically erase billing or security records.'],
      ['Children', 'VenomBot is a server-administration product and is not directed to children under 13 or the minimum age required by applicable law and Discord.'],
      ['Changes and contact', 'Material policy changes will be reflected by an updated effective date. Privacy questions and requests may be sent to the support address below.'],
    ],
  },
  refund: {
    title: 'Refund and Cancellation Policy',
    sections: [
      ['Trial', 'Eligible new subscriptions include a seven-day trial. Cancel before the trial ends to avoid the first recurring charge.'],
      ['Recurring billing', 'VenomBot costs $15 USD per connected gameserver slot per month. Slot increases may be prorated and charged immediately. Slot reductions take effect according to the billing schedule shown before confirmation.'],
      ['Cancellation', 'Guild owners can cancel from VenomBot Billing. Access continues according to the Stripe subscription state shown at cancellation. There is no failed-payment grace period at launch.'],
      ['Refunds', 'Payments are generally non-refundable once a billing period begins, except where required by law or where the operator of this VenomBot deployment confirms a duplicate charge or service billing error. Removing VenomBot, disconnecting a gameserver, or failing to use the service does not automatically issue a refund.'],
      ['Billing disputes', 'Contact support with the Discord guild ID, invoice ID, and a description of the issue. Do not send card numbers, RCON credentials, webhook URLs, or secret keys.'],
    ],
  },
  'acceptable-use': {
    title: 'Acceptable Use Policy',
    sections: [
      ['Authorized administration only', 'Connect and control only Discord guilds and Rust Console Edition gameservers you are authorized to administer.'],
      ['Prohibited activity', 'Do not use VenomBot for unauthorized access, credential theft, fraud, payment abuse, malware, denial-of-service activity, harassment, illegal content, evasion of platform enforcement, or actions that violate Discord, Stripe, gameserver-provider, or applicable-law requirements.'],
      ['Automation responsibility', 'Guild owners are responsible for configured commands, modules, products, kits, schedules, AI-assisted proposals, permissions, and the actions of authorized operators. AI output is constrained and revalidated, but operators must review consequential configurations.'],
      ['Platform protection', 'Do not probe, overload, reverse engineer for abuse, bypass entitlement checks, forge tenant identities, replay protected requests, or attempt to obtain another tenant’s data or secrets.'],
      ['Enforcement', 'VenomBot may restrict, suspend, or terminate access and preserve relevant evidence when activity threatens users, gameservers, payment systems, infrastructure, or legal compliance. Report suspected abuse to support.'],
    ],
  },
};

export function renderLegalPage(document: LegalDocument, supportEmail: string): string {
  const item = documents[document];
  const sections = item.sections.map(([heading, body]) => `<section><h2>${escapeHtml(heading)}</h2><p>${escapeHtml(body)}</p></section>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${item.title} • ${BRAND.name}</title><meta name="description" content="${item.title} for ${BRAND.name}"><style>:root{color-scheme:dark;--v:#39ff14;--bg:#070b08;--card:#101712;--muted:#a9b6ac}*{box-sizing:border-box}body{margin:0;background:radial-gradient(circle at 85% 0,#17351d 0,transparent 34%),var(--bg);color:#f4fff6;font:16px/1.65 system-ui,sans-serif}main{max-width:880px;margin:auto;padding:64px 24px 96px}header{border-bottom:1px solid #29432e;padding-bottom:30px;margin-bottom:32px}.mark{color:var(--v);font-weight:800;letter-spacing:.12em;text-transform:uppercase}h1{font-size:clamp(2.2rem,6vw,4rem);line-height:1.05;margin:.35em 0}h2{font-size:1.15rem;color:var(--v);margin:0 0 8px}section{background:color-mix(in srgb,var(--card) 88%,transparent);border:1px solid #203326;border-radius:14px;padding:22px 24px;margin:14px 0}p{margin:0;color:#d7e4da}footer{color:var(--muted);margin-top:36px}a{color:var(--v)}</style></head><body><main><header><div class="mark">${BRAND.name}</div><h1>${item.title}</h1><p>Effective ${effectiveDate}</p></header>${sections}<footer>Contact: <a href="mailto:${escapeHtml(supportEmail)}">${escapeHtml(supportEmail)}</a><br>${BRAND.footer}</footer></main></body></html>`;
}
