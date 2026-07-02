import {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  MessageFlags, ContainerBuilder, TextDisplayBuilder, SectionBuilder,
  ThumbnailBuilder, SeparatorBuilder,
} from 'discord.js';
import { pool } from '../utils/database.js';
import { CLASSES, SPRITES, getSpriteAttachment } from '../utils/game.js';

// ─── DIALOGUES ────────────────────────────────────────────────────────────────
function garethLine(player) {
  if (player.hp < player.max_hp * 0.5) return "T'as pris une raclée hein. Ça se voit. Montre-moi tes armes.";
  if (player.level >= 50) return "... Respect. Assieds-toi. Je m'occupe de toi en priorité.";
  if (player.level >= 30) return "Un vétéran. Je t'écoute.";
  if (player.level >= 10) return "Ah. T'es encore vivant. Bien. Qu'est-ce que tu veux ?";
  return "T'as l'air d'un bleu. Fais pas casser mon matériel.";
}
function miraLine(player) {
  if (player.hp < player.max_hp * 0.5) return "Oh mon pauvre... assieds-toi, je te prépare quelque chose de chaud.";
  if (player.level >= 50) return "Une légende qui daigne m'honorer ! Allez, je t'offre une tournée !";
  if (player.level >= 30) return "Un vétéran dans ma taverne, ça fait toujours plaisir.";
  if (player.level >= 10) return "Ah te revoilà ! J'ai gardé ta place habituelle.";
  return "Oh, un nouveau ! Bienvenue à la taverne !";
}
function seraphinaLine(player) {
  if (player.hp < player.max_hp * 0.5) return "Tu es revenu. C'est ce qui compte. Laisse-moi t'examiner...";
  if (player.level >= 50) return "Tu as survécu à des choses que je n'ose imaginer. Assieds-toi.";
  if (player.level >= 30) return "Tant de cicatrices. Laisse-moi au moins soulager ce que je peux.";
  if (player.level >= 10) return "Tu grandis vite... n'oublie pas que le corps a ses limites.";
  return "Bienvenue, jeune aventurier. Prends soin de toi.";
}
function eldricLine(player) {
  if (player.level >= 50) return "Impressionnant. Mais même toi, tu as encore des choses à apprendre.";
  if (player.level >= 30) return "Un aventurier de ton niveau devrait connaître les secrets de ce monde.";
  if (player.level >= 10) return "Tu progresses... mais le savoir est aussi important que la force.";
  return "Ah, un novice. Bien. Que souhaites-tu apprendre ?";
}
function zoltanLine(player) {
  if (player.hp < player.max_hp * 0.5) return "Tu as l'air défraîchi... j'ai exactement ce qu'il faut. Moyennant finance.";
  if (player.level >= 50) return "Une légende qui fait ses courses chez moi ! Je vais pouvoir en parler pendant des années.";
  if (player.level >= 30) return "Un vétéran ! Pour toi j'ai sorti mes meilleures marchandises.";
  if (player.level >= 10) return "Mon ami ! J'espère que ton porte-monnaie est plus garni qu'hier.";
  return "Ah, un nouveau visage ! Bienvenue !";
}

