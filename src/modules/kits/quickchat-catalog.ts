/**
 * Catalog of every QuickChat enum supported by rce.js, plus the
 * QuickChatChannel values it parses.
 *
 * This file mirrors `rce.js/src/data/quickChat.ts`. We keep our own
 * copy so the bot:
 *   - has a static `length`-bounded list to feed Discord selects.
 *   - doesn't pull rce.js into core (the rce.js submodule is optional
 *     and ships its own runtime).
 *
 * The `enumName` matches the leading token rce.js captures in the
 * raw IRC line `[CHAT <CHANNEL>] <enumName> : <extra>`. The bot's
 * QuickChat listener already lower-cases nothing; we compare exactly.
 */
import { QuickChat } from 'rce.js';

export type QuickChatChannel = 'TEAM' | 'SERVER' | 'LOCAL';

export const QUICK_CHAT_CHANNELS: readonly QuickChatChannel[] = [
  'TEAM',
  'SERVER',
  'LOCAL',
] as const;

export type QuickChatEntry = {
  enumName: string;
  category: string;
  friendly: string;
};

/** Ordered, grouped by category, friendly label for Discord display. */
export const QUICK_CHAT_CATALOG: readonly QuickChatEntry[] = [
  { enumName: 'COMBAT_WereUnderAttack',       category: 'Combat',    friendly: 'We’re under attack' },
  { enumName: 'COMBAT_Retreat',                category: 'Combat',    friendly: 'Retreat' },
  { enumName: 'COMBAT_MoveOut',                category: 'Combat',    friendly: 'Move out' },
  { enumName: 'COMBAT_DontShoot',              category: 'Combat',    friendly: 'Don’t shoot' },
  { enumName: 'COMBAT_BeCareful',              category: 'Combat',    friendly: 'Be careful' },
  { enumName: 'COMBAT_TheyreBetterArmed',      category: 'Combat',    friendly: 'They’re better armed' },
  { enumName: 'COMBAT_ImOutOfAmmo',            category: 'Combat',    friendly: 'I’m out of ammo' },
  { enumName: 'COMBAT_ImHurt',                 category: 'Combat',    friendly: 'I’m hurt' },

  { enumName: 'BUILDING_UpgradeWalls',         category: 'Building',  friendly: 'Upgrade walls' },
  { enumName: 'BUILDING_NeedBeds',             category: 'Building',  friendly: 'Need beds' },
  { enumName: 'BUILDING_NeedBuildingPermission', category: 'Building', friendly: 'Need building permission' },
  { enumName: 'BUILDING_WhatsDoorCode',        category: 'Building',  friendly: 'What’s the door code?' },
  { enumName: 'BUILDING_CanIHaveKey',          category: 'Building',  friendly: 'Can I have a key?' },
  { enumName: 'BUILDING_NeedBetterDoor',       category: 'Building',  friendly: 'Need better door' },
  { enumName: 'BUILDING_UpkeepRunningLow',     category: 'Building',  friendly: 'Upkeep running low' },
  { enumName: 'BUILDING_WhichChestFreeGame',   category: 'Building',  friendly: 'Which chest has free space?' },

  { enumName: 'ACTIVITIES_GoingForStone',          category: 'Activity',  friendly: 'Going for stone' },
  { enumName: 'ACTIVITIES_GoingForWood',           category: 'Activity',  friendly: 'Going for wood' },
  { enumName: 'ACTIVITIES_GoingForMetal',          category: 'Activity',  friendly: 'Going for metal' },
  { enumName: 'ACTIVITIES_GoingForFood',           category: 'Activity',  friendly: 'Going for food' },
  { enumName: 'ACTIVITIES_GoingForWater',          category: 'Activity',  friendly: 'Going for water' },
  { enumName: 'ACTIVITIES_GoingForScrap',          category: 'Activity',  friendly: 'Going for scrap' },
  { enumName: 'ACTIVITIES_GoingForMetalFragments', category: 'Activity',  friendly: 'Going for metal fragments' },
  { enumName: 'ACTIVITIES_GoingForMedicine',       category: 'Activity',  friendly: 'Going for medicine' },

  { enumName: 'QUESTIONS_AreYouFriendly',       category: 'Question',  friendly: 'Are you friendly?' },
  { enumName: 'QUESTIONS_CanIBuildAroundHere',  category: 'Question',  friendly: 'Can I build around here?' },
  { enumName: 'QUESTIONS_DoYouWantToTeamUp',    category: 'Question',  friendly: 'Do you want to team up?' },
  { enumName: 'QUESTIONS_DoYouNeedAnything',    category: 'Question',  friendly: 'Do you need anything?' },
  { enumName: 'QUESTIONS_CouldYouHelpMe',       category: 'Question',  friendly: 'Could you help me?' },
  { enumName: 'QUESTIONS_WantToTrade',          category: 'Question',  friendly: 'Want to trade?' },
  { enumName: 'QUESTIONS_WhosThere',            category: 'Question',  friendly: 'Who’s there?' },
  { enumName: 'QUESTIONS_CanIEnter',            category: 'Question',  friendly: 'Can I enter?' },

  { enumName: 'RESPONSES_Yes',                  category: 'Response',  friendly: 'Yes' },
  { enumName: 'RESPONSES_No',                   category: 'Response',  friendly: 'No' },
  { enumName: 'RESPONSES_OK',                   category: 'Response',  friendly: 'OK' },
  { enumName: 'RESPONSES_ThankYou',             category: 'Response',  friendly: 'Thank you' },
  { enumName: 'RESPONSES_NoProblem',            category: 'Response',  friendly: 'No problem' },
  { enumName: 'RESPONSES_Hello',                category: 'Response',  friendly: 'Hello' },
  { enumName: 'RESPONSES_Goodbye',              category: 'Response',  friendly: 'Goodbye' },
  { enumName: 'RESPONSES_ImSorry',              category: 'Response',  friendly: 'I’m sorry' },

  { enumName: 'ORDERS_FollowMe',                category: 'Order',     friendly: 'Follow me' },
  { enumName: 'ORDERS_GoAway',                  category: 'Order',     friendly: 'Go away' },
  { enumName: 'ORDERS_RepairThis',              category: 'Order',     friendly: 'Repair this' },
  { enumName: 'ORDERS_WaitHere',                category: 'Order',     friendly: 'Wait here' },
  { enumName: 'ORDERS_ComeIn',                  category: 'Order',     friendly: 'Come in' },
  { enumName: 'ORDERS_LetsGo',                  category: 'Order',     friendly: 'Let’s go' },
  { enumName: 'ORDERS_HereTakeThis',            category: 'Order',     friendly: 'Here, take this' },
  { enumName: 'ORDERS_HurryUp',                 category: 'Order',     friendly: 'Hurry up' },

  { enumName: 'LOCATION_North',                 category: 'Location',  friendly: 'North' },
  { enumName: 'LOCATION_NorthEast',             category: 'Location',  friendly: 'North-East' },
  { enumName: 'LOCATION_East',                  category: 'Location',  friendly: 'East' },
  { enumName: 'LOCATION_SouthEast',             category: 'Location',  friendly: 'South-East' },
  { enumName: 'LOCATION_South',                 category: 'Location',  friendly: 'South' },
  { enumName: 'LOCATION_SouthWest',             category: 'Location',  friendly: 'South-West' },
  { enumName: 'LOCATION_West',                  category: 'Location',  friendly: 'West' },
  { enumName: 'LOCATION_NorthWest',             category: 'Location',  friendly: 'North-West' },

  { enumName: 'NEED_Scrap',                       category: 'Need',      friendly: 'scrap' },
   { enumName: 'NEED_LowGradeFuel',                category: 'Need',      friendly: 'low grade fuel' },
   { enumName: 'NEED_Food',                        category: 'Need',      friendly: 'food' },
   { enumName: 'NEED_Water',                       category: 'Need',      friendly: 'water' },
   { enumName: 'NEED_Wood',                        category: 'Need',      friendly: 'wood' },
   { enumName: 'NEED_Stone',                       category: 'Need',      friendly: 'stone' },
   { enumName: 'NEED_MetalFragments',              category: 'Need',      friendly: 'metal fragments' },
   { enumName: 'NEED_HighQualityMetal',            category: 'Need',      friendly: 'high quality metal' },

  { enumName: 'HAVE_Scrap',                     category: 'Have',      friendly: 'Have: scrap' },
  { enumName: 'HAVE_LowGradeFuel',              category: 'Have',      friendly: 'Have: low grade fuel' },
  { enumName: 'HAVE_Food',                      category: 'Have',      friendly: 'Have: food' },
  { enumName: 'HAVE_Water',                     category: 'Have',      friendly: 'Have: water' },
  { enumName: 'HAVE_HuntingBow',                category: 'Have',      friendly: 'Have: hunting bow' },
  { enumName: 'HAVE_Pickaxe',                   category: 'Have',      friendly: 'Have: pickaxe' },
  { enumName: 'HAVE_Hatchet',                   category: 'Have',      friendly: 'Have: hatchet' },
  { enumName: 'HAVE_HighQualityMetal',          category: 'Have',      friendly: 'Have: high quality metal' },
];

