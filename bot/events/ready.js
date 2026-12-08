const { Events } = require('discord.js');
const { getGuildConfig } = require('../../server/db/database');
const { ensureRoles } = require('../../server/services/discordRoles');

module.exports = {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    console.log(`[Bot] Logged in as ${client.user.tag}`);
    console.log(`[Bot] Serving ${client.guilds.cache.size} guild(s)`);

    // Create the Bingo Player / Bingo Winner roles in every configured server
    for (const guild of client.guilds.cache.values()) {
      if (!getGuildConfig(guild.id)) continue;
      try {
        await ensureRoles(guild.id);
      } catch (err) {
        console.warn(`[Roles] Could not set up roles in ${guild.name}: ${err.message} (does the bot have Manage Roles?)`);
      }
    }
  },
};