const GARETH_TALKS = [
  "Le meilleur acier vient des Mines du niveau 3. Mais peu osent y aller.",
  "J'ai forgé pendant 40 ans. Chaque arme que je crée a une âme.",
  "Un jour quelqu'un m'a apporté un métal que j'avais jamais vu. Noir comme la nuit. J'ai refusé.",
  "Les guerriers modernes savent plus prendre soin de leurs armes. C'est une honte.",
];
const MIRA_RUMEURS = [
  "Tu savais que Zoltan a reçu une livraison mystérieuse cette nuit ? Il voulait pas me dire ce que c'était.",
  "Isaac le gamin rôde encore autour de la forge. Gareth le chasse mais il revient toujours.",
  "Y'a eu une bagarre hier soir entre deux aventuriers. J'ai dû sortir le balai.",
];
const SERA_TALKS = [
  "J'ai soigné un jeune guerrier ce matin qui avait l'air perdu. Il m'a rappelé quelqu'un...",
  "La violence de ce monde me pèse parfois. Mais tant que je peux aider...",
  "Tu as des blessures plus profondes que celles que je peux soigner.",
  "Le Vide... les aventuriers qui en reviennent ont toujours quelque chose de brisé dans le regard.",
];
const ELDRIC_LORES = [
  "Ce monde n'a pas toujours été ainsi. Il y a trois cents ans, le Vide n'existait pas.",
  "Les premiers aventuriers qui ont exploré l'Abîme n'en sont jamais revenus. Leurs journaux, si.",
  "Le Château fut autrefois un lieu de paix. Ce qui s'y passe maintenant... est une abomination.",
  "La Liche Ancienne était humaine avant. Un mage qui a cherché l'immortalité. Il l'a trouvée.",
];
const ELDRIC_BESTIARY = {
  forest: "Le **Gobelin** est petit mais dangereux en groupe. Le **Troll des Forêts**... lent mais dévastateur.",
  ruins: "L'**Araignée Géante** est venimeuse. Le **Fantôme** est immunisé au poison — utilise de la magie.",
  mines: "Le **Squelette Guerrier** ignore la douleur. Ses os résistent aux coups normaux. Frappe fort et vite.",
  castle: "Le **Chevalier Noir**... je préfère ne pas en parler. Sois simplement très prudent.",
  dragon: "Le **Dragonnet** crache du feu. Résistance aux flammes recommandée si tu en as.",
  abyss: "Le **Démon**... aucune faiblesse connue. Force brute uniquement.",
  void: "La **Bête du Vide**. Je n'ai que des rumeurs. Personne n'en a parlé deux fois.",
};
function getRumeur(player) {
  if (player.level >= 30) return "L'Abîsse... personne qui descend là n'en revient vraiment pareil.";
  if (player.level >= 15) return "Le Chevalier Noir qu'on a signalé au Château... c'était quelqu'un de connu avant.";
  if (player.level >= 10) return "Les mineurs ont abandonné le niveau 3. Paraît qu'il y a quelque chose de gros là-dedans.";
  if (player.level >= 4) return "Un aventurier est revenu des Ruines hier. Il avait l'air... différent. Bizarre non ?";
  return "J'ai entendu dire qu'un bûcheron a vu des gobelins plus grands que d'habitude. Fais attention.";
}

// ─── CONTAINERS ───────────────────────────────────────────────────────────────
function uid(base, userId) { return `${base}_${userId}`; }
function rnd(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

function cityContainer(userId) {
  return new ContainerBuilder()
    .setAccentColor(0x2c3e50)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      '🏰 **Bienvenue en ville**\n' +
      'Le soleil se couche sur les toits de pierre. Les habitants vaquent à leurs occupations.\n\n' +
      '*Où veux-tu aller ?*',
    ))
    .addSeparatorComponents(new SeparatorBuilder())
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(uid('v_forge', userId)).setLabel('⚒️ Forge').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(uid('v_taverne', userId)).setLabel('🍺 Taverne').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(uid('v_sanctuaire', userId)).setLabel('✨ Sanctuaire').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(uid('v_biblio', userId)).setLabel('📚 Bibliothèque').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(uid('v_marche', userId)).setLabel('💰 Marché').setStyle(ButtonStyle.Secondary),
    ))
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(uid('v_quit', userId)).setLabel('❌ Quitter').setStyle(ButtonStyle.Danger),
    ));
}

function withThumb(c, text, thumbnailUrl) {
  if (thumbnailUrl) {
    c.addSectionComponents(new SectionBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent(text)).setThumbnailAccessory(new ThumbnailBuilder().setURL(thumbnailUrl)));
  } else {
    c.addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
  }
  return c;
}

