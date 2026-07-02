import { SlashCommandBuilder, EmbedBuilder } from 'discord.js';
import { pool } from '../utils/database.js';

export const data = new SlashCommandBuilder()
  .setName('monsters')
  .setDescription('Voir les monstres que vous pouvez affronter.');

export async function execute(interaction) {
  const userId = interaction.user.id;
  const { rows: playerRows } = await pool.query('SELECT level, class FROM players WHERE user_id = $1', [userId]);
  if (!playerRows.length || !playerRows[0].class) {
    return interaction.reply({
      content: '⚔️ Tu n\'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !',
      ephemeral: true
    });
  }

  const level = playerRows[0].level;

  const { rows: monsters } = await pool.query(`
    SELECT * FROM monsters ORDER BY min_level, hp
  `);

  const available = monsters.filter(m => m.min_level <= level);
  const locked    = monsters.filter(m => m.min_level > level);

  const fmtList = (list) => list.map(m =>
    `${m.emoji} **${m.name}** — ❤️${m.hp} ⚔️${m.atk} 🛡️${m.def} | ✨${m.xp_reward} XP | 💰${m.gold_min}-${m.gold_max}`
  ).join('\n');

  const embed = new EmbedBuilder()
    .setTitle('👾 Bestiaire')
    .setColor(0xe74c3c)
    .setDescription(`Votre niveau : **${level}**\nUtilisez \`/attack\` pour affronter un monstre aléatoire parmi ceux disponibles.`);

  if (available.length) embed.addFields({ name: '✅ Disponibles', value: fmtList(available) });
  if (locked.length)    embed.addFields({ name: '🔒 Verrouillés', value: fmtList(locked) });

  await interaction.reply({ embeds: [embed] });
}
