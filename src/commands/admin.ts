import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
  ActionRowBuilder,
  RoleSelectMenuBuilder,
} from 'discord.js';
import { requireAuthz } from '../discord/authz.js';
import { infoEmbed, errorEmbed, successEmbed } from '../discord/embed-helpers.js';
import { listRoles, type RoleKind } from '../db/repositories/roles.js';
import { addRole } from '../db/repositories/roles.js';
import { postAudit } from '../discord/audit.js';
import {
  listServers,
  isServerMuted,
  getServerLastStatus,
} from '../db/repositories/servers.js';
import {
  listAudit,
  listAuditActions,
  type AuditRecord,
} from '../db/repositories/audit.js';
import { rce } from '../rce/bridge.js';
import { watcher } from '../rce/reconnect.js';
import { getDatabase } from '../db/connection.js';
import { getLogger } from '../logger.js';

const log = getLogger().child({ module: 'admin-cmd' });

export const adminCommand = new SlashCommandBuilder()
  .setName('admin')
  .setDescription('Administrative actions for VenomBot')
  .addSubcommand((s) =>
    s
      .setName('roles')
      .setDescription('Open a modal to set admin/owner/operator roles')
      .addStringOption((o) =>
        o
          .setName('kind')
          .setDescription('Which kind of role')
          .setRequired(true)
          .addChoices(
            { name: 'Owner', value: 'owner' },
            { name: 'Admin', value: 'admin' },
            { name: 'Operator', value: 'operator' },
          ),
      ),
  )
  .addSubcommand((s) =>
    s.setName('status').setDescription('Show VenomBot status for this guild'),
  )
  .addSubcommand((s) =>
    s
      .setName('audit')
      .setDescription('Browse the persistent audit log')
      .addUserOption((o) =>
        o.setName('user').setDescription('Filter by actor (Discord user)'),
      )
      .addStringOption((o) =>
        o
          .setName('action')
          .setDescription('Filter by exact action or prefix (e.g. "server.")'),
      )
      .addIntegerOption((o) =>
        o
          .setName('page')
          .setDescription('Page number (default 1, 20 entries per page)')
          .setMinValue(1),
      ),
  )
  .setDefaultMemberPermissions(0);

const PAGE_SIZE = 20;

function formatAuditEntry(r: AuditRecord): string {
  const ts = r.ts.replace('T', ' ').replace('Z', '');
  const target = r.target ? ` → \`${r.target}\`` : '';
  const details = r.details ? ` · ${r.details.replace(/\n/g, ' ').slice(0, 120)}` : '';
  return `\`${ts}\` **${r.action}**${target} — ${r.actorTag}${details}`;
}

