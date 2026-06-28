import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  StringSelectMenuBuilder,
} from 'discord.js';
import { pool } from './database.js';
import { activePvpUsers } from './pvp.js';
import { activeCombatUsers } from '../commands/attack.js';
import {
  computeStats,
  getPlayerSkills,
  rollMobCount,
  hpBar,
  skillPower,
  calcDamage,
  MONSTER_MATERIALS,
} from './game.js';

// ─── STATE GLOBAL ─────────────────────────────────────────────────────────────
export const activeGroupCombats = new Map(); // groupId → combatState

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

  // Simplification : applique le multiplicateur principal du skill
  const pow = skillPower(skillId, 1);
  const mult = pow.mult || pow.atkMult || pow.critMult || 1.5;
  return Math.max(1, Math.floor(base * mult));
}

// ─── BUILD EMBED ──────────────────────────────────────────────────────────────
function buildGroupEmbed(state, config = null) {
  let memberLines = '';
  for (const m of state.members) {
    const isTurn = state.members[state.currentTurnIndex]?.user_id === m.user_id;
    const bar = hpBar(m.hp, m.maxHp, 8);
    const dead = !m.alive;
    const turnMark = isTurn ? ' **◄ TON TOUR**' : '';
    const spectMark = m.spectating ? ' 👁️' : '';
    memberLines += dead
      ? `~~**${m.username}**~~ 💀 KO\n`
      : `**${m.username}**${spectMark} ❤️ \`${bar}\` ${m.hp}/${m.maxHp}${turnMark}\n`;
  }

  let mobLines = '';
  for (const mob of state.monsters) {
    if (!mob.alive) {
      mobLines += `~~${mob.emoji} ${mob.name}~~ 💀\n`;
      continue;
    }
    const bar = hpBar(mob.hp, mob.maxHp, 8);
    const target = mob.id === state.targetIndex ? ' **◄ CIBLE**' : '';
    mobLines += `${mob.emoji} **${mob.name}** \`${bar}\` ${mob.hp}/${mob.maxHp}${target}\n`;
  }

  let logLines = '';
  if (state.logs.length > 0) {
    logLines = '\n' + state.logs.slice(-5).join('\n');
  }

  const currentMember = state.members[state.currentTurnIndex];
  const footer = currentMember
    ? `Tour ${state.round} — En attente de ${currentMember.username}…`
    : 'Fin du tour…';

  return new EmbedBuilder()
    .setTitle('⚔️ Combat de Groupe')
    .setColor(0xe74c3c)
    .setDescription(
      `**👥 Groupe**\n${memberLines}\n**👹 Ennemis**\n${mobLines}${logLines}`
    )
    .setFooter({ text: footer });
}

function buildGroupRow(state, currentMember) {
  const skills = getPlayerSkills(
    currentMember.class,
    parseInt(currentMember.level),
    currentMember.skill_specs || {},
    currentMember.specialization || null
  );

  const aliveMobs = state.monsters.filter(m => m.alive);

  const rows = [];

  // Rangée ciblage si plusieurs mobs vivants
  if (aliveMobs.length > 1) {
    const targetRow = new ActionRowBuilder();
    for (const mob of aliveMobs.slice(0, 5)) {
      targetRow.addComponents(
        new ButtonBuilder()
          .setCustomId(`gc_tgt_${mob.id}_${currentMember.user_id}`)
          .setLabel(`🎯 ${mob.name.slice(0, 15)}`)
          .setStyle(mob.id === state.targetIndex ? ButtonStyle.Success : ButtonStyle.Secondary)
      );
    }
    rows.push(targetRow);
  }

  // Rangée actions : attaque + skills
  const actionRow = new ActionRowBuilder();
  actionRow.addComponents(
    new ButtonBuilder()
      .setCustomId(`gc_atk_${currentMember.user_id}`)
      .setLabel('⚔️ Attaquer')
      .setStyle(ButtonStyle.Primary)
  );

  const memberCooldowns = state.skillCooldowns[currentMember.user_id] || {};
  for (const skill of skills.slice(0, 3)) {
    const cd = memberCooldowns[skill.id] || 0;
    actionRow.addComponents(
      new ButtonBuilder()
        .setCustomId(`gc_sk_${skill.id}_${currentMember.user_id}`)
        .setLabel(`${skill.emoji || '⚡'} ${skill.name.slice(0, 15)}${cd > 0 ? ` (${cd})` : ''}`)
        .setStyle(cd > 0 ? ButtonStyle.Secondary : ButtonStyle.Danger)
        .setDisabled(cd > 0)
    );
  }
  rows.push(actionRow);

  return rows;
}

