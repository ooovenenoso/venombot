import { getDatabase } from '../db/connection.js';
import { ENCRYPTED_PASSWORD_MARKER, resolveRuntimeRconPassword } from './secret-store.js';
import { ENCRYPTED_WEBHOOK_MARKER, resolveRuntimeWebhookUrl, type WebhookPurpose } from './webhook-secret-store.js';

export type PersistedSecretValidation = {
  ok: boolean;
  rcon: boolean;
  webhooks: boolean;
  errors: string[];
};

export function validatePersistedSecrets(): PersistedSecretValidation {
  const db = getDatabase();
  const errors: string[] = [];
  const servers = db.prepare('SELECT guild_id,id,password FROM servers ORDER BY guild_id,id').all() as Array<{
    guild_id: string; id: string; password: string;
  }>;
  for (const row of servers) {
    if (row.password !== ENCRYPTED_PASSWORD_MARKER) {
      errors.push(`rcon_plaintext:${row.guild_id}:${row.id}`);
      continue;
    }
    const count = (db.prepare(`SELECT count(*) AS n FROM venom_secret_versions
      WHERE guild_id=? AND server_id=? AND kind='rcon_password' AND active=1`).get(row.guild_id, row.id) as { n: number }).n;
    if (count !== 1) {
      errors.push(`rcon_active_count:${row.guild_id}:${row.id}:${count}`);
      continue;
    }
    try {
      if (!resolveRuntimeRconPassword(row.guild_id, row.id)) errors.push(`rcon_empty:${row.guild_id}:${row.id}`);
    } catch {
      errors.push(`rcon_decrypt:${row.guild_id}:${row.id}`);
    }
  }

  const purposes: Array<{ purpose: WebhookPurpose; column: string }> = [
    { purpose: 'audit', column: 'audit_webhook_url' },
    { purpose: 'console', column: 'console_webhook_url' },
    { purpose: 'killfeed', column: 'killfeed_webhook_url' },
  ];
  const channels = db.prepare(`SELECT guild_id,audit_webhook_url,console_webhook_url,killfeed_webhook_url
    FROM channels ORDER BY guild_id`).all() as Array<Record<string, string | null>>;
  for (const row of channels) {
    const guildId = String(row.guild_id);
    for (const { purpose, column } of purposes) {
      const marker = row[column];
      if (marker == null) continue;
      if (marker !== ENCRYPTED_WEBHOOK_MARKER) {
        errors.push(`webhook_plaintext:${guildId}:${purpose}`);
        continue;
      }
      const count = (db.prepare(`SELECT count(*) AS n FROM venom_secret_versions
        WHERE guild_id=? AND server_id IS NULL AND kind=? AND active=1`).get(guildId, `discord_webhook_${purpose}`) as { n: number }).n;
      if (count !== 1) {
        errors.push(`webhook_active_count:${guildId}:${purpose}:${count}`);
        continue;
      }
      try {
        const value = resolveRuntimeWebhookUrl(guildId, purpose);
        if (!value || !/^https:\/\/[^/]+\/api(?:\/v\d+)?\/webhooks\//.test(value)) {
          errors.push(`webhook_invalid:${guildId}:${purpose}`);
        }
      } catch {
        errors.push(`webhook_decrypt:${guildId}:${purpose}`);
      }
    }
  }
  const rcon = !errors.some((error) => error.startsWith('rcon_'));
  const webhooks = !errors.some((error) => error.startsWith('webhook_'));
  return { ok: rcon && webhooks, rcon, webhooks, errors };
}
