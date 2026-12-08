const {
  SlashCommandBuilder,
  InteractionContextType, MessageFlags, PermissionFlagsBits } = require('discord.js');
const {
  getGuildConfig,
  getActiveSession,
  endGameSession,
  getSessionScores,
  getSessionBingos,
  updateLeaderboard,
  incrementGamesPlayed,
  getSessionPlayers,
  getLeaderboard,
} = require('../../server/db/database');

const { notifyServer } = require('../utils/bridge');
const { clearChannel } = require('../utils/eventChannel');

module.exports = {
  data: new SlashCommandBuilder()
    .setContexts(InteractionContextType.Guild)
    .setName('bingo-end')
    .setDescription('End the current bingo game session'),

  async execute(interaction) {
    const config = getGuildConfig(interaction.guildId);
    if (!config) {
      return interaction.reply({ content: '❌ Run `/bingo-setup` first!', flags: MessageFlags.Ephemeral });
    }

    const hasRole = interaction.member.roles.cache.has(config.bingo_leader_role_id)
      || interaction.member.permissions.has(PermissionFlagsBits.ManageGuild);
    if (!hasRole) {
      return interaction.reply({ content: '❌ You need the Bingo Leader role.', flags: MessageFlags.Ephemeral });
    }

    const session = getActiveSession(interaction.guildId);
    // End it before any await, and only if it's still active, so two leaders
    // ending at once can't both add the scores to the leaderboard
    if (!session || endGameSession(session.id).changes === 0) {
      return interaction.reply({ content: '❌ No active game session.', flags: MessageFlags.Ephemeral });
    }

    await interaction.deferReply();

    // Calculate final scores and update leaderboard
    const scores = getSessionScores(session.id);
    const players = getSessionPlayers(session.id);

    // Update leaderboard for each player
    for (const player of players) {
      incrementGamesPlayed(interaction.guildId, player.user_id);
    }
    for (const score of scores) {
      updateLeaderboard(interaction.guildId, score.user_id, score.total_points, score.bingo_count);
    }

    // Clean up event channel messages
    try {
      const eventChannel = await interaction.client.channels.fetch(config.event_channel_id);
      if (eventChannel) {
        await clearChannel(eventChannel);
      }
    } catch (err) {
      console.warn('[Bot] Could not clean event channel:', err.message);
    }

    // Notify activity clients via server bridge
    await notifyServer(`/api/game/${session.id}/game-ended`, { scores });

    // Build results embed
    const bingos = getSessionBingos(session.id);
    let scoreBoard = '';
    if (scores.length > 0) {
      const medals = ['🥇', '🥈', '🥉'];
      scoreBoard = scores.map((s, i) => {
        const medal = medals[i] || `${i + 1}.`;
        return `${medal} <@${s.user_id}> — **${Math.round(s.total_points)} pts** (${s.bingo_count} bingo${s.bingo_count !== 1 ? 's' : ''})`;
      });
      // Embed fields hold at most 1024 characters
      const lines = scoreBoard;
      scoreBoard = '';
      for (let i = 0; i < lines.length; i++) {
        const more = `\n…and ${lines.length - i} more`;
        if (scoreBoard.length + lines[i].length + 1 + more.length > 1024) {
          scoreBoard += more;
          break;
        }
        scoreBoard += (scoreBoard ? '\n' : '') + lines[i];
      }
    } else {
      scoreBoard = '_No bingos were achieved this session._';
    }

    // All-time leaderboard top 5
    const allTime = getLeaderboard(interaction.guildId, 5);
    let allTimeBoard = '';
    if (allTime.length > 0) {
      allTimeBoard = allTime.map((l, i) => {
        return `${i + 1}. <@${l.user_id}> — **${Math.round(l.total_points)} pts** (${l.total_bingos} bingos, ${l.games_played} games)`;
      }).join('\n');
    }

    const embeds = [{
      title: '🏆 Game Over!',
      color: 0xFEE75C,
      fields: [
        { name: '📊 Session Scores', value: scoreBoard },
        { name: '📈 Stats', value: `Players: **${players.length}** | Total Bingos: **${bingos.length}**`, inline: true },
      ],
      footer: { text: `Session #${session.id}` },
      timestamp: new Date().toISOString(),
    }];

    if (allTimeBoard) {
      embeds[0].fields.push({ name: '🏅 All-Time Top 5', value: allTimeBoard });
    }

    // Post to notification channel
    try {
      const notifChannel = await interaction.client.channels.fetch(config.notification_channel_id);
      if (notifChannel && notifChannel.id !== interaction.channelId) {
        await notifChannel.send({ embeds });
      }
    } catch (err) {
      console.warn('[Bot] Could not post to notification channel:', err.message);
    }

    await interaction.editReply({ embeds });
  },
};
