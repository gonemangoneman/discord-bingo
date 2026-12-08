const {
  SlashCommandBuilder,
  InteractionContextType,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  ActionRowBuilder,
  MessageFlags,
  PermissionFlagsBits,
} = require('discord.js');
const {
  getGuildConfig,
  getEventSets,
  getEventsForSets,
  getActiveSession,
  createGameSession,
} = require('../../server/db/database');
const { ensureRoles } = require('../../server/services/discordRoles');
const { clearChannel, postEvents } = require('../utils/eventChannel');

// Discord allows at most 25 options in a select menu
const MAX_SET_OPTIONS = 25;

function isLeader(interaction, config) {
  return interaction.member.roles.cache.has(config.bingo_leader_role_id)
    || interaction.member.permissions.has(PermissionFlagsBits.ManageGuild);
}

module.exports = {
  data: new SlashCommandBuilder()
    .setContexts(InteractionContextType.Guild)
    .setName('bingo-start')
    .setDescription('Start a new bingo game session'),

  async execute(interaction) {
    const config = getGuildConfig(interaction.guildId);
    if (!config) {
      return interaction.reply({ content: '❌ Run `/bingo-setup` first!', flags: MessageFlags.Ephemeral });
    }

    if (!isLeader(interaction, config)) {
      return interaction.reply({ content: '❌ You need the Bingo Leader role.', flags: MessageFlags.Ephemeral });
    }

    // Check for existing active session
    const activeSession = getActiveSession(interaction.guildId);
    if (activeSession) {
      return interaction.reply({ content: '❌ A game is already active! Use `/bingo-end` first.', flags: MessageFlags.Ephemeral });
    }

    // Only sets with events are worth picking; the menu holds at most 25
    const allSets = getEventSets(interaction.guildId).filter(s => s.event_count > 0);
    if (allSets.length === 0) {
      return interaction.reply({ content: '❌ No event sets with events found. Create some with `/bingo-set create` and `/bingo-set add` first!', flags: MessageFlags.Ephemeral });
    }
    const sets = [...allSets].sort((a, b) => b.event_count - a.event_count).slice(0, MAX_SET_OPTIONS)
      .sort((a, b) => a.name.localeCompare(b.name));
    const truncatedNote = allSets.length > MAX_SET_OPTIONS
      ? `\n\n⚠️ Discord menus hold 25 options, so only the ${MAX_SET_OPTIONS} largest of your ${allSets.length} sets are shown.`
      : '';

    // Build select menu for set selection
    const selectMenu = new StringSelectMenuBuilder()
      .setCustomId(`bingo-start-sets:${interaction.user.id}`)
      .setPlaceholder('Select event sets to include...')
      .setMinValues(1)
      .setMaxValues(sets.length)
      .addOptions(
        sets.map(s =>
          new StringSelectMenuOptionBuilder()
            .setLabel(s.name.slice(0, 100))
            .setDescription(`${s.event_count} event(s)`)
            .setValue(s.id.toString())
        )
      );

    const row = new ActionRowBuilder().addComponents(selectMenu);

    await interaction.reply({
      embeds: [{
        title: '🎯 Start Bingo Game',
        description: 'Select which event sets to include in this session.\n\nYou can pick multiple sets — they\'ll be merged into one pool.' + truncatedNote,
        color: 0x5865F2,
      }],
      components: [row],
      flags: MessageFlags.Ephemeral,
    });
  },

  // Handle the select menu response
  async handleSelectMenu(interaction) {
    const config = getGuildConfig(interaction.guildId);
    if (!config || !isLeader(interaction, config)) {
      return interaction.update({ content: '❌ You need the Bingo Leader role.', embeds: [], components: [] });
    }
    if (getActiveSession(interaction.guildId)) {
      return interaction.update({ content: '❌ A game is already active! Use `/bingo-end` first.', embeds: [], components: [] });
    }
    const selectedSetIds = interaction.values.map(Number);

    // Get events from selected sets
    const events = getEventsForSets(selectedSetIds);
    if (events.length < 24) {
      return interaction.update({
        embeds: [{
          title: '⚠️ Not Enough Events',
          description: `The selected sets have **${events.length}** events, but you need at least **24** for a 5×5 board.\n\nAdd more events or select additional sets.`,
          color: 0xFEE75C,
        }],
        components: [],
      });
    }

    await interaction.update({
      embeds: [{
        title: '⏳ Starting Game...',
        description: 'Setting up the event channel and creating the session...',
        color: 0x5865F2,
      }],
      components: [],
    });

    // Create the game session (null if another leader started one meanwhile)
    const sessionId = createGameSession(interaction.guildId, interaction.channelId, selectedSetIds);
    if (!sessionId) {
      return interaction.editReply({
        embeds: [{ title: '❌ A game is already active', description: 'Someone else just started one. Use `/bingo-end` first.', color: 0xED4245 }],
        components: [],
      });
    }

    // Make sure the Bingo Player / Bingo Winner roles exist before anyone plays
    let roleWarning = '';
    try {
      await ensureRoles(interaction.guildId);
    } catch (err) {
      console.warn('[Roles] Could not set up roles:', err.message);
      roleWarning = '\n\n⚠️ Could not create the **Bingo Player** / **Bingo Winner** roles. Give the bot the **Manage Roles** permission.';
    }

    // Clear the event channel and post events
    let eventPostError = null;
    try {
      const eventChannel = await interaction.client.channels.fetch(config.event_channel_id);
      if (eventChannel) {
        // Clear out everything from earlier games
        try {
          await clearChannel(eventChannel);
        } catch (err) {
          console.warn('[Bot] Could not clear event channel:', err.message);
        }

        // Group events by set
        const setMap = {};
        for (const event of events) {
          if (!setMap[event.set_id]) setMap[event.set_id] = [];
          setMap[event.set_id].push(event);
        }

        // Post events grouped by set
        const sets = getEventSets(interaction.guildId);
        const setLookup = {};
        for (const s of sets) setLookup[s.id] = s;

        for (const setId of selectedSetIds) {
          const set = setLookup[setId];
          const setEvents = setMap[setId] || [];
          if (setEvents.length === 0) continue;

          // Post set header
          await eventChannel.send({
            embeds: [{
              description: `━━━ **${set.name}** ━━━`,
              color: 0x5865F2,
            }],
          });

          // Post each event as its own message (for reaction triggering)
          await postEvents(eventChannel, sessionId, setEvents);
        }
      }
    } catch (err) {
      console.error('[Bot] Error posting to event channel:', err.message);
      eventPostError = `⚠️ Could not post events to <#${config.event_channel_id}>. Make sure the bot has **Send Messages** and **View Channel** permissions there.`;
    }

    // Post game announcement in the notification channel
    try {
      const notifChannel = await interaction.client.channels.fetch(config.notification_channel_id);
      if (notifChannel) {
        const setNames = selectedSetIds.map(id => {
          const sets2 = getEventSets(interaction.guildId);
          return sets2.find(s => s.id === id)?.name || 'Unknown';
        }).join(', ');

        await notifChannel.send({
          embeds: [{
            title: '🎯 BINGO GAME STARTED!',
            description: `A new bingo game has begun!\n\n**Event Sets:** ${setNames}\n**Events in Pool:** ${events.length}\n\nUse \`/bingo\` to launch the activity and get your board!`,
            color: 0x57F287,
            footer: { text: `Session #${sessionId} • Started by ${interaction.user.displayName}` },
            timestamp: new Date().toISOString(),
          }],
        });
      }
    } catch (err) {
      console.warn('[Bot] Could not post to notification channel:', err.message);
    }

    // Update the original ephemeral message
    const description = eventPostError
      ? `Session **#${sessionId}** created but:\n\n${eventPostError}`
      : `Session **#${sessionId}** is live with **${events.length}** events.\n\nReact to events in <#${config.event_channel_id}> to trigger them! Remove your reaction to undo a call.`;

    await interaction.editReply({
      embeds: [{
        title: eventPostError ? '⚠️ Game Started (with issues)' : '✅ Game Started!',
        description: description + roleWarning,
        color: eventPostError ? 0xFEE75C : 0x57F287,
      }],
      components: [],
    });
  },
};
