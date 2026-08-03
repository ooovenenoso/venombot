# Cómo crear un módulo en VenomBot

Receta paso a paso. El módulo `account-link` es la referencia completa: cada paso
aquí se mapea a un archivo de ese módulo.

## Filosofía

Un **módulo** es una feature Discord-side autocontenida:
- Registra sus propios slash commands
- Maneja sus propios modals y botones
- Es dueño de sus tablas en DB
- Puede subscribirse a eventos (`MessageCreate`, `playerListUpdated`, etc.)

Los módulos **nunca tocan archivos del core**. Toda integración con el bot pasa
por el `ModuleContext` y los registries pluggables. Si necesitás algo que no
está expuesto por el contexto, **añadilo al contexto** (no hackees el core).

---

## Cuándo crear un módulo

- La feature se monta sobre slash commands o modal/button flows.
- Tiene estado propio (tabla, settings, configuración).
- Puede ser activado/desactivado como unidad.

**No** es un módulo: una utilidad compartida (→ `src/util/`), un comando
pequeño sin estado (→ `src/commands/`), un cambio transversal (→ patch al
core).

---

## Anatomía de un módulo

```
src/modules/
  <name>/
    index.ts          ← entry point: exporta `register(ctx)`
    repository.ts     ← acceso a DB (opcional, si tiene estado)
    command.ts        ← SlashCommandBuilder + handler de slash
    form.ts           ← handlers de modal submit (opcional)
    buttons.ts        ← handlers de button/select (opcional)
    migration.sql.ts  ← si la tabla no encaja en migrations.ts (opcional)
  register.ts         ← se importa UNA línea por módulo
  autocomplete-registry.ts        ← infraestructura (ya existe)
  interaction-handler-registry.ts  ← infraestructura (ya existe)
  index.ts            ← infraestructura (ya existe)
```

`account-link/` muestra la convención completa con subcommands, modales y
botones. Para un módulo más chico podés saltarte `form.ts`/`buttons.ts`.

---

## Paso 1 — Crear la carpeta y el `index.ts`

```ts
// src/modules/<name>/index.ts
import type { ModuleRegister } from '../index.js';
import { myCommand, handleMyCommand, handleMyAutocomplete } from './command.js';
import { registerModalHandler } from '../interaction-handler-registry.js';

export const register: ModuleRegister = (ctx) => {
  ctx.log.info('activating <name> module');

  ctx.addCommand('<name>', myCommand.toJSON(), handleMyCommand);
  ctx.addAutocomplete('<name>', handleMyAutocomplete);
  // registerModalHandler('<name>-modal', handleMySubmit);   // si tenés modal
  // registerComponentHandler('<name>-btn', handleMyButton); // si tenés botón
};
```

Lo que entra al `ctx` (ver `src/modules/index.ts`):

| Campo              | Para qué sirve                                          |
| ------------------ | ------------------------------------------------------- |
| `addCommand`       | Registra slash command (`name`, json, handler)          |
| `addModal`         | Registra handler de modal por prefijo de customId       |
| `addAutocomplete`  | Registra handler de autocomplete para un command name  |
| `client`           | `discord.js` Client si necesitás subscribir eventos      |
| `log`              | Logger pino con scope ya seteado a `modules`            |

---

## Paso 2 — Registrarlo en el loader

```ts
// src/modules/register.ts
import * as accountLink from './account-link/index.js';
import * as myModule   from './<name>/index.js';        // ← añadir

registerModule('account-link', accountLink.register);
registerModule('<name>',       myModule.register);       // ← añadir
```

**Importante**: el orden de los imports NO determina el orden de activación.
`registerModule` solo apila. La activación ocurre en `activateAll`, que itera
el array en orden de registro. Si tu módulo depende de que otro esté activo
primero, decilo explícitamente y no confíes en el orden del archivo.

---

## Paso 3 — `command.ts`: el slash command

```ts
// src/modules/<name>/command.ts
import {
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  MessageFlags,
} from 'discord.js';
import { errorEmbed, successEmbed } from '../../discord/embed-helpers.js';

export const myCommand = new SlashCommandBuilder()
  .setName('<name>')
  .setDescription('Short, user-facing description')
  .addStringOption((o) =>
    o.setName('server')
      .setDescription('Server identifier')
      .setRequired(true)
      .setAutocomplete(true),     // ← usa el server-autocomplete global
  );

export async function handleMyCommand(
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  if (!interaction.guildId) {
    await interaction.reply({
      embeds: [errorEmbed('This command must be used in a guild.')],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  // ...
}

export async function handleMyAutocomplete(
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  // Si tu comando usa un campo `server`, reusá el autocomplete global:
  const { handleServerAutocomplete } = await import(
    '../../discord/autocomplete-server.js'
  );
  await handleServerAutocomplete(interaction as any);
}
```

