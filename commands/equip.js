import { SlashCommandBuilder, EmbedBuilder } from 'discord.js';
import { pool } from '../utils/database.js';
import { RARITY } from '../utils/game.js';

export const data = new SlashCommandBuilder()
  .setName('equip')
  .setDescription('Équiper un objet de votre inventaire.')
  .addIntegerOption(opt => opt.setName('id').setDescription('ID de l\'objet (visible dans /inventory)').setRequired(true));

export async function execute(interaction) {
  const userId = interaction.user.id;
  const invId = interaction.options.getInteger('id');

  const { rows: playerRows } = await pool.query('SELECT * FROM players WHERE user_id = $1', [userId]);
  if (!playerRows.length || !playerRows[0].class) {
    return interaction.reply({
      content: '⚔️ Tu n\'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !',
      ephemeral: true
    });
  }

  const { rows: itemRows } = await pool.query(`
    SELECT inv.id as inv_id, i.*
    FROM inventory inv
    JOIN items i ON inv.item_id = i.id
    WHERE inv.id = $1 AND inv.user_id = $2
  `, [invId, userId]);

  if (!itemRows.length) {
    return interaction.reply({ content: '❌ Objet introuvable dans votre inventaire.', ephemeral: true });
  }

  const item = itemRows[0];
  const p = playerRows[0];

  // Equip in right slot
  if (item.type === 'weapon') {
    await pool.query('UPDATE players SET equipped_weapon = $1 WHERE user_id = $2', [invId, userId]);
  } else if (item.type === 'armor') {
    await pool.query('UPDATE players SET equipped_armor = $1 WHERE user_id = $2', [invId, userId]);
  } else {
    return interaction.reply({ content: '⚠️ Les accessoires ne peuvent pas encore être équipés (v2 bientôt !)', ephemeral: true });
  }

  const r = RARITY[item.rarity];
  const embed = new EmbedBuilder()
    .setTitle('✅ Objet équipé !')
    .setColor(r.color)
    .setDescription(`Vous équipez **${r.emoji} ${item.name}** (${r.label})`)
    .addFields(
      { name: '⚔️ ATK bonus', value: `+${item.atk_bonus}`, inline: true },
      { name: '🛡️ DEF bonus', value: `+${item.def_bonus}`, inline: true },
      { name: '❤️ HP bonus',  value: `+${item.hp_bonus}`,  inline: true },
    );

  await interaction.reply({ embeds: [embed], ephemeral: true });
}
