const {
  Client,
  GatewayIntentBits,
  Events,
  REST,
  Routes,
  SlashCommandBuilder,
  PermissionFlagsBits,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  EmbedBuilder,
  ChannelType,
} = require('discord.js');
require('dotenv').config();

const {
  TOKEN,
  CLIENT_ID,
  GUILD_ID,
  ANSWER_CHANNEL_ID,
  SUPPORT_ROLE_ID,
} = process.env;

if (!TOKEN || !CLIENT_ID || !GUILD_ID || !ANSWER_CHANNEL_ID || !SUPPORT_ROLE_ID) {
  console.error('Missing required values in .env file.');
  process.exit(1);
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds],
});

const commands = [
  new SlashCommandBuilder()
    .setName('poll')
    .setDescription('Create a private-answer poll')
    .addStringOption(option =>
      option
        .setName('question')
        .setDescription('The question people will answer')
        .setRequired(true)
        .setMaxLength(200)
    )
    .addStringOption(option =>
      option
        .setName('title')
        .setDescription('Optional title for the poll')
        .setRequired(false)
        .setMaxLength(80)
    )
    .addBooleanOption(option =>
      option
        .setName('anonymous')
        .setDescription('Hide usernames in the staff answer channel')
        .setRequired(false)
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  new SlashCommandBuilder()
    .setName('pollclose')
    .setDescription('Disable the answer button on a poll message')
    .addStringOption(option =>
      option
        .setName('message_id')
        .setDescription('The message ID of the poll post')
        .setRequired(true)
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
].map(command => command.toJSON());

async function registerCommands() {
  const rest = new REST({ version: '10' }).setToken(TOKEN);
  await rest.put(
    Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID),
    { body: commands }
  );
  console.log('Slash commands registered.');
}

client.once(Events.ClientReady, async readyClient => {
  console.log(`Logged in as ${readyClient.user.tag}`);
});

client.on(Events.InteractionCreate, async interaction => {
  try {
    // Slash commands
    if (interaction.isChatInputCommand()) {
      if (interaction.commandName === 'poll') {
        const question = interaction.options.getString('question', true);
        const title = interaction.options.getString('title') || 'Private Poll';
        const anonymous = interaction.options.getBoolean('anonymous') ?? false;

        const pollId = `poll_${Date.now()}_${interaction.user.id}`;

        const embed = new EmbedBuilder()
  .setColor(0x00b0f4)
  .setTitle(`📊 ${title}`)
  .setDescription(
    `## ❓ ${question}\n\n` +   // 👈 THIS makes the question BIG
    `📝 Click the button below to submit your answer.\n` +
    `🔒 Only staff can see your response.`
  )
  .setFooter({ text: `Created by ${interaction.user.tag}` })
  .setTimestamp();

        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(`submit_${pollId}`)
            .setLabel('Submit Answer')
            .setStyle(ButtonStyle.Primary)
        );

        await interaction.reply({
          embeds: [embed],
          components: [row],
        });

        // Save minimal poll info in memory
        client.polls ??= new Map();
        client.polls.set(pollId, {
          question,
          title,
          anonymous,
          creatorId: interaction.user.id,
          createdAt: Date.now(),
        });
      }

      if (interaction.commandName === 'pollclose') {
        const messageId = interaction.options.getString('message_id', true);

        const channel = interaction.channel;
        if (!channel || channel.type !== ChannelType.GuildText) {
          return interaction.reply({
            content: 'This command must be used in a regular server text channel.',
            ephemeral: true,
          });
        }

        let message;
        try {
          message = await channel.messages.fetch(messageId);
        } catch {
          return interaction.reply({
            content: 'Could not find a message with that ID in this channel.',
            ephemeral: true,
          });
        }

        if (!message.components?.length) {
          return interaction.reply({
            content: 'That message does not have any buttons to disable.',
            ephemeral: true,
          });
        }

        const disabledRows = message.components.map(row => {
          const newRow = ActionRowBuilder.from(row);
          newRow.components = row.components.map(component =>
            ButtonBuilder.from(component).setDisabled(true)
          );
          return newRow;
        });

        await message.edit({ components: disabledRows });

        await interaction.reply({
          content: 'Poll closed. The submit button is now disabled.',
          ephemeral: true,
        });
      }
    }

    // Button pressed
    if (interaction.isButton()) {
      if (!interaction.customId.startsWith('submit_poll_')) return;

      const pollId = interaction.customId.replace('submit_', '');
      const pollData = client.polls?.get(pollId);

      if (!pollData) {
        return interaction.reply({
          content: 'This poll is no longer active or the bot was restarted.',
          ephemeral: true,
        });
      }

      const modal = new ModalBuilder()
        .setCustomId(`answer_${pollId}`)
        .setTitle('Submit Your Answer');

      const answerInput = new TextInputBuilder()
        .setCustomId('answer_text')
        .setLabel('Type your answer')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true)
        .setMaxLength(1000)
        .setPlaceholder('Enter your answer here...');

      const row = new ActionRowBuilder().addComponents(answerInput);
      modal.addComponents(row);

      await interaction.showModal(modal);
    }

    // Modal submitted
    if (interaction.isModalSubmit()) {
      if (!interaction.customId.startsWith('answer_poll_')) return;

      const pollId = interaction.customId.replace('answer_', '');
      const pollData = client.polls?.get(pollId);

      if (!pollData) {
        return interaction.reply({
          content: 'This poll is no longer active or the bot was restarted.',
          ephemeral: true,
        });
      }

      const answer = interaction.fields.getTextInputValue('answer_text');
      const answerChannel = await client.channels.fetch(ANSWER_CHANNEL_ID).catch(() => null);

      if (!answerChannel || answerChannel.type !== ChannelType.GuildText) {
        return interaction.reply({
          content: 'The configured answer channel could not be found.',
          ephemeral: true,
        });
      }

      const supportRoleMention = `<@&${SUPPORT_ROLE_ID}>`;

      const staffEmbed = new EmbedBuilder()
        .setTitle(`New Poll Response: ${pollData.title}`)
        .addFields(
          { name: 'Question', value: pollData.question },
          {
            name: 'Submitted By',
            value: pollData.anonymous ? 'Anonymous' : `${interaction.user.tag} (${interaction.user.id})`,
          },
          { name: 'Answer', value: answer.length > 1024 ? answer.slice(0, 1021) + '...' : answer }
        )
        .setTimestamp();

      await answerChannel.send({
        content: `${supportRoleMention}`,
        embeds: [staffEmbed],
        allowedMentions: { roles: [SUPPORT_ROLE_ID] },
      });

      await interaction.reply({
        content: 'Your answer was submitted privately.',
        ephemeral: true,
      });
    }
  } catch (error) {
    console.error('Interaction error:', error);

    if (interaction.deferred || interaction.replied) {
      await interaction.followUp({
        content: 'Something went wrong while processing that.',
        ephemeral: true,
      }).catch(() => {});
    } else {
      await interaction.reply({
        content: 'Something went wrong while processing that.',
        ephemeral: true,
      }).catch(() => {});
    }
  }
});

(async () => {
  await registerCommands();
  await client.login(TOKEN);
})();