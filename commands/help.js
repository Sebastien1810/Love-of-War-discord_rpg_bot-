import {
  SlashCommandBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  MessageFlags,
  ComponentType,
} from 'discord.js';

const ACCENT = 0x1a1a2e;

const FOOTER =
  '💡 Nouveau joueur ? Commence par **/start** puis **/attack** pour ton premier combat !\n' +
  '🔍 Pour en savoir plus sur les spécialisations, rends-toi à **/bibliotheque**.';

const CATEGORIES = [
  {
    id: 'combat',
    emoji: '🗡️',
    label: 'Combat',
    content:
      '`/attack` — Partir au combat. Choisis ta zone et ton mode (auto ou interactif).\n' +
      '`/profile` — Voir ton profil, tes stats et ton équipement actuel.\n' +
      '`/myprofile` — Version rapide de ton profil.\n' +
      '`/inventaire` — Gérer ton inventaire, équiper des items, voir tes matériaux.',
  },
  {
    id: 'progression',
    emoji: '⚡',
    label: 'Progression',
    content:
      '`/start` — Créer ton personnage (Guerrier, Mage, Archer…).\n' +
      '`/specialize` — Choisir ta spécialisation au niveau 10 (définitif).\n' +
      '`/daily` — Récupérer ta récompense quotidienne.\n' +
      '`/quetes` — Voir tes quêtes journalières et hebdomadaires.\n' +
      '`/succes` — Voir tes succès, tes titres débloqués et le classement inter-serveur.',
  },
  {
    id: 'ville',
    emoji: '🏘️',
    label: 'Ville & PNJ',
    content:
      '`/ville` — Hub de navigation vers tous les lieux de la ville.\n' +
      '`/forge` — Parler à Gareth — forge et améliore tes items.\n' +
      '`/taverne` — Parler à Mira — quêtes, rumeurs et repos.\n' +
      '`/sanctuaire` — Parler à Seraphina — soins et potions.\n' +
      '`/bibliotheque` — Parler à Eldric — bestiaire, spécialisations et conseils craft.\n' +
      '`/marche` — Parler à Zoltan — boutique quotidienne et marché joueurs.\n' +
      '`/rest` — Utiliser une potion de soin depuis ton inventaire.',
  },
  {
    id: 'craft',
    emoji: '⚗️',
    label: 'Craft & Éco',
    content:
      '`/craft metier` — Voir ton métier et ton niveau de craft.\n' +
      '`/craft recettes` — Voir les recettes disponibles selon ton niveau.\n' +
      '`/craft fabriquer [nom]` — Fabriquer un item avec tes matériaux.\n' +
      '`/materiaux` — Voir tous tes matériaux en stock.\n' +
      '`/dismantle` — Démanteler un item pour obtenir des fragments.\n' +
      '`/trade @joueur` — Proposer un échange à un autre joueur.',
  },
  {
    id: 'pvp',
    emoji: '⚔️',
    label: 'PVP & Groupes',
    content:
      '`/duel @joueur [mise]` — Défier un joueur en combat (mise optionnelle).\n' +
      '`/arene` — Voir le classement PVP et chercher un adversaire.\n' +
      '`/groupe creer` — Créer un groupe (max 4 joueurs).\n' +
      '`/groupe rejoindre [code]` — Rejoindre un groupe avec son code.\n' +
      '`/groupe info` — Voir les infos de ton groupe actuel.\n' +
      '`/groupe quitter` — Quitter ton groupe.',
  },
  {
    id: 'donjons',
    emoji: '🏚️',
    label: 'Donjons',
    content:
      '`/donjon liste` — Voir les donjons disponibles et leurs récompenses.\n' +
      '`/donjon solo [zone]` — Explorer un donjon seul ou en groupe automatiquement.',
  },
  {
    id: 'npc',
    emoji: '🤖',
    label: 'Aventuriers',
    content:
      '`/npc parler [nom]` — Parler à Aldric, Seïla ou Morvyn.\n' +
      "`/npc profil [nom]` — Voir le profil d'un PNJ aventurier.\n" +
      '`/npc duel [nom]` — Défier un PNJ aventurier en combat.',
  },
  {
    id: 'classement',
    emoji: '🏆',
    label: 'Classement',
    content:
      '`/top` — Classement mondial des joueurs (et PNJ aventuriers).\n' +
      '`/setcountry [pays]` — Définir ton pays pour le classement inter-serveur.',
  },
  {
    id: 'divers',
    emoji: '⚙️',
    label: 'Divers',
    content:
      '`/reset` — Recommencer à zéro (supprime ton personnage).\n' +
      '`/patch` — Voir les dernières mises à jour du jeu.\n' +
      '`/help` — Afficher cette aide.',
  },
];

function buildNavRows(activeCategoryId, userId, disabled = false) {
  const rows = [];
  const chunks = [CATEGORIES.slice(0, 5), CATEGORIES.slice(5)];
  for (const chunk of chunks) {
    rows.push(
      new ActionRowBuilder().addComponents(
        chunk.map(cat =>
          new ButtonBuilder()
            .setCustomId(`help_cat_${cat.id}_${userId}`)
            .setLabel(`${cat.emoji} ${cat.label}`)
            .setStyle(cat.id === activeCategoryId ? ButtonStyle.Primary : ButtonStyle.Secondary)
            .setDisabled(disabled || cat.id === activeCategoryId)
        )
      )
    );
  }
  return rows;
}

function buildContainer(activeCategoryId, userId, disabled = false) {
  const cat = CATEGORIES.find(c => c.id === activeCategoryId) ?? CATEGORIES[0];
  const container = new ContainerBuilder()
    .setAccentColor(ACCENT)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent('# ⚔️ Love of War — Guide des commandes')
    )
    .addSeparatorComponents(new SeparatorBuilder())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`## ${cat.emoji} ${cat.label}\n\n${cat.content}`)
    )
    .addSeparatorComponents(new SeparatorBuilder())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(FOOTER)
    )
    .addSeparatorComponents(new SeparatorBuilder());

  for (const row of buildNavRows(activeCategoryId, userId, disabled)) {
    container.addActionRowComponents(row);
  }
  return container;
}

export const data = new SlashCommandBuilder()
  .setName('help')
  .setDescription('Guide complet des commandes de Love of War.');

export async function execute(interaction) {
  const userId = interaction.user.id;
  let activeCategoryId = 'combat';

  await interaction.deferReply({ ephemeral: true });

  const msg = await interaction.editReply({
    flags: MessageFlags.IsComponentsV2,
    components: [buildContainer(activeCategoryId, userId)],
  });

  const collector = msg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    filter: b => b.user.id === userId && b.customId.startsWith('help_cat_'),
    time: 600_000,
  });

  collector.on('collect', async btn => {
    await btn.deferUpdate();
    const prefix = 'help_cat_';
    const suffix = `_${userId}`;
    activeCategoryId = btn.customId.slice(prefix.length, btn.customId.length - suffix.length);
    await interaction.editReply({
      flags: MessageFlags.IsComponentsV2,
      components: [buildContainer(activeCategoryId, userId)],
    }).catch(() => {});
  });

  collector.on('end', async () => {
    await interaction.editReply({
      flags: MessageFlags.IsComponentsV2,
      components: [buildContainer(activeCategoryId, userId, true)],
    }).catch(() => {});
  });
}
