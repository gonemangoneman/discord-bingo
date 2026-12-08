const { PermissionFlagsBits } = require('discord.js');
const {
  getGuildConfig,
  getActiveSession,
  getSessionEventByMessageId,
} = require('../../server/db/database');

/**
 * Shared checks for reaction add/remove on the event channel. Returns
 * { config, session, sessionEvent } when a bingo leader reacted to an event
 * message of the game that's running now, otherwise null.
 */
async function getReactionContext(reaction, user) {
  if (user.bot) return null;

  // Fetch the message, not the reaction: after a removal the reaction may
  // no longer exist, and the message's fresh reaction counts are what we need
  try {
    if (reaction.message.partial) await reaction.message.fetch();
  } catch (err) {
    console.error('[Bot] Failed to fetch reaction/message:', err.message);
    return null;
  }

  const guildId = reaction.message.guildId;
  if (!guildId) return null;

  const config = getGuildConfig(guildId);
  if (!config || reaction.message.channelId !== config.event_channel_id) return null;

  const member = await reaction.message.guild.members.fetch(user.id).catch(() => null);
  if (!member) return null;
  if (!member.roles.cache.has(config.bingo_leader_role_id)
    && !member.permissions.has(PermissionFlagsBits.ManageGuild)) {
    return null;
  }

  const session = getActiveSession(guildId);
  if (!session) return null;

  const sessionEvent = getSessionEventByMessageId(reaction.message.id);
  // Ignore messages left over from an earlier game
  if (!sessionEvent || sessionEvent.session_id !== session.id) return null;

  return { config, session, sessionEvent };
}

module.exports = { getReactionContext };