function garethContainer(player, userId, extraLine = null, thumbnailUrl = null) {
  const diag = extraLine ?? garethLine(player);
  const cls = CLASSES[player.class] || CLASSES.warrior;
  return withThumb(new ContainerBuilder().setAccentColor(0xe67e22),
    `⚒️ **La Forge de Gareth**\nLa chaleur du feu te frappe dès l'entrée. Des armes jonchent les établis.\n\n**Gareth :** *"${diag}"*\n\n${cls.emoji} ${player.username} — Niv.**${player.level}** | 💰 ${player.gold} or`,
    thumbnailUrl,
  )
    .addSeparatorComponents(new SeparatorBuilder())
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(uid('g_forge', userId)).setLabel('🔨 Forger').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(uid('g_upgrade', userId)).setLabel('⬆️ Améliorer').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(uid('g_talk', userId)).setLabel('💬 Parler').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(uid('g_back', userId)).setLabel('← Retour').setStyle(ButtonStyle.Danger),
    ));
}

function miraContainer(player, userId, extraLine = null, thumbnailUrl = null) {
  const diag = extraLine ?? miraLine(player);
  return withThumb(new ContainerBuilder().setAccentColor(0xe74c3c),
    `🍺 **La Taverne du Sanglier Ivre**\nLes odeurs de cuisine chaude et de bière t'accueillent.\n\n**Mira :** *"${diag}"*\n\n💰 ${player.gold} or | ❤️ ${player.hp}/${player.max_hp} HP`,
    thumbnailUrl,
  )
    .addSeparatorComponents(new SeparatorBuilder())
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(uid('m_quete', userId)).setLabel('📋 Quêtes').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(uid('m_rest', userId)).setLabel('💤 Se reposer').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(uid('m_rumeurs', userId)).setLabel('💬 Rumeurs').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(uid('m_back', userId)).setLabel('← Retour').setStyle(ButtonStyle.Danger),
    ));
}

function seraphinaContainer(player, userId, extraLine = null, thumbnailUrl = null) {
  const diag = extraLine ?? seraphinaLine(player);
  return withThumb(new ContainerBuilder().setAccentColor(0x2ecc71),
    `✨ **Le Sanctuaire de Seraphina**\nUne lumière douce baigne la pièce. L'odeur d'herbes médicinales flotte dans l'air.\n\n**Seraphina :** *"${diag}"*\n\n❤️ ${player.hp}/${player.max_hp} HP | 💰 ${player.gold} or`,
    thumbnailUrl,
  )
    .addSeparatorComponents(new SeparatorBuilder())
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(uid('s_heal', userId)).setLabel('💊 Se soigner').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(uid('s_rest', userId)).setLabel('😴 Se reposer').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(uid('s_talk', userId)).setLabel('💬 Parler').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(uid('s_back', userId)).setLabel('← Retour').setStyle(ButtonStyle.Danger),
    ));
}

function eldricContainer(player, userId, extraLine = null, thumbnailUrl = null) {
  const diag = extraLine ?? eldricLine(player);
  return withThumb(new ContainerBuilder().setAccentColor(0x3498db),
    `📚 **La Bibliothèque d'Eldric**\nDes milliers de livres s'entassent jusqu'au plafond. Eldric lève les yeux de son parchemin.\n\n**Eldric :** *"${diag}"*`,
    thumbnailUrl,
  )
    .addSeparatorComponents(new SeparatorBuilder())
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(uid('e_bestiaire', userId)).setLabel('📖 Bestiaire').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(uid('e_spec', userId)).setLabel('⚡ Spécialisations').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(uid('e_lore', userId)).setLabel('🌍 Lore').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(uid('e_tips', userId)).setLabel('💬 Conseils').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(uid('e_back', userId)).setLabel('← Retour').setStyle(ButtonStyle.Danger),
    ));
}

function zoltanContainer(player, userId, extraLine = null, thumbnailUrl = null) {
  const diag = extraLine ?? zoltanLine(player);
  const today = new Date().toISOString().split('T')[0];
  const negoUsed = player.last_zoltan_nego && player.last_zoltan_nego.toISOString?.().split('T')[0] === today;
  return withThumb(new ContainerBuilder().setAccentColor(0xf39c12),
    `💰 **Le Marché de Zoltan**\nDes étals colorés s'étendent à perte de vue. Zoltan te repère et s'avance.\n\n**Zoltan :** *"${diag}"*\n\n💰 ${player.gold} or`,
    thumbnailUrl,
  )
    .addSeparatorComponents(new SeparatorBuilder())
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(uid('z_shop', userId)).setLabel('🛒 Boutique').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(uid('z_market', userId)).setLabel('📦 Marché joueurs').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(uid('z_nego', userId)).setLabel('💬 Négocier').setStyle(ButtonStyle.Success).setDisabled(!!negoUsed),
      new ButtonBuilder().setCustomId(uid('z_back', userId)).setLabel('← Retour').setStyle(ButtonStyle.Danger),
    ));
}

