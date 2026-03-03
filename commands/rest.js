import { SlashCommandBuilder, EmbedBuilder } from 'discord.js';
import { pool } from '../utils/database.js';
import { attacksRemaining, nextResetMs, formatMs } from '../utils/game.js';

export const data = new SlashCommandBuilder()
  .setName('rest')
  .setDescription('Se reposer — consomme 1 attaque pour récupérer tous vos HP et effets de statut.');

export async function execute(interaction) {
  await interaction.deferReply();
  const userId = interaction.user.id;

  const { rows } = await pool.query('SELECT * FROM players WHERE user_id=$1', [userId]);
  if (!rows.length) return interaction.editReply('❌ Pas de personnage. Utilisez `/start` !');

  const player = rows[0];

  // Cooldown reset check
  const hoursPassed = (Date.now() - new Date(player.last_attack_reset)) / 3600000;
  if (hoursPassed >= 1) await pool.query('UPDATE players SET attacks_used=0, last_attack_reset=NOW() WHERE user_id=$1', [userId]);

  const fresh = (await pool.query('SELECT * FROM players WHERE user_id=$1', [userId])).rows[0];
  const remaining = 5 - fresh.attacks_used;

  if (remaining <= 0) {
    return interaction.editReply(`⏳ Plus d'attaques disponibles pour vous reposer !\nRecharge dans **${formatMs(Math.max(0, nextResetMs(fresh)))}**.`);
  }

  if (fresh.hp >= fresh.max_hp) {
    return interaction.editReply('❤️ Vos HP sont déjà au maximum — pas besoin de vous reposer.');
  }

  const healed = fresh.max_hp - fresh.hp;
  await pool.query('UPDATE players SET hp=max_hp, attacks_used=attacks_used+1 WHERE user_id=$1', [userId]);

  const embed = new EmbedBuilder()
    .setTitle('⛺ Repos')
    .setColor(0x2ecc71)
    .setDescription(`Vous vous reposez et récupérez toutes vos forces.`)
    .addFields(
      { name: '❤️ HP restaurés', value: `+**${healed}** HP → **${fresh.max_hp}/${fresh.max_hp}**`, inline: true },
      { name: '✨ Effets supprimés', value: 'Tous les effets de statut sont levés.', inline: true },
      { name: '⚡ Attaques restantes', value: `${remaining - 1}/5`, inline: true },
    );

  return interaction.editReply({ embeds: [embed] });
}
