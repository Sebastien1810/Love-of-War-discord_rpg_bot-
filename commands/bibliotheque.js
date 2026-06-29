import {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  StringSelectMenuBuilder, StringSelectMenuOptionBuilder,
  MessageFlags, ContainerBuilder, TextDisplayBuilder, SectionBuilder,
  ThumbnailBuilder, SeparatorBuilder,
} from 'discord.js';
import { pool } from '../utils/database.js';
import { SPRITES, getSpriteAttachment } from '../utils/game.js';

function getEldricDialogue(player) {
  if (player.level >= 50) return "Impressionnant. Peu atteignent ton niveau. Mais même toi, tu as encore des choses à apprendre.";
  if (player.level >= 30) return "Un aventurier de ton niveau devrait connaître les secrets de ce monde. Je peux t'en révéler quelques-uns.";
  if (player.level >= 10) return "Tu progresses... mais le savoir est aussi important que la force. Assieds-toi.";
  return "Ah, un novice. Bien. Tout le monde commence quelque part. Que souhaites-tu apprendre ?";
}

const LORES = [
  "Ce monde n'a pas toujours été ainsi. Il y a trois cents ans, le Vide n'existait pas.",
  "Les premiers aventuriers qui ont exploré l'Abîme n'en sont jamais revenus. Leurs journaux, si.",
  "Le Château fut autrefois un lieu de paix. Ce qui s'y passe maintenant... est une abomination.",
  "La Liche Ancienne était humaine avant. Un mage qui a cherché l'immortalité. Il l'a trouvée.",
];
const TIPS = {
  warrior: "La force brute ne suffit pas toujours. Apprends à lire les patterns de tes ennemis.",
  mage: "Ton corps est fragile. Garde toujours une distance de sécurité et gérez tes ressources.",
  archer: "La précision prime sur la vitesse. Un seul tir bien placé vaut dix tirs approximatifs.",
};
const BESTIARY = {
  forest: "Le **Gobelin** est petit mais dangereux en groupe. Le **Troll des Forêts**... lent mais dévastateur. Vise ses jambes.",
  ruins:  "L'**Araignée Géante** est venimeuse. Le **Fantôme** est immunisé au poison — utilise de la magie.",
  mines:  "Le **Squelette Guerrier** ignore la douleur. Ses os résistent aux coups normaux. Frappe fort et vite.",
  castle: "Le **Chevalier Noir**... je préfère ne pas en parler. Sois juste très prudent.",
  dragon: "Le **Dragonnet** crache du feu. Résistance aux flammes recommandée si tu en as.",
  abyss:  "Le **Démon**... aucune faiblesse connue. Force brute uniquement.",
  void:   "La **Bête du Vide**. Je n'ai que des rumeurs. Personne n'en a parlé deux fois.",
};
const ZONE_NAMES = { forest: 'Forêt', ruins: 'Ruines', mines: 'Mines', castle: 'Château', dragon: 'Dragon', abyss: 'Abîme', void: 'Vide' };
const ZONE_MIN   = { forest: 1, ruins: 4, mines: 7, castle: 10, dragon: 15, abyss: 20, void: 30 };

function buildEldricContainer(player, dialogue, userId, thumbnailUrl = null) {
  const text = `📚 **La Bibliothèque d'Eldric**\n` +
    `Des milliers de livres s'entassent jusqu'au plafond. Eldric lève les yeux de son parchemin.\n\n` +
    `**Eldric :** *"${dialogue}"*\n\n` +
    `Niv.**${player.level}** ${player.specialization ? `| Spé : **${player.specialization}**` : ''}`;
  const c = new ContainerBuilder().setAccentColor(0x3498db);
  if (thumbnailUrl) {
    c.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(text))
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(thumbnailUrl)),
    );
  } else {
    c.addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
  }
  const canReset = player.specialization && (player.skill_choices && Object.keys(player.skill_choices).filter(k => k !== 'forgeur_interest').length > 0);
  const today = new Date().getDay(); // 0=Sun 1=Mon 2=Tue 3=Wed 4=Thu 5=Fri 6=Sat
  const isResetDay = today === 4 || today === 5;
  c.addSeparatorComponents(new SeparatorBuilder())
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`bib_bestiaire_${userId}`).setLabel('📖 Bestiaire').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`bib_spec_${userId}`).setLabel('⚡ Spécialisations').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`bib_lore_${userId}`).setLabel('🌍 Lore').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`bib_tips_${userId}`).setLabel('💬 Conseils').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`bib_leave_${userId}`).setLabel('❌ Partir').setStyle(ButtonStyle.Danger),
    ));
  if (canReset && isResetDay) {
    c.addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`eldric_reset_skills_${userId}`).setLabel('🔄 Réinitialiser sorts (10k or)').setStyle(ButtonStyle.Danger),
    ));
  }
  return c;
}

