/**
 * Discord roles — "Bingo Player" and "Bingo Winner".
 *
 * Talks to the Discord REST API directly with the bot token, so both the bot
 * process and the web server process can hand out roles. Requires the bot to
 * have the Manage Roles permission; roles it creates sit below its own role,
 * so it can always assign them.
 */
const API = 'https://discord.com/api/v10';

const ROLE_DEFS = {
  player: { name: 'Bingo Player', color: 0x5865F2 },
  winner: { name: 'Bingo Winner', color: 0xFEE75C },
};

const roleIds = new Map();   // `${guildId}:${key}` -> role id
const assigned = new Set();  // `${guildId}:${userId}:${key}` already given this process
let queue = Promise.resolve(); // serialize calls so bursts don't trip rate limits

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function discordFetch(path, { method = 'GET', body, reason } = {}, attempt = 0) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}`,
      'Content-Type': 'application/json',
      ...(reason ? { 'X-Audit-Log-Reason': encodeURIComponent(reason) } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 429 && attempt < 5) {
    const data = await res.json().catch(() => ({}));
    await sleep(Math.ceil((data.retry_after ?? 1) * 1000));
    return discordFetch(path, { method, body, reason }, attempt + 1);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    const err = new Error(`Discord ${method} ${path} → ${res.status} ${text}`);
    err.status = res.status;
    throw err;
  }
  return res.status === 204 ? null : res.json();
}

/**
 * Make sure both roles exist in the guild (matched by name, case-insensitive),
 * creating any that are missing. Returns { player: id, winner: id }.
 */
async function ensureRoles(guildId) {
  const roles = await discordFetch(`/guilds/${guildId}/roles`);
  const result = {};
  for (const [key, def] of Object.entries(ROLE_DEFS)) {
    let role = roles.find(r => r.name.toLowerCase() === def.name.toLowerCase());
    if (!role) {
      role = await discordFetch(`/guilds/${guildId}/roles`, {
        method: 'POST',
        body: { name: def.name, color: def.color, hoist: false, mentionable: false },
        reason: 'Stream Bingo role',
      });
      console.log(`[Roles] Created "${def.name}" in guild ${guildId}`);
    }
    roleIds.set(`${guildId}:${key}`, role.id);
    result[key] = role.id;
  }
  return result;
}

/**
 * Give a user one of the bingo roles ('player' or 'winner'). Runs in the
 * background and never throws: a missing permission is logged, not fatal.
 */
function assignRole(guildId, userId, key) {
  const id = `${guildId}:${userId}:${key}`;
  if (!guildId || !userId || assigned.has(id)) return queue;
  assigned.add(id);

  queue = queue.then(async () => {
    try {
      let roleId = roleIds.get(`${guildId}:${key}`);
      if (!roleId) roleId = (await ensureRoles(guildId))[key];
      await discordFetch(`/guilds/${guildId}/members/${userId}/roles/${roleId}`, {
        method: 'PUT',
        reason: key === 'winner' ? 'Got a bingo' : 'Played bingo',
      });
    } catch (err) {
      assigned.delete(id);
      // The role may have been deleted by an admin: forget it so it's recreated next time
      roleIds.delete(`${guildId}:${key}`);
      const hint = err.status === 403 ? ' (give the bot Manage Roles, and keep its role above the bingo roles)' : '';
      console.warn(`[Roles] Could not give ${ROLE_DEFS[key].name} to ${userId}: ${err.message}${hint}`);
    }
  });
  return queue;
}

module.exports = { ensureRoles, assignRole, ROLE_DEFS };
