import {
  SlashCommandBuilder,
  EmbedBuilder,
  AttachmentBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
} from 'discord.js';
import { pool, getPlayer } from '../utils/database.js';
import { CLASSES, SPEC_BRANCHES, SPRITES, getSpriteAttachment, calcDamage } from '../utils/game.js';
import { activePvpUsers, processPvpTurn, buildPvpEmbed } from '../utils/pvp.js';
import {
  NPC_CONFIG,
  getNpc,
  getDialogue,
  pickDialogueContext,
  buildNpcFighterState,
  getNpcAiAction,
  applyNpcDuelResult,
} from '../utils/npc_adventurers.js';
import { buildFighterState, getPvpStats } from '../utils/pvp.js';

// ─── HELPERS COMMUNS ─────────────────────────────────────────────────────────
const NPC_CHOICES = [
  { name: 'Aldric le Vagabond', value: 'aldric' },
  { name: 'Seïla la Rôdeuse',   value: 'seila'  },
  { name: 'Morvyn le Proscrit', value: 'morvyn' },
];

function npcOption(sc) {
  return sc.addStringOption(o =>
    o.setName('aventurier').setDescription('L\'aventurier').setRequired(true).addChoices(...NPC_CHOICES),
  );
}

export const data = new SlashCommandBuilder()
  .setName('npc')
  .setDescription('Interagir avec les aventuriers du royaume')
  .addSubcommand(sc => npcOption(sc.setName('parler').setDescription('Parler à un aventurier')))
  .addSubcommand(sc => npcOption(sc.setName('profil').setDescription('Voir le profil d\'un aventurier')))
  .addSubcommand(sc => npcOption(sc.setName('duel').setDescription('Défier un aventurier en combat')));

// ─── PROFIL ──────────────────────────────────────────────────────────────────
function buildProfileEmbed(npc, cfg) {
  const cls     = CLASSES[npc.class] || CLASSES.warrior;
  const specBranch = npc.specialization && SPEC_BRANCHES[npc.class]
    ? Object.values(SPEC_BRANCHES[npc.class]).find(s => s.name?.toLowerCase() === npc.specialization)
    : null;
  const specName = specBranch?.name ?? npc.specialization ?? '—';

  const lastFarm = npc.last_farm
    ? `il y a ${Math.floor((Date.now() - new Date(npc.last_farm).getTime()) / 60000)} min`
    : 'jamais';

  return new EmbedBuilder()
    .setTitle(`${cfg.emoji} ${npc.name}`)
    .setColor(cfg.color)
    .setDescription(`*"${cfg.signature}"*`)
    .addFields(
      { name: '📊 Niveau & Classe', value: `Niv.**${npc.level}** ${cls.emoji} ${cls.name}${npc.specialization ? ` › **${npc.specialization}**` : ''}`, inline: false },
      { name: '❤️ HP', value: `${npc.hp}/${npc.max_hp}`, inline: true },
      { name: '⚔️ ATK', value: `${npc.atk}`, inline: true },
      { name: '🛡️ DEF', value: `${npc.def}`, inline: true },
      { name: '💀 Kills',  value: `${npc.kills}`,   inline: true },
      { name: '☠️ Morts',  value: `${npc.deaths}`,  inline: true },
      { name: '🔥 Série',  value: `${npc.current_streak} (max ${npc.win_streak})`, inline: true },
      { name: '🌾 Farm',   value: `${npc.farm_count} cycles — ${lastFarm}`, inline: true },
      { name: '💰 Or',     value: `${npc.gold}`, inline: true },
    );
}

