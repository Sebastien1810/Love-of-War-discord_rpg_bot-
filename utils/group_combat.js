import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  StringSelectMenuBuilder,
} from 'discord.js';
import { pool } from './database.js';
import { activePvpUsers } from './pvp.js';
import { activeCombatUsers, rollLootForVictory } from '../commands/attack.js';
import {
  computeStats,
  getPlayerSkills,
  rollMobCount,
  hpBar,
  skillPower,
  calcDamage,
  MONSTER_MATERIALS,
  RARITY,
} from './game.js';

// ─── STATE GLOBAL ─────────────────────────────────────────────────────────────
export const activeGroupCombats = new Map();

// ─── HELPERS ──────────────────────────────────────────────────────────────────
function zoneFromLevel(avgLevel) {
  if (avgLevel >= 30) return 'void';
  if (avgLevel >= 20) return 'abyss';
  if (avgLevel >= 15) return 'dragon';
  if (avgLevel >= 10) return 'castle';
  if (avgLevel >= 7)  return 'mines';
  if (avgLevel >= 4)  return 'ruins';
  return 'forest';
}

async function fetchEquipped(player) {
  async function fetchItem(invId) {
    if (!invId) return null;
    const { rows } = await pool.query(
      `SELECT i.*, inv.rolled_atk, inv.rolled_def, inv.rolled_hp, inv.rolled_effect_val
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

function computePlayerDmg(stats, monster, skillId, skills, cooldowns) {
  const base = calcDamage(stats.atk, monster.def);
  if (!skillId || (cooldowns[skillId] || 0) > 0) return base;

  const skill = skills.find(s => s.id === skillId);
  if (!skill) return base;

  const pow = skillPower(skillId, 1);
  const mult = pow.mult || pow.atkMult || pow.critMult || 1.5;
  return Math.max(1, Math.floor(base * mult));
}

// ─── DISPLAY ──────────────────────────────────────────────────────────────────
function buildGroupCombatDisplay(state) {
  const currentMember = state.members[state.currentTurnIndex];
  let display = `⚔️ **Combat de groupe** — Tour ${state.turn}\n`;
  display += `👉 Au tour de **${currentMember?.username || '?'}** !\n\n`;

  for (const m of state.members) {
    const isTurn = m.user_id === currentMember?.user_id && !m.spectating;
    const bar = hpBar(m.hp, m.maxHp, 8);
    const turnMark = isTurn ? ' **◄**' : '';
    if (m.spectating || !m.alive) {
      display += `~~**${m.username}**~~ 💀 KO\n`;
    } else {
      display += `**${m.username}** ❤️ \`${bar}\` ${m.hp}/${m.maxHp}${turnMark}\n`;
    }
  }

  display += '\n';

  for (const mob of state.monsters) {
    if (!mob.alive) {
      display += `~~${mob.emoji} ${mob.name}~~ 💀\n`;
      continue;
    }
    const bar = hpBar(mob.hp, mob.maxHp, 8);
    const isTarget = mob.id === state.targetIndex ? ' **◄ CIBLE**' : '';
    display += `${mob.emoji} **${mob.name}** \`${bar}\` ${mob.hp}/${mob.maxHp}${isTarget}\n`;
  }

  if (state.logs.length > 0) {
    display += '\n' + state.logs.slice(-4).join('\n');
  }

  return display;
}

