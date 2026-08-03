# Security Policy

## Supported version

Security fixes are applied to the latest commit on `main`. This project is pre-1.0; operators should review changes and pin deployments to a tested commit.

## Reporting a vulnerability

Please use GitHub's **private vulnerability reporting** for this repository:

https://github.com/ooovenenoso/VenomBot/security/advisories/new

Do not open a public issue for vulnerabilities involving authentication, authorization, cross-guild access, RCON credentials, Discord tokens, webhooks, encryption keys, payment flows, remote command execution, or sensitive logs.

Include:

- affected commit/version;
- impact and prerequisites;
- minimal reproduction steps;
- suggested mitigation, if known.

## Operator responsibilities

- Use VenomBot only on Discord guilds and Rust servers you are authorized to administer.
- Store `.env` and key files outside version control with least-privilege filesystem permissions.
- Use a dedicated Discord bot, database, and service account.
- Keep RCON endpoints firewalled and restrict inbound access.
- Rotate any credential that appears in logs, chat, issues, commits, or screenshots.
- Test upgrades against a database backup before deploying.
- Keep entitlement enforcement in a safe mode until your own configuration is validated.

No deployment should rely on the placeholder values in `.env.example`.
