const {
  SlashCommandBuilder,
  InteractionContextType,
  PermissionFlagsBits,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActionRowBuilder,
  MessageFlags,
} = require('discord.js');
const {
  getGuildConfig,
  createEventSet,
  getEventSets,
  getEventSet,
  getEventSetById,
  deleteEventSet,
  addBingoEvent,
  addBingoEvents,
  removeBingoEvent,
  getEventsInSet,
  getActiveSessionForSet,
} = require('../../server/db/database');
const { postEvents } = require('../utils/eventChannel');

const BULK_ADD_PREFIX = 'bingo-set-bulk-add:';
const EVENT_MAX_LENGTH = 100;
const SET_NAME_MAX_LENGTH = 50;

/**
 * If the set is in the game that's running now, post newly added events to
 * the event channel so the leader can call them. Returns a note for the reply.
 */
async function postToActiveGame(client, guildId, setId, events) {
  const session = getActiveSessionForSet(setId);
  if (!session || events.length === 0) return '';
  const config = getGuildConfig(guildId);
  try {
    const channel = await client.channels.fetch(config.event_channel_id);
    await postEvents(channel, session.id, events);
    return `\n\n📌 Posted to <#${config.event_channel_id}> for the running game.`;
  } catch (err) {
    console.warn('[Bot] Could not post new events to the event channel:', err.message);
    return `\n\n⚠️ A game is running but the new event(s) couldn't be posted to <#${config.event_channel_id}>, so they can't be called this game.`;
  }
}

function hasBingoPermission(interaction, config) {
  return interaction.member.permissions.has(PermissionFlagsBits.ManageGuild)
    || interaction.member.roles.cache.has(config.bingo_leader_role_id);
}

/** Wrap a list of event texts into lines that fit an embed field (1024 chars). */
function formatList(texts, limit = 1000) {
  let out = '';
  for (let i = 0; i < texts.length; i++) {
    const line = `• ${texts[i]}\n`;
    if (out.length + line.length > limit) {
      return out + `…and ${texts.length - i} more`;
    }
    out += line;
  }
  return out.trimEnd();
}

