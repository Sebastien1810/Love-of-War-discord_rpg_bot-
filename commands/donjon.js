import {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
} from 'discord.js';
import { pool } from '../utils/database.js';
import {
  computeStats,
  getPlayerSkills,
  getPlayerSkillsWithChoices,
  DUNGEON_CONFIG,
  SPECIAL_DUNGEONS,
  hpBar,
  skillPower,
  calcDamage,
  RARITY,
  processLevelUp,
} from '../utils/game.js';
import { activeCombatUsers, rollLootForVictory, rollDungeonBossLoot } from './attack.js';
import { activePvpUsers } from '../utils/pvp.js';
import { buildSkillButtons, getPageDirection, parseSkillIdFromCustomId } from '../utils/skillButtons.js';
import { incrementQuestProgress, announceQuestCompletions } from '../utils/quests.js';
import { checkAndUnlockAchievement, updateServerScore } from '../utils/achievements.js';

export const data = new SlashCommandBuilder()
  .setName('donjon')
  .setDescription('Explorer un donjon')
  .addSubcommand(sub => sub
    .setName('liste')
    .setDescription('Voir les donjons disponibles et leurs récompenses'))
  .addSubcommand(sub => sub
    .setName('solo')
    .setDescription('Entrer seul dans un donjon (5 salles + boss)')
    .addStringOption(opt => opt
      .setName('zone')
      .setDescription('Choisir le donjon')
      .setRequired(true)
      .addChoices(
        { name: '🌲 Caverne Oubliée (Forêt — Niv.1+)',       value: 'forest' },
        { name: '🏚️ Crypte Maudite (Ruines — Niv.4+)',        value: 'ruins'  },
        { name: '⛏️ Profondeurs Infernales (Mines — Niv.7+)',  value: 'mines'  },
        { name: '🏰 Trône des Condamnés (Château — Niv.10+)', value: 'castle' },
        { name: '🐉 Antre du Dragon Ancien (Niv.15+)',         value: 'dragon' },
        { name: '🌑 Abîme Sans Fond (Niv.20+)',                value: 'abyss'  },
        { name: '⬛ Cœur du Néant (Niv.30+)',                  value: 'void'   }
      )));

// ─── HELPERS ──────────────────────────────────────────────────────────────────
async function fetchPlayer(userId) {
  const { rows } = await pool.query('SELECT * FROM players WHERE user_id = $1', [userId]);
  return rows[0] || null;
}

async function fetchEquipped(player) {
  async function fetchItem(invId) {
    if (!invId) return null;
    const { rows } = await pool.query(
      `SELECT i.*, inv.rolled_atk, inv.rolled_def, inv.rolled_hp, inv.rolled_effect_val, inv.enchantments
       FROM items i JOIN inventory inv ON inv.item_id = i.id WHERE inv.id = $1`,
      [invId]
    );
    return rows[0] || null;
  }
  const [weapon, armor, accessory] = await Promise.all([
    fetchItem(player.equipped_weapon),
    fetchItem(player.equipped_armor),
    fetchItem(player.equipped_accessory),
  ]);
  return { weapon, armor, accessory };
}

function buildDungeonEmbed(state, config) {
  const { room, totalRooms, playerHp, playerMaxHp, monster, isBoss } = state;
  const roomLabel = isBoss ? '👑 BOSS' : `Salle ${room}/${totalRooms}`;
  const playerBar = hpBar(playerHp, playerMaxHp, 10);
  const mobBar    = hpBar(monster.hp, monster.maxHp, 8);

  const bossLine = isBoss
    ? `\n💢 **Skill** : ${config.boss.skill}\n`
    : '';

  const logLines = state.logs.length
    ? '\n\n' + state.logs.slice(-4).join('\n')
    : '';

  return new EmbedBuilder()
    .setTitle(`🏚️ ${config.name} — ${roomLabel}`)
    .setColor(isBoss ? 0xe74c3c : 0x8e44ad)
    .setDescription(
      `❤️ **Toi** \`${playerBar}\` ${playerHp}/${playerMaxHp}\n\n` +
      `${isBoss ? '👑' : '👹'} **${monster.name}** \`${mobBar}\` ${monster.hp}/${monster.maxHp}` +
      bossLine +
      logLines
    )
    .setFooter({ text: `${config.name} — ${roomLabel}` });
}

function buildDungeonRow(state, skills, userId) {
  const { skillCooldowns } = state;
  const rows = buildSkillButtons(skills, skillCooldowns, userId, state.skillPage || 0, 'dng');

  rows.push(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`dng_flee_${userId}`)
        .setLabel('🏃 Abandonner')
        .setStyle(ButtonStyle.Secondary)
    )
  );

  return rows;
}

async function generateRoomMonster(zone, hpMult = 1.3, atkMult = 1.2) {
  const { rows } = await pool.query(
    'SELECT * FROM monsters WHERE zone_key = $1 ORDER BY RANDOM() LIMIT 1',
    [zone]
  );
  if (!rows.length) return null;
  const base = rows[0];
  const rawHp = Math.floor(parseInt(base.hp) * hpMult);
  return {
    name:   base.name,
    emoji:  base.emoji || '👹',
    hp:     rawHp,
    maxHp:  rawHp,
    atk:    Math.floor(parseInt(base.atk) * atkMult),
    def:    parseInt(base.def),
    alive:  true,
    xpReward:  Math.floor(parseInt(base.xp_reward) * 1.5),
    goldReward: Math.floor((parseInt(base.gold_min) + parseInt(base.gold_max)) / 2 * 1.5),
  };
}

