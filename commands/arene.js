import {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
} from 'discord.js';
import { pool } from '../utils/database.js';
import { CLASSES, calcDamage, getStatBonus } from '../utils/game.js';
import { announceQuestCompletions } from '../utils/quests.js';
import { checkAndUnlockAchievement, updateServerScore } from '../utils/achievements.js';
import {
  activePvpUsers,
  matchmakingQueue,
  pvpFights,
  getRank,
  getPvpStats,
  applyPvpResult,
  buildFighterState,
  processPvpTurn,
  buildPvpEmbed,
} from '../utils/pvp.js';

export const data = new SlashCommandBuilder()
  .setName('arene')
  .setDescription('Classement PVP et recherche d\'adversaire');

// ─── HELPERS (mêmes que duel.js) ─────────────────────────────────────────────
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

async function doTurn(fight, skillId) {
  const attackerKey = fight.currentTurn;
  const defKey = attackerKey === 'p1' ? 'p2' : 'p1';
  const attacker = fight[attackerKey];
  const defender = fight[defKey];

  if (attacker.stunned > 0) {
    attacker.stunned--;
    fight.combatLog.push(`Tour ${fight.turnCount + 1} ⏳ **${attacker.player.username}** est étourdi — tour passé !`);
    fight.turnCount++;
    fight.currentTurn = defKey;
    return checkEnd(fight);
  }

  let pdmg, effectDesc = '', extraLog = '';
  if (!skillId) {
    const enrageMult = getStatBonus(attacker.weapon, attacker.armor, 'enrage_self', attacker.accessory) > 0 && attacker.hp / attacker.maxHp < 0.3 ? 1.2 : 1;
    pdmg = Math.max(1, calcDamage(Math.floor(attacker.atk * enrageMult), defender.def));
    defender.hp = Math.max(0, defender.hp - pdmg);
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
    desc = [`**${fight.turnCount}** tours sans vainqueur. **+5** points chacun.`, '', fight.combatLog.slice(-2).join('\n')].join('\n');
  } else {
    const winPlayer = winnerId === fight.p1Id ? fight.p1 : fight.p2;
    const losePlayer = loserId === fight.p1Id ? fight.p1 : fight.p2;
    if (forfeited) {
      title = `🏳️ Abandon — ${losePlayer.player.username} a fui !`;
      color = 0xe74c3c;
      desc = [`**${winPlayer.player.username}** gagne par forfait.`, `+25 pts / -30 pts`, fight.mise > 0 ? `💰 **${fight.mise}** or transféré !` : ''].filter(Boolean).join('\n');
    } else {
      title = `🏆 ${winPlayer.player.username} remporte le duel !`;
      color = 0x2ecc71;
      desc = [fight.combatLog.slice(-2).join('\n'), '', `🏆 **${winPlayer.player.username}** : **+25** pts`, `😞 **${losePlayer.player.username}** : **-15** pts`, fight.mise > 0 ? `💰 **${fight.mise}** or !` : ''].filter(Boolean).join('\n');
    }
  }
  await msg.edit({
    embeds: [new EmbedBuilder().setTitle(title).setColor(color).setDescription(desc)],
    components: [],
  }).catch(() => {});
  await announceQuestCompletions(msg.channel, questCompletions);
  // Succès PVP
  if (!isDraw && winnerId) {
    const _gIdPvp = msg.channel?.guildId;
    await checkAndUnlockAchievement(winnerId, 'win_pvp', 1, _gIdPvp, msg.channel).catch(() => {});
    await updateServerScore(_gIdPvp, 'server_pvp_wins', 1).catch(() => {});
    const pvpSt = await getPvpStats(winnerId).catch(() => null);
    if (pvpSt?.points >= 300) {
      await checkAndUnlockAchievement(winnerId, 'reach_pvp_rank', pvpSt.points, _gIdPvp, msg.channel).catch(() => {});
    }
  }
}

