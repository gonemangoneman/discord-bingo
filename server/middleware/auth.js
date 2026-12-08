/**
 * Authentication for the activity API and Socket.io.
 *
 * The activity sends the Discord access token it got from /api/token. We ask
 * Discord who it belongs to (and that it was issued to this app), and which
 * guilds the user is in, then cache the answer for a few minutes.
 */
const API = 'https://discord.com/api/v10';
const CACHE_MS = 10 * 60 * 1000;
const cache = new Map(); // token -> { user, expires }

async function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const hit = cache.get(token);
  if (hit && hit.expires > Date.now()) return hit.user;

  const headers = { Authorization: `Bearer ${token}` };
  const [meRes, guildsRes] = await Promise.all([
    fetch(`${API}/oauth2/@me`, { headers }),
    fetch(`${API}/users/@me/guilds`, { headers }),
  ]);
  if (!meRes.ok || !guildsRes.ok) return null;

  const me = await meRes.json();
  if (!me.user || me.application?.id !== process.env.DISCORD_CLIENT_ID) return null;
  const guilds = await guildsRes.json();

  const user = {
    id: me.user.id,
    displayName: me.user.global_name || me.user.username,
    guildIds: new Set(guilds.map(g => g.id)),
  };

  if (cache.size > 1000) {
    for (const [k, v] of cache) if (v.expires <= Date.now()) cache.delete(k);
  }
  cache.set(token, { user, expires: Date.now() + CACHE_MS });
  return user;
}

/** Express middleware: sets req.user or responds 401. */
function requireUser(req, res, next) {
  const match = /^Bearer (.+)$/.exec(req.headers.authorization || '');
  verifyToken(match?.[1])
    .then(user => {
      if (!user) return res.status(401).json({ error: 'Not signed in — reopen the activity.' });
      req.user = user;
      next();
    })
    .catch(next);
}

/**
 * Express middleware for the bot → server bridge routes. The bot sends the
 * shared BRIDGE_SECRET (start.js generates one per container start). Without a
 * secret configured (e.g. `npm run dev`), only loopback callers are allowed.
 */
function requireBridge(req, res, next) {
  const secret = process.env.BRIDGE_SECRET;
  if (secret) {
    if (req.headers['x-bridge-secret'] === secret) return next();
  } else {
    const addr = req.socket.remoteAddress || '';
    if (['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(addr) && !req.headers['cf-connecting-ip']) return next();
  }
  res.status(403).json({ error: 'Forbidden' });
}

module.exports = { verifyToken, requireUser, requireBridge };
