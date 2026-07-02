import { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType } from 'discord.js';
import { pool } from '../utils/database.js';
import { CLASSES, COUNTRIES, PROFESSIONS } from '../utils/game.js';

export const data = new SlashCommandBuilder()
  .setName('start')
  .setDescription('Créer votre personnage et rejoindre l\'aventure !');

export async function execute(interaction) {
  const userId = interaction.user.id;
  const username = interaction.user.username;

  const { rows } = await pool.query('SELECT user_id, class FROM players WHERE user_id=$1', [userId]);
  if (rows.length && rows[0].class) return interaction.reply({ content: '⚔️ Vous avez déjà un personnage ! Utilisez `/profile` pour le voir.', ephemeral: true });
  const hasExistingRow = rows.length > 0; // ligne conservée par /adminreset, classe à NULL — on choisit une nouvelle classe sans recréer la ligne

  // Step 1 — Class selection
  const loreText =
    '*Il y a des siècles, les dieux ont abandonné ce monde.\n' +
    'Ce qu\'ils ont laissé derrière eux : des ruines, des monstres,\n' +
    'et des légendes oubliées.\n' +
    'Tu es l\'une d\'elles — tu l\'ignores encore.\n' +
    'Il est temps de leur rappeler ton nom.*';

  const classEmbed = new EmbedBuilder()
    .setTitle('⚔️ Choisissez votre classe !')
    .setColor(0xc9a84c)
    .setDescription(`${loreText}\n\nVotre personnage est unique et permanent. Choisissez avec soin.`)
    .addFields(
      { name: `${CLASSES.warrior.emoji} Guerrier`, value: `${CLASSES.warrior.description}\n❤️ **${CLASSES.warrior.base.hp}** HP | ⚔️ **${CLASSES.warrior.base.atk}** ATK | 🛡️ **${CLASSES.warrior.base.def}** DEF`, inline: false },
      { name: `${CLASSES.mage.emoji} Mage`,        value: `${CLASSES.mage.description}\n❤️ **${CLASSES.mage.base.hp}** HP | ⚔️ **${CLASSES.mage.base.atk}** ATK | 🛡️ **${CLASSES.mage.base.def}** DEF`,    inline: false },
      { name: `${CLASSES.archer.emoji} Archer`,    value: `${CLASSES.archer.description}\n❤️ **${CLASSES.archer.base.hp}** HP | ⚔️ **${CLASSES.archer.base.atk}** ATK | 🛡️ **${CLASSES.archer.base.def}** DEF`, inline: false },
    );

  const classRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('cls_warrior').setLabel('⚔️ Guerrier').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('cls_mage').setLabel('🔮 Mage').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('cls_archer').setLabel('🏹 Archer').setStyle(ButtonStyle.Success),
  );

  const reply = await interaction.reply({ embeds: [classEmbed], components: [classRow], ephemeral: true });

  const collector = reply.createMessageComponentCollector({ componentType: ComponentType.Button, time: 120000, filter: b => b.user.id === userId });

  let selectedClass = null;

  collector.on('collect', async (btn) => {
    await btn.deferUpdate();

    if (btn.customId.startsWith('cls_') && !selectedClass) {
      selectedClass = btn.customId.replace('cls_', '');

      // Step 2 — Country selection
      const countryButtons = COUNTRIES.map(c =>
        new ButtonBuilder().setCustomId(`country_${c.code}`).setLabel(c.label).setStyle(ButtonStyle.Secondary)
      );
      const countryRows = [];
      for (let i = 0; i < countryButtons.length; i += 4) countryRows.push(new ActionRowBuilder().addComponents(countryButtons.slice(i, i+4)));

      const cls = CLASSES[selectedClass];
      const countryEmbed = new EmbedBuilder()
        .setTitle(`${cls.emoji} ${cls.name} sélectionné !`)
        .setColor(cls.color)
        .setDescription('Dernière étape — Choisissez votre pays.\nCela détermine votre classement régional.');

      await interaction.editReply({ embeds: [countryEmbed], components: countryRows });

    } else if (btn.customId.startsWith('country_') && selectedClass) {
      const countryCode = btn.customId.replace('country_', '');
      const country = COUNTRIES.find(c => c.code === countryCode);
      const cls = CLASSES[selectedClass];

      const profName = PROFESSIONS[selectedClass]?.name || null;
      if (hasExistingRow) {
        await pool.query(`
          UPDATE players SET
            username=$2, class=$3, country=$4, hp=$5, max_hp=$5, atk=$6, def=$7,
            xp_next=100, profession=$8, craft_level=1, craft_xp=0
          WHERE user_id=$1
        `, [userId, username, selectedClass, countryCode, cls.base.hp, cls.base.atk, cls.base.def, profName]);
      } else {
        await pool.query(`
          INSERT INTO players (user_id, username, class, country, hp, max_hp, atk, def, xp_next, profession, craft_level, craft_xp)
          VALUES ($1, $2, $3, $4, $5, $5, $6, $7, 100, $8, 1, 0)
        `, [userId, username, selectedClass, countryCode, cls.base.hp, cls.base.atk, cls.base.def, profName]);
      }

      const successEmbed = new EmbedBuilder()
        .setTitle(`${cls.emoji} Bienvenue, ${username} le ${cls.name} !`)
        .setColor(cls.color)
        .setDescription(`Votre aventure commence.\n\n🌍 Région : **${country.label}**\n\nUtilisez \`/attack\` pour combattre et \`/profile\` pour voir votre fiche !`)
        .addFields(
          { name: '❤️ HP',   value: `${cls.base.hp}`,  inline: true },
          { name: '⚔️ ATK',  value: `${cls.base.atk}`, inline: true },
          { name: '🛡️ DEF',  value: `${cls.base.def}`, inline: true },
        );

      await interaction.editReply({ embeds: [successEmbed], components: [] });
      // Message de bienvenue public dans le channel
      interaction.channel?.send(
        `⚔️ **Bienvenue dans Love of War, ${username} !**\n` +
        `Tu joues en tant que **${cls.name}**. Voici comment commencer :\n\n` +
        `\`/attack\` — Pars au combat\n` +
        `\`/ville\` — Visite la ville et ses habitants\n` +
        `\`/profile\` — Consulte ton profil\n` +
        `\`/inventory\` — Gère ton équipement\n\n` +
        `Les tips apparaîtront au fil de tes aventures. Bonne chance !`
      ).catch(() => {});
      collector.stop();
    }
  });

  collector.on('end', (_, reason) => {
    if (reason === 'time') interaction.editReply({ content: '⏰ Temps écoulé. Relancez `/start`.', embeds: [], components: [] }).catch(() => {});
  });
}
