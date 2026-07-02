import { SlashCommandBuilder, EmbedBuilder } from 'discord.js';

const PATCH_NOTES = [
  {
    version: 'Lancement officiel',
    date: '03/07/2026',
    changes: [
      '🗡️ 10 spécialisations dont une classe secrète (Forgeur de Combat)',
      '👥 Combats et donjons en groupe (max 4 joueurs)',
      '⚔️ Combats multi-mobs avec ciblage',
      '🧙 Système de maîtrise des sorts (★1 à ★5)',
      '🏘️ PNJ interactifs — Gareth, Mira, Seraphina, Eldric, Zoltan',
      '⚗️ Métiers de craft liés à ta spécialisation',
      '📋 Quêtes journalières et hebdomadaires',
      '🏆 Succès et titres inter-serveur',
      '💊 Potions de soin achetables',
      '⚖️ Rééquilibrage complet des monstres',
    ],
  },
];

export const data = new SlashCommandBuilder()
  .setName('patch')
  .setDescription('Voir les dernières mises à jour du jeu.');

export async function execute(interaction) {
  const embed = new EmbedBuilder()
    .setTitle('📜 Notes de mise à jour — Love of War')
    .setColor(0xc9a84c);

  for (const entry of PATCH_NOTES) {
    embed.addFields({
      name: `${entry.version} — ${entry.date}`,
      value: entry.changes.map((c) => `${c}`).join('\n'),
      inline: false,
    });
  }

  await interaction.reply({ embeds: [embed], ephemeral: true });
}