function buildGroupCombatButtons(state, skills, currentUserId) {
  const rows = [];

  const aliveMobs = state.monsters.filter(m => m.alive);
  if (aliveMobs.length > 1) {
    const targetRow = new ActionRowBuilder();
    for (const mob of aliveMobs.slice(0, 4)) {
      targetRow.addComponents(
        new ButtonBuilder()
          .setCustomId(`gc_tgt_${mob.id}_${currentUserId}`)
          .setLabel(`🎯 ${mob.name.slice(0, 15)}`)
          .setStyle(mob.id === state.targetIndex ? ButtonStyle.Success : ButtonStyle.Secondary)
      );
    }
    rows.push(targetRow);
  }

  const actionRow = new ActionRowBuilder();
  actionRow.addComponents(
    new ButtonBuilder()
      .setCustomId(`gc_basic_${currentUserId}`)
      .setLabel('⚔️ Attaquer')
      .setStyle(ButtonStyle.Primary)
  );

  for (const skill of (skills || []).slice(0, 3)) {
    const cd = state.skillCooldowns?.[`${currentUserId}_${skill.id}`] || 0;
    actionRow.addComponents(
      new ButtonBuilder()
        .setCustomId(`gc_sk_${skill.id}_${currentUserId}`)
        .setLabel(`${skill.emoji || '⚡'} ${skill.name.slice(0, 15)}${cd > 0 ? ` (${cd})` : ''}`)
        .setStyle(cd > 0 ? ButtonStyle.Secondary : ButtonStyle.Danger)
        .setDisabled(cd > 0)
    );
  }

  rows.push(actionRow);
  return rows;
}

// ─── TURN HELPERS ─────────────────────────────────────────────────────────────
function getNextAlivePlayerIndex(state) {
  const total = state.members.length;
  let next = (state.currentTurnIndex + 1) % total;
  let attempts = 0;
  while ((state.members[next].spectating || !state.members[next].alive) && attempts < total) {
    next = (next + 1) % total;
    attempts++;
  }
  return next;
}

async function processMonstersTurn(state, client) {
  const alivePlayers = state.members.filter(m => m.alive && !m.spectating);
  if (!alivePlayers.length) {
    state.combatOver = true;
    state.victory = false;
    return;
  }

  for (const mob of state.monsters.filter(m => m.alive)) {
    const target = alivePlayers[Math.floor(Math.random() * alivePlayers.length)];
    const dmg = Math.max(1, Math.floor(mob.atk * (0.85 + Math.random() * 0.30)));
    target.hp = Math.max(0, target.hp - dmg);
    state.logs.push(`👹 **${mob.name}** frappe **${target.username}** → **${dmg}** dégâts !`);

    if (target.hp <= 0) {
      target.hp = 0;
      target.alive = false;
      target.spectating = true;
      state.logs.push(`💀 **${target.username}** est KO ! Il spectate le combat.`);
      await pool.query('UPDATE players SET hp = $1 WHERE user_id = $2', [
        Math.max(1, Math.floor(target.maxHp * 0.15)), target.user_id,
      ]);
      if (client) {
        try {
          const user = await client.users.fetch(target.user_id);
          await user.send('💀 Tu es KO en combat de groupe ! Tu spectates maintenant.').catch(() => {});
        } catch {}
      }
    }
  }

  if (!state.members.some(m => m.alive && !m.spectating)) {
    state.combatOver = true;
    state.victory = false;
  }
}

async function updateGroupMessage(state) {
  if (!state.combatMsg) return;
  const currentMember = state.members[state.currentTurnIndex];
  const skills = getPlayerSkills(
    currentMember.class, currentMember.level, currentMember.skill_specs || {}, currentMember.specialization
  );
  try {
    await state.combatMsg.edit({
      content: buildGroupCombatDisplay(state),
      components: buildGroupCombatButtons(state, skills, currentMember.user_id),
    });
  } catch (e) {
    console.error('[GROUP] edit message error:', e.message);
  }
}