// ─── PARLER ──────────────────────────────────────────────────────────────────
async function handleParler(interaction, npcId) {
  const npc = await getNpc(npcId);
  if (!npc) return interaction.editReply('❌ Aventurier introuvable en base de données.');
  const cfg = NPC_CONFIG[npcId];

  // Sélection du contexte
  let ctx = pickDialogueContext(npc);
  if (npcId === 'morvyn' && ctx === 'low') {
    // 60% chance que Morvyn soit "inactif" en dialogue si farm_count = 0
    if (npc.farm_count === 0 && Math.random() < 0.6) ctx = 'inactive';
  }

  const line = getDialogue(npcId, ctx, npc);
  const cls  = CLASSES[npc.class] || CLASSES.warrior;
  const { files: npcFiles, thumbnailUrl: npcThumb } = getSpriteAttachment(SPRITES.npcs[npcId], `${npcId}.png`);

  const embed = new EmbedBuilder()
    .setTitle(`${cfg.emoji} ${npc.name} — Niv.${npc.level}`)
    .setColor(cfg.color)
    .setDescription(`> ${line}`)
    .addFields({ name: '​', value: `${cls.emoji} ${cls.name}${npc.specialization ? ` › ${npc.specialization}` : ''} | 💀 ${npc.kills} kills | 🔥 Série : ${npc.current_streak}` });
  if (npcThumb) embed.setThumbnail(npcThumb);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('npc_duel').setLabel('⚔️ Défier en duel').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('npc_profil').setLabel('📊 Voir le profil').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('npc_quit').setLabel('❌ Partir').setStyle(ButtonStyle.Secondary),
  );

  const msg = await interaction.editReply({ embeds: [embed], files: npcFiles, components: [row] });

  const collector = msg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    filter: b => b.user.id === interaction.user.id,
    time: 60000,
  });

  collector.on('collect', async btn => {
    if (btn.customId === 'npc_quit') {
      await btn.update({ embeds: [embed.setFooter({ text: '*(tu tournes les talons et t\'éloignes)*' })], components: [] });
      return collector.stop();
    }
    if (btn.customId === 'npc_profil') {
      await btn.update({ embeds: [buildProfileEmbed(npc, cfg)], components: [row] });
      return;
    }
    if (btn.customId === 'npc_duel') {
      await btn.deferUpdate();
      collector.stop();
      await startNpcDuel(interaction, msg, npcId, npc);
    }
  });

  collector.on('end', (_, reason) => {
    if (reason === 'time') msg.edit({ components: [] }).catch(() => {});
  });
}

// ─── DUEL NPC ─────────────────────────────────────────────────────────────────
function makeNpcDuelEmbed(fight) {
  const d = buildPvpEmbed(fight);
  return new EmbedBuilder().setTitle(d.title).setColor(d.color).setDescription(d.description);
}

function buildPlayerRows(fight) {
  const active = fight[fight.currentTurn];
  const skBtns = active.skills.map(s =>
    new ButtonBuilder()
      .setCustomId(`nduel_sk_${s.id}`)
      .setLabel(`${s.emoji} ${s.name}${active.skillCooldowns[s.id] > 0 ? ` (${active.skillCooldowns[s.id]})` : ''}`)
      .setStyle(s.id.endsWith('_ult') ? ButtonStyle.Success : ButtonStyle.Primary)
      .setDisabled(active.skillCooldowns[s.id] > 0 || (s.id.endsWith('_ult') && active.ultUsed)),
  );
  const allBtns = [
    new ButtonBuilder().setCustomId('nduel_atk').setLabel('⚔️ Attaquer').setStyle(ButtonStyle.Secondary),
    ...skBtns,
    new ButtonBuilder().setCustomId('nduel_flee').setLabel('🏃 Fuir').setStyle(ButtonStyle.Danger),
  ];
  const rows = [];
  for (let i = 0; i < allBtns.length; i += 5)
    rows.push(new ActionRowBuilder().addComponents(allBtns.slice(i, i + 5)));
  return rows;
}

function checkNpcFightEnd(fight) {
  const { p1, p2, turnCount } = fight;
  if (p1.hp <= 0 && p2.hp <= 0) return { isDraw: true };
  if (p2.hp <= 0) return { playerWon: true };
  if (p1.hp <= 0) return { playerWon: false };
  if (turnCount >= 20) return { isDraw: true };
  return null;
}

