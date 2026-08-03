import { EmbedBuilder } from 'discord.js';
import { EmbedBrand, BRAND_HEX, BRAND_FOOTER, BRAND_VERSION } from './branding.js';

function branded(brand: EmbedBrand): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(BRAND_HEX[brand])
    .setFooter({ text: `${BRAND_FOOTER} • ${BRAND_VERSION}` })
    .setTimestamp(new Date());
}

const cap = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

export function errorEmbed(message: string, title = '❌ Error'): EmbedBuilder {
  return branded(EmbedBrand.Danger).setTitle(cap(title, 240)).setDescription(cap(message, 4096));
}
export function warningEmbed(message: string, title = '⚠️ Warning'): EmbedBuilder {
  return branded(EmbedBrand.Warning).setTitle(cap(title, 240)).setDescription(cap(message, 4096));
}
export function infoEmbed(message: string, title?: string): EmbedBuilder {
  const e = branded(EmbedBrand.Info).setDescription(cap(message, 4096));
  if (title) e.setTitle(cap(title, 240));
  return e;
}
export function successEmbed(message: string, title = '✅ Success'): EmbedBuilder {
  return branded(EmbedBrand.Success).setTitle(cap(title, 240)).setDescription(cap(message, 4096));
}