// ─── MONSTERS TURN ────────────────────────────────────────────────────────────
async function processMonstersTurn(state) {
  const alivePlayers = state.members.filter(m => m.alive && !m.spectating);
  if (!alivePlayers.length) return;

  for (const mob of state.monsters.filter(m => m.alive)) {
    const target = alivePlayers[Math.floor(Math.random() * alivePlayers.length)];
    const dmg = Math.max(1, Math.floor(mob.atk * (0.85 + Math.random() * 0.30)));
    target.hp = Math.max(0, target.hp - dmg);
    state.logs.push(`👹 **${mob.name}** frappe **${target.username}** → **${dmg}** dégâts !`);

    if (target.hp <= 0) {
      target.hp = 0;
      target.alive = false;
      target.spectating = true;
      state.logs.push(`💀 **${target.username}** est KO ! Il spectate le reste du combat.`);
    }
  }
}

// ─── END COMBAT ───────────────────────────────────────────────────────────────
async function endGroupCombat(combatMsg, state, group) {
  // Libère tous les membres
  for (const m of state.members) {
    activeCombatUsers.delete(m.user_id);
  }
  await pool.query('UPDATE groups SET status = $1 WHERE id = $2', ['idle', group.id]);
  activeGroupCombats.delete(group.id);

  if (state.victory) {
    const totalXp  = state.monsters.reduce((s, m) => s + m.xpReward, 0);
    const totalGold = state.monsters.reduce((s, m) => s + m.goldReward, 0);
    const shareXp  = Math.max(1, Math.floor(totalXp  * 0.6));
    const shareGold = Math.max(1, Math.floor(totalGold * 0.6));

    // Drops matériaux des monstres vaincus
    const droppedMaterials = {};
    for (const mob of state.monsters) {
      const matName = MONSTER_MATERIALS[mob.name];
      if (matName && Math.random() < 0.40) {
        droppedMaterials[matName] = (droppedMaterials[matName] || 0) + 1;
      }
    }
    const matEntries = Object.entries(droppedMaterials);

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
      // Distribuer les matériaux à chaque membre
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
      matLine = '\n**🧪 Matériaux obtenus**\n' + matEntries.map(([n, q]) => `${n} ×${q}`).join(' | ');
    }

    const embed = new EmbedBuilder()
      .setTitle('🏆 Victoire !')
      .setColor(0xf1c40f)
      .setDescription(`Le groupe a vaincu tous les ennemis !\n\n**Récompenses**\n${rewardLines}${matLine}`)
      .setFooter({ text: 'XP et gold partagés entre les membres survivants.' });

    await combatMsg.edit({ embeds: [embed], components: [] }).catch(() => {});
  } else {
    // Défaite — tous KO, respawn à 15% HP
    for (const m of state.members) {
      const { rows: pRows } = await pool.query('SELECT max_hp FROM players WHERE user_id = $1', [m.user_id]);
      if (pRows.length) {
        const respawnHp = Math.max(1, Math.floor(parseInt(pRows[0].max_hp) * 0.15));
        await pool.query('UPDATE players SET hp = $1 WHERE user_id = $2', [respawnHp, m.user_id]);
      }
    }

    const embed = new EmbedBuilder()
      .setTitle('💀 Défaite !')
      .setColor(0x2c3e50)
      .setDescription('Tout le groupe est à terre.\nVous respawnez à 15% HP — soignez-vous avant de repartir.')
      .setFooter({ text: 'Pas de récompense en cas de défaite.' });

    await combatMsg.edit({ embeds: [embed], components: [] }).catch(() => {});
  }
}