export async function handleAdmin(
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  const sub = interaction.options.getSubcommand();
  if (sub === 'roles') {
    if (!(await requireAuthz(interaction, 'owner'))) return;
    const kind = interaction.options.getString('kind', true) as RoleKind;
    const guild = interaction.guild!;

    // Build a role select menu with all guild roles except @everyone
    // and managed/bot roles. We fetch fresh from the guild cache.
    const selectable = guild.roles.cache
      .filter((r) => r.id !== guild.id && !r.managed)
      .sort((a, b) => b.position - a.position);

    if (selectable.size === 0) {
      await interaction.reply({
        embeds: [errorEmbed('This guild has no selectable roles.')],
        ephemeral: true,
      });
      return;
    }

    const customId = `admin-roles-pick:${interaction.guildId}:${kind}:${interaction.user.id}`;
    const menu = new RoleSelectMenuBuilder()
      .setCustomId(customId)
      .setPlaceholder(`Pick one or more roles to assign as ${kind}`)
      .setMinValues(1)
      .setMaxValues(Math.min(selectable.size, 25));

    const row = new ActionRowBuilder<RoleSelectMenuBuilder>().addComponents(menu);
    await interaction.reply({
      embeds: [
        infoEmbed(
          `**Set ${kind} roles**\n\nSelect one or more roles from the menu below. They will be added to the existing ${kind} list.`,
        ),
      ],
      components: [row],
      ephemeral: true,
    });
  } else if (sub === 'status') {
    if (!(await requireAuthz(interaction, 'admin'))) return;
    const guildId = interaction.guildId!;
    const roles = listRoles(guildId);
    const servers = listServers(guildId);
    const now = Date.now();

    // ── Section 1: Roles ─────────────────────────────────────────────
    const roleLines: string[] = [
      `**Roles configured:** ${
        roles.length === 0
          ? '_none_'
          : roles.map((r) => `${r.kind}:<@&${r.roleId}>`).join(', ')
      }`,
    ];

    // ── Section 2: Per-server status with reconnect + last-event info ─
    const liveIds = new Set<string>();
    try {
      const live = rce.getManager()?.getServers?.() ?? [];
      for (const s of live as Array<{ identifier?: string }>) {
        if (s.identifier) liveIds.add(s.identifier);
      }
    } catch (e) {
      log.warn({ err: e }, 'admin status: getServers failed');
    }

    // Last audit entry per server, in one query (cheaper than N queries).
    const lastActionByServer = new Map<string, { action: string; ts: string; actor: string }>();
    try {
      const rows = getDatabase()
        .prepare(
          `SELECT a.target, a.action, a.ts, a.actor_tag
             FROM audit_log a
             INNER JOIN (
               SELECT target, MAX(ts) AS max_ts
                 FROM audit_log
                WHERE guild_id = ? AND target IS NOT NULL
                GROUP BY target
             ) m ON m.target = a.target AND m.max_ts = a.ts
            WHERE a.guild_id = ?`,
        )
        .all(guildId, guildId) as Array<{
        target: string;
        action: string;
        ts: string;
        actor_tag: string;
      }>;
      for (const r of rows) {
        lastActionByServer.set(r.target, {
          action: r.action,
          ts: r.ts,
          actor: r.actor_tag,
        });
      }
    } catch (e) {
      log.warn({ err: e }, 'admin status: last-action query failed');
    }

    // Audit 24h count
    let audit24h = 0;
    try {
      const since = new Date(now - 24 * 60 * 60 * 1000)
        .toISOString()
        .replace('T', ' ')
        .slice(0, 19);
      const r = getDatabase()
        .prepare(
          'SELECT COUNT(*) AS c FROM audit_log WHERE guild_id = ? AND ts >= ?',
        )
        .get(guildId, since) as { c: number };
      audit24h = r.c;
    } catch (e) {
      log.warn({ err: e }, 'admin status: 24h count failed');
    }

    // Bot uptime
    const botUptimeMs = process.uptime() * 1000;
    const botUptimeH = (botUptimeMs / 3_600_000).toFixed(1);

    const fmtAge = (ms: number): string => {
      if (ms < 60_000) return `${Math.floor(ms / 1000)}s ago`;
      if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m ago`;
      if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)}h ago`;
      return `${Math.floor(ms / 86_400_000)}d ago`;
    };

    const serverLines: string[] = [];
    if (servers.length === 0) {
      serverLines.push('**Servers:** _none registered_');
    } else {
      serverLines.push(`**Servers (${servers.length}):**`);
      for (const s of servers) {
        const identifier = `${guildId}:${s.id}`;
        const isLive = liveIds.has(identifier);
        const muted = isServerMuted(guildId, s.id);
        const snap = watcher.getServerSnapshot(guildId, s.id, now);
        const lastEv = lastActionByServer.get(s.id);
        const lastStatus = getServerLastStatus(guildId, s.id);

        const state = isLive ? '🟢 connected' : '🔴 disconnected';
        const mutedTag = muted ? ' 🔇' : '';
        const backoffTag =
          snap && snap.isInBackoff && snap.attempts > 0
            ? ` · backoff ${fmtAge(snap.nextEligibleAt - now)}`
            : '';
        const attemptsTag =
          snap && snap.attempts > 0 ? ` · ${snap.attempts} attempt(s)` : '';
        const lastErrTag = snap?.lastError
          ? `\n   ↳ last error: \`${snap.lastError.slice(0, 120)}\``
          : '';
        const lastEvTag = lastEv
          ? `\n   ↳ last action: \`${lastEv.action}\` by ${lastEv.actor} (${fmtAge(now - new Date(lastEv.ts + 'Z').getTime())})`
          : '';
        const lastConnTag = snap?.lastConnectedAt
          ? ` · last up: ${fmtAge(now - snap.lastConnectedAt)}`
          : '';

        // Format the last-known snapshot for display. The info shape is
        // flexible (varies by RCE version) so we just surface the most
        // useful fields if present: Players/MaxPlayers, Map, Framerate.
        // Fall back to a generic "snapshot at <age>" if the JSON has
        // an unexpected shape (e.g. older RCE versions).
        const lastStatusTag = lastStatus.at
          ? (() => {
              const age = fmtAge(now - lastStatus.at);
              const info = lastStatus.info as
                | { Players?: number; MaxPlayers?: number; Map?: string; Framerate?: number }
                | null;
              if (info && (info.Players != null || info.MaxPlayers != null || info.Map != null)) {
                const players = `${info.Players ?? '?'}/${info.MaxPlayers ?? '?'}`;
                const map = info.Map ? ` · ${info.Map}` : '';
                const fps = info.Framerate != null ? ` · ${Math.round(info.Framerate * 10) / 10} fps` : '';
                const prefix = isLive ? 'currently' : 'last seen';
                return `\n   ↳ ${prefix}: ${players} players${map}${fps} (${age})`;
              }
              return `\n   ↳ last seen: snapshot from ${age}`;
            })()
          : '';

        serverLines.push(
          `• \`${s.id}\` (${s.label}) — ${s.host}:${s.port}${mutedTag}`,
        );
        serverLines.push(
          `  ${state}${backoffTag}${attemptsTag}${lastConnTag}${lastErrTag}${lastEvTag}${lastStatusTag}`,
        );
      }
    }

    // ── Section 3: Watcher + audit summary ────────────────────────────
    const footerLines: string[] = [
      `**Watcher:** sweeping every ${process.env.RCE_RECONNECT_INTERVAL_MS ?? '5000'}ms`,
      `**Bot uptime:** ${botUptimeH}h · **Audit 24h:** ${audit24h} event(s)`,
    ];

    const body = [
      ...roleLines,
      '',
      ...serverLines,
      '',
      ...footerLines,
    ].join('\n');

    await interaction.reply({
      embeds: [infoEmbed(body, 'VenomBot Status')],
      ephemeral: true,
    });
  } else if (sub === 'audit') {
    if (!(await requireAuthz(interaction, 'admin'))) return;
    const guildId = interaction.guildId!;
    const user = interaction.options.getUser('user');
    const actionFilter = interaction.options.getString('action');
    const page = interaction.options.getInteger('page') ?? 1;

    const result = listAudit(guildId, {
      page,
      pageSize: PAGE_SIZE,
      actorId: user?.id,
      action: actionFilter && !actionFilter.endsWith('.') ? actionFilter : undefined,
      actionPrefix: actionFilter?.endsWith('.') ? actionFilter.slice(0, -1) : undefined,
    });

    if (result.total === 0) {
      const filtDesc = user
        ? ` for ${user.tag}`
        : actionFilter
          ? ` matching \`${actionFilter}\``
          : '';
      await interaction.reply({
        embeds: [infoEmbed(`No audit entries${filtDesc}.`, 'VenomBot Audit')],
        ephemeral: true,
      });
      return;
    }

    const header = [
      `**Showing page ${result.page} of ${Math.max(1, Math.ceil(result.total / result.pageSize))}**`,
      `(${result.total} total entr${result.total === 1 ? 'y' : 'ies'})`,
      user ? `filter: actor=${user.tag}` : null,
      actionFilter ? `filter: action=\`${actionFilter}\`` : null,
    ]
      .filter(Boolean)
      .join('\n');

    const body = result.rows.map(formatAuditEntry).join('\n') || '_empty page_';
    const embed =
      result.rows.length === 0
        ? errorEmbed('This page is empty. Use `/admin audit page:1` to go back.')
        : infoEmbed(`${header}\n\n${body}`, 'VenomBot Audit');

    // Hint about next/prev page if applicable.
    const components: any[] = [];
    if (result.hasMore || result.page > 1) {
      // Keep this simple: suggest via the embed footer that the user can
      // re-invoke with `page: N`. The embed is already self-describing.
      embed.setFooter({
        text: `Tip: re-run with page:${result.page + 1} for the next page` +
          (result.page > 1 ? `, or page:${result.page - 1} for previous` : ''),
      });
    }

    // Show which actions exist, so operators know valid filter values.
    const actions = listAuditActions(guildId);
    if (actions.length > 0 && !actionFilter) {
      embed.addFields({
        name: 'Available action filters',
        value: actions.map((a) => `\`${a}\``).join(', ').slice(0, 1000),
        inline: false,
      });
    }

    await interaction.reply({ embeds: [embed], ephemeral: true, components });
  }
}

