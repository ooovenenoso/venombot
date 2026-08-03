import {
  SlashCommandBuilder,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { requireAuthz } from '../../discord/authz.js';
import { escapeQuotes } from '../../discord/escape.js';
import { listServers } from '../../db/repositories/servers.js';
import {
  addBuilderGroup,
  addBuilderItem,
  deleteBuilderKit,
  ensureBuilderKit,
  listBuilderKits,
  removeBuilderGroup,
  renameBuilderKit,
} from '../../db/repositories/kit-builder.js';
import { rce } from '../../rce/bridge.js';
import { enqueueCommand } from '../command-queue.js';
import { formatItemLabel, searchRustItems } from './item-catalog.js';
import { parseKitInfo } from './info-parser.js';

const withServer = (sub: any) =>
  sub.addStringOption((o: any) =>
    o.setName('server').setDescription('Server ID').setRequired(true).setAutocomplete(true),
  );
const kitOption = (required = true) => (o: any) =>
  o.setName('kit').setDescription('Kit name').setRequired(required).setAutocomplete(true);

export const kitBuilderCommandData = new SlashCommandBuilder()
  .setName('kitbuilder')
  .setDescription('Create and edit server kits (items picker v3, info table)')
  .setDefaultMemberPermissions(0)
  .addSubcommand((s) => withServer(s.setName('list').setDescription('List kits from the server')))
  .addSubcommand((s) =>
    withServer(
      s
        .setName('contents')
        .setDescription('Show the items of a kit in a clean table')
        .addStringOption(kitOption()),
    ),
  )
  .addSubcommand((s) =>
    withServer(
      s
        .setName('show')
        .setDescription('Run kit info and render the response as a Discord table')
        .addStringOption(kitOption()),
    ),
  )
  .addSubcommand((s) =>
    withServer(
      s
        .setName('create')
        .setDescription('Create a kit by adding its first item')
        .addStringOption((o) => o.setName('kit').setDescription('New kit name').setRequired(true))
        .addStringOption((o) => o.setName('item').setDescription('Item shortname').setRequired(true).setAutocomplete(true))
        .addIntegerOption((o) => o.setName('amount').setDescription('Amount').setRequired(true).setMinValue(1))
        .addNumberOption((o) => o.setName('condition').setDescription('Condition from 0 to 1').setRequired(true).setMinValue(0).setMaxValue(1))
        .addStringOption((o) => o.setName('container').setDescription('Inventory container').setRequired(true).addChoices({ name: 'Main', value: 'Main' }, { name: 'Belt', value: 'Belt' }, { name: 'Wear', value: 'Wear' })),
    ),
  )
  .addSubcommand((s) =>
    withServer(
      s
        .setName('add-item')
        .setDescription('Add an item to an existing kit')
        .addStringOption(kitOption())
        .addStringOption((o) => o.setName('item').setDescription('Item shortname').setRequired(true).setAutocomplete(true))
        .addIntegerOption((o) => o.setName('amount').setDescription('Amount').setRequired(true).setMinValue(1))
        .addNumberOption((o) => o.setName('condition').setDescription('Condition from 0 to 1').setRequired(true).setMinValue(0).setMaxValue(1))
        .addStringOption((o) => o.setName('container').setDescription('Inventory container').setRequired(true).addChoices({ name: 'Main', value: 'Main' }, { name: 'Belt', value: 'Belt' }, { name: 'Wear', value: 'Wear' })),
    ),
  )
  .addSubcommand((s) =>
    s
      .setName('remove-item')
      .setDescription('Remove an item from a kit (opens kit info picker when item_id is empty)')
      .addStringOption((o) =>
        o.setName('kit').setDescription('Kit name (autocomplete)').setRequired(true).setAutocomplete(true),
      )
      .addStringOption((o) =>
        o.setName('server').setDescription('Server ID (autocomplete)').setRequired(true).setAutocomplete(true),
      )
      .addStringOption((o) =>
        o
          .setName('item_id')
          .setDescription('Item ID — leave empty to show the picker')
          .setRequired(false)
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((s) => withServer(s.setName('delete').setDescription('Delete a complete kit').addStringOption(kitOption())))
  .addSubcommand((s) =>
    withServer(
      s
        .setName('rename')
        .setDescription('Rename a kit')
        .addStringOption(kitOption())
        .addStringOption((o) => o.setName('new_name').setDescription('New kit name').setRequired(true)),
    ),
  )
  .addSubcommand((s) =>
    withServer(
      s
        .setName('add-group')
        .setDescription('Add an authorization group to a kit')
        .addStringOption(kitOption())
        .addStringOption((o) => o.setName('group').setDescription('Group name').setRequired(true)),
    ),
  )
  .addSubcommand((s) =>
    withServer(
      s
        .setName('remove-group')
        .setDescription('Remove an authorization group from a kit')
        .addStringOption(kitOption())
        .addStringOption((o) => o.setName('group').setDescription('Group name').setRequired(true)),
    ),
  )
  .toJSON();

function getRequiredString(interaction: ChatInputCommandInteraction, name: string): string {
  const value = interaction.options.getString(name, true);
  if (value === null || value === undefined) throw new Error(`Missing required option: ${name}`);
  return value;
}

const quoted = (value: string) => `"${escapeQuotes(value)}"`;

const kitInfoCache = new Map<string, { kitName: string; expiresAt: number }>();

function cacheKey(guildId: string, serverId: string, kitName: string): string {
  return `${guildId}|${serverId}|${kitName.toLowerCase()}`;
}

export function buildKitInfoTable(kitName: string, items: Array<{ id: string; shortname: string; amount: number; condition: number; container: string }>) {
  const header = `ID · Shortname · Amount · Condition · Container`;
  const rows = items.map((item) => `#${item.id} · ${item.shortname} · ${item.amount} · ${item.condition} · ${item.container}`);
  return { kitName, lines: [header, ...rows] };
}

export async function fetchKitItems(
  guildId: string,
  serverId: string,
  kitName: string,
): Promise<{ kitName: string; items: Array<{ id: string; shortname: string; amount: number; condition: number; container: 'Main' | 'Belt' | 'Wear' }> } | null> {
  const cmd = `kit info ${quoted(kitName)}`;
  const response = await rce.sendCommand(guildId, serverId, cmd);
  const parsed = parseKitInfo(response ?? '');
  if (!parsed) return null;
  kitInfoCache.set(cacheKey(guildId, serverId, kitName), { kitName: parsed.kitName, expiresAt: Date.now() + 60_000 });
  return { kitName: parsed.kitName, items: parsed.items };
}

export function buildKitAddCommand(kit: string, item: string, amount: number, condition: number, container: string): string {
  return `kit add ${quoted(kit)} ${quoted(item)} ${amount} ${condition} ${container}`;
}
export function buildKitRemoveCommand(kit: string, itemId: string): string {
  return `kit remove ${quoted(kit)} ${quoted(itemId)}`;
}
export function buildKitDeleteCommand(kit: string): string {
  return `kit delete ${quoted(kit)}`;
}
export function buildKitEditCommand(kit: string, action: 'changename' | 'addgroup' | 'removegroup', value: string): string {
  return `kit edit ${quoted(kit)} ${action} ${quoted(value)}`;
}

export async function handleKitBuilderAutocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const guildId = interaction.guildId;
  if (!guildId) return interaction.respond([]);
  const focused = interaction.options.getFocused(true);
  const query = String(focused.value ?? '').toLowerCase().trim();
  const serverId = interaction.options.getString('server') ?? undefined;
  if (focused.name === 'server') {
    return interaction.respond(
      listServers(guildId)
        .filter((s) => `${s.id} ${s.label}`.toLowerCase().includes(query))
        .slice(0, 25)
        .map((s) => ({ name: `${s.label} (${s.id})`, value: s.id })),
    );
  }
  if (focused.name === 'item') {
    return interaction.respond(
      searchRustItems(query).map((item) => ({ name: formatItemLabel(item), value: item.shortname })),
    );
  }
  if (focused.name === 'kit') {
    return interaction.respond(
      listBuilderKits(guildId, serverId)
        .filter((kit) => kit.name.toLowerCase().includes(query))
        .slice(0, 25)
        .map((kit) => ({ name: kit.name, value: kit.name })),
    );
  }
  if (focused.name === 'server') {
    const kit = String(interaction.options.getString('kit') ?? '');
    if (kit) {
      try { await fetchKitItems(guildId, focused.value || '', kit); } catch {}
    }
  }
  if (focused.name === 'item_id') {
    const kit = String(interaction.options.getString('kit') ?? '');
    const serverNow = String(interaction.options.getString('server') ?? '');
    if (!kit || !serverNow) return interaction.respond([]);
    const kitData = await fetchKitItems(guildId, serverNow, kit);
    if (!kitData) return interaction.respond([]);
    return interaction.respond(
      kitData.items
        .filter((item) =>
          `${item.id} ${item.shortname} ${item.amount} ${item.container}`.toLowerCase().includes(query),
        )
        .slice(0, 25)
        .map((item) => ({
          name: `#${item.id} · ${item.shortname} · ${item.amount} · ${item.container}`.slice(0, 100),
          value: item.id,
        })),
    );
  }
  return interaction.respond([]);
}

export async function handleKitBuilderCommand(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!(await requireAuthz(interaction, 'admin'))) return;
  const guildId = interaction.guildId;
  if (!guildId) return;
  const sub = interaction.options.getSubcommand();
  const serverId = interaction.options.getString('server', true);
  let reply = 'OK';
  try {
    if (sub === 'list') {
      const response = await rce.sendCommand(guildId, serverId, 'kit list');
      reply = response?.trim() || 'Command kit list completed without a text response.';
    } else if (sub === 'info' || sub === 'contents' || sub === 'show') {
      const kit = getRequiredString(interaction, 'kit');
      const data = await fetchKitItems(guildId, serverId, kit);
      if (!data) {
        reply = `No kit info response from the server for "${kit}".`;
      } else {
        ensureBuilderKit(guildId, serverId, data.kitName);
        const table = buildKitInfoTable(data.kitName, data.items);
        reply = table.lines.join('\n');
      }
    } else if (sub === 'create' || sub === 'add-item') {
      const kit = getRequiredString(interaction, 'kit');
      const item = getRequiredString(interaction, 'item');
      const amount = interaction.options.getInteger('amount', true)!;
      const condition = interaction.options.getNumber('condition', true)!;
      const container = interaction.options.getString('container', true) as 'Main' | 'Belt' | 'Wear';
      enqueueCommand({ guildId, serverId, cmd: buildKitAddCommand(kit, item, amount, condition, container) });
      addBuilderItem({ guildId, serverId, kitName: kit, shortname: item, amount, condition, container });
      reply = `${sub === 'create' ? 'Created' : 'Updated'} ${kit}: added ${amount} x ${item} to ${container}.`;
    } else if (sub === 'remove-item') {
      const kit = getRequiredString(interaction, 'kit');
      const itemIdRaw = interaction.options.getString('item_id');
      if (!itemIdRaw) {
        const data = await fetchKitItems(guildId, serverId, kit);
        if (!data) {
          reply = `No kit info response from the server for "${kit}".`;
        } else {
          ensureBuilderKit(guildId, serverId, data.kitName);
          const table = buildKitInfoTable(data.kitName, data.items);
          reply = `Run \`kit info ${kit}\` on the server.\n\n${table.lines.join('\n')}\n\nRun \`/kitbuilder remove-item kit:${kit} server:${serverId} item_id:<id>\` again with the ID you want.`;
        }
        await interaction.reply({ content: reply.slice(0, 1900), ephemeral: true });
        return;
      }
      enqueueCommand({ guildId, serverId, cmd: buildKitRemoveCommand(kit, itemIdRaw) });
      reply = `Requested removal of item ${itemIdRaw} from ${kit}.`;
    } else if (sub === 'delete') {
      const kit = getRequiredString(interaction, 'kit');
      enqueueCommand({ guildId, serverId, cmd: buildKitDeleteCommand(kit) });
      deleteBuilderKit(guildId, serverId, kit);
      reply = `Deleted kit ${kit}.`;
    } else if (sub === 'rename') {
      const kit = getRequiredString(interaction, 'kit');
      const newName = getRequiredString(interaction, 'new_name');
      enqueueCommand({ guildId, serverId, cmd: buildKitEditCommand(kit, 'changename', newName) });
      renameBuilderKit(guildId, serverId, kit, newName);
      reply = `Renamed ${kit} to ${newName}.`;
    } else {
      const kit = getRequiredString(interaction, 'kit');
      const group = getRequiredString(interaction, 'group');
      const adding = sub === 'add-group';
      enqueueCommand({
        guildId,
        serverId,
        cmd: buildKitEditCommand(kit, adding ? 'addgroup' : 'removegroup', group),
      });
      if (adding) addBuilderGroup(guildId, serverId, kit, group);
      else removeBuilderGroup(guildId, serverId, kit, group);
      reply = `${adding ? 'Added' : 'Removed'} group ${group} ${adding ? 'to' : 'from'} ${kit}.`;
    }
  } catch (error) {
    reply = error instanceof Error ? error.message : 'Kit command failed.';
  }
  await interaction.reply({ content: reply.slice(0, 1900), ephemeral: true });
}
