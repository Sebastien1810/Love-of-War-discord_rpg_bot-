import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  StringSelectMenuBuilder,
} from 'discord.js';
import { pool } from './database.js';
import { activePvpUsers } from './pvp.js';
import { activeCombatUsers, rollLootForVictory, computeSkillDamage } from '../commands/attack.js';
import {
  computeStats,
  getPlayerSkillsWithChoices,
  rollMobCount,
  hpBar,
  skillPower,
  calcDamage,
  MONSTER_MATERIALS,
  RARITY,
  processLevelUp,
} from './game.js';
import { buildSkillButtons, getPageDirection, parseSkillIdFromCustomId } from './skillButtons.js';

// ─── STATE GLOBAL ─────────────────────────────────────────────────────────────
export const activeGroupCombats = new Map();

const ZONE_MIN_LEVEL = { forest: 1, ruins: 4, mines: 7, castle: 10, dragon: 15, abyss: 20, void: 30 };

// ─── HELPERS ──────────────────────────────────────────────────────────────────
async function fetchEquipped(member) {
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
    fetchItem(member.equipped_weapon),
    fetchItem(member.equipped_armor),
    fetchItem(member.equipped_accessory),
  ]);
  return { weapon, armor, accessory };
}

function parseSkillId(customId, userId) {
  return parseSkillIdFromCustomId(customId, 'gc', userId);
}

// Sous-objet des cooldowns d'un membre, extrait de state.skillCooldowns
// (clés globales `${userId}_${skillId}` → clés locales `${skillId}`).
function memberSkillCooldowns(state, userId) {
  const out = {};
  for (const key of Object.keys(state.skillCooldowns || {})) {
    if (key.startsWith(`${userId}_`)) out[key.slice(userId.length + 1)] = state.skillCooldowns[key];
  }
  return out;
}

function getNextAliveIndex(state) {
  const total = state.members.length;
  let next = (state.currentTurnIndex + 1) % total;
  let attempts = 0;
  while ((state.members[next].spectating || !state.members[next].alive) && attempts < total) {
    next = (next + 1) % total;
    attempts++;
  }
  return next;
}

