const guildId = "1569660856642441307";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

function reply(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: cors });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "POST") return reply(405, { error: "Method not allowed" });
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || Object.values(JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") || "{}"))[0] as string | undefined;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Object.values(JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}"))[0] as string | undefined;
  if (!supabaseUrl || !anonKey || !serviceKey) return reply(503, { error: "Guild verification is not configured" });

  const jwt = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!jwt) return reply(401, { error: "Sign in first" });
  const { provider_token: discordToken } = await request.json().catch(() => ({}));
  if (typeof discordToken !== "string" || !discordToken) return reply(400, { error: "Discord permission is missing. Sign in again." });

  const accountResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${jwt}` },
  });
  if (!accountResponse.ok) return reply(401, { error: "Session expired. Sign in again." });
  const account = await accountResponse.json();
  if (!account?.id) return reply(401, { error: "Invalid account" });

  const discordHeaders = { Authorization: `Bearer ${discordToken}` };
  const [identityResponse, guildResponse] = await Promise.all([
    fetch("https://discord.com/api/v10/users/@me", { headers: discordHeaders }),
    fetch("https://discord.com/api/v10/users/@me/guilds", { headers: discordHeaders }),
  ]);
  if (!identityResponse.ok || !guildResponse.ok) return reply(403, { error: "Discord could not verify your server membership. Sign in again and allow server access." });
  const identity = await identityResponse.json();
  const guilds = await guildResponse.json();
  const adminResponse = await fetch(`${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(account.id)}`, {
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
  });
  if (!adminResponse.ok) return reply(503, { error: "Could not verify the linked Discord account" });
  const adminAccount = await adminResponse.json();
  if (!adminAccount.identities?.some((linked: { provider: string; provider_id?: string; identity_data?: { sub?: string } }) =>
    linked.provider === "discord" && (linked.provider_id === identity.id || linked.identity_data?.sub === identity.id))) {
    return reply(403, { error: "Discord account does not match your sign-in" });
  }

  const memberEndpoint = `${supabaseUrl}/rest/v1/loot_members`;
  const serviceHeaders = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" };
  if (!Array.isArray(guilds) || !guilds.some((guild: { id: string }) => guild.id === guildId)) {
    await fetch(`${memberEndpoint}?user_id=eq.${encodeURIComponent(account.id)}`, { method: "DELETE", headers: serviceHeaders });
    return reply(403, { error: "Only members of the PLX Discord server can use guild loot." });
  }
  const displayName = String(identity.global_name || identity.username || "Discord member").slice(0, 80);
  const save = await fetch(`${memberEndpoint}?on_conflict=user_id`, {
    method: "POST",
    headers: { ...serviceHeaders, Prefer: "resolution=ignore-duplicates,return=minimal" },
    body: JSON.stringify({ user_id: account.id, display_name, role: "member" }),
  });
  if (!save.ok) return reply(503, { error: "Could not add your Discord account to the roster" });
  return reply(200, { verified: true });
});