function buildBestiaryContainer(player, zone, userId) {
  const info = BESTIARY[zone] || "Aucune information disponible.";
  return new ContainerBuilder()
    .setAccentColor(0x3498db)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      `📖 **Bestiaire — ${ZONE_NAMES[zone]}**\n\n**Eldric :** *"${info}"*`,
    ))
    .addSeparatorComponents(new SeparatorBuilder())
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`bib_bestiaire_${userId}`).setLabel('← Retour Bestiaire').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`bib_leave_${userId}`).setLabel('❌ Partir').setStyle(ButtonStyle.Danger),
    ));
}

function buildZoneSelectContainer(player, userId) {
  const availableZones = Object.keys(ZONE_MIN).filter(z => player.level >= ZONE_MIN[z]);
  const options = availableZones.map(z =>
    new StringSelectMenuOptionBuilder()
      .setLabel(`${ZONE_NAMES[z]} (Niv. ${ZONE_MIN[z]}+)`)
      .setValue(z),
  );

  const c = new ContainerBuilder()
    .setAccentColor(0x3498db)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      `📖 **Bestiaire — Choisir une zone**\n\n**Eldric :** *"Quelle zone t'intéresse ?"*`,
    ))
    .addSeparatorComponents(new SeparatorBuilder());

  if (options.length === 0) {
    c.addTextDisplayComponents(new TextDisplayBuilder().setContent('⚠️ Tu n\'as pas encore débloqué de zones. Explore d\'abord la Forêt !'));
  } else {
    c.addActionRowComponents(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`bib_zone_select_${userId}`)
        .setPlaceholder('Choisir une zone...')
        .addOptions(options),
    ));
  }
  c.addActionRowComponents(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`bib_back_main_${userId}`).setLabel('← Retour').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`bib_leave_${userId}`).setLabel('❌ Partir').setStyle(ButtonStyle.Danger),
  ));
  return c;
}

function infoContainer(color, text) {
  return new ContainerBuilder().setAccentColor(color).addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
}

export const data = new SlashCommandBuilder()
  .setName('bibliotheque')
  .setDescription('Rendre visite à Eldric le Sage — bestiaire, lore, spécialisations...');

