import test from "node:test";
import assert from "node:assert/strict";
import { parseDungeonJournal } from "../src/dungeonJournal.ts";

test("reads literal Dungeon Journal boss loot without running Lua", () => {
  const source = `FDJ.DB = {
    ["The Deadmines"] = { bosses = {
      { name = "Edwin VanCleef", npcID = 639, loot = {{5191, "Cruel Barb", "One-Hand", 3}, {2874, "An Unsent Letter", "Quest Item", 1}} },
      { name = "Miner Johnson", npcID = 3586, rare = true, loot = {{5444, "Miner's Cape", "Back", 3}} },
      { name = "Trash Drops", trash = true, loot = {{1, "Trash Item", "Misc", 2}} },
    } },
}
FDJ.DB["Stratholme: Living"] = { bosses = {{ name = "Balnazzar", npcID = 10813, loot = {{13353, "Book of the Dead", "Off Hand", 4}} }} }
FDJ.DB["Stratholme: Undead"] = { bosses = {{ name = "Baron Rivendare", npcID = 10440, loot = {{13505, "Runeblade", "Sword", 4}} }} }`;
  const result = parseDungeonJournal(source);
  assert.equal(result.length, 4);
  assert.deepEqual(result[0], { name: "Deadmines", content_type: "dungeon", bosses: [{ name: "Edwin VanCleef", npc_id: 639, is_rare: false, items: [{ wow_item_id: 5191, name: "Cruel Barb" }] }, { name: "Miner Johnson", npc_id: 3586, is_rare: true, items: [{ wow_item_id: 5444, name: "Miner's Cape" }] }] });
  assert.equal(result[3].name, "Stratholme");
  assert.equal(result[3].bosses.length, 2);
});