// ─── END COMBAT ───────────────────────────────────────────────────────────────
async function endGroupCombat(state, group, client) {
  for (const m of state.members) activeCombatUsers.delete(m.user_id);
  await pool.query('UPDATE groups SET status = $1 WHERE id = $2', ['idle', group.id]);
  activeGroupCombats.delete(group.id);

  if (!state.combatMsg) return;

  if (state.victory) {
    const totalXp   = state.monsters.reduce((s, m) => s + (m.xpReward  || 0), 0);
    const totalGold = state.monsters.reduce((s, m) => s + (m.goldReward || 0), 0);
    const shareXp   = Math.max(1, Math.floor(totalXp  * 0.6));
    const shareGold = Math.max(1, Math.floor(totalGold * 0.6));

    // Drops matériaux
    const droppedMaterials = {};
    for (const mob of state.monsters) {
      const matName = MONSTER_MATERIALS[mob.name];
      if (matName && Math.random() < 0.40) {
        droppedMaterials[matName] = (droppedMaterials[matName] || 0) + 1;
      }
    }
    const matEntries = Object.entries(droppedMaterials);

    // Item drops (80% du taux normal, anti-flood multi-mobs)
    const GRP_MULTS = [1.0, 0.6, 0.3];
    const GROUP_DROP_MULT = 0.8;
    const aliveMids = state.members.filter(m => m.alive && !m.spectating).map(m => m.user_id);
    const itemLines = [];
    if (aliveMids.length) {
      for (let mobIdx = 0; mobIdx < state.monsters.length; mobIdx++) {
        const mob = state.monsters[mobIdx];
        const dropMult = GRP_MULTS[Math.min(mobIdx, GRP_MULTS.length - 1)] * GROUP_DROP_MULT;
        const recipientId = aliveMids[Math.floor(Math.random() * aliveMids.length)];
        const item = await rollLootForVictory(state.zoneKey, mob.isNamed, mob.variantRef?.key, recipientId, dropMult, mob.lootGuaranteed || false);
        if (item) {
          const recip = state.members.find(m => m.user_id === recipientId);
          itemLines.push(`🎁 ${RARITY[item.rarity].emoji} **${item.name}** → **${recip?.username || recipientId}**`);
        }
      }
    }

    let rewardLines = '';
    for (const m of state.members) {
      await pool.query(
        `UPDATE players SET
          hp   = GREATEST(1, LEAST(hp::integer, max_hp::integer)),
          xp   = GREATEST(0, xp::integer + $1::integer),
          gold = GREATEST(0, gold::integer + $2::integer)
         WHERE user_id = $3`,
        [shareXp, shareGold, m.user_id]
      );
      for (const [matName, qty] of matEntries) {
        const matResult = await pool.query('SELECT id FROM materials WHERE name = $1', [matName]);
        if (matResult.rows.length) {
          await pool.query(
            `INSERT INTO player_materials (user_id, material_id, quantity)
             VALUES ($1, $2, $3)
             ON CONFLICT (user_id, material_id) DO UPDATE SET quantity = player_materials.quantity + $3`,
            [m.user_id, matResult.rows[0].id, qty]
          );
        }
      }
      rewardLines += `**${m.username}** : +${shareXp} XP | +${shareGold} 💰\n`;
    }

    let matLine = '';
    if (matEntries.length) {
      matLine = '\n🧪 **Matériaux** : ' + matEntries.map(([n, q]) => `${n} ×${q}`).join(' | ');
    }
    let itemLine = '';
    if (itemLines.length) {
      itemLine = '\n' + itemLines.join('\n');
    }

    await state.combatMsg.edit({
      content: `🏆 **Victoire !** Le groupe a vaincu tous les ennemis !\n\n**Récompenses**\n${rewardLines}${matLine}${itemLine}`,
      components: [],
    }).catch(() => {});

  } else {
    for (const m of state.members) {
      const { rows: pRows } = await pool.query('SELECT max_hp FROM players WHERE user_id = $1', [m.user_id]);
      if (pRows.length) {
        const respawnHp = Math.max(1, Math.floor(parseInt(pRows[0].max_hp) * 0.15));
        await pool.query('UPDATE players SET hp = $1 WHERE user_id = $2', [respawnHp, m.user_id]);
      }
    }
    await state.combatMsg.edit({
      content: '💀 **Défaite !** Tout le groupe est à terre.\nVous respawnez à 15% HP — soignez-vous avant de repartir.',
      components: [],
    }).catch(() => {});
  }
}

