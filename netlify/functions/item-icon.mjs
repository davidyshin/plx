const cache = new Map();
const json = (statusCode, body) => ({ statusCode, headers: { "Content-Type": "application/json", "Cache-Control": statusCode === 200 ? "public, max-age=86400" : "no-store" }, body: JSON.stringify(body) });

export function iconFromWowheadXml(xml, itemId) {
  if (!new RegExp(`<item\\s+id=["']${itemId}["']`, "i").test(xml)) return null;
  const raw = /<icon(?:\s[^>]*)?>([\s\S]*?)<\/icon>/i.exec(xml)?.[1]?.replace(/<!\[CDATA\[|\]\]>/g, "").trim();
  if (!raw || !/^[a-z0-9_]+$/i.test(raw)) return null;
  return `https://wow.zamimg.com/images/wow/icons/large/${raw.toLowerCase()}.jpg`;
}

async function fetchIcon(itemId) {
  const everloot = await fetch(`https://everloot.app/api/tooltip/item/${itemId}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(6500) }).catch(() => null);
  if (everloot?.ok) {
    const detail = await everloot.json().catch(() => null);
    if (detail?.ok && detail.id === itemId && typeof detail.icon === "string" && detail.icon.startsWith("https://")) return detail.icon;
  }
  const wowhead = await fetch(`https://www.wowhead.com/forever/item=${itemId}&xml`, { headers: { Accept: "application/xml, text/xml" }, signal: AbortSignal.timeout(6500) }).catch(() => null);
  return wowhead?.ok ? iconFromWowheadXml(await wowhead.text(), itemId) : null;
}

export async function handler(event) {
  if (event.httpMethod !== "GET") return json(405, { error: "Method not allowed" });
  const id = event.queryStringParameters?.id || "";
  if (!/^[1-9]\d{0,8}$/.test(id)) return json(400, { error: "Invalid item ID" });
  const itemId = Number(id);
  let pending = cache.get(itemId);
  if (!pending || pending.expires < Date.now()) {
    pending = { value: fetchIcon(itemId), expires: Date.now() + 60 * 60 * 1000 };
    cache.set(itemId, pending);
  }
  try {
    const icon_url = await pending.value;
    return icon_url ? json(200, { icon_url }) : json(404, { error: "No icon found for this item" });
  } catch { cache.delete(itemId); return json(502, { error: "Item icon lookup failed" }); }
}
