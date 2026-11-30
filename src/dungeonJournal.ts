export type JournalItem = { name: string; wow_item_id: number; details: { slot: string; quality: number; note?: string } };
export type JournalBoss = { name: string; npc_id: number | null; is_rare: boolean; is_trash: boolean; is_chest: boolean; sort_order: number; items: JournalItem[] };
export type JournalInstance = { name: string; content_type: "dungeon"; bosses: JournalBoss[] };

// Read only literal tables. Never execute the addon file as Lua or JavaScript.
function tableEnd(source: string, open: number): number {
  let depth = 0;
  let quote = "";
  for (let i = open; i < source.length; i++) {
    const c = source[i];
    if (quote) {
      if (c === "\\") { i++; continue; }
      if (c === quote) quote = "";
      continue;
    }
    if (c === "'" || c === '"') { quote = c; continue; }
    if (c === "-" && source[i + 1] === "-") {
      i = source.indexOf("\n", i + 2);
      if (i < 0) return -1;
      continue;
    }
    if (c === "{") depth++;
    if (c === "}" && --depth === 0) return i;
  }
  return -1;
}

function childTables(source: string): string[] {
  const rows: string[] = [];
  for (let i = 1; i < source.length - 1; i++) {
    if (source[i] !== "{") continue;
    const end = tableEnd(source, i);
    if (end < 0) throw new Error("Dungeon Journal has an unfinished table");
    rows.push(source.slice(i, end + 1));
    i = end;
  }
  return rows;
}

function fieldTable(source: string, name: string): string | null {
  const match = new RegExp(`\\b${name}\\s*=\\s*\\{`).exec(source);
  if (!match) return null;
  const open = match.index + match[0].length - 1;
  const end = tableEnd(source, open);
  if (end < 0) throw new Error(`Dungeon Journal ${name} table is unfinished`);
  return source.slice(open, end + 1);
}

function bossRows(instance: string): JournalBoss[] {
  const table = fieldTable(instance, "bosses");
  if (!table) return [];
  return childTables(table).flatMap((row, index) => {
    const name = /\bname\s*=\s*"([^"\n]{2,100})"/.exec(row)?.[1];
    if (!name) return [];
    const id = Number(/\bnpcID\s*=\s*(\d+)/.exec(row)?.[1]);
    const loot = fieldTable(row, "loot");
    const items = loot ? childTables(loot).flatMap((entry) => {
      const match = /^\{\s*(\d+)\s*,\s*"([^"\n]{2,120})"\s*,\s*"([^"\n]*)"\s*,\s*(\d+)(?:\s*,\s*"([^"\n]*)")?/.exec(entry);
      if (!match || Number(match[4]) < 2) return [];
      const details = { slot: match[3], quality: Number(match[4]), ...(match[5] ? { note: match[5].slice(0, 300) } : {}) };
      return [{ wow_item_id: Number(match[1]), name: match[2], details }];
    }) : [];
    return [{ name, npc_id: Number.isSafeInteger(id) && id > 0 ? id : null, is_rare: /\brare\s*=\s*true\b/.test(row), is_trash: /\btrash\s*=\s*true\b/.test(row), is_chest: /\b(?:lootChest|chestLabel)\s*=/.test(row), sort_order: index + 1, items }];
  });
}

export function parseDungeonJournal(source: string): JournalInstance[] {
  if (source.length > 4_000_000 || !source.includes("FDJ.DB")) throw new Error("Choose Dungeon Journal's Data/Dungeons.lua file");
  const found: JournalInstance[] = [];
  const locations = [...source.matchAll(/^    \["([^"\n]+)"\]\s*=\s*\{|^(?:FDJ\.)?DB\["([^"\n]+)"\]\s*=\s*\{/gm)];
  for (const match of locations) {
    const open = match.index! + match[0].length - 1;
    const end = tableEnd(source, open);
    if (end < 0) throw new Error("Dungeon Journal has an unfinished instance");
    const bosses = bossRows(source.slice(open, end + 1));
    if (bosses.length) {
      const sourceName = match[1] || match[2];
      found.push({ name: sourceName === "The Deadmines" ? "Deadmines" : sourceName, content_type: "dungeon", bosses });
    }
  }
  const stratholme = found.filter((entry) => entry.name === "Stratholme: Living" || entry.name === "Stratholme: Undead");
  if (stratholme.length === 2) found.push({ name: "Stratholme", content_type: "dungeon", bosses: stratholme.flatMap((entry) => entry.bosses).map((boss, index) => ({ ...boss, sort_order: index + 1 })) });
  if (found.length < 2 || !found.some((entry) => entry.bosses.some((boss) => boss.items.length))) throw new Error("No Dungeon Journal boss loot found");
  return found;
}
