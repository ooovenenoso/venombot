# Contributing to VenomBot

Thanks for helping improve VenomBot.

## Before opening an issue

- Search existing issues and discussions.
- Do not post Discord tokens, RCON passwords, webhook URLs, private server addresses, database files, logs containing player data, or other secrets.
- Use GitHub private vulnerability reporting for security issues; see `SECURITY.md`.

## Development setup

```bash
git clone https://github.com/ooovenenoso/VenomBot.git
cd VenomBot
npm ci
cp .env.example .env
npm run typecheck
npm test
npm run build
```

Use placeholder credentials and synthetic guild/server/player IDs in tests and examples.

## Pull requests

1. Create a focused branch from `main`.
2. Keep each pull request limited to one coherent change.
3. Add or update tests for changed behavior.
4. Run `npm run typecheck`, `npm test`, and `npm run build`.
5. Document configuration, migration, or operator-facing changes.
6. Explain security and backward-compatibility implications.

Do not weaken guild/server scoping, runtime authorization, secret redaction, idempotency, or destructive-action confirmation without a documented threat-model update.

By contributing, you agree that your contribution is licensed under the MIT License.
