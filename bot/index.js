require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const { Client, GatewayIntentBits, Partials, Collection } = require('discord.js');
const fs = require('fs');
const path = require('path');
const { initDatabase } = require('../server/db/database');

// Initialize database
initDatabase();

// Create the Discord client
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.MessageContent,
  ],
  partials: [
    Partials.Message,
    Partials.Channel,
    Partials.Reaction,
  ],
});

// Load commands
client.commands = new Collection();
const commandsPath = path.join(__dirname, 'commands');
const commandFiles = fs.readdirSync(commandsPath).filter(f => f.endsWith('.js'));

for (const file of commandFiles) {
  const command = require(path.join(commandsPath, file));
  if (command.data && command.execute) {
    client.commands.set(command.data.name, command);
    console.log(`[Bot] Loaded command: /${command.data.name}`);
  }
}

// Load events
const eventsPath = path.join(__dirname, 'events');
const eventFiles = fs.readdirSync(eventsPath).filter(f => f.endsWith('.js'));

for (const file of eventFiles) {
  const event = require(path.join(eventsPath, file));
  // Catch errors per event so one failed Discord call can't take the bot down
  const handler = (...args) => Promise.resolve()
    .then(() => event.execute(...args))
    .catch(err => console.error(`[Bot] Error in ${event.name} handler:`, err));
  if (event.once) {
    client.once(event.name, handler);
  } else {
    client.on(event.name, handler);
  }
  console.log(`[Bot] Loaded event: ${event.name}`);
}

client.on('error', err => console.error('[Bot] Client error:', err));
process.on('unhandledRejection', err => console.error('[Bot] Unhandled promise rejection:', err));

// Login (exit on failure so start.js restarts us)
client.login(process.env.DISCORD_BOT_TOKEN).catch(err => {
  console.error('[Bot] Login failed:', err.message);
  process.exit(1);
});
