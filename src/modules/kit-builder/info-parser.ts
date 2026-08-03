/**
 * Parser for `kit info "<KitName>"` responses.
 *
 * Concrete contract from a live example server response:
 *
 *   [example-server] [KITMANAGER] Kit Info
 *   Kit Name: [pvp1]
 *   ID: [0] Shortname: pistol.revolver Amount: [1] Condition: [1] Container: [Main]
 *   ID: [1] Shortname: ammo.pistol Amount: [100] Condition: [1] Container: [Main]
 *
 * One row per item; the local index of each row IS the ID the server uses.
 */
export type ParsedKitItem = {
  id: string;
  shortname: string;
  amount: number;
  condition: number;
  container: 'Main' | 'Belt' | 'Wear';
};

export type ParsedKitInfo = {
  kitName: string;
  items: ParsedKitItem[];
};

const ITEM_LINE = /ID:\s*\[(\d+)\][^:]*:\s*(\S+)\s+Amount:\s*\[(\d+)\]\s+Condition:\s*\[(\d*\.?\d+)\]\s+Container:\s*\[(Main|Belt|Wear)\]/i;
const NAME_LINE = /Kit\s+Name:\s*\[(.+?)\]/i;

export function parseKitInfo(text: string): ParsedKitInfo | null {
  if (!text) return null;
  const items: ParsedKitItem[] = [];
  let kitName: string | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const nameMatch = line.match(NAME_LINE);
    if (nameMatch && kitName === null) {
      kitName = nameMatch[1].trim();
      continue;
    }
    const itemMatch = line.match(ITEM_LINE);
    if (itemMatch) {
      items.push({
        id: itemMatch[1],
        shortname: itemMatch[2],
        amount: Number(itemMatch[3]),
        condition: Number(itemMatch[4]),
        container: itemMatch[5] as 'Main' | 'Belt' | 'Wear',
      });
    }
  }
  if (!kitName) return null;
  return { kitName, items };
}
