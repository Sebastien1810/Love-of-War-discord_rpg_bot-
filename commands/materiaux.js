import { SlashCommandBuilder, EmbedBuilder } from 'discord.js';
import { pool, getPlayer } from '../utils/database.js';
import { PROFESSIONS } from '../utils/game.js';

const RARITY_EMOJI = {
  common:    '⚪',
  rare:      '🔵',
  epic:      '🟣',
  legendary: '🟡',
};

export const data = new SlashCommandBuilder()
  .setName('materiaux')
  .setDescription('Voir vos matériaux de craft');

export async function execute(interaction) {
  await interaction.deferReply();
  const userId = interaction.user.id;

  const player = await getPlayer(userId);
  if (!player || !player.class) return interaction.editReply('⚔️ Tu n\'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !');
  const prof = PROFESSIONS[player.specialization || player.class];

  const { rows } = await pool.query(
    `SELECT m.name, m.rarity, m.description, pm.quantity
     FROM player_materials pm
     JOIN materials m ON m.id = pm.material_id
     WHERE pm.user_id = $1 AND pm.quantity > 0
     ORDER BY
       CASE m.rarity
         WHEN 'legendary' THEN 1
         WHEN 'epic'      THEN 2
         WHEN 'rare'      THEN 3
         ELSE 4
       END,
       m.name`,
    [userId]
  );

  if (!rows.length) {
    return interaction.editReply({
      embeds: [
        new EmbedBuilder()
          .setTitle(`${prof?.emoji || '🧪'} Matériaux — ${player.username}`)
          .setColor(prof?.color || 0x95a5a6)
          .setDescription('Vous n\'avez aucun matériau.\n\nBattez des monstres pour en obtenir !')
          .setFooter({ text: '40% de chance de drop par monstre vaincu.' }),
      ],
    });
  }

  const lines = rows.map(r =>
    `${RARITY_EMOJI[r.rarity] || '⚪'} **${r.name}** ×${r.quantity}`
  );

  const embed = new EmbedBuilder()
    .setTitle(`${prof?.emoji || '🧪'} Matériaux — ${player.username}`)
    .setColor(prof?.color || 0x95a5a6)
    .setDescription(lines.join('\n'))
    .setFooter({ text: 'Utilisez /craft recettes pour voir ce que vous pouvez fabriquer.' });

  await interaction.editReply({ embeds: [embed] });
}
