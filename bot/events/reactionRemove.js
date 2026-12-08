/**
 * Undo a call: when a bingo leader removes their reaction and no reactions
 * are left on the event message, the event goes back to not-called and its
 * squares are unmarked on every board. Bingos already claimed are kept.
 */
const {
  untriggerSessionEvent,
  getSessionPlayers,
  updateMarkedCells,
} = require('../../server/db/database');
const { notifyServer } = require('../utils/bridge');
const { NO_MENTIONS } = require('../utils/eventChannel');
const { getReactionContext } = require('../utils/reactionContext');

module.exports = {
  name: 'messageReactionRemove',
  once: false,

  async execute(reaction, user) {
    const ctx = await getReactionContext(reaction, user);
    if (!ctx) return;
    const { session, sessionEvent } = ctx;

    if (!sessionEvent.triggered) return;
    const remaining = reaction.message.reactions.cache.reduce((n, r) => n + (r.count || 0), 0);
    if (remaining > 0) return;

    untriggerSessionEvent(session.id, sessionEvent.event_id);
    console.log(`[Bot] Event un-called: "${sessionEvent.event_text}" by ${user.tag}`);

    for (const player of getSessionPlayers(session.id)) {
      const markedCells = player.marked_cells.filter(([r, c]) => player.board_layout[r][c] !== sessionEvent.event_id);
      if (markedCells.length !== player.marked_cells.length) {
        updateMarkedCells(session.id, player.user_id, markedCells);
      }
    }

    try {
      await reaction.message.edit({ content: `⬜ ${sessionEvent.event_text}`, allowedMentions: NO_MENTIONS });
    } catch (err) {
      console.warn('[Bot] Could not edit event message:', err.message);
    }

    await notifyServer(`/api/game/${session.id}/event-untriggered`, {
      eventId: sessionEvent.event_id,
      eventText: sessionEvent.event_text,
    });
  },
};
