import {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  StringSelectMenuBuilder, StringSelectMenuOptionBuilder,
  MessageFlags, ContainerBuilder, TextDisplayBuilder, SectionBuilder,
  ThumbnailBuilder, SeparatorBuilder,
} from 'discord.js';
import { pool } from '../utils/database.js';
import { SPRITES, getSpriteAttachment, TRAITS, MONSTER_MATERIALS, SPEC_SKILLS, REPLACEMENT_SKILLS, RECIPES, CAPTURE_GUIDE_ZONES } from '../utils/game.js';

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

// ─── BESTIAIRE — conseils tactiques selon le trait du monstre ────────────────
const MONSTER_TRAIT_TIPS = {
  none:          "Un adversaire classique, rien de particulier à craindre.",
  double_attack: "Privilégie la défense face à lui.",
  gold_steal:    "Termine-le vite, il pourrait te voler de l'or à chaque coup.",
  atk_growth:    "Achève-le rapidement avant que sa puissance ne devienne écrasante.",
  high_def:      "Mise sur les effets plutôt que la force brute, sa carapace résiste aux coups normaux.",
  enrage:        "Reste prudent en fin de combat, il devient bien plus dangereux à bas HP.",
  atk_reduce:    "Une armure résistante aux effets aide beaucoup contre son venin.",
  lifesteal:     "Surveille tes HP, le combat peut s'éterniser — il se soigne en t'attaquant.",
  counter:       "Évite les gros coups isolés, il riposte si tu frappes trop fort d'un coup.",
  resurrection:  "Garde un coup puissant en réserve, il peut revenir d'entre les morts une fois.",
  def_reduce:    "Frappe fort dès le début, sa défense est déjà affaiblie.",
  def_growth:    "Frappe vite, sa défense augmente à chaque tour qui passe.",
  fire_breath:   "Prépare-toi à encaisser une attaque dévastatrice tous les 3 tours.",
};

// ─── SPÉCIALISATIONS — guide avantages/inconvénients ─────────────────────────
const SPEC_GUIDE = {
  warrior: [
    { key: 'paladin',   name: 'Paladin',               emoji: '✨', pros: 'Survie maximale, soins intégrés, quasi increvable',           cons: 'Dégâts plus faibles que les autres branches' },
    { key: 'berserker', name: 'Berserker',              emoji: '🩸', pros: 'Dégâts dévastateurs surtout à faible HP',                    cons: 'Très fragile, risqué à jouer' },
    { key: 'dk',        name: 'Chevalier de la Mort',   emoji: '💀', pros: 'Hybride équilibré, drain de vie constant',                   cons: 'Moins spécialisé, ni tank ni DPS pur' },
  ],
  mage: [
    { key: 'necro',        name: 'Nécromancien',   emoji: '☠️', pros: "Armée d'invocations, contrôle du champ de bataille", cons: 'Setup plus lent en début de combat' },
    { key: 'elementalist', name: 'Élémentaliste',  emoji: '🌪️', pros: 'Dégâts élémentaires purs, combos puissants',         cons: 'Fragile, vulnérable si combo raté' },
    { key: 'bard',         name: 'Barde',          emoji: '🎵', pros: 'Buffs/debuffs uniques, gameplay imprévisible',        cons: 'Dégâts indirects, demande de la patience' },
  ],
  archer: [
    { key: 'assassin', name: 'Assassin',            emoji: '🗡️', pros: 'Burst massif, peut one-shot',                       cons: 'Tout ou rien, risqué sans esquive réussie' },
    { key: 'ranger',   name: 'Rôdeur',              emoji: '🌿', pros: 'Familier permanent, combat tactique sur la durée', cons: 'Montée en puissance progressive' },
    { key: 'bounty',   name: 'Chasseur de Primes',  emoji: '💰', pros: 'Excellent farming, bonus gold/loot',                 cons: 'Moins optimisé en pur combat' },
  ],
};
// Branche secrète, accessible depuis n'importe quelle classe via /forge.
const FORGEUR_GUIDE = { key: 'forgeur', name: 'Forgeur de Combat', emoji: '🔧', pros: "Tourelles et bombes, dégâts qui s'accumulent dans la durée", cons: 'Setup nécessaire, vulnérable en début de combat' };
// Branche secrète, accessible depuis n'importe quelle classe via Kael l'Étranger (/specialize).
const INVOCATEUR_GUIDE = { key: 'invocateur', name: 'Invocateur — Maître des Bêtes', emoji: '🌟', pros: 'Collection de créatures qui évoluent avec toi, capture les âmes des monstres vaincus', cons: 'Setup nécessaire, collection limitée à 6-7 créatures' };

