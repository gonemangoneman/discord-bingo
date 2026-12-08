const { addSessionEventMessage } = require('../../server/db/database');

// Event text is typed by bingo leaders; never let it ping anyone
const NO_MENTIONS = { parse: [] };
const FOURTEEN_DAYS = 14 * 24 * 60 * 60 * 1000;

/**
 * Delete every message in the channel. bulkDelete only takes 100 at a time
 * and refuses messages older than 14 days, so loop, and delete old ones one
 * by one.
 */
async function clearChannel(channel) {
  for (let pass = 0; pass < 50; pass++) {
    const messages = await channel.messages.fetch({ limit: 100 });
    if (messages.size === 0) return;

    const cutoff = Date.now() - FOURTEEN_DAYS + 60_000;
    const recent = messages.filter(m => m.createdTimestamp > cutoff);
    const old = messages.filter(m => m.createdTimestamp <= cutoff);

    if (recent.size > 1) {
      await channel.bulkDelete(recent, true);
    } else if (recent.size === 1) {
      await recent.first().delete().catch(() => {});
    }
    for (const msg of old.values()) {
      await msg.delete().catch(() => {});
    }
  }
}

/**
 * Post events to the event channel, one message each, and record them for
 * the session so the leader's reaction can call them.
 */
async function postEvents(channel, sessionId, events) {
  for (const event of events) {
    const msg = await channel.send({ content: `⬜ ${event.event_text}`, allowedMentions: NO_MENTIONS });
    addSessionEventMessage(sessionId, event.id, msg.id);
  }
}

module.exports = { clearChannel, postEvents, NO_MENTIONS };