// ─── PROCESS PLAYER TURN ─────────────────────────────────────────────────────
async function processGroupTurn(state, customId, group, client) {
  if (state.processing) return;
  state.processing = true;
  state.turn++;

  try {
    const currentMember = state.members[state.currentTurnIndex];

    // Parse l'action
    let skillId = null;
    if (customId.startsWith('gc_sk_')) {
      const withoutPrefix = customId.slice('gc_sk_'.length);
      const userSuffix = `_${currentMember.user_id}`;
      skillId = withoutPrefix.slice(0, -userSuffix.length);
    }

    const target = state.monsters[state.targetIndex] || state.monsters.find(m => m.alive);
    if (!target || !target.alive) {
      state.combatOver = true;
      state.victory = true;
      state.processing = false;
      await endGroupCombat(state, group, client);
      return;
    }

    // Calcul des dégâts avec équipement réel
    const equipped = await fetchEquipped(currentMember);
    const stats = computeStats(currentMember, equipped.weapon, equipped.armor, equipped.accessory);
    const skills = getPlayerSkills(
      currentMember.class, currentMember.level, currentMember.skill_specs || {}, currentMember.specialization
    );
    const memberCooldowns = {};
    for (const key of Object.keys(state.skillCooldowns || {})) {
      if (key.startsWith(`${currentMember.user_id}_`)) {
        memberCooldowns[key.slice(currentMember.user_id.length + 1)] = state.skillCooldowns[key];
      }
    }

    let dmg;
    if (skillId && !(memberCooldowns[skillId] > 0)) {
      dmg = computePlayerDmg(stats, target, skillId, skills, memberCooldowns);
      const skill = skills.find(s => s.id === skillId);
      if (skill) {
        state.skillCooldowns = state.skillCooldowns || {};
        state.skillCooldowns[`${currentMember.user_id}_${skill.id}`] = skill.cooldownTurns || 3;
        state.logs.push(`⚡ **${currentMember.username}** utilise **${skill.name}** → **${dmg}** dégâts !`);
      } else {
        dmg = Math.max(1, Math.floor(calcDamage(stats.atk, target.def) * (0.85 + Math.random() * 0.30)));
        state.logs.push(`⚔️ **${currentMember.username}** attaque **${target.name}** → **${dmg}** dégâts !`);
      }
    } else {
      dmg = Math.max(1, Math.floor(calcDamage(stats.atk, target.def) * (0.85 + Math.random() * 0.30)));
      state.logs.push(`⚔️ **${currentMember.username}** attaque **${target.name}** → **${dmg}** dégâts !`);
    }

    target.hp = Math.max(0, target.hp - dmg);
    if (state.monsters[state.targetIndex]) state.monsters[state.targetIndex].hp = target.hp;

    if (target.hp <= 0) {
      target.alive = false;
      target.hp = 0;
      state.logs.push(`💀 **${target.name}** est vaincu !`);
      const nextMob = state.monsters.find(m => m.alive);
      if (nextMob) state.targetIndex = nextMob.id;
    }

    // Décrémente les cooldowns du joueur actuel
    if (state.skillCooldowns) {
      for (const key of Object.keys(state.skillCooldowns)) {
        if (key.startsWith(`${currentMember.user_id}_`) && state.skillCooldowns[key] > 0) {
          state.skillCooldowns[key]--;
        }
      }
    }

    // Vérifie victoire
    if (!state.monsters.some(m => m.alive)) {
      state.combatOver = true;
      state.victory = true;
      state.processing = false;
      await updateGroupMessage(state);
      await endGroupCombat(state, group, client);
      return;
    }

    // Passe au joueur suivant
    const nextIndex = getNextAlivePlayerIndex(state);
    const wasFullRound = nextIndex <= state.currentTurnIndex;
    state.currentTurnIndex = nextIndex;

    if (wasFullRound) {
      await processMonstersTurn(state, client);
      if (state.combatOver) {
        state.processing = false;
        await updateGroupMessage(state);
        await endGroupCombat(state, group, client);
        return;
      }
      state.turn = state.turn; // déjà incrémenté
    }

  } finally {
    state.processing = false;
  }

  await updateGroupMessage(state);
  startGroupCollector(state, group, client);
}

