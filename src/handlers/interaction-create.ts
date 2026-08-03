import { Events, InteractionType, REST, Routes } from 'discord.js';
import { getClient } from '../discord/client.js';
import { modalRegistry } from '../discord/modal-registry.js';
import { dispatchSlashCommand, slashCommandData } from '../discord/slash-registry.js';
import { handleServerAddSubmit } from '../discord/modals/server-add-modal.js';
import { handleServerRemoveSubmit } from '../discord/modals/server-remove-modal.js';
import { handleSendSubmit } from '../discord/modals/send-modal.js';
import { handleAdminRolesSubmit } from '../discord/modals/admin-roles-modal.js';
import { handleServerAutocomplete } from '../discord/autocomplete-server.js';
import { handleServerControlButton } from '../discord/server-control-buttons.js';
import { handleConfirmSubmit } from '../discord/confirm-flow.js';
import { handleAdminRolesPick } from '../commands/admin.js';
import { getLogger } from '../logger.js';
import { loadEnv } from '../env.js';
import { registerAutocompleteHandler } from '../modules/autocomplete-registry.js';
import {
  findModalHandler,
  findComponentHandler,
} from '../modules/interaction-handler-registry.js';
import { authorizeVenomAccess } from '../saas/membership.js';

modalRegistry.register('server-add', handleServerAddSubmit);
modalRegistry.register('server-remove', handleServerRemoveSubmit);
modalRegistry.register('send', handleSendSubmit);
modalRegistry.register('admin-roles', handleAdminRolesSubmit);
modalRegistry.register('confirm', handleConfirmSubmit);

const autocompleteHandlers = new Map<
  string,
  (interaction: any) => Promise<void> | void
>();
registerAutocompleteHandler((name, handler) =>
  autocompleteHandlers.set(name, handler),
);

export function venomInteractionEntitlementAction(
  commandName: string | null,
  venomSubcommand: string | null,
  customId: string,
): 'read' | 'billing' | 'operate' {
  const recoveryComponent = customId.startsWith('venom-onboarding-server:')
    || customId.startsWith('venom-control:')
    || customId.startsWith('venom-manage:');
  const recoveryCommand = commandName === 'venom'
    && ['setup', 'billing', 'checkout', 'portal', 'status', 'control', 'servers', 'diagnostics', 'support', 'add-slots', 'remove-slots', 'cancel']
      .includes(String(venomSubcommand));
  if (!recoveryComponent && !recoveryCommand) return 'operate';
  return venomSubcommand === 'status' || venomSubcommand === 'diagnostics' ? 'read' : 'billing';
}

