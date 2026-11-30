import test from "node:test";
import assert from "node:assert/strict";
import { confirmedBosses, confirmedDrops, instanceMapIdFromHit } from "../netlify/functions/everloot-catalog.mjs";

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
  const edges = [
    { fromKind: "item", toKind: "npc", toId: 77, rel: "dropped_by", evidence: "observed", installs: 3, fromId: 123 },
    { fromKind: "item", toKind: "npc", toId: 77, rel: "dropped_by", evidence: "observed", installs: 2, fromId: 124 },
  ];
  assert.deepEqual(confirmedDrops(edges, 77), [123]);
});
