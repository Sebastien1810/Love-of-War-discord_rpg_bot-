import {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
} from 'discord.js';
import { pool } from '../utils/database.js';
import { CLASSES, calcDamage, getStatBonus, sendTutorialTip } from '../utils/game.js';
import { announceQuestCompletions } from '../utils/quests.js';
import { checkAndUnlockAchievement, updateServerScore } from '../utils/achievements.js';
import {
  activePvpUsers,
  pvpFights,
  challengeCooldowns,
  getRank,
  getPvpStats,
  applyPvpResult,
  buildFighterState,
  processPvpTurn,
  buildPvpEmbed,
} from '../utils/pvp.js';

export const data = new SlashCommandBuilder()
  .setName('duel')
  .setDescription('Défier un autre joueur en combat PVP')
  .addUserOption(o =>
    o.setName('joueur').setDescription('Le joueur à défier').setRequired(true),
  )
  .addIntegerOption(o =>
    o.setName('mise').setDescription('Mise en or (optionnel)').setMinValue(0).setMaxValue(50000),
  );

// ─── HELPERS ─────────────────────────────────────────────────────────────────
function makeEmbed(fight) {
  const d = buildPvpEmbed(fight);
  return new EmbedBuilder().setTitle(d.title).setColor(d.color).setDescription(d.description);
}

function buildCombatRows(fight) {
  const active = fight[fight.currentTurn];
  const skBtns = active.skills.map(s =>
    new ButtonBuilder()
      .setCustomId(`pvp_sk_${s.id}`)
      .setLabel(`${s.emoji} ${s.name}${active.skillCooldowns[s.id] > 0 ? ` (${active.skillCooldowns[s.id]})` : ''}`)
      .setStyle(s.id.endsWith('_ult') ? ButtonStyle.Success : ButtonStyle.Primary)
      .setDisabled(active.skillCooldowns[s.id] > 0 || (s.id.endsWith('_ult') && active.ultUsed)),
  );
  const allBtns = [
    new ButtonBuilder().setCustomId('pvp_atk').setLabel('⚔️ Attaquer').setStyle(ButtonStyle.Secondary),
    ...skBtns,
    new ButtonBuilder().setCustomId('pvp_forfeit').setLabel('🏳️ Abandonner').setStyle(ButtonStyle.Danger),
  ];
  const rows = [];
  for (let i = 0; i < allBtns.length; i += 5)
    rows.push(new ActionRowBuilder().addComponents(allBtns.slice(i, i + 5)));
  return rows;
}

// ─── TURN LOGIC ──────────────────────────────────────────────────────────────
async function doTurn(fight, skillId) {
  const attackerKey = fight.currentTurn;
  const defKey = attackerKey === 'p1' ? 'p2' : 'p1';
  const attacker = fight[attackerKey];
  const defender = fight[defKey];

  // Stunned: skip this turn
  if (attacker.stunned > 0) {
    attacker.stunned--;
    fight.combatLog.push(`Tour ${fight.turnCount + 1} ⏳ **${attacker.player.username}** est étourdi — tour passé !`);
    fight.turnCount++;
    fight.currentTurn = defKey;
    return checkEnd(fight);
  }

  // Basic attack if no skill
  let pdmg, effectDesc = '', extraLog = '';
  if (!skillId) {
    const enrageMult = getStatBonus(attacker.weapon, attacker.armor, 'enrage_self', attacker.accessory) > 0 && attacker.hp / attacker.maxHp < 0.3 ? 1.2 : 1;
    pdmg = Math.max(1, calcDamage(Math.floor(attacker.atk * enrageMult), defender.def));
    defender.hp = Math.max(0, defender.hp - pdmg);
    // Lifesteal from item
    const lifesteal = getStatBonus(attacker.weapon, attacker.armor, 'lifesteal', attacker.accessory);
    if (lifesteal > 0) attacker.hp = Math.min(attacker.hp + Math.floor(pdmg * lifesteal / 100), attacker.maxHp);
  } else {
    const result = processPvpTurn(fight, attackerKey, skillId);
    pdmg = result.pdmg;
    effectDesc = result.effectDesc;
    extraLog = result.extraLog;
  }

  const sk = skillId ? attacker.skills.find(s => s.id === skillId) : null;
  const actionLabel = sk ? `${sk.emoji} **${sk.name}**` : '⚔️ Attaque';
  let log = `Tour ${fight.turnCount + 1} — **${attacker.player.username}** ${actionLabel} → **${pdmg}** dmg`;
  if (effectDesc) log += ` | ${effectDesc}`;
  if (extraLog) log += ` | ${extraLog}`;
  fight.combatLog.push(log);
  fight.turnCount++;
  fight.currentTurn = defKey;

  return checkEnd(fight);
}

