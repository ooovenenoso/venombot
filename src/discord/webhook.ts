import { WebhookClient, type WebhookMessageCreateOptions } from 'discord.js';

/**
 * Send one Discord webhook message and release the client's resources.
 * Kept behind a tiny adapter so core modules can be tested without loading
 * Discord's network client implementation.
 */
export async function sendDiscordWebhook(
  url: string,
  payload: WebhookMessageCreateOptions,
): Promise<void> {
  const webhook = new WebhookClient({ url });
  try {
    await webhook.send(payload);
  } finally {
    webhook.destroy();
  }
}