module.exports = {
  data: new SlashCommandBuilder()
    .setContexts(InteractionContextType.Guild)
    .setName('bingo-set')
    .setDescription('Manage bingo event sets')
    .addSubcommand(sub =>
      sub.setName('create')
        .setDescription('Create a new event set')
        .addStringOption(opt => opt.setName('name').setDescription('Set name (e.g. "Minecraft")').setRequired(true).setMaxLength(SET_NAME_MAX_LENGTH))
    )
    .addSubcommand(sub =>
      sub.setName('add')
        .setDescription('Add an event to a set (leave "event" empty to paste many, one per line)')
        .addStringOption(opt => opt.setName('set').setDescription('Set name').setRequired(true).setAutocomplete(true))
        .addStringOption(opt => opt.setName('event').setDescription('Event text — leave empty to add several at once, one per line').setRequired(false).setMaxLength(EVENT_MAX_LENGTH))
    )
    .addSubcommand(sub =>
      sub.setName('remove')
        .setDescription('Remove an event from a set')
        .addStringOption(opt => opt.setName('set').setDescription('Set name').setRequired(true).setAutocomplete(true))
        .addStringOption(opt => opt.setName('event').setDescription('Event text to remove').setRequired(true).setAutocomplete(true))
    )
    .addSubcommand(sub =>
      sub.setName('list')
        .setDescription('List all sets or events in a specific set')
        .addStringOption(opt => opt.setName('set').setDescription('Set name (leave empty to list all sets)').setRequired(false).setAutocomplete(true))
    )
    .addSubcommand(sub =>
      sub.setName('delete')
        .setDescription('Delete an entire event set')
        .addStringOption(opt => opt.setName('name').setDescription('Set name to delete').setRequired(true).setAutocomplete(true))
    ),

  async autocomplete(interaction) {
    const focused = interaction.options.getFocused(true);
    const guildId = interaction.guildId;

    if (focused.name === 'set' || focused.name === 'name') {
      const sets = getEventSets(guildId);
      const filtered = sets
        .filter(s => s.name.toLowerCase().includes(focused.value.toLowerCase()))
        .slice(0, 25);
      await interaction.respond(filtered.map(s => ({ name: `${s.name} (${s.event_count} events)`, value: s.name })));
    } else if (focused.name === 'event') {
      const setName = interaction.options.getString('set');
      const set = getEventSet(guildId, setName);
      if (!set) {
        return interaction.respond([]);
      }
      const events = getEventsInSet(set.id);
      const filtered = events
        .filter(e => e.event_text.toLowerCase().includes(focused.value.toLowerCase()))
        .slice(0, 25);
      await interaction.respond(filtered.map(e => ({ name: e.event_text.slice(0, 100), value: e.event_text })));
    }
  },

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guildId;

    // Check permissions: must have Manage Guild or the bingo leader role
    const config = getGuildConfig(guildId);
    if (!config) {
      return interaction.reply({ content: '❌ Run `/bingo-setup` first!', flags: MessageFlags.Ephemeral });
    }

    if (!hasBingoPermission(interaction, config)) {
      return interaction.reply({ content: '❌ You need the Bingo Leader role or Manage Server permission.', flags: MessageFlags.Ephemeral });
    }

    switch (sub) {
      case 'create': {
        const name = interaction.options.getString('name').trim();
        if (!name || name.length > SET_NAME_MAX_LENGTH) {
          return interaction.reply({ content: `❌ Set name must be 1–${SET_NAME_MAX_LENGTH} characters.`, flags: MessageFlags.Ephemeral });
        }
        const existing = getEventSet(guildId, name);
        if (existing) {
          return interaction.reply({ content: `❌ Set **${name}** already exists.`, flags: MessageFlags.Ephemeral });
        }
        createEventSet(guildId, name);
        await interaction.reply({
          embeds: [{
            title: '✅ Event Set Created',
            description: `**${name}** is ready! Add events with:\n\`/bingo-set add set:${name} event:Your event text\``,
            color: 0x57F287,
          }],
        });
        break;
      }

      case 'add': {
        const setName = interaction.options.getString('set');
        const eventText = interaction.options.getString('event')?.trim();
        const set = getEventSet(guildId, setName);
        if (!set) {
          return interaction.reply({ content: `❌ Set **${setName}** not found.`, flags: MessageFlags.Ephemeral });
        }

        // No event given: open a multi-line form so several can be pasted at once
        if (!eventText) {
          const input = new TextInputBuilder()
            .setCustomId('events')
            .setLabel('Events — one per line')
            .setStyle(TextInputStyle.Paragraph)
            .setPlaceholder('Streamer dies to fall damage\nChat spams F\nSomeone gets raided')
            .setRequired(true)
            .setMaxLength(4000);
          const modal = new ModalBuilder()
            .setCustomId(`${BULK_ADD_PREFIX}${set.id}`)
            .setTitle(`Add events to ${set.name}`.slice(0, 45))
            .addComponents(new ActionRowBuilder().addComponents(input));
          return interaction.showModal(modal);
        }

        if (eventText.length > EVENT_MAX_LENGTH) {
          return interaction.reply({ content: `❌ Events can be at most ${EVENT_MAX_LENGTH} characters.`, flags: MessageFlags.Ephemeral });
        }

        let added;
        try {
          added = addBingoEvent(set.id, eventText);
        } catch (err) {
          if (err.message?.includes('UNIQUE constraint')) {
            return interaction.reply({ content: `❌ That event already exists in **${setName}**.`, flags: MessageFlags.Ephemeral });
          }
          throw err;
        }
        await interaction.deferReply();
        const note = await postToActiveGame(interaction.client, guildId, set.id, [added]);
        const count = getEventsInSet(set.id).length;
        await interaction.editReply({
          embeds: [{
            title: '✅ Event Added',
            description: `Added to **${setName}**: "${eventText}"${note}`,
            color: 0x57F287,
            footer: { text: `${setName} now has ${count} event(s)` },
          }],
          allowedMentions: { parse: [] },
        });
        break;
      }

      case 'remove': {
        const setName = interaction.options.getString('set');
        const eventText = interaction.options.getString('event');
        const set = getEventSet(guildId, setName);
        if (!set) {
          return interaction.reply({ content: `❌ Set **${setName}** not found.`, flags: MessageFlags.Ephemeral });
        }
        const result = removeBingoEvent(set.id, eventText);
        if (result.inActiveGame) {
          return interaction.reply({ content: `❌ **${setName}** is in the game that's running now. Run \`/bingo-end\` first, then remove the event.`, flags: MessageFlags.Ephemeral });
        }
        if (result.changes === 0) {
          return interaction.reply({ content: `❌ Event not found in **${setName}**.`, flags: MessageFlags.Ephemeral });
        }
        await interaction.reply({
          embeds: [{
            title: '🗑️ Event Removed',
            description: `Removed from **${setName}**: "${eventText}"`,
            color: 0xED4245,
          }],
        });
        break;
      }

      case 'list': {
        const setName = interaction.options.getString('set');
        if (setName) {
          // List events in a specific set
          const set = getEventSet(guildId, setName);
          if (!set) {
            return interaction.reply({ content: `❌ Set **${setName}** not found.`, flags: MessageFlags.Ephemeral });
          }
          const events = getEventsInSet(set.id);
          if (events.length === 0) {
            return interaction.reply({
              embeds: [{
                title: `📋 ${setName}`,
                description: '_No events yet. Add some with `/bingo-set add`!_',
                color: 0x5865F2,
              }],
            });
          }
          const eventList = events.map((e, i) => `${i + 1}. ${e.event_text}`).join('\n');
          await interaction.reply({
            embeds: [{
              title: `📋 ${setName} — ${events.length} event(s)`,
              description: eventList.slice(0, 4000),
              color: 0x5865F2,
            }],
          });
        } else {
          // List all sets
          const sets = getEventSets(guildId);
          if (sets.length === 0) {
            return interaction.reply({
              embeds: [{
                title: '📋 Event Sets',
                description: '_No event sets yet. Create one with `/bingo-set create`!_',
                color: 0x5865F2,
              }],
            });
          }
          const setList = sets.map(s => `• **${s.name}** — ${s.event_count} event(s)`).join('\n');
          await interaction.reply({
            embeds: [{
              title: `📋 Event Sets — ${sets.length} set(s)`,
              description: setList,
              color: 0x5865F2,
            }],
          });
        }
        break;
      }

      case 'delete': {
        const name = interaction.options.getString('name');
        const set = getEventSet(guildId, name);
        if (!set) {
          return interaction.reply({ content: `❌ Set **${name}** not found.`, flags: MessageFlags.Ephemeral });
        }
        const events = getEventsInSet(set.id);
        const result = deleteEventSet(set.id);
        if (result.inActiveGame) {
          return interaction.reply({ content: `❌ **${name}** is in the game that's running now. Run \`/bingo-end\` first, then delete the set.`, flags: MessageFlags.Ephemeral });
        }
        await interaction.reply({
          embeds: [{
            title: '🗑️ Event Set Deleted',
            description: `Deleted **${name}** and its ${events.length} event(s).`,
            color: 0xED4245,
          }],
        });
        break;
      }
    }
  },

  BULK_ADD_PREFIX,

  /** Handles the submit of the bulk-add form opened by `/bingo-set add` with no event. */
  async handleModalSubmit(interaction) {
    const guildId = interaction.guildId;
    const config = getGuildConfig(guildId);
    if (!config || !hasBingoPermission(interaction, config)) {
      return interaction.reply({ content: '❌ You need the Bingo Leader role or Manage Server permission.', flags: MessageFlags.Ephemeral });
    }

    const setId = Number(interaction.customId.slice(BULK_ADD_PREFIX.length));
    const set = getEventSetById(setId);
    if (!set || set.guild_id !== guildId) {
      return interaction.reply({ content: '❌ That event set no longer exists.', flags: MessageFlags.Ephemeral });
    }

    const lines = interaction.fields.getTextInputValue('events')
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean);
    const tooLong = lines.filter(l => l.length > EVENT_MAX_LENGTH);
    const candidates = lines.filter(l => l.length <= EVENT_MAX_LENGTH);

    if (candidates.length === 0) {
      return interaction.reply({
        content: tooLong.length
          ? `❌ Nothing added — every line was over ${EVENT_MAX_LENGTH} characters.`
          : '❌ Nothing added — the list was empty.',
        flags: MessageFlags.Ephemeral,
      });
    }

    const { added, skipped } = addBingoEvents(set.id, candidates);
    await interaction.deferReply();
    const note = await postToActiveGame(interaction.client, guildId, set.id, added);
    const count = getEventsInSet(set.id).length;

    const fields = [];
    if (added.length) fields.push({ name: `Added (${added.length})`, value: formatList(added.map(e => e.event_text)) });
    if (skipped.length) fields.push({ name: `Already in set — skipped (${skipped.length})`, value: formatList(skipped) });
    if (tooLong.length) fields.push({ name: `Over ${EVENT_MAX_LENGTH} chars — skipped (${tooLong.length})`, value: formatList(tooLong) });

    await interaction.editReply({
      allowedMentions: { parse: [] },
      embeds: [{
        title: added.length ? `✅ ${added.length} Event(s) Added` : 'ℹ️ No New Events',
        description: `Set: **${set.name}**${note}`,
        color: added.length ? 0x57F287 : 0xFEE75C,
        fields,
        footer: { text: `${set.name} now has ${count} event(s)` },
      }],
    });
  },
};
