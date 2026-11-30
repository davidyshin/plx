import test from "node:test";
import assert from "node:assert/strict";
import { confirmedBosses, reportedDrops, renderUrlForNpc, instanceMapIdFromHit } from "../netlify/functions/everloot-catalog.mjs";

test("an instance catalog hit uses extId as its Map.db map ID", () => {
  assert.equal(instanceMapIdFromHit({ kind: "instance", extId: "329" }), 329);
  assert.equal(instanceMapIdFromHit({ kind: "instance", extId: "36", gameId: undefined }), 36);
  assert.equal(instanceMapIdFromHit({ kind: "instance", extId: "wrong" }), null);
});

test("a boss name is corroborated across kills and wipes even without an NPC id", () => {
  const rows = ["a", "b", "c"].map((installId, index) => ({
    kind: "encounter", installId, instanceMapId: 329, encounterId: 42,
    name: "Baron Rivendare", success: index === 0, npcIds: [],
  }));
  assert.deepEqual(confirmedBosses(rows, 329), [{ encounterId: 42, npcId: null, npcIds: [], name: "Baron Rivendare" }]);
  assert.deepEqual(confirmedBosses(rows, 36), []);
});

test("NPC ids need their own three-install agreement before drops are associated", () => {
  const rows = ["a", "b", "c"].map((installId) => ({
    kind: "encounter", installId, instanceMapId: 36, encounterId: 9,
    name: "Council", success: true, npcIds: [77, 78],
  }));
  rows[2].npcIds = [77];
  assert.deepEqual(confirmedBosses(rows, 36), [{ encounterId: 9, npcId: 77, npcIds: [77], name: "Council" }]);
  const rates = [
    { sourceNpcId: 77, itemId: 123, reporters: 3, drops: 4 },
    { sourceNpcId: 77, itemId: 124, reporters: 1, drops: 1 },
    { sourceNpcId: 78, itemId: 125, reporters: 3, drops: 3 },
  ];
  assert.deepEqual(reportedDrops(rates, [77]).map((rate) => rate.itemId), [123, 124]);
});

test("boss model art resolves through Everloot's render manifest", () => {
  const picture = "renders/0123456789abcdef0123456789abcdef.webp";
  const manifest = { schema: "everloot.game-renders/1", npcs: { 77: 12 }, creatureDisplays: { 12: picture } };
  assert.equal(renderUrlForNpc(manifest, "https://assets.everloot.app/build-123", 77), `https://assets.everloot.app/${picture}`);
  assert.equal(renderUrlForNpc(manifest, "https://assets.everloot.app/build-123", 78), null);
});
