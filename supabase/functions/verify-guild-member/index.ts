// Retired. Discord OAuth now registers users through join_loot_roster().
const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

Deno.serve((request) => request.method === "OPTIONS"
  ? new Response(null, { status: 204, headers })
  : new Response(JSON.stringify({ error: "Guild server verification was retired. Refresh the loot app." }), { status: 410, headers }));