### Reglas para el handler del slash

- **Siempre chequeá `interaction.guildId`** antes de operar. Si es `null`
  respondé con embed de error ephemeral y `return`.
- **Todas las respuestas con embeds** usá `errorEmbed` / `successEmbed` /
  `infoEmbed` / `warningEmbed` de `discord/embed-helpers.ts`. No armes
  `EmbedBuilder` a mano — la marca y footer vienen gratis.
- **Por defecto**, usá `MessageFlags.Ephemeral` (64) para feedback. Solo
  hacé respuestas públicas si el contenido es para todo el guild
  (announcements, leaderboards, etc.).
- **Subcomandos**: si tu command tiene 2+ flujos distintos, usá
  `SlashCommandBuilder.addSubcommand` (un nivel) o
  `addSubcommandGroup` (dos niveles). `account-link` es el ejemplo con
  subcommands.

### Server autocomplete

Si tu command tiene un campo `server` con `.setAutocomplete(true)`, **siempre**
registrá `handleMyAutocomplete` y delegá a `handleServerAutocomplete`. Esto
reusa la query de servers registrados y mantiene consistencia con `/server`,
`/send`, `/control`.

---

## Paso 4 — `form.ts`: handlers de modal (opcional)

```ts
// src/modules/<name>/form.ts
import { errorEmbed, successEmbed } from '../../discord/embed-helpers.js';
import { postAudit } from '../../discord/audit.js';
import {
  MessageFlags,
  type ModalSubmitInteraction,
} from 'discord.js';
import { parseMyModalCustomId } from './command.js';

export async function handleMySubmit(
  interaction: ModalSubmitInteraction,
): Promise<void> {
  const parsed = parseMyModalCustomId(interaction.customId);
  if (!parsed) {
    await interaction.reply({
      embeds: [errorEmbed('Invalid form submission.')],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  // SIEMPRE: chequeá que interaction.user.id === parsed.userId.
  // Discord te deja hacer click en cualquier modal viejo si el token
  // no expiró. No confíes solo en el customId — verificá el actor.
  if (interaction.user.id !== parsed.userId) {
    await interaction.reply({
      embeds: [errorEmbed('This form is not for you.')],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  // ... lógica + DB + postAudit + reply
}
```

Convención de `customId` para modales:
```
<prefix>:<guildId>:<serverId>:<...>:<userId>
```
El `<prefix>` es lo que registra el módulo en `index.ts` con
`registerModalHandler('<prefix>', handler)`. El **prefijo debe ser único** —
el router despacha por el primer segmento.

Helpers a exportar (siguiendo el patrón de `account-link`):
- `modalCustomId(...): string` — arma el customId
- `parseModalCustomId(customId): T | null` — lo desarma, valida tipos y largo

---

## Paso 5 — `buttons.ts`: handlers de button/select (opcional)

```ts
// src/modules/<name>/buttons.ts
import {
  MessageFlags,
  type ButtonInteraction,
  type AnySelectMenuInteraction,
} from 'discord.js';
import { errorEmbed, successEmbed } from '../../discord/embed-helpers.js';

export async function handleMyButton(
  interaction: ButtonInteraction | AnySelectMenuInteraction,
): Promise<void> {
  if (!interaction.isButton()) return;   // narrow defensivo

  // VALIDAR: interaction.user.id debe matchear el userId del customId.
  // Discord no impide que otro user clickee tu botón.

  await interaction.update({
    embeds: [successEmbed('Done.')],
    components: [],
  });
}
```

Tres reglas para botones que destruyen estado:

1. **Verificá el user.** CustomId forjado o click de otro user = error ephemeral.
2. **Verificá que el row sigue existiendo** (race con un delete previo).
3. **Reply con `interaction.update`** (no `interaction.reply`) si querés
   reemplazar el mensaje original. Usá `interaction.reply({ephemeral:true})`
   si necesitás un mensaje separado.

---

