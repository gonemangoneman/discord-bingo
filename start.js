/**
 * Production entry point — runs both the Express server and Discord bot
 * as child processes, restarting either one whenever it stops.
 */

const { spawn } = require('child_process');
const crypto = require('crypto');
const path = require('path');

// Load .env from the app directory
require('dotenv').config({ path: path.join(__dirname, '.env') });

// Shared secret so only the bot can call the server's bridge routes
if (!process.env.BRIDGE_SECRET) {
  process.env.BRIDGE_SECRET = crypto.randomBytes(32).toString('hex');
}

console.log('[Prod] Starting Stream Bingo Bot...');
console.log(`[Prod] Node ${process.version} | PID ${process.pid}`);

const MIN_DELAY = 3000;
const MAX_DELAY = 60000;
const children = new Map(); // name -> child
let shuttingDown = false;

function startProcess(name, script, delay = MIN_DELAY) {
  const startedAt = Date.now();
  const child = spawn('node', [script], {
    stdio: 'inherit',
    env: process.env,
    cwd: __dirname,
  });
  children.set(name, child);

  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    // Restart on any exit, including a kill signal (e.g. out of memory).
    // Back off if it keeps dying quickly (bad token, Discord down, ...).
    const nextDelay = Date.now() - startedAt < 30000 ? Math.min(delay * 2, MAX_DELAY) : MIN_DELAY;
    console.error(`[Prod] ${name} exited (code ${code}, signal ${signal}). Restarting in ${delay / 1000}s...`);
    setTimeout(() => { if (!shuttingDown) startProcess(name, script, nextDelay); }, delay);
  });
}

// Start the Express server (serves client + API + Socket.io)
startProcess('Server', path.join(__dirname, 'server', 'index.js'));

// Start the Discord bot
startProcess('Bot', path.join(__dirname, 'bot', 'index.js'));

// Graceful shutdown
function shutdown(signal) {
  console.log(`[Prod] Received ${signal}, shutting down...`);
  shuttingDown = true;
  for (const child of children.values()) {
    child.kill('SIGTERM');
  }
  setTimeout(() => process.exit(0), 2000);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