// ─── DISPLAY ──────────────────────────────────────────────────────────────────
function buildGroupCombatDisplay(state) {
  const currentMember = state.members[state.currentTurnIndex];
  let display = `⚔️ **Combat de groupe** — Tour ${state.turn}\n`;
  display += `👉 Au tour de **${currentMember?.username || '?'}** !\n\n`;

  for (const m of state.members) {
    const isTurn = m.user_id === currentMember?.user_id && !m.spectating;
    if (m.spectating || !m.alive) {
      display += `~~**${m.username}**~~ 💀 KO\n`;
    } else {
      const bar = hpBar(m.hp, m.maxHp, 8);
      display += `**${m.username}** ❤️ \`${bar}\` ${m.hp}/${m.maxHp}${isTurn ? ' **◄**' : ''}\n`;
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
    for (const mob of aliveMobs.slice(0, 5)) {
      targetRow.addComponents(
        new ButtonBuilder()
          .setCustomId(`gc_tgt_${mob.id}_${currentUserId}`)
          .setLabel(`🎯 ${mob.name.slice(0, 15)}`)
          .setStyle(mob.id === state.targetIndex ? ButtonStyle.Success : ButtonStyle.Secondary)
      );
    }
    rows.push(targetRow);
  }

  const page = state.skillPages?.[currentUserId] || 0;
  const cooldowns = memberSkillCooldowns(state, currentUserId);
  rows.push(...buildSkillButtons(skills || [], cooldowns, currentUserId, page, 'gc'));

  return rows;
}

// ─── UPDATE MESSAGE ───────────────────────────────────────────────────────────
async function updateGroupMessage(state) {
  if (!state.combatMsg) return;
  const currentMember = state.members[state.currentTurnIndex];
  const skills = getPlayerSkillsWithChoices(currentMember);
  try {
    await state.combatMsg.edit({
      content: buildGroupCombatDisplay(state),
      components: buildGroupCombatButtons(state, skills, currentMember.user_id),
    });
  } catch (e) {
    console.error('[GROUP] edit message error:', e.message);
  }
}

// ─── MONSTRES TOUR ────────────────────────────────────────────────────────────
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
      await pool.query(
        'UPDATE players SET hp = $1 WHERE user_id = $2',
        [Math.max(1, Math.floor(target.maxHp * 0.15)), target.user_id]
      );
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

// ─── FIN DE COMBAT ────────────────────────────────────────────────────────────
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

    // Loot individuel — chaque membre vivant a son propre tirage d'objet ET
    // son propre jet de matériaux (40% par type dropable ce combat), au lieu
    // d'un tirage unique partagé par mob assigné à un membre au hasard.
    const GROUP_DROP_MULT = 0.8;
    const aliveMids = state.members.filter(m => m.alive && !m.spectating).map(m => m.user_id);
    const materialTypes = [...new Set(
      state.monsters.map(mob => MONSTER_MATERIALS[mob.name]).filter(Boolean)
    )];
    const refMob = state.monsters.find(m => m.isNamed) || state.monsters[0];
    const itemLines = [];
    const matLines = [];

    for (const memberId of aliveMids) {
      const recip = state.members.find(m => m.user_id === memberId);

      const item = await rollLootForVictory(
        state.zoneKey, refMob?.isNamed || false, refMob?.variantKey || null,
        memberId, GROUP_DROP_MULT, refMob?.lootGuaranteed || false
      );
      if (item) {
        itemLines.push(`🎁 ${RARITY[item.rarity]?.emoji || ''} **${item.name}** → **${recip?.username || memberId}**`);
      }

      for (const matName of materialTypes) {
        if (Math.random() < 0.40) {
          const matResult = await pool.query('SELECT id FROM materials WHERE name = $1', [matName]);
          if (matResult.rows.length) {
            await pool.query(
              `INSERT INTO player_materials (user_id, material_id, quantity)
               VALUES ($1, $2, 1)
               ON CONFLICT (user_id, material_id) DO UPDATE SET quantity = player_materials.quantity + 1`,
              [memberId, matResult.rows[0].id]
            );
            matLines.push(`**${recip?.username || memberId}** : ${matName}`);
          }
        }
      }
    }

    let rewardLines = '';
    for (const m of state.members) {
      const { rows: freshRows } = await pool.query('SELECT * FROM players WHERE user_id = $1', [m.user_id]);
      const p = freshRows[0];
      if (!p) continue;

      const result = processLevelUp(p, shareXp);

      // Level up sans être à HP pleins → préserve le % de vie sur le nouveau max
      // (jamais d'augmentation automatique des HP si pas de level up).
      let newHp = p.hp;
      if (result.leveledUp) {
        const { weapon, armor, accessory } = await fetchEquipped(p);
        const oldRealMaxHp = computeStats(p, weapon, armor, accessory).maxHp;
        const hpPercent = Math.max(0, Math.min(1, p.hp / oldRealMaxHp));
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
        [newHp, result.xp, result.level, result.atk, result.def, result.max_hp, shareGold, m.user_id]
      );
      rewardLines += `**${m.username}** : +${shareXp} XP | +${shareGold} 💰\n`;
      if (result.leveledUp) {
        rewardLines += `⭐ **${m.username}** passe au niveau **${result.levelsGained[result.levelsGained.length - 1]}** !\n`;
      }
    }

    let matLine = matLines.length ? '\n🧪 **Matériaux**\n' + matLines.join('\n') : '';
    let itemLine = itemLines.length ? '\n' + itemLines.join('\n') : '';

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

// ─── TOUR JOUEUR ─────────────────────────────────────────────────────────────
async function processGroupTurn(state, customId, group, client) {
  if (state.processing) return;
  state.processing = true;
  state.turn++;

  try {
    const currentMember = state.members[state.currentTurnIndex];

    // Parse skillId depuis le customId
    let skillId = null;
    if (customId.startsWith('gc_sk_')) {
      skillId = parseSkillId(customId, currentMember.user_id);
    }

    // Vérif cible
    const target = state.monsters[state.targetIndex] || state.monsters.find(m => m.alive);
    if (!target || !target.alive) {
      state.combatOver = true;
      state.victory = true;
      state.processing = false;
      await endGroupCombat(state, group, client);
      return;
    }

    // Dégâts avec équipement
    const equipped = await fetchEquipped(currentMember);
    const stats = computeStats(currentMember, equipped.weapon, equipped.armor, equipped.accessory);
    const skills = getPlayerSkillsWithChoices(currentMember);
    const memberCooldowns = memberSkillCooldowns(state, currentMember.user_id);

    // Reset la page de sorts du joueur — il rejouera depuis la page 0 à son prochain tour.
    state.skillPages = state.skillPages || {};
    state.skillPages[currentMember.user_id] = 0;

    let dmg;
    if (skillId && !(memberCooldowns[skillId] > 0)) {
      const skill = skills.find(s => s.id === skillId);
      if (skill) {
        const pow = skillPower(skillId, currentMember.level);
        // Vrai calcul de dégâts par sort/spé (identique au solo), au lieu d'un
        // multiplicateur plat générique. Les mécaniques à état (tourelles,
        // invocations, poison/brûlure persistants) ne sont pas encore portées
        // en groupe — ignoreDef=0 et state=null pour ces skills, qui retombent
        // sur leur comportement de base (souvent 0 dégât pour les sorts utilitaires).
        dmg = Math.max(0, computeSkillDamage(skillId, pow, stats.atk, target.def, 0, target.hp, target.maxHp));
        state.skillCooldowns[`${currentMember.user_id}_${skill.id}`] = skill.cooldownTurns || 3;
        state.logs.push(dmg > 0
          ? `⚡ **${currentMember.username}** utilise **${skill.name}** → **${dmg}** dégâts !`
          : `⚡ **${currentMember.username}** utilise **${skill.name}** !`);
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

    // Décrémente cooldowns du joueur actuel
    if (state.skillCooldowns) {
      for (const key of Object.keys(state.skillCooldowns)) {
        if (key.startsWith(`${currentMember.user_id}_`) && state.skillCooldowns[key] > 0) {
          state.skillCooldowns[key]--;
        }
      }
    }

    // Victoire ?
    if (!state.monsters.some(m => m.alive)) {
      state.combatOver = true;
      state.victory = true;
      state.processing = false;
      await updateGroupMessage(state);
      await endGroupCombat(state, group, client);
      return;
    }

    // Passe au joueur suivant
    const nextIndex = getNextAliveIndex(state);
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

    // Pagination des sorts — ne consomme PAS de tour
    const pageDir = getPageDirection(i.customId, 'gc');
    if (pageDir) {
      state.skillPages = state.skillPages || {};
      const cur = state.skillPages[currentMember.user_id] || 0;
      state.skillPages[currentMember.user_id] = pageDir === 'next' ? cur + 1 : Math.max(0, cur - 1);
      await updateGroupMessage(state);
      startGroupCollector(state, group, client);
      return;
    }

    // Changement de cible
    if (i.customId.startsWith('gc_tgt_')) {
      const parts = i.customId.split('_');
      const mobId = parseInt(parts[2]);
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
      const cm = state.members[state.currentTurnIndex];
      state.logs.push(`⏰ **${cm.username}** n'a pas agi — attaque automatique !`);
      await processGroupTurn(state, `gc_basic_${cm.user_id}`, group, client);
    }
  });
}

// ─── LANCEMENT COMBAT ─────────────────────────────────────────────────────────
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

  // Scaling par taille de groupe — l'ATK ne scalait pas du tout auparavant,
  // rendant les monstres beaucoup trop faciles à mesure que le groupe grandit.
  const memberCount = members.length;
  const hpMult  = 1 + (memberCount - 1) * 0.5;  // +50% HP par membre supplémentaire
  const atkMult = 1 + (memberCount - 1) * 0.25; // +25% ATK par membre supplémentaire
  const monsters = [];
  for (let i = 0; i < mobCount; i++) {
    const base = monsterRows[Math.floor(Math.random() * monsterRows.length)];
    const rawHp = Math.floor(parseInt(base.hp) * hpMult);
    monsters.push({
      id: i,
      name: base.name,
      emoji: base.emoji || '👹',
      hp: rawHp,
      maxHp: rawHp,
      atk: Math.floor(parseInt(base.atk) * atkMult),
      def: parseInt(base.def),
      alive: true,
      isNamed:      base.is_named || false,
      lootGuaranteed: false,
      variantKey:   null,
      xpReward:     Math.floor(parseInt(base.xp_reward) * hpMult),
      goldReward:   Math.floor(((parseInt(base.gold_min) + parseInt(base.gold_max)) / 2) * hpMult),
    });
  }

  // Construit le state des membres
  const memberStates = [];
  for (const m of members) {
    const player = playerCache[m.user_id];
    if (!player) continue;
    const { weapon, armor, accessory } = await fetchEquipped(player);
    const stats = computeStats(player, weapon, armor, accessory);
    memberStates.push({
      user_id:            player.user_id,
      username:           m.username || player.username,
      class:              player.class,
      level:              parseInt(player.level),
      specialization:     player.specialization || null,
      skill_specs:        player.skill_specs || {},
      skill_choices:      player.skill_choices || {},
      equipped_weapon:    player.equipped_weapon,
      equipped_armor:     player.equipped_armor,
      equipped_accessory: player.equipped_accessory,
      hp:                 Math.min(parseInt(player.hp), stats.maxHp),
      maxHp:              stats.maxHp,
      atk:                stats.atk,
      def:                stats.def,
      alive:              true,
      spectating:         false,
    });
  }

  const state = {
    groupId,
    monsters,
    members:          memberStates,
    targetIndex:      0,
    currentTurnIndex: 0,
    zoneKey:          zone,
    turn:             0,
    skillCooldowns:   {},
    skillPages:       {},
    logs:             [],
    combatOver:       false,
    victory:          false,
    processing:       false,
    combatMsg:        null,
  };

  activeGroupCombats.set(groupId, state);
  for (const m of members) activeCombatUsers.add(m.user_id);
  await pool.query('UPDATE groups SET status = $1 WHERE id = $2', ['in_combat', groupId]);

  // Confirme l'interaction (editReply — 1 seule utilisation)
  const memberMentions = memberStates.map(m => `<@${m.user_id}>`).join(' ');
  await interaction.editReply({
    content: `⚔️ **Combat de groupe lancé !** ${memberMentions}\nZone : **${zone}** — ${monsters.length} monstre(s)`,
    components: [],
  }).catch(() => {});

  // Message de combat PUBLIC via channel.send() — tous peuvent interagir
  const firstMember = memberStates[0];
  const firstSkills = getPlayerSkillsWithChoices(firstMember);
  const combatMsg = await interaction.channel.send({
    content: buildGroupCombatDisplay(state),
    components: buildGroupCombatButtons(state, firstSkills, firstMember.user_id),
  });

  state.combatMsg = combatMsg;
  startGroupCollector(state, group, interaction.client);
}

// ─── EXPORT PRINCIPAL ─────────────────────────────────────────────────────────
export async function launchGroupCombat(interaction, group, members) {
  // Vérif disponibilité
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

  // Charge les données des joueurs
  const playerCache = {};
  for (const m of members) {
    const { rows: pRows } = await pool.query('SELECT * FROM players WHERE user_id = $1', [m.user_id]);
    if (pRows[0]) playerCache[m.user_id] = pRows[0];
  }

  // Bloque les membres immédiatement
  for (const m of members) activeCombatUsers.add(m.user_id);

  // Sélection de zone via editReply — seul le leader peut choisir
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

  // Collector zone — filter: seul le leader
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