// ─── DÉMARRER UN COMBAT DEPUIS L'ARÈNE ───────────────────────────────────────
async function startAreneFight(channel, p1Data, p2Data, mise = 0) {
  const { player: pl1 } = p1Data;
  const { player: pl2 } = p2Data;

  activePvpUsers.add(pl1.user_id);
  activePvpUsers.add(pl2.user_id);

  const [p1State, p2State] = await Promise.all([buildFighterState(pl1), buildFighterState(pl2)]);
  const fightId = `${pl1.user_id}-${pl2.user_id}-${Date.now()}`;
  const firstTurn = Math.random() < 0.5 ? 'p1' : 'p2';
  const fight = {
    id: fightId,
    p1: p1State, p2: p2State,
    p1Id: pl1.user_id, p2Id: pl2.user_id,
    currentTurn: firstTurn,
    turnCount: 0,
    combatLog: [
      `⚔️ **${pl1.username}** vs **${pl2.username}** — Match d'arène !`,
      `🎲 **${(firstTurn === 'p1' ? p1State : p2State).player.username}** commence !`,
    ],
    mise,
    phase: 'combat',
    timeoutHandle: null,
  };
  pvpFights.set(fightId, fight);

  const msg = await channel.send({ embeds: [makeEmbed(fight)], components: buildCombatRows(fight) });

  const collector = msg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    filter: b => b.user.id === pl1.user_id || b.user.id === pl2.user_id,
    time: 90000 * 22,
  });

  function startTimer() {
    if (fight.timeoutHandle) clearTimeout(fight.timeoutHandle);
    fight.timeoutHandle = setTimeout(async () => {
      if (fight.phase !== 'combat') return;
      const result = await doTurn(fight, null);
      const last = fight.combatLog[fight.combatLog.length - 1];
      fight.combatLog[fight.combatLog.length - 1] = last + ' ⏱️';
      if (result) await endFight(msg, fight, collector, result);
      else { await msg.edit({ embeds: [makeEmbed(fight)], components: buildCombatRows(fight) }).catch(() => {}); startTimer(); }
    }, 90000);
  }
  startTimer();

  collector.on('collect', async btn => {
    if (fight.phase !== 'combat') return btn.deferUpdate().catch(() => {});
    const activeId = fight.currentTurn === 'p1' ? pl1.user_id : pl2.user_id;
    if (btn.user.id !== activeId) return btn.reply({ content: '⏳ Ce n\'est pas votre tour !', ephemeral: true });
    if (btn.customId === 'pvp_forfeit') {
      await btn.deferUpdate();
      return endFight(msg, fight, collector, { winnerId: btn.user.id === pl1.user_id ? pl2.user_id : pl1.user_id, loserId: btn.user.id, forfeited: true });
    }
    await btn.deferUpdate();
    clearTimeout(fight.timeoutHandle);
    const skillId = btn.customId === 'pvp_atk' ? null : btn.customId.replace('pvp_sk_', '');
    const result = await doTurn(fight, skillId);
    if (result) await endFight(msg, fight, collector, result);
    else { await msg.edit({ embeds: [makeEmbed(fight)], components: buildCombatRows(fight) }).catch(() => {}); startTimer(); }
  });

  collector.on('end', async (_, reason) => {
    if (reason !== 'ended' && fight.phase === 'combat') await endFight(msg, fight, null, { isDraw: true });
  });
}

