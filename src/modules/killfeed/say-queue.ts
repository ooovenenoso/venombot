/**
 * @deprecated The chat-only `say-queue` was generalised into
 * `src/modules/command-queue.ts` which now classifies each command
 * and routes chat vs control streams with different rate-limit
 * policies. This file remains as a thin re-export alias so existing
 * imports keep compiling; new code should import the new module.
 *
 * One concrete change: `enqueueSay()` used to throttle *every*
 * command to the 3500ms chat gap. That was wrong — only `say` /
 * `global.say` commands are throttled by the gameserver. Other
 * commands (e.g. `server.save`, `entity.spawn`) flow through
 * immediately via the control stream inside `command-queue.ts`.
 *
 * The exported test seams (reset / waitForDrain / dropped) are kept
 * identical so the killfeed-listener test suite continues to pass.
 */
export {
  classifyCommand,
  enqueueCommand,
  enqueueSay,
  __resetSayQueueForTests,
  __setMinGapForTests as __setChatGapForTests,
  __setMinGapForTests,
  __sayQueueDepth,
  __waitForDrain,
  __droppedTotal as __chatDroppedTotal,
  __droppedTotal,
} from '../command-queue.js';