// ─── COLLECTOR ────────────────────────────────────────────────────────────────
function startGroupCollector(state, group, client) {
  if (state.combatOver || !state.combatMsg) return;

  const currentMember = state.members[state.currentTurnIndex];

  const collector = state.combatMsg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    filter: i => {
      if (i.user.id !== currentMember.user_id) {
        i.reply({
          content: `⏳ C'est le tour de **${currentMember.username}**, pas encore le tien !`,
          ephemeral: true,
        }).catch(() => {});
        return false;
      }
      return true;
    },
    time: 60000,
    max: 1,
  });

  collector.on('collect', async i => {
    await i.deferUpdate().catch(() => {});

    // Changement de cible
    if (i.customId.startsWith('gc_tgt_')) {
      const mobId = parseInt(i.customId.split('_')[2]);
      const mob = state.monsters.find(m => m.id === mobId && m.alive);
      if (mob) state.targetIndex = mobId;
      await updateGroupMessage(state);
      startGroupCollector(state, group, client);
      return;
    }

    await processGroupTurn(state, i.customId, group, client);
  });

  collector.on('end', async (_, reason) => {
    if (reason === 'time' && !state.combatOver) {
      state.logs.push(`⏰ **${currentMember.username}** n'a pas agi — attaque automatique !`);
      await processGroupTurn(state, `gc_basic_${currentMember.user_id}`, group, client);
    }
  });
}

// ─── ZONE & COMBAT LAUNCH ─────────────────────────────────────────────────────
const ZONE_MIN_LEVEL = { forest: 1, ruins: 4, mines: 7, castle: 10, dragon: 15, abyss: 20, void: 30 };

async function startGroupFight(interaction, group, members, playerCache, zone) {
  const groupId = group.id;

  const baseMobCount = rollMobCount(zone);
  const mobCount = Math.min(baseMobCount + Math.floor(members.length / 2), 5);

  const { rows: monsterRows } = await pool.query(
    'SELECT * FROM monsters WHERE zone_key = $1 ORDER BY RANDOM() LIMIT $2',
    [zone, mobCount * 4]
  );

  if (!monsterRows.length) {
    for (const m of members) activeCombatUsers.delete(m.user_id);
    return interaction.editReply({ content: '❌ Aucun monstre trouvé pour cette zone.', components: [] }).catch(() => {});
  }

  const hpScale = 1 + members.length * 0.35;
  const monsters = [];
  for (let i = 0; i < mobCount; i++) {
    const base = monsterRows[Math.floor(Math.random() * monsterRows.length)];
    const rawHp = Math.floor(parseInt(base.hp) * hpScale);
    monsters.push({
      id: i,
      name: base.name,
      emoji: base.emoji || '👹',
      hp: rawHp,
      maxHp: rawHp,
      atk: parseInt(base.atk),
      def: parseInt(base.def),
      alive: true,
      xpReward:  Math.floor(parseInt(base.xp_reward) * hpScale),
      goldReward: Math.floor(((parseInt(base.gold_min) + parseInt(base.gold_max)) / 2) * hpScale),
    });
  }

  const memberStates = [];
  for (const m of members) {
    const player = playerCache[m.user_id];
    if (!player) continue;
    const { weapon, armor, accessory } = await fetchEquipped(player);
    const stats = computeStats(player, weapon, armor, accessory);
    const hp = Math.min(parseInt(player.hp), stats.maxHp);
    memberStates.push({
      user_id:        player.user_id,
      username:       m.username || player.username,
      class:          player.class,
      level:          parseInt(player.level),
      specialization: player.specialization || null,
      skill_specs:    player.skill_specs || {},
      equipped_weapon:    player.equipped_weapon,
      equipped_armor:     player.equipped_armor,
      equipped_accessory: player.equipped_accessory,
      hp,
      maxHp: stats.maxHp,
      atk:   stats.atk,
      def:   stats.def,
      alive: true,
      spectating: false,
    });
  }

  const state = {
    groupId,
    monsters,
    members: memberStates,
    targetIndex: 0,
    currentTurnIndex: 0,
    turn: 0,
    skillCooldowns: {},
    logs: [],
    combatOver: false,
    victory: false,
    processing: false,
    combatMsg: null,
  };

  activeGroupCombats.set(groupId, state);
  for (const m of members) activeCombatUsers.add(m.user_id);
  await pool.query('UPDATE groups SET status = $1 WHERE id = $2', ['in_combat', groupId]);

  // Confirme l'interaction pour éviter "Cette interaction a échoué"
  const memberMentions = memberStates.map(m => `<@${m.user_id}>`).join(' ');
  await interaction.editReply({
    content: `⚔️ **Combat de groupe lancé !** ${memberMentions}\nZone : **${zone}** — ${monsters.length} monstre(s)`,
    components: [],
  }).catch(() => {});

  // Message de combat PUBLIC via channel.send() — tout le monde peut interagir
  const firstMember = memberStates[0];
  const firstSkills = getPlayerSkills(
    firstMember.class, firstMember.level, firstMember.skill_specs, firstMember.specialization
  );
  const combatMsg = await interaction.channel.send({
    content: buildGroupCombatDisplay(state),
    components: buildGroupCombatButtons(state, firstSkills, firstMember.user_id),
  });

  state.combatMsg = combatMsg;

  startGroupCollector(state, group, interaction.client);
}

