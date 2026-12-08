const { MessageFlags } = require('discord.js');

module.exports = {
  name: 'interactionCreate',
  once: false,
  async execute(interaction) {
    // Everything here needs a server (config, roles, members)
    if (!interaction.inGuild()) {
      if (interaction.isRepliable()) {
        await interaction.reply({ content: '❌ Stream Bingo only works in a server.', flags: MessageFlags.Ephemeral });
      }
      return;
    }

    // Handle slash commands
    if (interaction.isChatInputCommand()) {
      const command = interaction.client.commands.get(interaction.commandName);
      if (!command) {
        console.error(`[Bot] No command matching ${interaction.commandName} was found.`);
        return;
      }

      try {
        await command.execute(interaction);
      } catch (error) {
        console.error(`[Bot] Error executing /${interaction.commandName}:`, error);
        const reply = { content: '❌ There was an error executing this command.', flags: MessageFlags.Ephemeral };
        if (interaction.replied || interaction.deferred) {
          await interaction.followUp(reply);
        } else {
          await interaction.reply(reply);
        }
      }
      return;
    }

    // Handle string select menus (for bingo-start set selection)
    if (interaction.isStringSelectMenu()) {
      // Look for a handler on the originating command
      const customId = interaction.customId;
      if (customId.startsWith('bingo-start-sets:')) {
        const command = interaction.client.commands.get('bingo-start');
        if (command && command.handleSelectMenu) {
          try {
            await command.handleSelectMenu(interaction);
          } catch (error) {
            console.error('[Bot] Error handling select menu:', error);
            const errMsg = { content: '❌ An error occurred.', flags: MessageFlags.Ephemeral };
            try {
              if (interaction.replied || interaction.deferred) {
                await interaction.followUp(errMsg);
              } else {
                await interaction.reply(errMsg);
              }
            } catch (e) { /* ignore follow-up errors */ }
          }
        }
      }
      return;
    }

    // Handle button interactions
    if (interaction.isButton()) {
      const customId = interaction.customId;
      if (customId.startsWith('bingo-join:')) {
        const command = interaction.client.commands.get('bingo');
        if (command && command.handleButton) {
          try {
            await command.handleButton(interaction);
          } catch (error) {
            console.error('[Bot] Error handling button:', error);
            const errMsg = { content: '❌ An error occurred.', flags: MessageFlags.Ephemeral };
            try {
              if (interaction.replied || interaction.deferred) {
                await interaction.followUp(errMsg);
              } else {
                await interaction.reply(errMsg);
              }
            } catch (e) { /* ignore follow-up errors */ }
          }
        }
      }
      return;
    }

    // Handle modal submits (bulk add from /bingo-set add)
    if (interaction.isModalSubmit()) {
      const command = interaction.client.commands.get('bingo-set');
      if (command?.handleModalSubmit && interaction.customId.startsWith(command.BULK_ADD_PREFIX)) {
        try {
          await command.handleModalSubmit(interaction);
        } catch (error) {
          console.error('[Bot] Error handling modal submit:', error);
          const errMsg = { content: '❌ An error occurred.', flags: MessageFlags.Ephemeral };
          try {
            if (interaction.replied || interaction.deferred) {
              await interaction.followUp(errMsg);
            } else {
              await interaction.reply(errMsg);
            }
          } catch (e) { /* ignore follow-up errors */ }
        }
      }
      return;
    }

    // Handle autocomplete
    if (interaction.isAutocomplete()) {
      const command = interaction.client.commands.get(interaction.commandName);
      if (command && command.autocomplete) {
        try {
          await command.autocomplete(interaction);
        } catch (error) {
          console.error(`[Bot] Autocomplete error for /${interaction.commandName}:`, error);
        }
      }
      return;
    }
  },
};