export async function execute(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const userId = interaction.user.id;

  const { rows } = await pool.query('SELECT * FROM players WHERE user_id=$1', [userId]);
  if (!rows[0]) return interaction.editReply({ content: '❌ Pas de personnage — utilise `/start` !' });
  let player = rows[0];

  const { files, thumbnailUrl } = getSpriteAttachment(SPRITES.npcs.eldric, 'eldric.png');
  const msg = await interaction.editReply({
    flags: MessageFlags.IsComponentsV2,
    files,
    components: [buildEldricContainer(player, getEldricDialogue(player), userId, thumbnailUrl)],
  });

  const collector = msg.createMessageComponentCollector({
    filter: i => {
      if (i.user.id !== userId) {
        i.reply({ content: "Ce n'est pas ton menu.", flags: MessageFlags.Ephemeral }).catch(() => {});
        return false;
      }
      return true;
    },
    time: 300000,
  });

  collector.on('collect', async i => {
    await i.deferUpdate();
    const id = i.customId.replace(`_${userId}`, '');
    const fresh = await pool.query('SELECT * FROM players WHERE user_id=$1', [userId]);
    player = fresh.rows[0];

    if (id === 'bib_leave') {
      await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [infoContainer(0x3498db, '**Eldric :** *"Le savoir est une arme. Use-en avec sagesse."*')] });
      return collector.stop('done');
    }

    const F  = { flags: MessageFlags.IsComponentsV2, files };
    const BE = (d) => buildEldricContainer(player, d, userId, thumbnailUrl);

    if (id === 'bib_back_main') { await interaction.editReply({ ...F, components: [BE(getEldricDialogue(player))] }); return; }
    if (id === 'bib_lore')  { await interaction.editReply({ ...F, components: [BE(LORES[Math.floor(Math.random() * LORES.length)])] }); return; }
    if (id === 'bib_tips')  { await interaction.editReply({ ...F, components: [BE(TIPS[player.class] || TIPS.warrior)] }); return; }

    if (id === 'bib_spec') {
      let line;
      if (player.level < 10) {
        line = "Tu n'es pas encore prêt. Reviens au niveau **10** et utilise `/specialize`.";
      } else if (player.spec_chosen) {
        const specDescs = {
          paladin: "Le Paladin allie force divine et soins. Tu peux te soigner en combat et ressusciter une fois.",
          berserker: "Le Berserker entre en rage sous les 30% HP. Plus tu te bats, plus tu es dangereux.",
          dk: "Le Chevalier de la Mort draine la vie de ses ennemis. Affaiblissement et drain vitaux.",
          necro: "Le Nécromancien invoque des squelettes. Ton armée grandit à chaque combat.",
          elementalist: "L'Élémentaliste inflige des brûlures persistantes. Les DoT s'accumulent.",
          bard: "Le Barde perturbe l'ennemi et se booste en combat. Tactique et imprévisible.",
          assassin: "L'Assassin peut esquiver une attaque et infliger des dégâts mortels au moment opportun.",
          rodeur: "Le Rôdeur invoque un loup loyal. Ses attaques s'accumulent tour après tour.",
          bounty: "Le Chasseur de Primes multiplie les récompenses. L'or et le loot sont ta spécialité.",
          forgeur: "Le Forgeur de Combat déploie tourelles et bombes. L'ingéniosité mécanisée au service de la guerre.",
        };
        line = `Tu maîtrises la voie **${player.specialization}**. ${specDescs[player.specialization] || "Une voie puissante."}`;
      } else {
        line = "Tu es au niveau **10** — tu peux te spécialiser ! Utilise `/specialize` pour choisir ta voie définitive.";
      }
      await interaction.editReply({ ...F, components: [BE(line)] });
      return;
    }

    if (id === 'bib_bestiaire') {
      await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [buildZoneSelectContainer(player, userId)] });
      return;
    }

    if (id === 'bib_zone_select') {
      const zone = i.values?.[0];
      if (zone && BESTIARY[zone]) {
        await interaction.editReply({ flags: MessageFlags.IsComponentsV2, files, components: [buildBestiaryContainer(player, zone, userId)] });
      }
      return;
    }

    if (id === 'eldric_reset_skills') {
      const today2 = new Date().getDay();
      if (today2 !== 4 && today2 !== 5) {
        await interaction.editReply({ ...F, components: [BE("La réinitialisation n'est possible que le **jeudi** ou le **vendredi**.")] });
        return;
      }
      if ((player.gold || 0) < 10000) {
        await interaction.editReply({ ...F, components: [BE("Tu n'as pas assez d'or. Il faut **10 000 or** pour réinitialiser tes choix de sorts.")] });
        return;
      }
      const confirmC = new ContainerBuilder().setAccentColor(0xe74c3c)
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(
          `⚠️ **Réinitialisation des sorts**\n\n` +
          `**Eldric :** *"C'est possible... mais ça te coûtera 10 000 pièces d'or. Et tu devras tout rechoisir. Es-tu sûr(e) ?"*\n\n` +
          `💰 Or actuel : **${player.gold.toLocaleString()}** | Coût : **10 000**`,
        ))
        .addSeparatorComponents(new SeparatorBuilder())
        .addActionRowComponents(new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`eldric_confirm_reset_${userId}`).setLabel('✅ Confirmer').setStyle(ButtonStyle.Danger),
          new ButtonBuilder().setCustomId(`eldric_cancel_reset_${userId}`).setLabel('❌ Annuler').setStyle(ButtonStyle.Secondary),
        ));
      await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [confirmC] });
      return;
    }

    if (id === 'eldric_confirm_reset') {
      const { rows: freshGold } = await pool.query('SELECT gold FROM players WHERE user_id=$1', [userId]);
      if ((freshGold[0]?.gold || 0) < 10000) {
        await interaction.editReply({ ...F, components: [BE("Tu n'as plus assez d'or. Opération annulée.")] });
        return;
      }
      // Preserve forgeur_interest flag if present
      const forInt = player.skill_choices?.forgeur_interest;
      const newChoices = forInt ? JSON.stringify({ forgeur_interest: forInt }) : '{}';
      await pool.query(
        "UPDATE players SET skill_choices=$1, gold=GREATEST(0, gold-10000) WHERE user_id=$2",
        [newChoices, userId],
      );
      await interaction.editReply({ ...F, components: [BE("**Sorts réinitialisés.** Tes choix de palier ont été effacés. Ils se débloquent à nouveau en combattant.")] });
      return;
    }

    if (id === 'eldric_cancel_reset') {
      await interaction.editReply({ ...F, components: [BE(getEldricDialogue(player))] });
      return;
    }
  });

  collector.on('end', (_, reason) => {
    if (reason !== 'done') {
      interaction.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [infoContainer(0x95a5a6, '**Eldric :** *"Le savoir est une arme."* *(menu expiré)*')],
      }).catch(() => {});
    }
  });
}
