# VenomBot

![VenomBot header](assets/branding/venombot-header-1280x511.jpg)

**Open-source Discord control and automation for Rust Console Edition community servers.** VenomBot connects Discord guilds to GPORTAL-hosted Rust Console Edition servers through [rce.js](https://github.com/b1nzeex/rce.js), providing multi-server administration, live events, kits, game modes, economy features, and auditable RCE operations from one bot.

[![CI](https://github.com/ooovenenoso/VenomBot/actions/workflows/ci.yml/badge.svg)](https://github.com/ooovenenoso/VenomBot/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-39ff14.svg)](LICENSE)

> **Independent project:** VenomBot is not affiliated with or endorsed by Facepunch Studios, Double Eleven, GPORTAL, Discord, Stripe, or the rce.js maintainers. Use it only on guilds and gameservers you are authorized to administer.

## What it includes

- **Multi-tenant, multi-server RCE bridge** with namespaced routing, reconnects, and persisted server configuration.
- **Discord control center** with runtime authorization, audit events, onboarding, and server management.
- **Console relay** for commands, responses, chat, killfeed, and supported Rust events.
- **Account linking** between Discord users and PlayStation/Xbox in-game names.
- **Killfeed and statistics** with player stats, leaderboards, recent events, and matchups.
- **Kits and Kit Builder** with quickchat triggers, cooldowns, catalog autocomplete, and lifecycle cleanup.
- **Broadcasts and scheduled commands** with separate chat/control queues and rate limiting.
- **Game modes** including FFA/TDM orchestration and Discord Forum integration.
- **Server modules** for population, event announcements, Prison, Lockdown, Economy, Shop, and AI-assisted AgentSupport workflows.
- **Operational safety** with SQLite migrations, encrypted RCON/webhook secrets, redacted logs, `/healthz`, `/readyz`, `/metrics`, backups, and watchdog units.

## Requirements

- Node.js **20 or newer**
- A Discord application/bot with application commands enabled
- A Rust Console Edition community server with RCON credentials (designed for GPORTAL)
- Linux is recommended for the included systemd deployment units

## Quick start

```bash
git clone https://github.com/ooovenenoso/VenomBot.git
cd VenomBot
npm ci
cp .env.example .env
```

Edit `.env` and provide at minimum:

```dotenv
DISCORD_TOKEN=your_discord_bot_token
DISCORD_CLIENT_ID=your_discord_application_id
HOME_GUILD_ID=123456789012345678
DISCORD_COMMAND_SCOPE=guild
```

Never commit `.env`, RCON passwords, Discord tokens, webhook URLs, Stripe secrets, databases, or encryption keys.

Build, validate, and start:

```bash
npm run typecheck
npm test
npm run build
npm start
```

For development with automatic reload:

```bash
npm run dev
```

## Connect a GPORTAL Rust Console server

1. Enable and retrieve the RCON connection details in your GPORTAL server administration panel.
2. Invite VenomBot to your Discord guild with the permissions needed for commands, channels, webhooks, and embeds.
3. Start the bot with `DISCORD_COMMAND_SCOPE=guild` while testing.
4. Use VenomBot's onboarding/control flow to add the server host, RCON port, password, and a short server identifier such as `main`.
5. Confirm the server is connected with the status controls before enabling modules that send commands.

RCON credentials are sensitive. In production, configure the `VENOM_RCON_MASTER_KEY_FILE` and `VENOM_WEBHOOK_MASTER_KEY_FILE` paths to private files owned by the service account.

## Common commands

The exact registered commands depend on enabled modules and command scope. Core command groups include:

```text
/venom
/server
/control
/send
/link
/killfeed
/killfeed-admin
/kit
/kitbuilder
/broadcast
/scheduled-commands
/pop
/events
/events-admin
/prison
/lockdown
/game
/economy
/shop
/agentsupport
/agentsupport-admin
```

Run this to inspect the command catalog from the source tree:

```bash
npm run build
node scripts/list-commands.mjs
```

## Configuration and data

- Runtime configuration: `.env` (copy from `.env.example`)
- Default SQLite database: `./data/rustbridge.sqlite`
- Compiled output: `./dist`
- Production service examples: `deploy/systemd/`
- Nginx reverse-proxy example: `deploy/nginx/venombot.conf`
- Module extension guide: [`docs/modules-howto.md`](docs/modules-howto.md)

The sample configuration contains placeholders only. Internal guild access is **disabled by default**; set `VENOM_INTERNAL_GUILD_IDS` explicitly only if you operate that trust model.

## Security model

VenomBot treats Discord permissions as presentation-layer controls, not final authorization. Sensitive actions are checked again at execution time and are scoped by guild/server. The project also includes:

- encrypted-at-rest RCON and webhook secrets;
- strict tenant scoping and cross-guild tests;
- idempotent database migrations and payment/webhook processing;
- command queues and cooldowns to reduce accidental RCE flooding;
- log redaction for credentials and bearer material;
- confirmation flows for destructive actions.

See [`SECURITY.md`](SECURITY.md) for vulnerability reporting and deployment guidance.

## Development

```bash
npm ci
npm run typecheck
npm test
npm run build
npm run doctor
```

Contributions are welcome. Read [`CONTRIBUTING.md`](CONTRIBUTING.md) and the [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md) before opening a pull request.

## Support the project

If VenomBot saves you time on your GPORTAL Rust Console server, consider supporting the maintainer:

- ☕ [Buy me a coffee](https://buymeacoffee.com/oooindefatigable) — donations are appreciated but never required.
- 💬 [Open a GitHub issue](https://github.com/ooovenenoso/VenomBot/issues) for bug reports, feature requests, or configuration help.
- 🛠 Configuration help — if you need hand-holding on a customization, opening an issue with your logs and `.env.example` (never your real `.env`) is the fastest path to a fix.

Contributions, bug reports and documentation PRs are also a great way to give back.

## License

VenomBot is released under the [MIT License](LICENSE).