export function wireInteractionRouter(): void {
  const c = getClient();
  const log = getLogger();
  const entitlementMode = loadEnv().VENOM_ENTITLEMENT_MODE;

  c.on(Events.InteractionCreate, async (interaction) => {
    try {
      const guildId = interaction.guildId;
      if (guildId) {
        const commandName = (interaction as any).commandName ?? null;
        const venomSubcommand = commandName === 'venom'
          ? (() => { try { return (interaction as any).options?.getSubcommand?.(false) ?? null; } catch { return null; } })()
          : null;
        const customId = String((interaction as any).customId ?? '');
        const entitlementAction = venomInteractionEntitlementAction(commandName, venomSubcommand, customId);
        const gate = authorizeVenomAccess({
          guildId,
          action: entitlementAction,
        }, entitlementMode);
        if (gate.wouldDeny) {
          log.warn(
            {
              guildId,
              interactionType: interaction.type,
              commandName: (interaction as any).commandName ?? null,
              customId: (interaction as any).customId ?? null,
              membershipStatus: gate.membershipStatus,
              reason: gate.reason,
              entitlementMode,
            },
            'VenomBot membership gate would deny interaction',
          );
        }
        if (!gate.allowed) {
          const denied: any = interaction;
          if (interaction.type === InteractionType.ApplicationCommandAutocomplete) {
            await denied.respond([]).catch(() => {});
          } else if (denied.isRepliable?.() && !denied.replied && !denied.deferred) {
            await denied.reply({
              content: 'VenomBot membership is not active for this guild. Use `/venom billing` or contact the guild owner.',
              ephemeral: true,
            }).catch(() => {});
          }
          return;
        }
      }
      if (interaction.type === InteractionType.ApplicationCommand) {
        const ci = interaction as any;
        // Distinguish ChatInputCommand from MessageComponent via commandName presence
        if (typeof ci.commandName === 'string' && !ci.customId) {
          await dispatchSlashCommand(ci);
        }
      } else if (interaction.type === InteractionType.ModalSubmit) {
        // First try module-registered handlers (newest, prefer them).
        const modModal = findModalHandler(interaction.customId);
        if (modModal) {
          await modModal(interaction as any);
          return;
        }
        await modalRegistry.dispatch(interaction as any);
      } else if (interaction.type === InteractionType.ApplicationCommandAutocomplete) {
        // Try the core handler first for backwards-compat with the
        // pre-module hardcoded list (server, send, control). Then fall
        // through to whatever the module registered via addAutocomplete.
        const cmd = (interaction as any).commandName;
        const focused = (interaction as any).options?.getFocused?.(true);
        const focusedName = typeof focused === 'object' && focused
          ? focused.name
          : '<unknown>';
        log.info(
          {
            cmd,
            focused: focusedName,
            sub: (interaction as any).options?.getSubcommand?.(false) ?? null,
            route: 'autocomplete',
          },
          'autocomplete interaction received',
        );
        if (cmd === 'server' || cmd === 'send' || cmd === 'control') {
          await handleServerAutocomplete(interaction as any);
          return;
        }
        const mod = autocompleteHandlers.get(cmd);
        if (mod) {
          await mod(interaction as any);
          return;
        }
        log.warn({ cmd, registered: Array.from(autocompleteHandlers.keys()) }, 'no autocomplete handler');
      } else if (interaction.type === InteractionType.MessageComponent) {
        const ci = interaction as any;
        const customId: string | undefined =
          typeof ci.customId === 'string' ? ci.customId : undefined;

        // 1. Module-registered handlers first (newest, prefer them).
        if (customId) {
          const modComp = findComponentHandler(customId);
          if (modComp) {
            await modComp(ci);
            return;
          }
        }

        // 2. Fallback: hardcoded core prefixes.
        if (customId && customId.startsWith('srv:')) {
          await handleServerControlButton(ci);
        } else if (customId && customId.startsWith('admin-roles-pick:')) {
          await handleAdminRolesPick(ci);
        }
      }
    } catch (e) {
      log.error(
        { err: e, type: interaction.type, id: interaction.id },
        'interaction handler threw',
      );
      const i: any = interaction;
      if (i.isRepliable?.() && !i.replied) {
        try {
          await i.reply({ embeds: [{ description: 'Internal error.' }] });
        } catch {}
      }
    }
  });
}

export function getDiscordCommandRegistrationBodies(
  scope: 'guild' | 'staged' | 'global' | 'both',
  commands: readonly any[],
): { global: readonly any[]; guild: readonly any[] } {
  if (scope === 'guild') return { global: [], guild: commands };
  if (scope === 'staged') return { global: commands.filter((command: any) => command.name === 'venom'), guild: commands };
  if (scope === 'global') return { global: commands, guild: [] };
  return { global: commands, guild: commands };
}

export async function registerSlashCommands(): Promise<void> {
  const c = getClient();
  const log = getLogger();
  const env = loadEnv();
  const rest = new REST({ version: '10' }).setToken(env.DISCORD_TOKEN);

  const globalRoute = Routes.applicationCommands(c.user!.id);
  const guildRoute = Routes.applicationGuildCommands(c.user!.id, env.HOME_GUILD_ID);

  const bodies = getDiscordCommandRegistrationBodies(env.DISCORD_COMMAND_SCOPE, slashCommandData);
  await rest.put(globalRoute, { body: bodies.global });
  await rest.put(guildRoute, { body: bodies.guild });
  log.info(
    { count: slashCommandData.length, scope: env.DISCORD_COMMAND_SCOPE, homeGuildId: env.HOME_GUILD_ID },
    'Discord commands registered',
  );
}