async function doPlayerTurn(fight, skillId) {
  const { p1: player, p2: npcF } = fight;

  if (player.stunned > 0) {
    player.stunned--;
    fight.combatLog.push(`Tour ${fight.turnCount + 1} ⏳ **${player.player.username}** est étourdi !`);
    fight.turnCount++;
    fight.currentTurn = 'p2';
    return checkNpcFightEnd(fight);
  }

  let pdmg, effectDesc = '', extraLog = '';
  if (!skillId) {
    pdmg = Math.max(1, calcDamage(player.atk, npcF.def));
    npcF.hp = Math.max(0, npcF.hp - pdmg);
  } else {
    const res = processPvpTurn(fight, 'p1', skillId);
    pdmg = res.pdmg; effectDesc = res.effectDesc; extraLog = res.extraLog;
  }
  const sk = skillId ? player.skills.find(s => s.id === skillId) : null;
  const label = sk ? `${sk.emoji} **${sk.name}**` : '⚔️ Attaque';
  let log = `Tour ${fight.turnCount + 1} — **${player.player.username}** ${label} → **${pdmg}** dmg`;
  if (effectDesc) log += ` | ${effectDesc}`;
  fight.combatLog.push(log);
  fight.turnCount++;
  fight.currentTurn = 'p2';
  return checkNpcFightEnd(fight);
}

async function doNpcTurn(fight, npcId) {
  const { p2: npcF, p1: player } = fight;

  if (npcF.stunned > 0) {
    npcF.stunned--;
    fight.combatLog.push(`Tour ${fight.turnCount + 1} ⏳ **${npcF.player.username}** est étourdi !`);
    fight.turnCount++;
    fight.currentTurn = 'p1';
    return checkNpcFightEnd(fight);
  }

  const skillId = getNpcAiAction(npcId, npcF);
  let pdmg, effectDesc = '';
  if (!skillId) {
    pdmg = Math.max(1, calcDamage(npcF.atk, player.def));
    player.hp = Math.max(0, player.hp - pdmg);
  } else {
    const res = processPvpTurn(fight, 'p2', skillId);
    pdmg = res.pdmg; effectDesc = res.effectDesc;
  }
  const sk = skillId ? npcF.skills.find(s => s.id === skillId) : null;
  const label = sk ? `${sk.emoji} **${sk.name}**` : '⚔️ Attaque';
  let log = `Tour ${fight.turnCount + 1} — **${npcF.player.username}** ${label} → **${pdmg}** dmg`;
  if (effectDesc) log += ` | ${effectDesc}`;
  fight.combatLog.push(log);
  fight.turnCount++;
  fight.currentTurn = 'p1';
  return checkNpcFightEnd(fight);
}

