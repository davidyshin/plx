import test from "node:test";
import assert from "node:assert/strict";
import { handler, iconFromWowheadXml } from "../netlify/functions/item-icon.mjs";

test("accepts only the requested Wowhead item and a safe icon name", () => {
  const xml = '<wowhead><item id="273289"><icon><![CDATA[INV_Pants_Cloth_05]]></icon></item></wowhead>';
  assert.equal(iconFromWowheadXml(xml, 273289), "https://wow.zamimg.com/images/wow/icons/large/inv_pants_cloth_05.jpg");
  assert.equal(iconFromWowheadXml(xml, 273290), null);
  assert.equal(iconFromWowheadXml('<item id="273289"><icon>https://evil.example/a</icon></item>', 273289), null);
});

test("serves a Forever item icon when Everloot has no item record", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => String(url).includes("everloot.app")
    ? { ok: false }
    : { ok: true, text: async () => '<wowhead><item id="273289"><icon>INV_Pants_Cloth_05</icon></item></wowhead>' };
  try {
    const response = await handler({ httpMethod: "GET", queryStringParameters: { id: "273289" } });
    assert.equal(response.statusCode, 200);
    assert.equal(JSON.parse(response.body).icon_url, "https://wow.zamimg.com/images/wow/icons/large/inv_pants_cloth_05.jpg");
  } finally { globalThis.fetch = original; }
});
