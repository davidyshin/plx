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
  assert.equal(result[0].name, "Deadmines");
  assert.deepEqual(result[0].bosses.map(({ name, sort_order, is_rare, is_trash }) => ({ name, sort_order, is_rare, is_trash })), [
    { name: "Edwin VanCleef", sort_order: 1, is_rare: false, is_trash: false },
    { name: "Miner Johnson", sort_order: 2, is_rare: true, is_trash: false },
    { name: "Trash Drops", sort_order: 3, is_rare: false, is_trash: true },
  ]);
  assert.deepEqual(result[0].bosses[0].items, [{ wow_item_id: 5191, name: "Cruel Barb", details: { slot: "One-Hand", quality: 3 } }]);
  assert.deepEqual(result[0].bosses[2].items, [{ wow_item_id: 1, name: "Trash Item", details: { slot: "Misc", quality: 2 } }]);
  assert.equal(result[3].name, "Stratholme");
  assert.equal(result[3].bosses.length, 2);
});
