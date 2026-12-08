/**
 * Bot → server bridge. The bot and the web server are separate processes;
 * the server owns the Socket.io connections, so the bot asks it over HTTP to
 * broadcast. BRIDGE_SECRET proves the request came from the bot.
 */
const SERVER_URL = `http://localhost:${process.env.PORT || 3001}`;

async function notifyServer(path, body) {
  try {
    const res = await fetch(`${SERVER_URL}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(process.env.BRIDGE_SECRET ? { 'x-bridge-secret': process.env.BRIDGE_SECRET } : {}),
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) console.warn(`[Bot] Server refused ${path}: ${res.status}`);
  } catch (err) {
    console.warn('[Bot] Could not notify server:', err.message);
  }
}

module.exports = { notifyServer };