// ─── EXECUTE ──────────────────────────────────────────────────────────────────
export async function execute(interaction) {
  await interaction.deferReply();
  const userId = interaction.user.id;

  const { rows } = await pool.query('SELECT * FROM players WHERE user_id=$1', [userId]);
  if (!rows[0] || !rows[0].class) return interaction.editReply('⚔️ Tu n\'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !');
  const player = rows[0];

  const stats = await getPvpStats(userId);
  const rank = getRank(stats.points);
  const cls = CLASSES[player.class] || CLASSES.warrior;

  // Top 10 classement
  const { rows: top } = await pool.query(`
    SELECT ps.*, p.username, p.class, p.level
    FROM pvp_stats ps JOIN players p ON p.user_id=ps.user_id
    ORDER BY ps.points DESC LIMIT 10
  `);

  const leaderLines = top.map((row, i) => {
    const r = getRank(row.points);
    const c = CLASSES[row.class] || CLASSES.warrior;
    const me = row.user_id === userId ? ' **← Vous**' : '';
    return `**${i + 1}.** ${r.emoji} ${c.emoji} **${row.username}** (Niv.${row.level}) — ${row.points} pts ${row.wins}V/${row.losses}D${me}`;
  });

  const embed = new EmbedBuilder()
    .setTitle('🏟️ Arène PVP — Classement')
    .setColor(cls.color)
    .setDescription(leaderLines.join('\n') || '*Aucun combat PVP encore.*')
    .addFields({
      name: `${rank.emoji} Votre rang — ${rank.name}`,
      value: `**${stats.points}** pts | ${stats.wins}V / ${stats.losses}D / ${stats.draws}N | 🔥 Série : ${stats.streak}`,
    });

  const inQueue = matchmakingQueue.has(userId);
  const inFight = activePvpUsers.has(userId);
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('arena_queue')
      .setLabel(inQueue ? '⏳ En recherche — Annuler' : '⚔️ Chercher un adversaire')
      .setStyle(inQueue ? ButtonStyle.Danger : ButtonStyle.Primary)
      .setDisabled(inFight && !inQueue),
  );

  const msg = await interaction.editReply({ embeds: [embed], components: [row] });

  const collector = msg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    filter: b => b.user.id === userId,
    time: 300000,
  });

  let queueTimeout = null;

  collector.on('collect', async btn => {
    if (btn.customId !== 'arena_queue') return;
    await btn.deferUpdate();

    // ── Déjà en file → annuler ──────────────────────────────────────────
    if (matchmakingQueue.has(userId)) {
      matchmakingQueue.delete(userId);
      activePvpUsers.delete(userId);
      if (queueTimeout) clearTimeout(queueTimeout);
      return msg.edit({
        embeds: [embed],
        components: [
          new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('arena_queue').setLabel('⚔️ Chercher un adversaire').setStyle(ButtonStyle.Primary),
          ),
        ],
      });
    }

    if (activePvpUsers.has(userId)) return;

    // ── Cherche un adversaire dans la file ──────────────────────────────
    const opponent = [...matchmakingQueue.entries()].find(([id]) => id !== userId);

    if (opponent) {
      const [opId, opData] = opponent;
      matchmakingQueue.delete(opId);
      activePvpUsers.delete(opId);
      if (opData.timeoutHandle) clearTimeout(opData.timeoutHandle);

      // Mise à jour du message de l'adversaire (il était en attente)
      await opData.msg.edit({
        embeds: [new EmbedBuilder().setColor(0x2ecc71).setDescription(`⚔️ Adversaire trouvé ! **${player.username}** — combat en cours !`)],
        components: [],
      }).catch(() => {});

      // Démarrer le combat dans CE canal
      await msg.edit({
        embeds: [new EmbedBuilder().setColor(0x2ecc71).setDescription(`⚔️ Adversaire trouvé ! **${opData.player.username}** — combat en cours !`)],
        components: [],
      });
      await startAreneFight(interaction.channel, { player }, { player: opData.player });
    } else {
      // ── Rejoindre la file d'attente ────────────────────────────────
      activePvpUsers.add(userId);
      const handle = setTimeout(() => {
        if (!matchmakingQueue.has(userId)) return;
        matchmakingQueue.delete(userId);
        activePvpUsers.delete(userId);
        msg.edit({
          embeds: [new EmbedBuilder().setColor(0x95a5a6).setDescription('⏱️ Aucun adversaire trouvé en 5 minutes. Recherche annulée.')],
          components: [new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('arena_queue').setLabel('⚔️ Chercher un adversaire').setStyle(ButtonStyle.Primary),
          )],
        }).catch(() => {});
      }, 5 * 60 * 1000);

      matchmakingQueue.set(userId, { player, msg, timeoutHandle: handle });
      queueTimeout = handle;

      await msg.edit({
        embeds: [
          new EmbedBuilder()
            .setColor(0xf39c12)
            .setTitle('⏳ Recherche d\'adversaire...')
            .setDescription([
              `${cls.emoji} **${player.username}** cherche un adversaire.`,
              '',
              'Un autre joueur doit utiliser `/arene` dans **ce serveur** et cliquer sur **Chercher un adversaire**.',
              '',
              '_La recherche expire dans 5 minutes._',
            ].join('\n')),
        ],
        components: [
          new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('arena_queue').setLabel('⏳ En recherche — Annuler').setStyle(ButtonStyle.Danger),
          ),
        ],
      });
    }
  });

  collector.on('end', async (_, reason) => {
    if (reason === 'time' && matchmakingQueue.has(userId)) {
      matchmakingQueue.delete(userId);
      activePvpUsers.delete(userId);
    }
  });
}