export async function launchGroupCombat(interaction, group, members) {
  // Vérifie disponibilité de tous les membres
  for (const m of members) {
    if (activeCombatUsers.has(m.user_id)) {
      return interaction.editReply({
        content: `❌ **${m.username}** est déjà en combat ! Attendez qu'il termine.`,
      }).catch(() => {});
    }
    if (activePvpUsers.has(m.user_id)) {
      return interaction.editReply({
        content: `❌ **${m.username}** est en duel PVP ! Attendez qu'il termine.`,
      }).catch(() => {});
    }
  }

  const playerCache = {};
  for (const m of members) {
    const { rows: pRows } = await pool.query('SELECT * FROM players WHERE user_id = $1', [m.user_id]);
    if (pRows[0]) playerCache[m.user_id] = pRows[0];
  }

  for (const m of members) activeCombatUsers.add(m.user_id);

  const zoneRow = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`grp_zone_${interaction.user.id}`)
      .setPlaceholder('Choisir une zone...')
      .addOptions([
        { label: '🌲 Forêt',             description: 'Niveau 1+',  value: 'forest' },
        { label: '🏚️ Ruines Maudites',   description: 'Niveau 4+',  value: 'ruins'  },
        { label: '⛏️ Mines Sombres',     description: 'Niveau 7+',  value: 'mines'  },
        { label: '🏰 Château Maudit',    description: 'Niveau 10+', value: 'castle' },
        { label: '🐉 Repaire du Dragon', description: 'Niveau 15+', value: 'dragon' },
        { label: '🌑 Abysses',           description: 'Niveau 20+', value: 'abyss'  },
        { label: '⬛ Le Vide',           description: 'Niveau 30+', value: 'void'   },
      ])
  );

  const selMsg = await interaction.editReply({
    content: `⚔️ **Combat de groupe** — ${members.length} membre(s)\nChoisis la zone d'aventure :`,
    components: [zoneRow],
  });

  const zoneCollector = selMsg.createMessageComponentCollector({
    filter: i => i.user.id === interaction.user.id,
    time: 30000,
    max: 1,
  });

  zoneCollector.on('collect', async i => {
    await i.deferUpdate();
    const zone = i.values[0];
    const avgLevel = Object.values(playerCache).reduce((s, p) => s + parseInt(p.level), 0) / members.length;

    if (avgLevel < ZONE_MIN_LEVEL[zone]) {
      for (const m of members) activeCombatUsers.delete(m.user_id);
      return interaction.editReply({
        content: `❌ Niveau moyen du groupe trop bas pour cette zone (requis : Niv.**${ZONE_MIN_LEVEL[zone]}**).`,
        components: [],
      }).catch(() => {});
    }

    await startGroupFight(interaction, group, members, playerCache, zone);
  });

  zoneCollector.on('end', async (_, reason) => {
    if (reason === 'time') {
      for (const m of members) activeCombatUsers.delete(m.user_id);
      await interaction.editReply({
        content: '⏰ Sélection de zone expirée — combat annulé.',
        components: [],
      }).catch(() => {});
    }
  });
}