const catalogSet = new Set<string>(QUICK_CHAT_CATALOG.map((e) => e.enumName));
const wireToEnum = new Map<string, string>(
  Object.entries(QuickChat).map(([enumName, wireValue]) => [
    String(wireValue),
    enumName,
  ]),
);

/** Convert rce.js's live localization-key payload into our admin-facing enum. */
export function quickChatEnumFromWireMessage(message: string): string {
  if (catalogSet.has(message)) return message;
  return wireToEnum.get(message) ?? message;
}

/** Look up the operator-facing category (`Need`, `Combat`, …) for a given enum. */
export function quickChatCategoryForEnum(enumName: string): string {
  const entry = QUICK_CHAT_CATALOG.find((e) => e.enumName === enumName);
  return entry?.category ?? enumName;
}

export function isKnownQuickChatEnum(name: string): boolean {
  return catalogSet.has(name);
}

/**
 * Discriminated label for a Discord select option. Selector payloads
 * truncate to 100 chars and option values must be strings, so we
 * keep the enum name (≤32 chars) as the value.
 */
export function formatQuickChatOption(entry: QuickChatEntry): {
  label: string;
  value: string;
  description: string;
} {
  return {
    label: `${entry.category} · ${entry.friendly}`.slice(0, 100),
    value: entry.enumName,
    description: `Trigger: ${entry.enumName}`,
  };
}