function checkEnd(fight) {
  const { p1, p2, turnCount } = fight;
  if (p1.hp <= 0 && p2.hp <= 0) return { isDraw: true };
  if (p2.hp <= 0) return { winnerId: fight.p1Id, loserId: fight.p2Id };
  if (p1.hp <= 0) return { winnerId: fight.p2Id, loserId: fight.p1Id };
  if (turnCount >= 20) return { isDraw: true };
  return null;
}

// ─── END FIGHT ────────────────────────────────────────────────────────────────
async function endFight(msg, fight, collector, result) {
  if (fight.phase === 'ended') return;
  fight.phase = 'ended';
  if (fight.timeoutHandle) clearTimeout(fight.timeoutHandle);
  collector?.stop('ended');
  activePvpUsers.delete(fight.p1Id);
  activePvpUsers.delete(fight.p2Id);
  pvpFights.delete(fight.id);

  const { isDraw, winnerId, loserId, forfeited } = result;
  const { questCompletions } = await applyPvpResult({ p1Id: fight.p1Id, p2Id: fight.p2Id, winnerId, loserId, isDraw, mise: fight.mise, forfeited });

  let title, color, desc;
  if (isDraw) {
    title = '🤝 Match Nul !';
    color = 0x95a5a6;
    desc = [
      `**${fight.turnCount}** tours sans vainqueur.`,
      `Les deux joueurs gagnent **+5** points PVP.`,
      fight.mise > 0 ? '💰 La mise est remboursée.' : '',
      '',
      fight.combatLog.slice(-3).join('\n'),
    ].filter(Boolean).join('\n');
  } else {
    const winPlayer = winnerId === fight.p1Id ? fight.p1 : fight.p2;
    const losePlayer = loserId === fight.p1Id ? fight.p1 : fight.p2;
    if (forfeited) {
      title = `🏳️ Abandon — ${losePlayer.player.username} a fui !`;
      color = 0xe74c3c;
      desc = [
        `**${winPlayer.player.username}** remporte le duel par forfait.`,
        `${winPlayer.player.username} : **+25** pts | ${losePlayer.player.username} : **-30** pts`,
        fight.mise > 0 ? `💰 **${fight.mise}** or transféré !` : '',
      ].filter(Boolean).join('\n');
    } else {
      title = `🏆 ${winPlayer.player.username} remporte le duel !`;
      color = 0x2ecc71;
      desc = [
        fight.combatLog.slice(-3).join('\n'),
        '',
        `🏆 **${winPlayer.player.username}** : **+25** pts PVP`,
        `😞 **${losePlayer.player.username}** : **-15** pts PVP`,
        fight.mise > 0 ? `💰 **${fight.mise}** or remporté !` : '',
      ].filter(Boolean).join('\n');
    }
  }

  await msg.edit({
    embeds: [new EmbedBuilder().setTitle(title).setColor(color).setDescription(desc)],
    components: [],
  }).catch(() => {});
  await announceQuestCompletions(msg.channel, questCompletions);
  // Succès PVP
  if (!isDraw && winnerId) {
    const _gIdDuel = msg.channel?.guildId;
    await checkAndUnlockAchievement(winnerId, 'win_pvp', 1, _gIdDuel, msg.channel).catch(() => {});
    await updateServerScore(_gIdDuel, 'server_pvp_wins', 1).catch(() => {});
    const pvpSt = await getPvpStats(winnerId).catch(() => null);
    if (pvpSt?.points >= 300) {
      await checkAndUnlockAchievement(winnerId, 'reach_pvp_rank', pvpSt.points, _gIdDuel, msg.channel).catch(() => {});
    }
  }
}