// ─── CRAFT — conseil contextuel selon la famille de métier ───────────────────
const MATERIAL_TO_MONSTER = Object.fromEntries(Object.entries(MONSTER_MATERIALS).map(([mob, mat]) => [mat, mob]));

function craftTipFor(profession) {
  if (profession.startsWith('Forgeron') || profession === 'Ingénieur de Combat') {
    return "La forge n'attend que la matière première. Chasse dans les zones adaptées à ton niveau, les matériaux rares se trouvent dans les zones dangereuses.";
  }
  if (profession.startsWith('Enchanteur') || profession === 'Nécro-Enchanteur') {
    return "La magie a besoin d'essences précises. Certains matériaux ne se trouvent que chez les créatures éthérées ou maudites.";
  }
  return "Un bon artisan sait où chasser. Repère les monstres qui possèdent ce que tu cherches avant de partir au combat.";
}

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
    ))
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`bib_craft_${userId}`).setLabel('🔨 Conseils de craft').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`bib_leave_${userId}`).setLabel('❌ Partir').setStyle(ButtonStyle.Danger),
    ));
  if (player.specialization === 'invocateur') {
    c.addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`bib_capture_guide_${userId}`).setLabel('🔮 Monstres capturables').setStyle(ButtonStyle.Success),
    ));
  }
  if (canReset && isResetDay) {
    c.addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`eldric_reset_skills_${userId}`).setLabel('🔄 Réinitialiser sorts (10k or)').setStyle(ButtonStyle.Danger),
    ));
  }
  return c;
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

// ─── BESTIAIRE — liste des monstres d'une zone ────────────────────────────────
function buildMonsterListContainer(zone, monsters, userId) {
  const info = BESTIARY[zone] || "Aucune information disponible.";
  const c = new ContainerBuilder()
    .setAccentColor(0x3498db)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      `📖 **Bestiaire — ${ZONE_NAMES[zone]}**\n\n**Eldric :** *"${info}"*\n\nChoisis un monstre pour en savoir plus :`,
    ))
    .addSeparatorComponents(new SeparatorBuilder());

  if (!monsters.length) {
    c.addTextDisplayComponents(new TextDisplayBuilder().setContent('Aucun monstre répertorié dans cette zone pour l\'instant.'));
  } else {
    const options = monsters.slice(0, 25).map(m =>
      new StringSelectMenuOptionBuilder()
        .setLabel(`${m.emoji || '👹'} ${m.name}`.slice(0, 100))
        .setValue(String(m.id)),
    );
    c.addActionRowComponents(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`bib_monster_select_${userId}`)
        .setPlaceholder('Choisir un monstre...')
        .addOptions(options),
    ));
  }
  c.addActionRowComponents(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`bib_bestiaire_${userId}`).setLabel('← Retour zones').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`bib_leave_${userId}`).setLabel('❌ Partir').setStyle(ButtonStyle.Danger),
  ));
  return c;
}

