import { SlashCommandBuilder, EmbedBuilder } from 'discord.js';

export const data = new SlashCommandBuilder()
  .setName('help')
  .setDescription('Guide des commandes du jeu.');

export async function execute(interaction) {
  const embed = new EmbedBuilder()
    .setTitle('⚔️ Guide du Discord RPG')
    .setColor(0xc9a84c)
    .setDescription('Bienvenue dans l\'aventure ! Voici toutes les commandes disponibles.')
    .addFields(
      { name: '🚀 Démarrer', value: '`/start` — Créer votre personnage et choisir une classe', inline: false },
      { name: '👤 Personnage', value: '`/profile` — Voir votre fiche\n`/profile @joueur` — Voir la fiche d\'un autre joueur', inline: false },
      { name: '⚔️ Combat', value: '`/attack` — Attaquer un monstre (5 fois/heure)\n`/monsters` — Voir la liste des monstres', inline: false },
      { name: '🎒 Inventaire', value: '`/inventory` — Voir vos objets\n`/equip <ID>` — Équiper un objet', inline: false },
      { name: '🔄 Échanges', value: '`/trade @joueur <votre_ID> <leur_ID>` — Proposer un échange d\'objet', inline: false },
      { name: '🎁 Récompenses', value: '`/daily` — Récompense quotidienne (or, XP, parfois un item)', inline: false },
      { name: '🏆 Classement', value: '`/top` — Top 10 des joueurs du serveur', inline: false },
    )
    .addFields({
      name: '📌 Classes disponibles',
      value: '⚔️ **Guerrier** — Tank puissant\n🔮 **Mage** — DPS explosif\n🏹 **Archer** — Équilibré avec bonus critique',
    })
    .setFooter({ text: 'Bonne aventure !' });

  await interaction.reply({ embeds: [embed], ephemeral: true });
}