## Paso 6 — DB: migraciones y repositorio

### Si la tabla es standalone

Añadí un bloque `CREATE TABLE IF NOT EXISTS ...` al final del string
`SCHEMA` en `src/db/migrations.ts`. Mirá el bloque de `linked_accounts` como
referencia:

```sql
CREATE TABLE IF NOT EXISTS my_thing (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id        TEXT NOT NULL,
  server_id       TEXT NOT NULL,
  -- tus columnas
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (guild_id, server_id)
    REFERENCES servers(guild_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_my_thing_guild
  ON my_thing(guild_id);
```

**Reglas:**
- `guild_id` siempre presente (multi-tenant por guild).
- Si referenciás un server, FK con `ON DELETE CASCADE` para que borrar el
  server limpie tu tabla automáticamente.
- `IF NOT EXISTS` siempre — las migraciones son idempotentes.
- Índices en las columnas por las que filtrás (guild, server, user, etc.).

### Repository

```ts
// src/modules/<name>/repository.ts
import { getDatabase } from '../../db/connection.js';

export type MyThing = { /* row shape camelCased */ };

export function getMyThing(guildId: string, id: string): MyThing | undefined {
  const row = getDatabase()
    .prepare('SELECT * FROM my_thing WHERE guild_id=? AND id=?')
    .get(guildId, id) as Record<string, unknown> | undefined;
  return row ? toMyThing(row) : undefined;
}

function toMyThing(row: Record<string, unknown>): MyThing {
  return {
    /* map snake → camel, asserting types */
  };
}
```

Convención: el repo solo expone funciones puras. **No** se mezcla con
Discord, embeds, ni audit. Esos efectos viven en `form.ts` / `buttons.ts` /
`command.ts`.

---

## Paso 7 — Audit log

Si tu módulo hace cambios de estado persistentes, auditá siempre con
`postAudit`. Importa de `discord/audit.js`:

```ts
import { postAudit } from '../../discord/audit.js';

await postAudit({
  guildId,
  actorId: interaction.user.id,
  actorTag: interaction.user.tag,
  action: '<module>.<verb>',       // ej: "account.link.create"
  target: '<serverId>:<key>',       // o lo que tenga sentido
  details: 'platform=ps',           // opcional
});
```

Convención de `action`: `<module-name>.<verb>` en snake_case. Verbos comunes:
`create`, `edit`, `delete`, `unlink`, `toggle`, `reset`. Ejemplos reales:
`account.link.create`, `account.link.edit`, `account.link.unlink`.

---

## Paso 8 — Sender announcements (opcional)

Si querés que una acción del módulo se publique en el canal `#console-sender`
del server (formato `[{serverId}] <comando RCE>`), copiá el patrón de
`postLinkAnnouncement` en `account-link/command.ts`:

```ts
export async function postMyAnnouncement(
  guildId: string,
  serverId: string,
  text: string,
): Promise<void> {
  if (isServerMuted(guildId, serverId)) return;

  const ch = getDatabase()
    .prepare('SELECT console_webhook_url FROM channels WHERE guild_id=?')
    .get(guildId) as { console_webhook_url: string } | undefined;
  if (!ch) return;

  const rceCommand = `say "${text.replace(/"/g, '\\"')}"`;

  const identifier = `${guildId}:${serverId}`;
  const live = rce.getManager()?.getServers?.() ?? [];
  const isLive = (live as Array<{ identifier?: string }>).some(
    (s) => s.identifier === identifier,
  );

  if (isLive) {
    try {
      await rce.sendCommand(guildId, serverId, rceCommand);
      return;
    } catch { /* fall through */ }
  }

  // Fallback webhook
  try {
    const wh = new WebhookClient({ url: ch.console_webhook_url });
    await wh.send({
      content: `[${serverId}] ${rceCommand}`,
      username: `${serverId} say`,
    });
    wh.destroy();
  } catch { /* best-effort */ }
}
```

Reglas:
- **Muted check primero** — si el server está muted, skip silencioso.
- **RCE primero, webhook fallback** — si el server está conectado mandá por
  RCE; si no, mandá por webhook para que quede en el historial.
- **Texto en inglés** — el sender es leído por players del juego que no
  hablan español.
- **Best-effort** — `.catch(() => {})` en el call site, nunca propagar
  errores al handler principal.

---

## Paso 9 — Tests

Mínimo: un test file por flujo crítico. Patrón recomendado (tomado de
`tests/modules/account-link-command.test.ts`):

```ts
import { describe, it, beforeEach, expect, vi } from 'vitest';
import { unlinkSync, existsSync } from 'node:fs';
import {
  initDatabase, closeDatabase, getDatabase,
} from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { handleMyCommand } from '~/modules/<name>/command.js';