/**
 * Role-select-menu submit handler for `/admin roles kind:*`.
 *
 * customId format: `admin-roles-pick:<guildId>:<kind>:<userId>`
 *   - guildId : the guild this selection belongs to
 *   - kind    : owner | admin | operator
 *   - userId  : the user who opened the menu (for author verification)
 *
 * On submit:
 *   - Re-verify the calling user matches the user who opened the menu.
 *   - Re-verify the user has owner authz (in case their roles changed).
 *   - Insert each selected role into the `roles` table (idempotent via UNIQUE).
 *   - Post an audit entry and an ephemeral success message.
 */
export async function handleAdminRolesPick(interaction: any): Promise<void> {
  const [, guildId, kind, userId] = interaction.customId.split(':') as [
    string,
    string,
    'owner' | 'admin' | 'operator',
    string,
  ];

  if (interaction.user.id !== userId) {
    await interaction.reply({
      embeds: [errorEmbed('This menu is not for you.')],
      ephemeral: true,
    });
    return;
  }

  // Re-check authz. Roles may have been changed since the menu was opened.
  const member = interaction.member;
  if (!member) {
    await interaction.reply({
      embeds: [errorEmbed('Cannot resolve your member record.')],
      ephemeral: true,
    });
    return;
  }
  const { memberHasAuthority } = await import('../discord/authz.js');
  if (!memberHasAuthority(guildId, member, 'owner')) {
    await interaction.reply({
      embeds: [errorEmbed('You no longer have permission to set admin roles.')],
      ephemeral: true,
    });
    return;
  }

  const picked: string[] = interaction.values ?? [];
  if (picked.length === 0) {
    await interaction.update({
      embeds: [errorEmbed('No roles selected.')],
      components: [],
    });
    return;
  }

  for (const roleId of picked) {
    addRole(guildId, kind, roleId);
  }

  const mentions = picked.map((id) => `<@&${id}>`).join(', ');
  await interaction.update({
    embeds: [successEmbed(`Added ${picked.length} ${kind} role(s): ${mentions}`)],
    components: [],
  });

  await postAudit({
    guildId,
    actorId: interaction.user.id,
    actorTag: interaction.user.tag,
    action: 'admin.roles.set',
    target: kind,
    details: `added ${picked.length} role(s): ${picked.join(',')}`,
  });
}