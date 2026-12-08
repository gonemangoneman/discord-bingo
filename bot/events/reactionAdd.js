const {
  triggerSessionEvent,
  getSessionPlayers,
  updateMarkedCells,
} = require('../../server/db/database');
const { assignRole } = require('../../server/services/discordRoles');
const { notifyServer } = require('../utils/bridge');
const { NO_MENTIONS } = require('../utils/eventChannel');
const { getReactionContext } = require('../utils/reactionContext');

module.exports = {
  name: 'messageReactionAdd',
  once: false,

  async execute(reaction, user) {
    const ctx = await getReactionContext(reaction, user);
    if (!ctx) return;
    const { config, session, sessionEvent } = ctx;

    // Don't trigger if already triggered
    if (sessionEvent.triggered) return;

    triggerSessionEvent(session.id, sessionEvent.event_id, user.id);
    console.log(`[Bot] Event triggered: "${sessionEvent.event_text}" by ${user.tag}`);

    try {
      await reaction.message.edit({ content: `✅ ~~${sessionEvent.event_text}~~`, allowedMentions: NO_MENTIONS });
    } catch (err) {
      console.warn('[Bot] Could not edit event message:', err.message);
    }

    // Auto-mark for all players if enabled
    const players = getSessionPlayers(session.id);
    const affectedPlayers = [];

    for (const player of players) {
      const board = player.board_layout;
      const markedCells = [...player.marked_cells];
      let wasMarked = false;

      for (let row = 0; row < 5; row++) {
        for (let col = 0; col < 5; col++) {
          if (board[row][col] === sessionEvent.event_id) {
            const alreadyMarked = markedCells.some(([r, c]) => r === row && c === col);
            if (!alreadyMarked) {
              if (config.auto_mark_enabled) {
                markedCells.push([row, col]);
                wasMarked = true;
              }
              affectedPlayers.push({ userId: player.user_id, row, col });
            }
          }
        }
      }

      if (wasMarked) {
        updateMarkedCells(session.id, player.user_id, markedCells);
        assignRole(session.guild_id, player.user_id, 'player');
      }
    }

    await notifyServer(`/api/game/${session.id}/event-triggered`, {
      eventId: sessionEvent.event_id,
      eventText: sessionEvent.event_text,
      triggeredBy: user.id,
      affectedPlayers,
    });

    try {
      const notifChannel = await reaction.message.guild.channels.fetch(config.notification_channel_id);
      if (notifChannel) {
        await notifChannel.send({
          embeds: [{
            description: `🎯 **${sessionEvent.event_text}** has been called!`,
            color: 0x5865F2,
          }],
          allowedMentions: NO_MENTIONS,
        });
      }
    } catch (err) {
      console.warn('[Bot] Could not post event notification:', err.message);
    }
  },
};