vi.mock('~/rce/bridge.js', () => ({
  rce: {
    sendCommand: vi.fn().mockResolvedValue('ok'),
    getManager: vi.fn().mockReturnValue({ getServers: () => [] }),
  },
}));

vi.mock('discord.js', async () => {
  const actual = await vi.importActual<typeof import('discord.js')>('discord.js');
  return {
    ...actual,
    WebhookClient: vi.fn().mockImplementation(() => ({
      send: vi.fn().mockResolvedValue(undefined),
      destroy: vi.fn(),
    })),
  };
});

const TEST_DB = '/tmp/rb-<name>-test.sqlite';
const GUILD = '999999999999999999';
const SERVER = 'test-server';

beforeEach(() => {
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  closeDatabase();
  runMigrations(initDatabase(TEST_DB));
  // seed servers/tenants si los tests los necesitan
});

describe('<module> command', () => {
  it('does the thing', async () => {
    const i: any = {
      guildId: GUILD,
      user: { id: 'u1', tag: 'tester#0001' },
      options: {
        getSubcommand: vi.fn().mockReturnValue('create'),
        getString: vi.fn().mockReturnValue(SERVER),
      },
      showModal: vi.fn().mockResolvedValue(undefined),
      reply: vi.fn().mockResolvedValue(undefined),
    };
    await handleMyCommand(i);
    expect(i.showModal).toHaveBeenCalled();
  });
});
```

Tips:
- **Mockeá `~/rce/bridge.js`** para no abrir sockets reales.
- **Mockeá `discord.js` WebhookClient** para no enviar webhooks reales.
- **Una DB por test file** — `beforeEach` la recrea.
- **Cover los 3 casos tristes**: input inválido, user equivocado, race con
  delete previo. Esos son los que rompen en producción.

---

## Paso 10 — Verificar en vivo

```bash
# Typecheck
npm run typecheck

# Tests
npm test

# Reiniciar bot
pkill -9 -f 'tsx src/index.ts'
npx tsx src/index.ts &
sleep 5 && tail -30 /tmp/rb-bot.log
```

El log debe mostrar `activating <name> module` y los commands deben aparecer
en Discord. Para verificar el JSON registrado:

```ts
// scripts/check-cmd.mjs (borrar después de usar)
import 'dotenv/config';
import { REST, Routes } from 'discord.js';
const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
const cmds = await rest.get(
  Routes.applicationGuildCommands(process.env.DISCORD_CLIENT_ID, process.env.HOME_GUILD_ID),
);
console.log(JSON.stringify(cmds.find(c => c.name === '<name>'), null, 2));
```

---

## Checklist antes de pushear

- [ ] `src/modules/<name>/` con archivos según necesidad
- [ ] `src/modules/register.ts` con la línea nueva
- [ ] Migración añadida a `src/db/migrations.ts` (si hay tabla nueva)
- [ ] `npm run typecheck` verde
- [ ] `npm test` verde (mínimo: 1 test por flujo público)
- [ ] Bot reiniciado y log muestra `activating <name> module`
- [ ] `/<name>` aparece en Discord y responde correctamente
- [ ] Scripts debug en `scripts/` borrados
- [ ] Commit con mensaje `feat(<name>): ...` siguiendo convención

---

## Lo que **no** va en un módulo

| Si necesitás…             | Hacelo en…                                |
| ------------------------- | ----------------------------------------- |
| Helper compartido         | `src/util/<name>.ts`                      |
| Comando pequeño sin estado | `src/commands/<name>.ts`                |
| Cambiar comportamiento del core | Patch al core + nota en CHANGELOG    |
| Acceso a DB raw           | Repository en el módulo, no inline SQL    |
| Discord.js utilities      | `src/discord/<thing>.ts`                  |
| Tabla compartida          | `src/db/migrations.ts` (no en el módulo)  |

Si tu módulo tiene que tocar algo del core para funcionar, casi siempre es
mejor **extender el ModuleContext** y darle al módulo lo que necesita, en vez
de hardcodear un acoplamiento.
