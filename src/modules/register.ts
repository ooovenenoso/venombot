/**
 * Side-effect import file. Each module's `register` is invoked eagerly
 * at import time, and the bot calls `activateAll` to actually run them.
 */
import { registerModule } from './index.js';

import * as accountLink from './account-link/index.js';
import * as killfeed from './killfeed/index.js';
import * as broadcast from './broadcast/index.js';
import * as scheduledCommands from './scheduled-commands/index.js';
import * as kits from './kits/index.js';
import * as gameModes from './game-modes/index.js';
import * as kitBuilder from './kit-builder/index.js';
import * as lockdown from './lockdown/index.js';
import * as playerCount from './player-count/index.js';
import * as economy from './economy/index.js';
import * as shop from './shop/index.js';
import * as prison from './prison/index.js';
import * as eventAnnouncer from './event-announcer/index.js';
import * as iWish from './i-wish/index.js';
import * as agentSupport from './agent-support/index.js';
import * as venom from './venom/index.js';

registerModule('account-link', accountLink.register);
registerModule('killfeed', killfeed.register);
registerModule('broadcast', broadcast.register);
registerModule('scheduled-commands', scheduledCommands.register);
registerModule('kits', kits.register);
registerModule('game-modes', gameModes.register);
registerModule('kit-builder', kitBuilder.register);
registerModule('lockdown', lockdown.register);
registerModule('player-count', playerCount.register);
registerModule('economy', economy.register);
registerModule('shop', shop.register);
registerModule('prison', prison.register);
registerModule('event-announcer', eventAnnouncer.register);
registerModule('i-wish', iWish.register);
registerModule('agent-support', agentSupport.register);
registerModule('venom', venom.register);

export { activateAll, getModules } from './index.js';