async function startNpcDuel(interaction, msg, npcId, npc) {
  const userId = interaction.user.id;
  const cfg = NPC_CONFIG[npcId];

  if (activePvpUsers.has(userId))
    return msg.edit({ content: '❌ Tu es déjà en combat !', embeds: [], components: [] });
  if (activePvpUsers.has(npcId))
    return msg.edit({ content: `❌ **${npc.name}** est déjà en combat contre quelqu'un d'autre !`, embeds: [], components: [] });

  const { rows } = await pool.query('SELECT * FROM players WHERE user_id=$1', [userId]);
  if (!rows[0]) return msg.edit({ content: '❌ Pas de personnage — utilise `/start` !', embeds: [], components: [] });
  const player = rows[0];

  // Créer pvp_stats si absent
  await pool.query('INSERT INTO pvp_stats (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [userId]);

  activePvpUsers.add(userId);
  activePvpUsers.add(npcId);

  const [p1State, p2State] = await Promise.all([
    buildFighterState(player),
    buildNpcFighterState(npc),
  ]);

  const fight = {
    id: `${userId}-${npcId}-${Date.now()}`,
    p1: p1State, p2: p2State,
    p1Id: userId, p2Id: npcId,
    currentTurn: 'p1',
    turnCount: 0,
    combatLog: [
      `⚔️ **${player.username}** défie **${npc.name}** (Niv.${npc.level}) !`,
      `${cfg.emoji} *"${cfg.signature}"*`,
    ],
    mise: 0,
    phase: 'combat',
    timeoutHandle: null,
  };

  await msg.edit({ embeds: [makeNpcDuelEmbed(fight)], components: buildPlayerRows(fight) });

  async function endNpcFight(result) {
    if (fight.phase === 'ended') return;
    fight.phase = 'ended';
    if (fight.timeoutHandle) clearTimeout(fight.timeoutHandle);
    activePvpUsers.delete(userId);
    activePvpUsers.delete(npcId);

    const { playerWon, isDraw } = result;
    if (!isDraw) await applyNpcDuelResult(userId, playerWon);

    const ctxKey = isDraw ? null : (playerWon ? 'duelwin' : 'duelloss');
    const npcQuote = ctxKey ? getDialogue(npcId, ctxKey, npc) : null;

    let title, color, desc;
    if (isDraw) {
      title = '🤝 Match Nul !';
      color = 0x95a5a6;
      desc  = `Le combat s'achève sans vainqueur après **${fight.turnCount}** tours.`;
    } else if (playerWon) {
      title = `🏆 Victoire contre ${npc.name} !`;
      color = 0x2ecc71;
      desc  = [
        fight.combatLog.slice(-2).join('\n'),
        '',
        `Tu remportes **+15 pts PVP** !`,
        npcQuote ? `\n${cfg.emoji} *"${npcQuote}"*` : '',
      ].join('\n');
    } else {
      title = `💀 Défaite contre ${npc.name}...`;
      color = 0xe74c3c;
      desc  = [
        fight.combatLog.slice(-2).join('\n'),
        '',
        `Tu perds **-10 pts PVP**.`,
        npcQuote ? `\n${cfg.emoji} *"${npcQuote}"*` : '',
      ].join('\n');
    }

    await msg.edit({
      embeds: [new EmbedBuilder().setTitle(title).setColor(color).setDescription(desc)],
      components: [],
    }).catch(() => {});
  }

  const collector = msg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    filter: b => b.user.id === userId,
    time: 90000 * 22,
  });

  function startTimer() {
    if (fight.timeoutHandle) clearTimeout(fight.timeoutHandle);
    fight.timeoutHandle = setTimeout(async () => {
      if (fight.phase !== 'combat') return;
      // Auto-attaque joueur
      let result = await doPlayerTurn(fight, null);
      if (!result) result = await doNpcTurn(fight, npcId);
      if (result) {
        await endNpcFight(result);
      } else {
        await msg.edit({ embeds: [makeNpcDuelEmbed(fight)], components: buildPlayerRows(fight) }).catch(() => {});
        startTimer();
      }
    }, 90000);
  }

  startTimer();

  collector.on('collect', async btn => {
    if (fight.phase !== 'combat') return btn.deferUpdate().catch(() => {});
    await btn.deferUpdate();
    if (fight.timeoutHandle) clearTimeout(fight.timeoutHandle);

    if (btn.customId === 'nduel_flee') {
      return endNpcFight({ playerWon: false });
    }

    const skillId = btn.customId === 'nduel_atk' ? null : btn.customId.replace('nduel_sk_', '');

    // Tour joueur
    let result = await doPlayerTurn(fight, skillId);
    if (result) return endNpcFight(result);

    // Tour NPC immédiat
    result = await doNpcTurn(fight, npcId);
    if (result) return endNpcFight(result);

    await msg.edit({ embeds: [makeNpcDuelEmbed(fight)], components: buildPlayerRows(fight) }).catch(() => {});
    startTimer();
  });

  collector.on('end', async (_, reason) => {
    if (reason !== 'ended' && fight.phase === 'combat') {
      await endNpcFight({ isDraw: true });
    }
  });
}

// ─── EXECUTE ──────────────────────────────────────────────────────────────────
export async function execute(interaction) {
  await interaction.deferReply();

  const player = await getPlayer(interaction.user.id);
  if (!player || !player.class) {
    return interaction.editReply('⚔️ Tu n\'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !');
  }

  const sub   = interaction.options.getSubcommand();
  const npcId = interaction.options.getString('aventurier');
  const cfg   = NPC_CONFIG[npcId];
  if (!cfg) return interaction.editReply('❌ Aventurier inconnu.');

  if (sub === 'profil') {
    const npc = await getNpc(npcId);
    if (!npc) return interaction.editReply('❌ Aventurier introuvable.');
    return interaction.editReply({ embeds: [buildProfileEmbed(npc, cfg)] });
  }

  if (sub === 'parler') return handleParler(interaction, npcId);

  if (sub === 'duel') {
    const npc = await getNpc(npcId);
    if (!npc) return interaction.editReply('❌ Aventurier introuvable.');
    const msg = await interaction.fetchReply();
    return startNpcDuel(interaction, msg, npcId, npc);
  }
}