function infoContainer(color, text, userId, backBtn = true) {
  const c = new ContainerBuilder()
    .setAccentColor(color)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
  if (backBtn) {
    c.addSeparatorComponents(new SeparatorBuilder());
    c.addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(uid('back_city', userId)).setLabel('← Ville').setStyle(ButtonStyle.Secondary),
    ));
  }
  return c;
}

// ─── EXECUTE ──────────────────────────────────────────────────────────────────
export const data = new SlashCommandBuilder()
  .setName('ville')
  .setDescription('Accéder aux lieux de la ville — forge, taverne, sanctuaire...');

export async function execute(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const userId = interaction.user.id;

  const { rows } = await pool.query('SELECT * FROM players WHERE user_id=$1', [userId]);
  if (!rows[0] || !rows[0].class) return interaction.editReply({ content: '⚔️ Tu n\'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !' });
  let player = rows[0];

  let loc = null; // null = city

  // Sprites chargés une fois au lancement
  const npcSprites = {
    gareth:    getSpriteAttachment(SPRITES.npcs.gareth,    'gareth.png'),
    mira:      getSpriteAttachment(SPRITES.npcs.mira,      'mira.png'),
    seraphina: getSpriteAttachment(SPRITES.npcs.seraphina, 'seraphina.png'),
    eldric:    getSpriteAttachment(SPRITES.npcs.eldric,    'eldric.png'),
    zoltan:    getSpriteAttachment(SPRITES.npcs.zoltan,    'zoltan.png'),
  };
  function sp(key) { return npcSprites[key] || { files: [], thumbnailUrl: null }; }

  const msg = await interaction.editReply({
    flags: MessageFlags.IsComponentsV2,
    components: [cityContainer(userId)],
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

    // Refresh player pour avoir les dernières données
    const fresh = await pool.query('SELECT * FROM players WHERE user_id=$1', [userId]);
    player = fresh.rows[0];

    // ── NAVIGATION VILLE ───────────────────────────────────────────────────
    if (id === 'v_forge')      { loc = 'gareth';    const s=sp(loc); await interaction.editReply({ flags: MessageFlags.IsComponentsV2, files: s.files, components: [garethContainer(player, userId, null, s.thumbnailUrl)] }); return; }
    if (id === 'v_taverne')    { loc = 'mira';      const s=sp(loc); await interaction.editReply({ flags: MessageFlags.IsComponentsV2, files: s.files, components: [miraContainer(player, userId, null, s.thumbnailUrl)] }); return; }
    if (id === 'v_sanctuaire') { loc = 'seraphina'; const s=sp(loc); await interaction.editReply({ flags: MessageFlags.IsComponentsV2, files: s.files, components: [seraphinaContainer(player, userId, null, s.thumbnailUrl)] }); return; }
    if (id === 'v_biblio')     { loc = 'eldric';    const s=sp(loc); await interaction.editReply({ flags: MessageFlags.IsComponentsV2, files: s.files, components: [eldricContainer(player, userId, null, s.thumbnailUrl)] }); return; }
    if (id === 'v_marche')     { loc = 'zoltan';    const s=sp(loc); await interaction.editReply({ flags: MessageFlags.IsComponentsV2, files: s.files, components: [zoltanContainer(player, userId, null, s.thumbnailUrl)] }); return; }
    if (id === 'v_quit')       { return collector.stop('quit'); }

    // ── RETOUR VILLE ───────────────────────────────────────────────────────
    if (id === 'g_back' || id === 'm_back' || id === 's_back' || id === 'e_back' || id === 'z_back' || id === 'back_city') {
      loc = null;
      await interaction.editReply({ flags: MessageFlags.IsComponentsV2, files: [], components: [cityContainer(userId)] });
      return;
    }

    // Helper : émettre un editReply avec le sprite du PNJ courant
    const cS = sp(loc);
    const F  = { flags: MessageFlags.IsComponentsV2, files: cS.files };
    const TU = cS.thumbnailUrl;

    // ── GARETH ─────────────────────────────────────────────────────────────
    if (loc === 'gareth') {
      if (id === 'g_talk')    await interaction.editReply({ ...F, components: [garethContainer(player, userId, rnd(GARETH_TALKS), TU)] });
      if (id === 'g_upgrade') await interaction.editReply({ ...F, components: [garethContainer(player, userId, "J'ai des ingrédients spéciaux pour ça. Utilise `/forge` pour une amélioration complète.", TU)] });
      if (id === 'g_forge')   await interaction.editReply({ ...F, components: [infoContainer(0xe67e22, "⚒️ Pour forger, utilise la commande `/forge` directement — tu auras accès à toutes les options.", userId)] });
    }

    // ── MIRA ───────────────────────────────────────────────────────────────
    if (loc === 'mira') {
      if (id === 'm_rumeurs') {
        const rumeur = getRumeur(player);
        await interaction.editReply({ ...F, components: [miraContainer(player, userId, `${rumeur}\n\n*... et aussi — ${rnd(MIRA_RUMEURS)}*`, TU)] });
      }
      if (id === 'm_quete') await interaction.editReply({ ...F, components: [miraContainer(player, userId, "Un marchand offre une belle récompense pour nettoyer la Forêt de ses gobelins. Utilise `/attaque` pour partir à l'aventure !", TU)] });
      if (id === 'm_rest') {
        if (player.hp >= player.max_hp) {
          await interaction.editReply({ ...F, components: [miraContainer(player, userId, "T'as pas l'air blessé du tout ! Profites-en.", TU)] });
        } else {
          await pool.query('UPDATE players SET hp=max_hp WHERE user_id=$1', [userId]);
          const healed = player.max_hp - player.hp;
          await interaction.editReply({ ...F, components: [miraContainer(player, userId, `Voilà ! +**${healed}** HP récupérés. Repose-toi bien.`, TU)] });
        }
      }
    }

    // ── SERAPHINA ──────────────────────────────────────────────────────────
    if (loc === 'seraphina') {
      if (id === 's_talk') await interaction.editReply({ ...F, components: [seraphinaContainer(player, userId, rnd(SERA_TALKS), TU)] });
      if (id === 's_rest') {
        if (player.hp >= player.max_hp) {
          await interaction.editReply({ ...F, components: [seraphinaContainer(player, userId, "Tu es déjà en pleine forme. Garde ton énergie.", TU)] });
        } else {
          await pool.query('UPDATE players SET hp=max_hp WHERE user_id=$1', [userId]);
          await interaction.editReply({ ...F, components: [seraphinaContainer(player, userId, "Repose-toi ici. Je veille sur toi. ✨ HP restaurés !", TU)] });
        }
      }
      if (id === 's_heal') {
        const missingHp = player.max_hp - player.hp;
        if (missingHp === 0) { await interaction.editReply({ ...F, components: [seraphinaContainer(player, userId, "Tu es déjà en pleine forme. Garde ton or.", TU)] }); return; }
        const cost = Math.max(10, Math.floor(missingHp * 0.8));
        const today = new Date().toISOString().split('T')[0];
        const freeAvail = !player.last_free_heal || new Date(player.last_free_heal).toISOString().split('T')[0] !== today;
        if (player.gold >= cost) {
          await pool.query('UPDATE players SET hp=max_hp, gold=gold-$1, last_gold_heal=NOW() WHERE user_id=$2', [cost, userId]);
          await interaction.editReply({ ...F, components: [seraphinaContainer(player, userId, `✨ Soin complet. -**${cost}** or. Tu es en pleine forme maintenant.`, TU)] });
        } else if (freeAvail) {
          await pool.query('UPDATE players SET hp=max_hp, last_free_heal=CURRENT_DATE WHERE user_id=$1', [userId]);
          await interaction.editReply({ ...F, components: [seraphinaContainer(player, userId, "Je ne peux pas te laisser partir dans cet état. Je te soigne... mais promets-moi d'être prudent. ✨ Soin gratuit !", TU)] });
        } else {
          await interaction.editReply({ ...F, components: [seraphinaContainer(player, userId, `Il te faut **${cost}** or pour ce soin. Et je t'ai déjà aidé gratuitement aujourd'hui. Reviens demain.`, TU)] });
        }
      }
    }

    // ── ELDRIC ─────────────────────────────────────────────────────────────
    if (loc === 'eldric') {
      if (id === 'e_lore') await interaction.editReply({ ...F, components: [eldricContainer(player, userId, rnd(ELDRIC_LORES), TU)] });
      if (id === 'e_tips') {
        const tips = { warrior: "La force brute ne suffit pas. Apprends à lire les patterns.", mage: "Ton corps est fragile. Garde toujours une distance de sécurité.", archer: "La précision prime sur la vitesse. Un seul tir bien placé vaut dix tirs approximatifs." };
        await interaction.editReply({ ...F, components: [eldricContainer(player, userId, tips[player.class] || tips.warrior, TU)] });
      }
      if (id === 'e_spec') {
        const msg2 = player.level < 10 ? "Tu n'es pas encore prêt. Reviens au niveau 10 et utilise `/specialize`."
          : player.spec_chosen ? `Tu as choisi **${player.specialization}**. C'est une voie puissante. Continue sur cette lancée.`
          : "Tu es prêt pour ta spécialisation ! Utilise `/specialize` pour choisir ta voie.";
        await interaction.editReply({ ...F, components: [eldricContainer(player, userId, msg2, TU)] });
      }
      if (id === 'e_bestiaire') {
        const zones = ['forest', 'ruins', 'mines', 'castle', 'dragon', 'abyss', 'void'];
        const minLvl = { forest: 1, ruins: 4, mines: 7, castle: 10, dragon: 15, abyss: 20, void: 30 };
        const names  = { forest: 'Forêt', ruins: 'Ruines', mines: 'Mines', castle: 'Château', dragon: 'Dragon', abyss: 'Abîme', void: 'Vide' };
        const avail  = zones.filter(z => player.level >= minLvl[z]);
        const lines  = avail.map(z => `**${names[z]}** (niv.${minLvl[z]}+) : ${ELDRIC_BESTIARY[z]}`).join('\n\n');
        const txt = avail.length ? `📖 **Bestiaire — zones explorées :**\n\n${lines}` : "Tu n'as pas encore assez exploré ce monde. Reviens quand tu auras progressé.";
        await interaction.editReply({ ...F, components: [infoContainer(0x3498db, txt, userId)] });
      }
    }

    // ── ZOLTAN ─────────────────────────────────────────────────────────────
    if (loc === 'zoltan') {
      if (id === 'z_shop') {
        await interaction.editReply({ ...F, components: [zoltanContainer(player, userId, "Pour accéder à la boutique complète avec toutes les options, utilise `/shop` directement !", TU)] });
      }
      if (id === 'z_market') {
        await interaction.editReply({ ...F, components: [zoltanContainer(player, userId, "Pour parcourir le marché des joueurs, utilise `/market browse`. C'est là que se font les vraies affaires !", TU)] });
      }
      if (id === 'z_nego') {
        await pool.query('UPDATE players SET last_zoltan_nego=CURRENT_DATE WHERE user_id=$1', [userId]);
        await interaction.editReply({ ...F, components: [zoltanContainer(player, userId, "Hmm... tu as l'air d'un bon client. 30% de réduction sur ton prochain achat `/shop` aujourd'hui. Je note ça. 🤝", TU)] });
      }
    }
  });

  collector.on('end', async (_, reason) => {
    const txt = reason === 'quit' ? '*Tu quittes la ville.*' : '*Le menu a expiré. Utilise `/ville` pour revenir.*';
    await interaction.editReply({
      flags: MessageFlags.IsComponentsV2,
      components: [new ContainerBuilder().setAccentColor(0x95a5a6).addTextDisplayComponents(new TextDisplayBuilder().setContent(txt))],
    }).catch(() => {});
  });
}