// ─── EXECUTE ──────────────────────────────────────────────────────────────────
export async function execute(interaction) {
  await interaction.deferReply();
  const cId = interaction.user.id;
  const target = interaction.options.getUser('joueur');
  const dId = target.id;
  const mise = interaction.options.getInteger('mise') || 0;

  // Validations de base
  if (dId === cId) return interaction.editReply('❌ Tu ne peux pas te défier toi-même !');
  if (target.bot) return interaction.editReply('❌ Impossible de défier un bot.');
  if (activePvpUsers.has(cId)) return interaction.editReply('❌ Tu es déjà en combat PVP ! Termine ton duel en cours.');
  if (activePvpUsers.has(dId)) return interaction.editReply(`❌ **${target.username}** est déjà en duel !`);

  const [{ rows: cRows }, { rows: dRows }] = await Promise.all([
    pool.query('SELECT * FROM players WHERE user_id=$1', [cId]),
    pool.query('SELECT * FROM players WHERE user_id=$1', [dId]),
  ]);
  if (!cRows[0] || !cRows[0].class) return interaction.editReply('⚔️ Tu n\'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !');
  if (!dRows[0] || !dRows[0].class) return interaction.editReply(`❌ **${target.username}** n'a pas de personnage valide.`);

  const challenger = cRows[0];
  if (mise > 0 && challenger.gold < mise)
    return interaction.editReply(`❌ Pas assez d'or ! Tu as **${challenger.gold}** or, la mise est **${mise}**.`);

  // Cooldown anti-spam (5 min même paire)
  const cdKey = `${cId}-${dId}`;
  const lastCd = challengeCooldowns.get(cdKey);
  if (lastCd && Date.now() - lastCd < 5 * 60 * 1000) {
    const rem = Math.ceil((300000 - (Date.now() - lastCd)) / 1000);
    return interaction.editReply(`❌ Tu as déjà défié **${target.username}** récemment. Attends **${rem}s**.`);
  }

  const [cStats, dStats] = await Promise.all([getPvpStats(cId), getPvpStats(dId)]);
  const cRank = getRank(cStats.points);
  const dRank = getRank(dStats.points);
  const cls1 = CLASSES[challenger.class] || CLASSES.warrior;
  const cls2 = CLASSES[dRows[0].class] || CLASSES.warrior;

  // Embed du défi
  const challengeEmbed = new EmbedBuilder()
    .setTitle('⚔️ Défi PVP !')
    .setColor(cls1.color)
    .setDescription([
      `${cls1.emoji} **${challenger.username}** (Niv.**${challenger.level}**) te défie en duel !`,
      `${cRank.emoji} ${cRank.name} — ${cStats.wins}V/${cStats.losses}D | 🔥 Série : ${cStats.streak}`,
      '',
      `Tu joues : ${cls2.emoji} **${dRows[0].username}** (Niv.**${dRows[0].level}**) ${dRank.emoji} ${dRank.name}`,
      '',
      mise > 0 ? `💰 Mise proposée : **${mise}** or` : '💰 Duel sans mise',
      '',
      `<@${dId}> — Tu as **60 secondes** pour répondre.`,
    ].join('\n'));

  const challengeRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('pvp_accept').setLabel('⚔️ Accepter').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('pvp_decline').setLabel('❌ Refuser').setStyle(ButtonStyle.Danger),
  );

  const msg = await interaction.editReply({ embeds: [challengeEmbed], components: [challengeRow] });

  // Verrous pendant l'attente
  activePvpUsers.add(cId);
  challengeCooldowns.set(cdKey, Date.now());

  // Attendre la réponse du défenseur
  let response;
  try {
    response = await msg.awaitMessageComponent({
      componentType: ComponentType.Button,
      filter: b => b.user.id === dId,
      time: 60000,
    });
  } catch {
    activePvpUsers.delete(cId);
    return interaction.editReply({
      embeds: [new EmbedBuilder().setColor(0x95a5a6).setDescription(`⏱️ **${target.username}** n'a pas répondu dans les temps. Défi annulé.`)],
      components: [],
    });
  }

  if (response.customId === 'pvp_decline') {
    activePvpUsers.delete(cId);
    return response.update({
      embeds: [new EmbedBuilder().setColor(0xe74c3c).setDescription(`❌ **${target.username}** a refusé le défi.`)],
      components: [],
    });
  }

  await response.deferUpdate();

  // Re-vérifications post-acceptation
  if (activePvpUsers.has(dId)) {
    activePvpUsers.delete(cId);
    return interaction.editReply({ content: `❌ **${target.username}** est maintenant en combat.`, embeds: [], components: [] });
  }
  const { rows: dFresh } = await pool.query('SELECT * FROM players WHERE user_id=$1', [dId]);
  if (mise > 0 && dFresh[0].gold < mise) {
    activePvpUsers.delete(cId);
    return interaction.editReply({ content: `❌ **${target.username}** n'a pas assez d'or pour la mise.`, embeds: [], components: [] });
  }

  activePvpUsers.add(dId);

  // Tutorial tip — premier duel PVP
  await sendTutorialTip(cId, 'first_pvp', interaction.channel, "Tu viens d'entrer dans l'arène ! Le PVP te permet de gagner des points de rang. Consulte **/arene** pour voir ton classement.").catch(() => {});

  // Construction des états de combat
  const [p1State, p2State] = await Promise.all([
    buildFighterState(challenger),
    buildFighterState(dFresh[0]),
  ]);

  const fightId = `${cId}-${dId}-${Date.now()}`;
  const firstTurn = Math.random() < 0.5 ? 'p1' : 'p2';
  const fight = {
    id: fightId,
    p1: p1State, p2: p2State,
    p1Id: cId, p2Id: dId,
    currentTurn: firstTurn,
    turnCount: 0,
    combatLog: [
      `⚔️ **${p1State.player.username}** vs **${p2State.player.username}** — Que le meilleur gagne !`,
      `🎲 **${(firstTurn === 'p1' ? p1State : p2State).player.username}** commence !`,
    ],
    mise,
    phase: 'combat',
    timeoutHandle: null,
  };
  pvpFights.set(fightId, fight);

  await msg.edit({ embeds: [makeEmbed(fight)], components: buildCombatRows(fight) });

  // ── COLLECTOR COMBAT ─────────────────────────────────────────────────────
  const collector = msg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    filter: b => b.user.id === cId || b.user.id === dId,
    time: 90000 * 22, // marge max
  });

  function startTurnTimer() {
    if (fight.timeoutHandle) clearTimeout(fight.timeoutHandle);
    fight.timeoutHandle = setTimeout(async () => {
      if (fight.phase !== 'combat') return;
      // Auto-attaque basique pour le joueur actif
      const result = await doTurn(fight, null);
      const last = fight.combatLog[fight.combatLog.length - 1];
      fight.combatLog[fight.combatLog.length - 1] = last + ' ⏱️ (auto)';
      if (result) {
        await endFight(msg, fight, collector, result);
      } else {
        await msg.edit({ embeds: [makeEmbed(fight)], components: buildCombatRows(fight) }).catch(() => {});
        startTurnTimer();
      }
    }, 90000);
  }

  startTurnTimer();

  collector.on('collect', async btn => {
    if (fight.phase !== 'combat') return btn.deferUpdate().catch(() => {});
    const activeId = fight.currentTurn === 'p1' ? cId : dId;

    // Mauvais joueur
    if (btn.user.id !== activeId) {
      return btn.reply({ content: '⏳ Ce n\'est pas votre tour !', ephemeral: true });
    }

    // Abandon
    if (btn.customId === 'pvp_forfeit') {
      await btn.deferUpdate();
      return endFight(msg, fight, collector, {
        winnerId: btn.user.id === cId ? dId : cId,
        loserId: btn.user.id,
        forfeited: true,
      });
    }

    await btn.deferUpdate();
    if (fight.timeoutHandle) clearTimeout(fight.timeoutHandle);

    const skillId = btn.customId === 'pvp_atk' ? null : btn.customId.replace('pvp_sk_', '');
    const result = await doTurn(fight, skillId);

    if (result) {
      await endFight(msg, fight, collector, result);
    } else {
      await msg.edit({ embeds: [makeEmbed(fight)], components: buildCombatRows(fight) }).catch(() => {});
      startTurnTimer();
    }
  });

  collector.on('end', async (_, reason) => {
    if (reason !== 'ended' && fight.phase === 'combat') {
      await endFight(msg, fight, null, { isDraw: true });
    }
  });
}