// ─── ZONE & COMBAT LAUNCH ─────────────────────────────────────────────────────
const ZONE_MIN_LEVEL = { forest: 1, ruins: 4, mines: 7, castle: 10, dragon: 15, abyss: 20, void: 30 };

export async function launchGroupCombat(interaction, group, members) {
  // Vérifie disponibilité de tous les membres
  for (const m of members) {
    if (activeCombatUsers.has(m.user_id)) {
      return interaction.editReply({
        content: `❌ **${m.username}** est déjà en combat ! Attendez qu'il termine.`
      }).catch(() => {});
    }
    if (activePvpUsers.has(m.user_id)) {
      return interaction.editReply({
        content: `❌ **${m.username}** est en duel PVP ! Attendez qu'il termine.`
      }).catch(() => {});
    }
  }

  // Fetch full player data for each member
  const playerCache = {};
  for (const m of members) {
    const { rows: pRows } = await pool.query('SELECT * FROM players WHERE user_id = $1', [m.user_id]);
    if (pRows[0]) playerCache[m.user_id] = pRows[0];
  }

  // Bloque les membres dès maintenant (libérés si annulation/timeout)
  for (const m of members) activeCombatUsers.add(m.user_id);

  // Sélecteur de zone (identique au solo)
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

async function startGroupFight(interaction, group, members, playerCache, zone) {
  const groupId = group.id;

  // Génère les mobs (plus nombreux en groupe)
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

  // Calcule les stats de chaque membre avec équipement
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
    round: 1,
    playersActedThisRound: new Set(),
    skillCooldowns: {},   // { userId: { skillId: remainingTurns } }
    logs: [],
    combatOver: false,
    victory: false,
    processing: false,
  };

  activeGroupCombats.set(groupId, state);

  // Bloque tous les membres
  for (const m of members) activeCombatUsers.add(m.user_id);
  await pool.query('UPDATE groups SET status = $1 WHERE id = $2', ['in_combat', groupId]);

  // Envoie le message public
  const embed = buildGroupEmbed(state);
  const currentMember = state.members[state.currentTurnIndex];
  const rows = buildGroupRow(state, currentMember);

  const combatMsg = await interaction.editReply({ embeds: [embed], components: rows });

  // Collector sur le message public (accepte tout membre du groupe)
  const memberIds = new Set(memberStates.map(m => m.user_id));
  const collector = combatMsg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    filter: btn => memberIds.has(btn.user.id),
    time: 10 * 60 * 1000, // 10 minutes
  });

  collector.on('collect', async btn => {
    if (state.combatOver || state.processing) {
      await btn.deferUpdate().catch(() => {});
      return;
    }

    const current = state.members[state.currentTurnIndex];

    // Changement de cible — tout membre peut changer
    if (btn.customId.startsWith('gc_tgt_')) {
      await btn.deferUpdate().catch(() => {});
      const parts = btn.customId.split('_'); // gc_tgt_{mobId}_{userId}
      const mobId = parseInt(parts[2]);
      const mob = state.monsters.find(m => m.id === mobId && m.alive);
      if (mob) {
        state.targetIndex = mobId;
        const newEmbed = buildGroupEmbed(state);
        const newRows = buildGroupRow(state, current);
        await combatMsg.edit({ embeds: [newEmbed], components: newRows }).catch(() => {});
      }
      return;
    }

    // Vérifie que c'est bien le tour de ce joueur
    if (btn.user.id !== current.user_id) {
      await btn.reply({
        content: `⏳ Ce n'est pas encore ton tour ! C'est au tour de **${current.username}**.`,
        ephemeral: true,
      }).catch(() => {});
      return;
    }

    await btn.deferUpdate().catch(() => {});
    state.processing = true;

    try {
      // Récupère les skills du joueur actuel
      const skills = getPlayerSkills(
        current.class, current.level, current.skill_specs, current.specialization
      );

      let skillId = null;
      if (btn.customId.startsWith('gc_sk_')) {
        // gc_sk_{skillId}_{userId} — le skillId peut contenir des _
        const withoutPrefix = btn.customId.slice('gc_sk_'.length);
        const userSuffix = `_${current.user_id}`;
        skillId = withoutPrefix.slice(0, -userSuffix.length);
      }

      const memberCooldowns = state.skillCooldowns[current.user_id] || {};
      const target = state.monsters[state.targetIndex] || state.monsters.find(m => m.alive);
      if (!target) {
        state.combatOver = true;
        state.victory = true;
        collector.stop('victory');
        return;
      }

      // ── Action joueur
      let dmg;
      if (skillId && !(memberCooldowns[skillId] > 0)) {
        const { weapon, armor, accessory } = await fetchEquipped(current);
        const st = computeStats(current, weapon, armor, accessory);
        dmg = computePlayerDmg(st, target, skillId, skills, memberCooldowns);
        const skill = skills.find(s => s.id === skillId);
        state.skillCooldowns[current.user_id] = memberCooldowns;
        if (skill) state.skillCooldowns[current.user_id][skill.id] = skill.cooldownTurns || 3;
        state.logs.push(`⚡ **${current.username}** utilise **${skill?.name || skillId}** → **${dmg}** dégâts !`);
      } else {
        const { weapon, armor, accessory } = await fetchEquipped(current);
        const st = computeStats(current, weapon, armor, accessory);
        dmg = Math.max(1, Math.floor(calcDamage(st.atk, target.def) * (0.85 + Math.random() * 0.30)));
        state.logs.push(`⚔️ **${current.username}** attaque **${target.name}** → **${dmg}** dégâts !`);
      }

      target.hp = Math.max(0, target.hp - dmg);
      if (state.monsters[state.targetIndex]) {
        state.monsters[state.targetIndex].hp = target.hp;
      }

      if (target.hp <= 0) {
        target.alive = false;
        target.hp = 0;
        state.logs.push(`💀 **${target.name}** est vaincu !`);
        const nextMob = state.monsters.find(m => m.alive);
        if (nextMob) state.targetIndex = nextMob.id;
      }

      // Marque ce joueur comme ayant agi ce round
      state.playersActedThisRound.add(current.user_id);

      // Vérifie victoire
      if (!state.monsters.some(m => m.alive)) {
        state.combatOver = true;
        state.victory = true;
        collector.stop('victory');
        return;
      }

      // Détermine le prochain joueur qui doit agir
      const aliveMembers = state.members.filter(m => m.alive && !m.spectating);
      const notActed = aliveMembers.filter(m => !state.playersActedThisRound.has(m.user_id));

      if (notActed.length === 0) {
        // Tous les joueurs vivants ont agi → tour des monstres
        await processMonstersTurn(state);

        // Vérifie défaite
        if (!state.members.some(m => m.alive && !m.spectating)) {
          state.combatOver = true;
          state.victory = false;
          collector.stop('defeat');
          return;
        }

        // Nouveau round : décrémente les cooldowns
        for (const uid of Object.keys(state.skillCooldowns)) {
          for (const sid of Object.keys(state.skillCooldowns[uid])) {
            if (state.skillCooldowns[uid][sid] > 0) state.skillCooldowns[uid][sid]--;
          }
        }

        state.playersActedThisRound.clear();
        state.round++;

        // Premier joueur vivant pour le prochain round
        const firstAlive = state.members.find(m => m.alive && !m.spectating);
        state.currentTurnIndex = state.members.indexOf(firstAlive);
      } else {
        // Prochain joueur qui n'a pas encore agi
        state.currentTurnIndex = state.members.indexOf(notActed[0]);
      }

      // Met à jour le message
      const newCurrent = state.members[state.currentTurnIndex];
      const newEmbed = buildGroupEmbed(state);
      const newRows = buildGroupRow(state, newCurrent);
      await combatMsg.edit({ embeds: [newEmbed], components: newRows }).catch(() => {});

    } finally {
      state.processing = false;
    }
  });

  collector.on('end', async (_, reason) => {
    state.combatOver = true;

    if (reason === 'victory' || reason === 'defeat') {
      await endGroupCombat(combatMsg, state, group);
    } else if (reason === 'time') {
      // Timeout — défaite par inaction
      state.victory = false;
      await endGroupCombat(combatMsg, state, group);
    }
  });
}