// ─── BESTIAIRE — détail d'un monstre ──────────────────────────────────────────
function buildMonsterDetailContainer(monster, userId, thumbnailUrl = null) {
  const traitInfo = TRAITS[monster.trait] || TRAITS.none;
  const traitLine = traitInfo.label ? `**${traitInfo.label}** — ${traitInfo.desc}` : 'Aucune capacité spéciale.';
  const material = MONSTER_MATERIALS[monster.name] || 'Aucun';
  const tip = MONSTER_TRAIT_TIPS[monster.trait] || MONSTER_TRAIT_TIPS.none;

  const text = `📖 **${monster.name}**\n` +
    `❤️ HP: **${monster.hp}**  ⚔️ ATK: **${monster.atk}**  🛡️ DEF: **${monster.def}**\n\n` +
    `${traitLine}\n\n` +
    `🧪 **Matériau :** ${material}\n\n` +
    `💡 **Conseil :** *"${tip}"*`;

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
  c.addSeparatorComponents(new SeparatorBuilder())
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`bib_monster_back_${userId}`).setLabel('← Retour liste').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`bib_leave_${userId}`).setLabel('❌ Partir').setStyle(ButtonStyle.Danger),
    ));
  return c;
}

// ─── SPÉCIALISATIONS — guide complet (niveau 10+, pas encore spécialisé) ─────
function buildSpecGuideContainer(player, userId) {
  const branches = SPEC_GUIDE[player.class] || [];
  const className = { warrior: 'Guerrier', mage: 'Mage', archer: 'Archer' }[player.class] || player.class;

  const branchLines = branches.map(b => {
    const replSkills = (REPLACEMENT_SKILLS[b.key] || [])
      .map(s => `${s.emoji} **${s.name}** *(Niv.${s.unlockLevel})* — ${s.desc}`)
      .join('\n');
    return `**${b.name} ${b.emoji}**\n✅ ${b.pros}\n⚠️ ${b.cons}` +
      (replSkills ? `\n*Sorts de remplacement :*\n${replSkills}` : '');
  }).join('\n\n');

  const text = `⚡ **Guide des Spécialisations — ${className}**\n\n` +
    `**Eldric :** *"Tu es prêt à choisir ta voie. Voici ce que je sais de chacune :"*\n\n` +
    `${branchLines}\n\n` +
    `🔒 *D'autres voies existent, plus secrètes encore... Certains disent qu'une se révèle à ceux qui s'intéressent à la forge — d'autres murmurent qu'un étranger rôde dans les rues, à l'affût d'âmes prêtes à lier leur destin à celui des créatures.*\n\n` +
    `Utilise \`/specialize\` pour choisir ta voie définitive.`;

  return new ContainerBuilder()
    .setAccentColor(0x3498db)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(text))
    .addSeparatorComponents(new SeparatorBuilder())
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`bib_back_main_${userId}`).setLabel('← Retour').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`bib_leave_${userId}`).setLabel('❌ Partir').setStyle(ButtonStyle.Danger),
    ));
}

// ─── SPÉCIALISATIONS — détail de la branche déjà choisie ─────────────────────
function buildSpecDetailContainer(player, userId) {
  const allBranches = [...(SPEC_GUIDE[player.class] || []), FORGEUR_GUIDE, INVOCATEUR_GUIDE];
  const branch = allBranches.find(b => b.key === player.specialization);
  const skills = (SPEC_SKILLS[player.specialization] || []).filter(s => s.unlockLevel <= player.level);

  const skillLines = skills.length
    ? skills.map(s => `${s.emoji} **${s.name}** *(Niv.${s.unlockLevel})* — ${s.desc}`).join('\n')
    : 'Aucun sort de spécialisation débloqué pour l\'instant.';

  const replSkillsAll = REPLACEMENT_SKILLS[player.specialization] || [];
  const replUnlocked = replSkillsAll.filter(s => s.unlockLevel <= player.level);
  const replLocked   = replSkillsAll.filter(s => s.unlockLevel >  player.level);
  const replLines = [
    ...replUnlocked.map(s => `${s.emoji} **${s.name}** *(Niv.${s.unlockLevel})* — ${s.desc}`),
    ...replLocked.map(s => `🔒 ~~${s.name}~~ *(débloqué au Niv.${s.unlockLevel})*`),
  ].join('\n');

  const text = branch
    ? `⚡ **Ta voie — ${branch.name} ${branch.emoji}**\n\n` +
      `✅ ${branch.pros}\n⚠️ ${branch.cons}\n\n` +
      (replLines ? `🗡️ **Sorts de remplacement :**\n${replLines}\n\n` : '') +
      `📜 **Sorts de spécialisation débloqués (Niv.${player.level}) :**\n${skillLines}`
    : `⚡ **Ta voie — ${player.specialization}**\n\n` +
      (replLines ? `🗡️ **Sorts de remplacement :**\n${replLines}\n\n` : '') +
      `📜 **Sorts débloqués (Niv.${player.level}) :**\n${skillLines}`;

  return new ContainerBuilder()
    .setAccentColor(0x3498db)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(text))
    .addSeparatorComponents(new SeparatorBuilder())
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`bib_back_main_${userId}`).setLabel('← Retour').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`bib_leave_${userId}`).setLabel('❌ Partir').setStyle(ButtonStyle.Danger),
    ));
}