function buildBossMonster(config) {
  return {
    name:   config.boss.name,
    emoji:  '👑',
    hp:     config.boss.hp,
    maxHp:  config.boss.hp,
    atk:    config.boss.atk,
    def:    config.boss.def,
    alive:  true,
    xpReward:  Math.floor(config.boss.hp * 0.8),
    goldReward: Math.floor(config.boss.hp * 0.5),
    isBossMonster: true,
  };
}

async function completeDungeon(msg, state, player, config, zone) {
  const userId = player.user_id;

  const xpGained   = Math.floor(1000 * config.xp_mult);
  const goldGained  = Math.floor(500  * config.xp_mult);

  // Récupère l'item exclusif
  const { rows: itemRows } = await pool.query(
    'SELECT * FROM items WHERE name = $1',
    [config.exclusive_item]
  );

  let lootText = '';
  if (itemRows.length) {
    const item = itemRows[0];
    // Vérifie restriction de classe
    const restricted = item.class_restriction &&
      item.class_restriction !== player.class &&
      item.class_restriction !== player.specialization;

    if (!restricted) {
      await pool.query(
        `INSERT INTO inventory (user_id, item_id, rolled_atk, rolled_def, rolled_hp, rolled_effect_val)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [userId, item.id,
         item.atk_bonus || 0, item.def_bonus || 0, item.hp_bonus || 0,
         item.effect_1_val || null]
      );
      lootText = `\n🌟 **Item exclusif :** ${item.name} *(${item.rarity})*`;
    } else {
      lootText = `\n⚠️ **${config.exclusive_item}** réservé à une autre classe.`;
    }
  }

  // Item de boss garanti — minimum Épique
  const bossItem = await rollDungeonBossLoot(zone, userId);
  if (bossItem) {
    const r = RARITY[bossItem.rarity];
    lootText += `\n${r?.emoji || '🟣'} **Butin de boss :** ${bossItem.name} *(${r?.label || bossItem.rarity})*`;
  }

  // Sauvegarde XP, gold et HP — level up géré via processLevelUp (harmonisé avec le solo)
  const result = processLevelUp(player, xpGained);

  // Level up sans être à HP pleins → préserve le % de vie sur le nouveau max
  // (pas de changement si pas de level up : state.playerHp reste tel quel).
  let newHp = state.playerHp;
  if (result.leveledUp) {
    const hpPercent = Math.max(0, Math.min(1, state.playerHp / state.playerMaxHp));
    newHp = Math.max(1, Math.floor(result.max_hp * hpPercent));
  }

  await pool.query(
    `UPDATE players SET
      hp     = GREATEST(1, $1::integer),
      xp     = $2::integer,
      level  = $3::integer,
      atk    = $4::integer,
      def    = $5::integer,
      max_hp = $6::integer,
      gold   = GREATEST(0, gold::integer + $7::integer)
     WHERE user_id = $8`,
    [newHp, result.xp, result.level, result.atk, result.def, result.max_hp, goldGained, userId]
  );

  // Cooldown 15 minutes
  const { rows: dungeonRows } = await pool.query(
    'SELECT id FROM dungeons WHERE zone_key = $1 LIMIT 1',
    [zone]
  );
  if (dungeonRows.length) {
    await pool.query(
      `INSERT INTO dungeon_cooldowns (user_id, dungeon_id, last_completed)
       VALUES ($1, $2, NOW())
       ON CONFLICT (user_id, dungeon_id) DO UPDATE SET last_completed = NOW()`,
      [userId, dungeonRows[0].id]
    );
  }

  const levelUpText = result.leveledUp
    ? `\n⭐ Niveau **${result.levelsGained[result.levelsGained.length - 1]}** atteint !`
    : '';

  const embed = new EmbedBuilder()
    .setTitle('🏆 Donjon complété !')
    .setColor(0xf1c40f)
    .setDescription(
      `**${config.name}** vaincu !\n\n` +
      `+${xpGained} XP | +${goldGained} 💰` +
      lootText +
      levelUpText +
      `\n\n⏰ Cooldown : **15 minutes** avant de pouvoir y retourner.`
    );

  await msg.edit({ embeds: [embed], components: [] }).catch(() => {});
  const questCompletions = await incrementQuestProgress(userId, 'complete_dungeon', 1).catch(() => []);
  await announceQuestCompletions(msg.channel, questCompletions);
  // Succès et scores serveur
  const _gIdD = msg.channel?.guildId;
  await updateServerScore(_gIdD, 'server_dungeons', 1).catch(() => {});
  // Vérifie si toutes les zones ont été complétées (7 donjons différents)
  const { rows: compRows } = await pool.query(
    `SELECT COUNT(DISTINCT d.zone_key) as count
     FROM dungeon_cooldowns dc
     JOIN dungeons d ON d.id = dc.dungeon_id
     WHERE dc.user_id = $1`,
    [userId]
  ).catch(() => ({ rows: [{ count: 0 }] }));
  const completedCount = parseInt(compRows[0]?.count || 0);
  if (completedCount >= 7) {
    await checkAndUnlockAchievement(userId, 'complete_all_dungeons', 7, _gIdD, msg.channel).catch(() => {});
  }
}

// ─── DONJON DE GROUPE ─────────────────────────────────────────────────────────
async function runGroupDungeon(interaction, config, zone, group, members) {
  // Vérifie disponibilité de tous les membres
  for (const m of members) {
    if (activeCombatUsers.has(m.user_id)) {
      return interaction.editReply({ content: `❌ **${m.username}** est déjà en combat ! Attendez qu'il termine.` });
    }
    if (activePvpUsers.has(m.user_id)) {
      return interaction.editReply({ content: `❌ **${m.username}** est en duel PVP ! Attendez qu'il termine.` });
    }
  }

  // Fetch données complètes de chaque membre
  const playerDataMap = {};
  for (const m of members) {
    const { rows } = await pool.query('SELECT * FROM players WHERE user_id = $1', [m.user_id]);
    if (rows[0]) playerDataMap[m.user_id] = rows[0];
  }

  // Construit les états membres
  const memberStates = {};
  for (const m of members) {
    const p = playerDataMap[m.user_id];
    if (!p) continue;
    const { weapon, armor, accessory } = await fetchEquipped(p);
    const stats = computeStats(p, weapon, armor, accessory);
    memberStates[m.user_id] = {
      hp:       Math.min(parseInt(p.hp), stats.maxHp),
      maxHp:    stats.maxHp,
      stats,
      alive:    true,
      username: m.username,
      user_id:  m.user_id,
    };
  }

  if (!Object.keys(memberStates).length) {
    return interaction.editReply({ content: '❌ Aucun membre disponible.' });
  }

  // Bloque tous les membres
  for (const m of members) activeCombatUsers.add(m.user_id);
  await pool.query('UPDATE groups SET status = $1 WHERE id = $2', ['in_dungeon', group.id]);

  await interaction.editReply({ content: `🏰 **Donjon de groupe lancé !** — ${config.name}` });
  const msg = await interaction.channel.send({ content: `🏚️ **${config.name}** — En préparation…`, components: [] });

  let currentRoom = 1;
  let currentMemberIndex = 0;
  const skillCooldowns = {}; // `${userId}_${skillId}` → tours restants
  const skillPages = {}; // `${userId}` → page de sorts actuelle

  function getAliveMids() {
    return Object.keys(memberStates).filter(id => memberStates[id].alive);
  }

  async function buildGroupDisplay(monster, isBoss) {
    const roomLabel = isBoss ? '👑 BOSS' : `Salle ${currentRoom}/${config.rooms}`;
    const aliveMids = getAliveMids();
    const currentId = aliveMids.length > 0 ? aliveMids[currentMemberIndex % aliveMids.length] : null;
    let display = `🏚️ **${config.name}** — ${roomLabel}\n\n`;
    for (const [uid, ms] of Object.entries(memberStates)) {
      const bar = hpBar(ms.hp, ms.maxHp, 8);
      const isTurn = uid === currentId ? ' **◄ TON TOUR**' : '';
      display += ms.alive
        ? `**${ms.username}** ❤️ \`${bar}\` ${ms.hp}/${ms.maxHp}${isTurn}\n`
        : `~~**${ms.username}**~~ 💀 KO\n`;
    }
    display += '\n';
    const mobBar = hpBar(monster.hp, monster.maxHp, 8);
    display += `${isBoss ? '👑' : (monster.emoji || '👹')} **${monster.name}** \`${mobBar}\` ${monster.hp}/${monster.maxHp}`;
    if (isBoss) display += `\n💢 **Skill :** ${config.boss.skill}`;
    return { display, currentId };
  }

  function memberSkillCooldowns(currentId) {
    const out = {};
    for (const key of Object.keys(skillCooldowns)) {
      if (key.startsWith(`${currentId}_`)) out[key.slice(currentId.length + 1)] = skillCooldowns[key];
    }
    return out;
  }

  function buildGroupRow(currentId, skills) {
    const page = skillPages[currentId] || 0;
    return buildSkillButtons(skills, memberSkillCooldowns(currentId), currentId, page, 'gdj');
  }

  async function cleanup(won) {
    for (const m of members) activeCombatUsers.delete(m.user_id);
    await pool.query('UPDATE groups SET status = $1 WHERE id = $2', ['idle', group.id]);

    if (won) {
      let rewardText = `🏆 **Donjon complété ! — ${config.name}**\n\n`;
      for (const m of members) {
        const ms = memberStates[m.user_id];
        const xp   = Math.floor(1000 * config.xp_mult * 0.5);
        const gold = Math.floor(500  * config.xp_mult);

        const { rows: freshRows } = await pool.query('SELECT * FROM players WHERE user_id = $1', [m.user_id]);
        const memberPlayer = freshRows[0];
        if (!memberPlayer) continue;
        const result = processLevelUp(memberPlayer, xp);

        // Level up sans être à HP pleins → préserve le % de vie sur le nouveau max
        let newHp = ms?.hp ?? 1;
        if (result.leveledUp && ms?.maxHp) {
          const hpPercent = Math.max(0, Math.min(1, ms.hp / ms.maxHp));
          newHp = Math.max(1, Math.floor(result.max_hp * hpPercent));
        }

        await pool.query(
          `UPDATE players SET
            hp     = $1::integer,
            xp     = $2::integer,
            level  = $3::integer,
            atk    = $4::integer,
            def    = $5::integer,
            max_hp = $6::integer,
            gold   = GREATEST(0, gold::integer + $7::integer)
           WHERE user_id = $8`,
          [newHp, result.xp, result.level, result.atk, result.def, result.max_hp, gold, m.user_id]
        );
        const { rows: itemRows } = await pool.query('SELECT * FROM items WHERE name = $1', [config.exclusive_item]);
        let itemText = '';
        if (itemRows[0]) {
          const item = itemRows[0];
          const { rows: pRows } = await pool.query('SELECT class, specialization FROM players WHERE user_id = $1', [m.user_id]);
          const p = pRows[0];
          const canEquip = !item.class_restriction || item.class_restriction === p?.class || item.class_restriction === p?.specialization;
          if (canEquip) {
            await pool.query(
              'INSERT INTO inventory (user_id, item_id, rolled_atk, rolled_def, rolled_hp) VALUES ($1,$2,$3,$4,$5)',
              [m.user_id, item.id, item.atk_bonus || 0, item.def_bonus || 0, item.hp_bonus || 0]
            );
            itemText = ` | 🌟 ${item.name}`;
          }
        }
        rewardText += `**${m.username}** : +${xp} XP | +${gold} 💰${itemText}\n`;
        if (result.leveledUp) {
          rewardText += `⭐ **${m.username}** passe au niveau **${result.levelsGained[result.levelsGained.length - 1]}** !\n`;
        }
      }
      const { rows: dRows } = await pool.query('SELECT id FROM dungeons WHERE zone_key = $1 LIMIT 1', [zone]);
      if (dRows[0]) {
        for (const m of members) {
          await pool.query(
            `INSERT INTO dungeon_cooldowns (user_id, dungeon_id, last_completed) VALUES ($1,$2,NOW()) ON CONFLICT (user_id, dungeon_id) DO UPDATE SET last_completed = NOW()`,
            [m.user_id, dRows[0].id]
          );
        }
      }
      rewardText += '\n🏆 **Loot de boss (min. Épique)** distribué à chaque membre vivant !';
      rewardText += '\n⏰ Cooldown : 15 minutes avant de pouvoir y retourner.';
      await msg.edit({ content: rewardText, components: [] }).catch(() => {});
      const allCompletions = [];
      const _gIdGD = msg.channel?.guildId;
      for (const m of members) {
        const c = await incrementQuestProgress(m.user_id, 'complete_dungeon', 1).catch(() => []);
        allCompletions.push(...c);
        await updateServerScore(_gIdGD, 'server_dungeons', 1).catch(() => {});
        const { rows: gCompRows } = await pool.query(
          `SELECT COUNT(DISTINCT d.zone_key) as count FROM dungeon_cooldowns dc JOIN dungeons d ON d.id=dc.dungeon_id WHERE dc.user_id=$1`,
          [m.user_id]
        ).catch(() => ({ rows: [{ count: 0 }] }));
        if (parseInt(gCompRows[0]?.count || 0) >= 7) {
          await checkAndUnlockAchievement(m.user_id, 'complete_all_dungeons', 7, _gIdGD, msg.channel).catch(() => {});
        }
      }
      await announceQuestCompletions(msg.channel, allCompletions);
    } else {
      for (const m of members) {
        const { rows } = await pool.query('SELECT max_hp FROM players WHERE user_id = $1', [m.user_id]);
        const respawnHp = Math.max(1, Math.floor(parseInt(rows[0]?.max_hp || 100) * 0.15));
        await pool.query('UPDATE players SET hp = $1 WHERE user_id = $2', [respawnHp, m.user_id]);
      }
      await msg.edit({ content: '💀 **Défaite !** Tout le groupe est tombé. Soignez-vous avant de retenter.', components: [] }).catch(() => {});
    }
  }

  async function runRoom(isBoss) {
    let monster;
    if (isBoss) {
      const bossHp = Math.floor(config.boss.hp * (1 + members.length * 0.5));
      monster = { name: config.boss.name, emoji: '👑', hp: bossHp, maxHp: bossHp, atk: config.boss.atk, def: config.boss.def };
    } else {
      monster = await generateRoomMonster(zone, 1.3 + members.length * 0.2, 1.2);
      if (!monster) { await cleanup(false); return; }
    }
    await setupTurn(monster, isBoss);
  }

  async function setupTurn(monster, isBoss) {
    const aliveMids = getAliveMids();
    if (!aliveMids.length) { await cleanup(false); return; }

    const currentId = aliveMids[currentMemberIndex % aliveMids.length];
    const p = playerDataMap[currentId];
    const skills = getPlayerSkillsWithChoices(p);

    const { display } = await buildGroupDisplay(monster, isBoss);
    await msg.edit({ content: display, components: buildGroupRow(currentId, skills) }).catch(() => {});

    const collector = msg.createMessageComponentCollector({
      filter: i => i.user.id === currentId,
      time: 60000,
    });

    let turnDone = false;

    async function doPlayerAction(customId) {
      skillPages[currentId] = 0;

      const p2 = playerDataMap[currentId];
      const { weapon, armor, accessory } = await fetchEquipped(p2);
      const stats = computeStats(p2, weapon, armor, accessory);
      const skills2 = getPlayerSkillsWithChoices(p2);

      let dmg = Math.max(1, Math.floor(calcDamage(stats.atk, monster.def) * (0.85 + Math.random() * 0.3)));

      if (customId && customId.startsWith('gdj_sk_')) {
        const skillId = parseSkillIdFromCustomId(customId, 'gdj', currentId);
        const skill = skills2.find(s => s.id === skillId);
        const cd = skillCooldowns[`${currentId}_${skillId}`] || 0;
        if (skill && cd === 0) {
          const pow = skillPower(skillId, parseInt(p2.level));
          const mult = pow.mult || pow.atkMult || pow.critMult || 1.5;
          dmg = Math.max(1, Math.floor(calcDamage(stats.atk, monster.def) * mult));
          skillCooldowns[`${currentId}_${skillId}`] = skill.cooldownTurns || 3;
        }
      }

      monster.hp = Math.max(0, monster.hp - dmg);

      // Décrémente les cooldowns de ce joueur
      for (const key of Object.keys(skillCooldowns)) {
        if (key.startsWith(`${currentId}_`) && skillCooldowns[key] > 0) skillCooldowns[key]--;
      }

      currentMemberIndex++;
      const aliveMids2 = getAliveMids();
      const isFullRound = aliveMids2.length > 0 && (currentMemberIndex % aliveMids2.length === 0);

      // Tour du monstre après un tour complet des joueurs
      if (isFullRound && monster.hp > 0 && aliveMids2.length > 0) {
        const targetId = aliveMids2[Math.floor(Math.random() * aliveMids2.length)];
        const target = memberStates[targetId];
        let mobDmg;
        if (isBoss) {
          const roll = Math.random();
          if (zone === 'dragon' && roll < 0.3)      mobDmg = Math.floor(target.hp * 0.5);
          else if (zone === 'abyss' && roll < 0.3)  mobDmg = Math.floor(target.hp * 0.7);
          else if (zone === 'void'  && roll < 0.2)  mobDmg = Math.random() < 0.2 ? target.hp : Math.max(1, Math.floor(calcDamage(monster.atk, target.stats.def)));
          else if (zone === 'ruins' && roll < 0.25) mobDmg = Math.max(1, Math.floor(calcDamage(monster.atk, target.stats.def) * 3.0));
          else mobDmg = Math.max(1, Math.floor(calcDamage(monster.atk, target.stats.def) * (0.65 + Math.random() * 0.35)));
        } else {
          mobDmg = Math.max(1, Math.floor(calcDamage(monster.atk, target.stats.def) * (0.85 + Math.random() * 0.3)));
        }
        target.hp = Math.max(0, target.hp - mobDmg);
        if (target.hp <= 0) { target.hp = 0; target.alive = false; }
        await pool.query('UPDATE players SET hp = $1 WHERE user_id = $2', [target.hp, targetId]);
      }

      // Tous morts ?
      if (!getAliveMids().length) { await cleanup(false); return; }

      // Monstre vaincu ?
      if (monster.hp <= 0) {
        for (const [uid, ms] of Object.entries(memberStates)) {
          await pool.query('UPDATE players SET hp = $1 WHERE user_id = $2', [ms.hp, uid]);
        }
        if (isBoss) {
          // Boss drop garanti minimum épique pour chaque membre vivant
          const aliveMidsForDrop = getAliveMids();
          for (const mid of aliveMidsForDrop) {
            await rollDungeonBossLoot(zone, mid);
          }
          await cleanup(true);
        } else {
          // Item drop de salle (50% du taux normal) pour le joueur actif
          await rollLootForVictory(zone, false, null, currentId, 0.5, false);
          currentRoom++;
          if (currentRoom > config.rooms) await runRoom(true);
          else await runRoom(false);
        }
        return;
      }

      // Continue la salle
      await setupTurn(monster, isBoss);
    }

    collector.on('collect', async i => {
      await i.deferUpdate().catch(() => {});
      if (turnDone) return;

      // ── Pagination des sorts — ne consomme PAS de tour
      const pageDir = getPageDirection(i.customId, 'gdj');
      if (pageDir) {
        const cur = skillPages[currentId] || 0;
        skillPages[currentId] = pageDir === 'next' ? cur + 1 : Math.max(0, cur - 1);
        await msg.edit({ content: display, components: buildGroupRow(currentId, skills) }).catch(() => {});
        return;
      }

      turnDone = true;
      collector.stop();
      await doPlayerAction(i.customId);
    });

    collector.on('end', async (_, reason) => {
      if (reason === 'time' && !turnDone) {
        turnDone = true;
        await doPlayerAction(null); // auto-attaque basique
      }
    });
  }

  await runRoom(false);
}

// ─── EXECUTE ──────────────────────────────────────────────────────────────────
export async function execute(interaction) {
  await interaction.deferReply({ ephemeral: true });
  const userId = interaction.user.id;
  const sub = interaction.options.getSubcommand();

  const player = await fetchPlayer(userId);
  if (!player || !player.class) {
    return interaction.editReply({ content: '⚔️ Tu n\'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !' });
  }

  // ── LISTE ──────────────────────────────────────────────────────────────────
  if (sub === 'liste') {
    const today = new Date().getDay();
    let desc = '';

    for (const [zone, cfg] of Object.entries(DUNGEON_CONFIG)) {
      const zoneEmoji = { forest:'🌲', ruins:'🏚️', mines:'⛏️', castle:'🏰', dragon:'🐉', abyss:'🌑', void:'⬛' }[zone] || '🗺️';
      desc += `${zoneEmoji} **${cfg.name}** (Niv.${cfg.min_level}+)\n`;
      desc += `Boss : ${cfg.boss.name} | XP ×${cfg.xp_mult} | 🌟 ${cfg.exclusive_item}\n\n`;
    }

    desc += '\n✨ **Donjons Spéciaux** (limités dans le temps)\n';
    for (const sp of SPECIAL_DUNGEONS) {
      const available = sp.available_days.includes(today);
      const status = available ? '✅ Disponible' : '❌ Fermé';
      desc += `**${sp.name}** — ${status} | XP ×${sp.xp_mult}\nBoss : ${sp.boss.name} | 🌟 ${sp.exclusive_item}\n\n`;
    }

    const embed = new EmbedBuilder()
      .setTitle('🏚️ Donjons disponibles')
      .setColor(0x8e44ad)
      .setDescription(desc)
      .setFooter({ text: 'Cooldown : 15 minutes entre chaque run.' });

    return interaction.editReply({ embeds: [embed] });
  }

  // ── SOLO ───────────────────────────────────────────────────────────────────
  if (sub === 'solo') {
    const zone = interaction.options.getString('zone');
    const config = DUNGEON_CONFIG[zone];
    if (!config) {
      return interaction.editReply({ content: '❌ Zone invalide !' });
    }

    // Vérifie niveau minimum
    if (parseInt(player.level) < config.min_level) {
      return interaction.editReply({
        content: `❌ Tu dois être au moins niveau **${config.min_level}** pour ce donjon.`
      });
    }

    // Vérifie si en combat
    if (activeCombatUsers.has(userId)) {
      return interaction.editReply({ content: '❌ Tu es déjà en combat !' });
    }
    if (activePvpUsers.has(userId)) {
      return interaction.editReply({ content: '❌ Tu es en duel PVP !' });
    }

    // Vérifie cooldown
    const { rows: cooldownRows } = await pool.query(
      `SELECT dc.last_completed FROM dungeon_cooldowns dc
       JOIN dungeons d ON d.id = dc.dungeon_id
       WHERE dc.user_id = $1 AND d.zone_key = $2`,
      [userId, zone]
    );
    if (cooldownRows.length) {
      const last = new Date(cooldownRows[0].last_completed);
      const diff = Date.now() - last.getTime();
      const cooldownMs = 15 * 60 * 1000;
      if (diff < cooldownMs) {
        const remaining = Math.ceil((cooldownMs - diff) / 60000);
        return interaction.editReply({
          content: `⏰ Cooldown ! Tu peux retourner dans ce donjon dans **${remaining} minute(s)**.`
        });
      }
    }

    // Vérifie si le joueur est dans un groupe → donjon de groupe automatique
    const { rows: grpRows } = await pool.query(
      `SELECT g.id, g.leader_id, g.invite_code, g.status,
        json_agg(json_build_object('user_id', gm.user_id, 'username', gm.username)) as members
       FROM groups g JOIN group_members gm ON g.id = gm.group_id
       WHERE g.id = (SELECT group_id FROM group_members WHERE user_id = $1) GROUP BY g.id`,
      [userId]
    );
    if (grpRows.length > 0) {
      console.log('[GROUP] membres récupérés pour le donjon:', grpRows[0].members.map(m => m.username));
      return await runGroupDungeon(interaction, config, zone, grpRows[0], grpRows[0].members);
    }

    // Calcule les stats avec équipement
    const { weapon, armor, accessory } = await fetchEquipped(player);
    const stats = computeStats(player, weapon, armor, accessory);
    const skills = getPlayerSkillsWithChoices(player);

    activeCombatUsers.add(userId);

    // État du donjon
    const state = {
      room:        1,
      totalRooms:  config.rooms,
      isBoss:      false,
      playerHp:    Math.min(parseInt(player.hp), stats.maxHp),
      playerMaxHp: stats.maxHp,
      stats,
      monster:     null,
      skillCooldowns: {},
      skillPage:   0,
      logs:        [],
      combatOver:  false,
      processing:  false,
      burnTurns:   0,   // boss effect tracking
      skipTurn:    false,
    };

    // Génère le premier monstre
    state.monster = await generateRoomMonster(zone);
    if (!state.monster) {
      activeCombatUsers.delete(userId);
      return interaction.editReply({ content: '❌ Impossible de générer un monstre pour cette zone.' });
    }

    // Message initial (public pour pouvoir créer un collector sur la Message)
    await interaction.editReply({ content: `🏚️ Tu entres dans **${config.name}**…` });
    const msg = await interaction.channel.send({
      embeds: [buildDungeonEmbed(state, config)],
      components: buildDungeonRow(state, skills, userId),
    });

    const collector = msg.createMessageComponentCollector({
      componentType: ComponentType.Button,
      filter: btn => btn.user.id === userId,
      time: 20 * 60 * 1000, // 20 minutes max
    });

    collector.on('collect', async btn => {
      await btn.deferUpdate().catch(() => {});
      if (state.combatOver) return;

      // ── Pagination des sorts — ne consomme PAS de tour
      const pageDir = getPageDirection(btn.customId, 'dng');
      if (pageDir) {
        state.skillPage = pageDir === 'next' ? (state.skillPage || 0) + 1 : Math.max(0, (state.skillPage || 0) - 1);
        await msg.edit({
          embeds: [buildDungeonEmbed(state, config)],
          components: buildDungeonRow(state, skills, userId),
        }).catch(() => {});
        return;
      }

      if (state.processing) return;
      state.processing = true;
      state.skillPage = 0;

      try {
        // ── Abandon
        if (btn.customId === `dng_flee_${userId}`) {
          state.combatOver = true;
          collector.stop('fled');
          activeCombatUsers.delete(userId);
          await msg.edit({
            content: `🏃 Tu abandonnes **${config.name}** à la salle ${state.room}/${state.totalRooms}.`,
            embeds: [],
            components: [],
          }).catch(() => {});
          return;
        }

        // ── Action du joueur (skip si le boss a posé un Séisme)
        let dmg = 0;
        const playerSkipped = state.skipTurn;
        if (playerSkipped) {
          state.skipTurn = false;
          state.logs.push(`⏭️ **Séisme** — ton tour est sauté !`);
        }
        if (!playerSkipped) {
          if (btn.customId.startsWith('dng_sk_')) {
          const skillId = parseSkillIdFromCustomId(btn.customId, 'dng', userId);
          const skill = skills.find(s => s.id === skillId);
          const cd = state.skillCooldowns[skillId] || 0;
          if (!skill || cd > 0) {
            // skill en CD ou invalide → attaque normale
            dmg = Math.max(1, Math.floor(calcDamage(stats.atk, state.monster.def) * (0.85 + Math.random() * 0.3)));
            state.logs.push(`⚔️ Tu attaques **${state.monster.name}** → **${dmg}** dégâts.`);
          } else {
            const pow = skillPower(skillId, parseInt(player.level));
            const mult = pow.mult || pow.atkMult || pow.critMult || 1.5;
            dmg = Math.max(1, Math.floor(calcDamage(stats.atk, state.monster.def) * mult));
            state.skillCooldowns[skillId] = skill.cooldownTurns || 3;
            state.logs.push(`⚡ Tu utilises **${skill.name}** → **${dmg}** dégâts !`);
          }
          } else {
            // Attaque basique
            dmg = Math.max(1, Math.floor(calcDamage(stats.atk, state.monster.def) * (0.85 + Math.random() * 0.3)));
            state.logs.push(`⚔️ Tu attaques **${state.monster.name}** → **${dmg}** dégâts.`);
          }

          state.monster.hp = Math.max(0, state.monster.hp - dmg);

          // Décrémente cooldowns
          for (const sid of Object.keys(state.skillCooldowns)) {
            if (state.skillCooldowns[sid] > 0) state.skillCooldowns[sid]--;
          }

          // Monstre vaincu ?
          if (state.monster.hp <= 0) {
            state.logs.push(`💀 **${state.monster.name}** est vaincu !`);

            if (state.isBoss) {
              // Victoire donjon !
              state.combatOver = true;
              collector.stop('victory');
              await completeDungeon(msg, state, player, config, zone);
              activeCombatUsers.delete(userId);
              return;
            }

            // Item drop de salle (50% du taux normal)
            const roomItem = await rollLootForVictory(zone, false, null, userId, 0.5, false);
            if (roomItem) {
              const rData = RARITY[roomItem.rarity];
              state.logs.push(`🎁 ${rData?.emoji || '⚪'} **${roomItem.name}** (${rData?.label || roomItem.rarity}) droppé !`);
            }

            // Salle suivante
            state.room++;
            await pool.query('UPDATE players SET hp = $1 WHERE user_id = $2', [state.playerHp, userId]);

            if (state.room > state.totalRooms) {
              // Boss !
              state.isBoss = true;
              state.monster = buildBossMonster(config);
              state.logs = [`👑 Le boss **${config.boss.name}** apparaît !`];
            } else {
              state.monster = await generateRoomMonster(zone);
              state.logs = [`✅ Salle ${state.room - 1} libérée ! Salle ${state.room}/${state.totalRooms}…`];
              if (!state.monster) {
                state.combatOver = true;
                collector.stop('error');
                activeCombatUsers.delete(userId);
                return;
              }
            }

            await msg.edit({
              embeds: [buildDungeonEmbed(state, config)],
              components: buildDungeonRow(state, skills, userId),
            }).catch(() => {});
            return;
          }
        } // end if (!playerSkipped)

        // ── Tour du monstre
        let mobDmg = 0;

        // Effet brûlure active (boss skill)
        if (state.burnTurns > 0) {
          const burnDmg = Math.floor(state.playerMaxHp * 0.05);
          state.playerHp = Math.max(0, state.playerHp - burnDmg);
          state.burnTurns--;
          state.logs.push(`🔥 Brûlure — **${burnDmg}** dégâts !`);
        }

        if (state.isBoss) {
          // Boss skills spéciaux selon la zone
          const bossSkillRoll = Math.random();
          if (zone === 'dragon' && bossSkillRoll < 0.3) {
            // Souffle : 50% HP actuels
            mobDmg = Math.floor(state.playerHp * 0.5);
            state.logs.push(`🔥 **${state.monster.name}** utilise **Souffle** → **${mobDmg}** dégâts !`);
          } else if (zone === 'abyss' && bossSkillRoll < 0.3) {
            // Apocalypse : 70% HP actuels
            mobDmg = Math.floor(state.playerHp * 0.7);
            state.logs.push(`☠️ **${state.monster.name}** utilise **Apocalypse** → **${mobDmg}** dégâts !`);
          } else if (zone === 'void' && bossSkillRoll < 0.2) {
            // Annihilation : instakill 20%
            if (Math.random() < 0.20) {
              state.playerHp = 0;
              state.logs.push(`💀 **${state.monster.name}** utilise **Annihilation** — instakill !`);
            } else {
              mobDmg = Math.max(1, Math.floor(calcDamage(state.monster.atk, stats.def) * 0.7));
              state.logs.push(`⬛ **${state.monster.name}** attaque → **${mobDmg}** dégâts.`);
            }
          } else if (zone === 'castle' && bossSkillRoll < 0.25) {
            // Flammes : brûlure 5 tours
            state.burnTurns = 5;
            mobDmg = Math.max(1, Math.floor(calcDamage(state.monster.atk, stats.def) * 0.6));
            state.logs.push(`🔥 **${state.monster.name}** utilise **Flammes** — brûlure 5 tours ! **${mobDmg}** dégâts.`);
          } else if (zone === 'mines' && bossSkillRoll < 0.25) {
            // Séisme : skip ton prochain tour
            state.skipTurn = true;
            mobDmg = Math.max(1, Math.floor(calcDamage(state.monster.atk, stats.def) * 0.6));
            state.logs.push(`💢 **${state.monster.name}** utilise **Séisme** — ton prochain tour est sauté ! **${mobDmg}** dégâts.`);
          } else if (zone === 'ruins' && bossSkillRoll < 0.25) {
            // Nova Arcanique : 3× dégâts
            mobDmg = Math.max(1, Math.floor(calcDamage(state.monster.atk, stats.def) * 3.0));
            state.logs.push(`🔮 **${state.monster.name}** utilise **Nova Arcanique** → **${mobDmg}** dégâts !`);
          } else {
            mobDmg = Math.max(1, Math.floor(calcDamage(state.monster.atk, stats.def) * (0.65 + Math.random() * 0.35)));
            state.logs.push(`👑 **${state.monster.name}** attaque → **${mobDmg}** dégâts.`);
          }
        } else {
          mobDmg = Math.max(1, Math.floor(calcDamage(state.monster.atk, stats.def) * (0.85 + Math.random() * 0.3)));
          state.logs.push(`👹 **${state.monster.name}** attaque → **${mobDmg}** dégâts.`);
        }

        state.playerHp = Math.max(0, state.playerHp - mobDmg);

        // Mort du joueur ?
        if (state.playerHp <= 0) {
          state.playerHp = 0;
          state.combatOver = true;
          collector.stop('dead');
          activeCombatUsers.delete(userId);

          const respawnHp = Math.max(1, Math.floor(stats.maxHp * 0.15));
          await pool.query('UPDATE players SET hp = $1 WHERE user_id = $2', [respawnHp, userId]);

          const deadEmbed = new EmbedBuilder()
            .setTitle('💀 Tu es mort !')
            .setColor(0x2c3e50)
            .setDescription(
              `Tu tombes face à **${state.monster.name}** à la salle **${state.room}/${state.totalRooms}**.\n` +
              `Tu respawn à ${respawnHp} HP. Soigne-toi avant de repartir !`
            );
          await msg.edit({ embeds: [deadEmbed], components: [] }).catch(() => {});
          return;
        }

        // Continue le combat
        await msg.edit({
          embeds: [buildDungeonEmbed(state, config)],
          components: buildDungeonRow(state, skills, userId),
        }).catch(() => {});

      } finally {
        state.processing = false;
      }
    });

    collector.on('end', async (_, reason) => {
      if (reason === 'time' && !state.combatOver) {
        state.combatOver = true;
        activeCombatUsers.delete(userId);
        await pool.query('UPDATE players SET hp = $1 WHERE user_id = $2', [state.playerHp, userId]);
        await msg.edit({
          content: `⏰ Temps écoulé — tu abandonnes **${config.name}**.`,
          embeds: [],
          components: [],
        }).catch(() => {});
      }
    });
  }
}