// ─── INVOCATEUR — guide de capture (zones + créatures capturables) ──────────
function buildCaptureGuideContainer(userId) {
  const zoneBlocks = CAPTURE_GUIDE_ZONES.map(zone => {
    const monsterLines = zone.monsters.map(m => `**${m.name}** — ${m.tip}`).join('\n');
    return `${zone.label}\n\n${monsterLines}`;
  }).join('\n\n');

  const text = [
    '📖 **Guide de Capture — Invocateur**',
    '',
    'Pour capturer un monstre :',
    "1. Utilise **Capture d'Âme** en combat",
    '2. Vaincs le monstre ciblé',
    "3. 50% de chance de capturer son âme",
    '',
    "Les créatures capturées gardent 50% de leurs stats d'origine et évoluent avec ta maîtrise (★1 à ★5).",
    '',
    '🔮 **Monstres capturables par zone :**',
    '',
    zoneBlocks,
    '',
    '💡 **Conseil :** Capture les créatures des hautes zones pour maximiser la puissance de ta légion !',
  ].join('\n');

  return new ContainerBuilder()
    .setAccentColor(0x9b59b6)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(text))
    .addSeparatorComponents(new SeparatorBuilder())
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`bib_back_main_${userId}`).setLabel('← Retour').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`bib_leave_${userId}`).setLabel('❌ Partir').setStyle(ButtonStyle.Danger),
    ));
}

// ─── CRAFT — conseils selon le métier du joueur ───────────────────────────────
async function buildCraftAdviceContainer(player, userId) {
  if (!player.profession) {
    return new ContainerBuilder()
      .setAccentColor(0x3498db)
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(
        `🔨 **Conseils de craft**\n\n**Eldric :** *"Ton métier se révélera à toi lors de ta spécialisation, au niveau 10."*`,
      ))
      .addSeparatorComponents(new SeparatorBuilder())
      .addActionRowComponents(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`bib_back_main_${userId}`).setLabel('← Retour').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(`bib_leave_${userId}`).setLabel('❌ Partir').setStyle(ButtonStyle.Danger),
      ));
  }

  const craftLevel = parseInt(player.craft_level) || 1;
  const recipes = RECIPES[player.profession] || [];
  const nextRecipe = recipes.find(r => r.level > craftLevel);

  let body;
  if (!nextRecipe) {
    body = `🔨 **${player.profession}**\n\n**Eldric :** *"Tu maîtrises déjà toutes mes recettes connues pour ton métier. Continue de t'entraîner !"*`;
  } else {
    const matNames = Object.keys(nextRecipe.materials);
    const monsterNames = matNames.map(m => MATERIAL_TO_MONSTER[m]).filter(Boolean);
    let zoneByMonster = {};
    if (monsterNames.length) {
      const { rows } = await pool.query('SELECT name, zone_key FROM monsters WHERE name = ANY($1::text[])', [monsterNames]);
      zoneByMonster = Object.fromEntries(rows.map(r => [r.name, r.zone_key]));
    }

    const matLines = matNames.map(matName => {
      const qty = nextRecipe.materials[matName];
      const monsterName = MATERIAL_TO_MONSTER[matName];
      const zoneKey = monsterName ? zoneByMonster[monsterName] : null;
      const zoneLabel = zoneKey ? ZONE_NAMES[zoneKey] || zoneKey : null;
      const source = monsterName
        ? `drop sur **${monsterName}**${zoneLabel ? ` en **${zoneLabel}**` : ''}`
        : 'source inconnue';
      return `• **${matName}** x${qty} → ${source}`;
    }).join('\n');

    body = `🔨 **${player.profession}**\n` +
      `Voici ce qu'il te faut savoir pour progresser :\n\n` +
      `📜 **Prochaine recette :** ${nextRecipe.name} *(niveau craft requis : ${nextRecipe.level})*\n\n` +
      `**Matériaux nécessaires :**\n${matLines}\n\n` +
      `💡 **Conseil d'Eldric :**\n*"${craftTipFor(player.profession)}"*`;
  }

  return new ContainerBuilder()
    .setAccentColor(0x3498db)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(body))
    .addSeparatorComponents(new SeparatorBuilder())
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`bib_back_main_${userId}`).setLabel('← Retour').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`bib_leave_${userId}`).setLabel('❌ Partir').setStyle(ButtonStyle.Danger),
    ));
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
  if (!rows[0] || !rows[0].class) return interaction.editReply({ content: '⚔️ Tu n\'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !' });
  let player = rows[0];
  let lastBestiaryZone = null;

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
      if (player.level < 10) {
        await interaction.editReply({ ...F, components: [BE("Tu n'es pas encore prêt. Reviens au niveau 10 pour faire ton choix.")] });
        return;
      }
      if (player.spec_chosen && player.specialization) {
        await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [buildSpecDetailContainer(player, userId)] });
        return;
      }
      await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [buildSpecGuideContainer(player, userId)] });
      return;
    }

    if (id === 'bib_craft') {
      const craftContainer = await buildCraftAdviceContainer(player, userId);
      await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [craftContainer] });
      return;
    }

    if (id === 'bib_capture_guide') {
      if (player.specialization !== 'invocateur') return;
      await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [buildCaptureGuideContainer(userId)] });
      return;
    }

    if (id === 'bib_bestiaire') {
      lastBestiaryZone = null;
      await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [buildZoneSelectContainer(player, userId)] });
      return;
    }

    if (id === 'bib_zone_select') {
      const zone = i.values?.[0];
      if (zone && ZONE_NAMES[zone]) {
        lastBestiaryZone = zone;
        const { rows: monsters } = await pool.query(
          'SELECT id, name, emoji, hp, atk, def, trait FROM monsters WHERE zone_key=$1 ORDER BY min_level, name',
          [zone],
        );
        await interaction.editReply({ flags: MessageFlags.IsComponentsV2, files, components: [buildMonsterListContainer(zone, monsters, userId)] });
      }
      return;
    }

    if (id === 'bib_monster_select') {
      const monsterId = parseInt(i.values?.[0], 10);
      if (!monsterId) return;
      const { rows: mRows } = await pool.query('SELECT * FROM monsters WHERE id=$1', [monsterId]);
      const monster = mRows[0];
      if (!monster) return;
      lastBestiaryZone = monster.zone_key;
      const sprite = getSpriteAttachment(SPRITES.monsters[monster.name], `monster_${monster.id}.png`);
      await interaction.editReply({
        flags: MessageFlags.IsComponentsV2,
        files: sprite.files,
        components: [buildMonsterDetailContainer(monster, userId, sprite.thumbnailUrl)],
      });
      return;
    }

    if (id === 'bib_monster_back') {
      const zone = lastBestiaryZone;
      if (!zone) { await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [buildZoneSelectContainer(player, userId)] }); return; }
      const { rows: monsters } = await pool.query(
        'SELECT id, name, emoji, hp, atk, def, trait FROM monsters WHERE zone_key=$1 ORDER BY min_level, name',
        [zone],
      );
      await interaction.editReply({ flags: MessageFlags.IsComponentsV2, files, components: [buildMonsterListContainer(zone, monsters, userId)] });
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
