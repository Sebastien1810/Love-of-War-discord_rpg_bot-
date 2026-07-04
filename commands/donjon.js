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
  calcMobDamage,
  computeMobScaling,
  getStatBonus,
  critChance,
  RARITY,
  processLevelUp,
  MASTERY_MULTIPLIERS,
  MASTERY_NAMES,
  MONSTER_MATERIALS,
  ensureSummonerStarters,
  sendZoneWarning,
  stealRandomEquippedItem,
  generateMidasLegendaryItem,
} from '../utils/game.js';
import {
  activeCombatUsers,
  rollLootForVictory,
  rollDungeonBossLoot,
  computeSkillDamage,
  applySkillSideEffects,
  checkMobDeath,
  processInvocateurPostCombat,
  applyPassiveSkillChoices,
  initCooldowns,
  effectiveSkillCooldowns,
  applyGolemAbsorb,
  applyGolemLethalAbsorb,
} from './attack.js';
import { activePvpUsers } from '../utils/pvp.js';
import { buildSkillButtons, getPageDirection, parseSkillIdFromCustomId } from '../utils/skillButtons.js';
import { incrementSpellUse } from '../utils/mastery.js';
import { incrementQuestProgress, announceQuestCompletions } from '../utils/quests.js';
import { checkAndUnlockAchievement, updateServerScore } from '../utils/achievements.js';

// ─── PARTIE 10 — Persistance du state entre les salles ────────────────────────
// userId → state. Le state survit entre les salles d'un même donjon (même
// combattant qui traverse plusieurs monstres) ; supprimé à la fin (victoire,
// défaite, fuite ou timeout).
const activeDungeonStates = new Map();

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
        { name: '⬛ Cœur du Néant (Niv.30+)',                  value: 'void'   },
        { name: '🌑 Le Vide Primordial (Niv. 35+)',            value: 'void_primordial' },
        { name: '👑 Royaume de Midas (Niv. 50+)',              value: 'midas_kingdom'   },
        { name: '✨ L\'Au-delà (Niv. 75+)',                    value: 'beyond' }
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

async function generateRoomMonster(zone, hpMult = 1.3, atkMult = 1.2) {
  const { rows } = await pool.query(
    'SELECT * FROM monsters WHERE zone_key = $1 ORDER BY RANDOM() LIMIT 1',
    [zone]
  );
  if (!rows.length) return null;
  const base = rows[0];
  const rawHp = Math.floor(parseInt(base.hp) * hpMult);
  const mobAtk = Math.floor(parseInt(base.atk) * atkMult);
  return {
    id: 0,
    name:   base.name,
    baseName: base.name,
    emoji:  base.emoji || '👹',
    hp:     rawHp,
    maxHp:  rawHp,
    atk:    mobAtk,
    def:    parseInt(base.def),
    alive:  true,
    xpReward:  Math.floor(parseInt(base.xp_reward) * 1.5),
    goldReward: Math.floor((parseInt(base.gold_min) + parseInt(base.gold_max)) / 2 * 1.5),
    // Le donjon ne portait aucun trait de monstre jusqu'ici — requis pour les
    // mécaniques zones 30+ (absorption_invoc, malediction_croissante,
    // eradicator, gold_steal_pct, phase_shield, regen_15, reflect_15, midas_king).
    trait: base.trait || null,
    // extra_traits (colonne DB) — traits secondaires pour les monstres à
    // mécaniques combinées (ex: "beyond" zone).
    extraTraits: base.extra_traits || [],
    baseAtk: mobAtk,
    curseTurns: 0,
    midasTouches: 0,
    phaseShieldThisTurn: false,
  };
}

function buildBossMonster(config) {
  return {
    id: 0,
    name:   config.boss.name,
    baseName: config.boss.name,
    emoji:  '👑',
    hp:     config.boss.hp,
    maxHp:  config.boss.hp,
    atk:    config.boss.atk,
    def:    config.boss.def,
    alive:  true,
    xpReward:  Math.floor(config.boss.hp * 0.8),
    goldReward: Math.floor(config.boss.hp * 0.5),
    isBossMonster: true,
    // Boss de donjon endgame (Roi de Midas, Le Transcendant, L'Éradicateur...)
    // — trait optionnel défini dans DUNGEON_CONFIG[zone].boss.trait.
    trait: config.boss.trait || null,
    extraTraits: config.boss.extraTraits || [],
    baseAtk: config.boss.atk,
    curseTurns: 0,
    midasTouches: 0,
    phaseShieldThisTurn: false,
  };
}

// ─── SCALING DYNAMIQUE ────────────────────────────────────────────────────────
// Ne touche jamais monsters.hp/atk en DB — appliqué sur l'instance générée pour
// cette salle uniquement. Boss de donjon (isBossMonster) scalés à 70% du
// multiplicateur (Partie 6) pour rester battables. Retourne le tier atteint.
function applyMobScalingDng(mob, zone, playerStatsFull) {
  const scaling = computeMobScaling(playerStatsFull, zone);
  const effScaling = mob.isBossMonster
    ? { hp: 1 + (scaling.hp - 1) * 0.7, atk: 1 + (scaling.atk - 1) * 0.7 }
    : scaling;
  mob.hp = Math.max(1, Math.floor(mob.hp * effScaling.hp));
  mob.maxHp = mob.hp;
  mob.atk = Math.max(1, Math.floor(mob.atk * effScaling.atk));
  mob.baseAtk = mob.atk;
  return scaling.tier;
}

// ─── AFFICHAGE COMBAT ─────────────────────────────────────────────────────────
function buildDungeonEmbed(state, config) {
  const monster = state.monsters[0];
  const room = state.room;
  const roomLabel = state.isBoss ? '👑 BOSS' : `Salle ${room}/${state.totalRooms}`;
  const playerBar = hpBar(state.pHp, state.maxHp, 10);
  const mobBar    = hpBar(monster.hp, monster.maxHp, 8);

  const bossLine = state.isBoss ? `\n💢 **Skill** : ${config.boss.skill}\n` : '';

  // États joueur (poison infligé au monstre, buffs, invocations...) — mêmes
  // libellés que /attack pour rester cohérent entre les deux moteurs.
  const playerStates = [
    state.immuneTurns > 0 ? `🛡️ Immunité (${state.immuneTurns})` : '',
    state.absorbTurns > 0 ? `🌟 Bouclier (${state.absorbTurns})` : '',
    state.dmgReduceTurns > 0 ? `🔰 Réduction -${state.dmgReducePct}% (${state.dmgReduceTurns})` : '',
    state.brsRageTurns > 0 ? `😤 Rage +${state.brsRageAtkBonus}% (${state.brsRageTurns})` : '',
    state.brdAtkBuff > 0 && state.brdAtkBuffTurns > 0 ? `⚡ ATK +${state.brdAtkBuff}% (${state.brdAtkBuffTurns})` : '',
    state.bossBurnTurns > 0 ? `🔥 Brûlure (${state.bossBurnTurns})` : '',
  ].filter(Boolean).join(' | ');

  // Zones 30+ — indicateur de mécanique active (même liste qu'en solo/groupe).
  // Vérifie trait ET extraTraits (monstres à mécaniques combinées, ex. Au-delà).
  const mobMechanicTag = (() => {
    const singleTag = (t) => {
      switch (t) {
        case 'gold_steal_pct':          return "💰 Vol d'or actif";
        case 'malediction_croissante':  return `😈 Malédiction ×${monster.curseTurns || 0} (+${(monster.curseTurns || 0) * 10}% ATK)`;
        case 'midas_king':              return `👑 Toucher ×${monster.midasTouches || 0} (+${(monster.midasTouches || 0) * 5}% ATK)`;
        case 'regen_15':                return "💚 Regen 15%/tour";
        case 'reflect_15':              return "🔄 Renvoi 15%";
        case 'phase_shield':            return monster.phaseShieldThisTurn ? "🛡️ Phase shield" : "";
        default: return "";
      }
    };
    const allTraits = [...new Set([monster.trait, ...(monster.extraTraits || [])])];
    return allTraits.map(singleTag).filter(Boolean).join(' | ');
  })();

  const mobStates = [
    state.poisonTurns > 0 ? `☠️ Poison (${state.poisonTurns})` : '',
    state.burnTurns > 0 ? `🔥 Brûlure (${state.burnTurns})` : '',
    state.monsterSkipTurns > 0 ? `⏳ Gelé (${state.monsterSkipTurns})` : '',
    mobMechanicTag,
  ].filter(Boolean).join(' | ');

  const conditional = [];
  if (state.necUndeads?.length) {
    conditional.push(`🧟 **Armée :** ${state.necUndeads.map(u => `${u.role} ATK:${u.atk}`).join(' | ')}`);
  }
  if (state.forTurrets?.length) {
    conditional.push(`🔧 **Tourelles (${state.forTurrets.length}/${state.forMaxTurrets}) :** ${state.forTurrets.map((t, i) => `T${i + 1} ATK:${t.atk}`).join(' | ')}`);
  }
  if (state.wolfActive) {
    conditional.push(`🐺 **Loup :** ${Math.round((state.wolfAtk || 0.25) * 100)}% ATK/tour`);
  }
  if (state.invActiveCreatures?.length) {
    conditional.push(`✨ **Créatures :** ${state.invActiveCreatures.map(c => `${c.name} (${c.hp}/${c.maxHp})`).join(' | ')}`);
  }

  const logLines = state.combatLog.length ? '\n\n' + state.combatLog.slice(-4).join('\n') : '';

  // Scaling dynamique (Partie 5) — tier 1 ⚡, tier 2 💀, tier 3 ☠️.
  const TIER_EMOJI = ['', '⚡', '💀', '☠️'];
  const tierPrefix = state.mobScalingTier > 0 ? `${TIER_EMOJI[state.mobScalingTier]} ` : '';

  return new EmbedBuilder()
    .setTitle(`🏚️ ${config.name} — ${roomLabel}`)
    .setColor(state.isBoss ? 0xe74c3c : 0x8e44ad)
    .setDescription(
      `❤️ **Toi** \`${playerBar}\` ${state.pHp}/${state.maxHp}${playerStates ? `\n${playerStates}` : ''}\n\n` +
      `${tierPrefix}${state.isBoss ? '👑' : (monster.emoji || '👹')} **${monster.name}** \`${mobBar}\` ${monster.hp}/${monster.maxHp}${mobStates ? `\n${mobStates}` : ''}` +
      bossLine +
      (conditional.length ? '\n\n' + conditional.join('\n') : '') +
      logLines
    )
    .setFooter({ text: `${config.name} — ${roomLabel}` });
}

function buildDungeonRow(state, userId) {
  const rows = buildSkillButtons(state.availSkills, effectiveSkillCooldowns(state), userId, state.skillPage || 0, 'dng', state.masteryMap || {});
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

// ─── PARTIE 9 — Écran de fin de salle (avant de continuer) ────────────────────
function buildRoomVictoryEmbed(config, state, rewardLines) {
  return new EmbedBuilder()
    .setTitle(`✅ Salle ${state.room}/${state.totalRooms} nettoyée !`)
    .setColor(0x2ecc71)
    .setDescription(
      `**${config.name}**\n\n${rewardLines.join('\n')}\n\n` +
      `❤️ **Toi** \`${hpBar(state.pHp, state.maxHp, 10)}\` ${state.pHp}/${state.maxHp}`
    );
}

function buildRoomVictoryRow(userId, isLastRoom) {
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`dng_next_${userId}`)
      .setLabel(isLastRoom ? '👑 Affronter le boss' : '➡️ Salle suivante')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`dng_flee_${userId}`)
      .setLabel('🏃 Abandonner ici')
      .setStyle(ButtonStyle.Secondary),
  )];
}

// PARTIE 9 — drop de matériau (40% chance), identique au solo (voir attack.js processVictory)
async function rollRoomMaterial(userId, monsterName) {
  const matName = MONSTER_MATERIALS[monsterName];
  if (!matName || Math.random() >= 0.40) return null;
  const { rows } = await pool.query('SELECT id FROM materials WHERE name = $1', [matName]);
  if (!rows.length) return null;
  await pool.query(
    `INSERT INTO player_materials (user_id, material_id, quantity)
     VALUES ($1, $2, 1)
     ON CONFLICT (user_id, material_id) DO UPDATE SET quantity = player_materials.quantity + 1`,
    [userId, rows[0].id]
  );
  return matName;
}

async function completeDungeon(msg, state, player, config, zone) {
  const userId = player.user_id;

  const xpGained   = Math.floor(1000 * config.xp_mult);
  let goldGained  = Math.floor(500  * config.xp_mult);

  // midas_king (Royaume de Midas) — vaincre le Roi en boss de donjon double
  // l'or gagné et offre un item légendaire à 2 effets (même mécanique qu'en
  // combat normal — voir le tour du monstre plus bas dans ce fichier).
  let midasCompletionLine = '';
  if (config.boss?.trait === 'midas_king') {
    goldGained *= 2;
    try {
      const midasItem = await generateMidasLegendaryItem(userId);
      midasCompletionLine = midasItem
        ? `\n👑 Les trésors du Roi sont à toi ! Or ×2 + **${midasItem.name}** obtenu (${midasItem.effLabels.join(' + ')}) !`
        : `\n👑 Les trésors du Roi sont à toi ! Or ×2 !`;
    } catch (err) {
      console.error('[MIDAS] Erreur génération item légendaire (donjon):', err.message);
      midasCompletionLine = `\n👑 Les trésors du Roi sont à toi ! Or ×2 !`;
    }
  }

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
  // (pas de changement si pas de level up : state.pHp reste tel quel).
  let newHp = state.pHp;
  if (result.leveledUp) {
    const hpPercent = Math.max(0, Math.min(1, state.pHp / state.maxHp));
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

  // Invocateur — maîtrise des créatures ayant combattu + capture d'âme (même
  // logique post-combat qu'en solo/groupe, appliquée au boss final du donjon).
  // state.monsters[0] n'a pas de champ zone_key (voir generateRoomMonster/
  // buildBossMonster) — on le fournit explicitement depuis le paramètre `zone`.
  if (player.specialization === 'invocateur') {
    await processInvocateurPostCombat(player, state, {
      name: state.monsters[0]?.baseName || state.monsters[0]?.name,
      zone_key: zone,
    }).catch(err =>
      console.error('[INVOCATEUR] post-combat donjon:', err.message)
    );
  }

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
      midasCompletionLine +
      levelUpText +
      `\n\n⏰ Cooldown : **15 minutes** avant de pouvoir y retourner.`
    );

  await msg.edit({ embeds: [embed], components: [] }).catch(() => {});
  activeDungeonStates.delete(userId);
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
// Hors scope de la refonte "même moteur que solo" (PARTIES 1-10) — moteur
// générique conservé tel quel, non lié aux items/invocations/maîtrise.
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

    // TODO(temp diagnostic — HP NaN donjon groupe) : à retirer une fois la cause confirmée.
    console.log('[DONJON NaN] (groupe)', m.username, 'p.hp:', p.hp, typeof p.hp);
    console.log('[DONJON NaN] (groupe)', m.username, 'p.max_hp:', p.max_hp, typeof p.max_hp);
    console.log('[DONJON NaN] (groupe)', m.username, 'stats.maxHp:', stats?.maxHp, typeof stats?.maxHp);

    // Même garde défensive qu'en solo — parseInt(p.hp) peut valoir NaN, et
    // Math.min(NaN, x) retourne toujours NaN quel que soit x.
    const rawHp = parseInt(p.hp);
    const memberHp = Number.isFinite(rawHp) && rawHp >= 0
      ? Math.min(rawHp, stats.maxHp)
      : stats.maxHp;

    console.log('[DONJON NaN] (groupe)', m.username, 'memberHp init:', memberHp, typeof memberHp);

    memberStates[m.user_id] = {
      hp:       memberHp,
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
          else if (zone === 'void'  && roll < 0.2)  mobDmg = Math.random() < 0.2 ? target.hp : Math.max(1, Math.floor(calcMobDamage(monster.atk, target.stats.def)));
          else if (zone === 'ruins' && roll < 0.25) mobDmg = Math.max(1, Math.floor(calcMobDamage(monster.atk, target.stats.def) * 3.0));
          else mobDmg = Math.max(1, Math.floor(calcMobDamage(monster.atk, target.stats.def) * (0.65 + Math.random() * 0.35)));
        } else {
          mobDmg = Math.max(1, Math.floor(calcMobDamage(monster.atk, target.stats.def) * (0.85 + Math.random() * 0.3)));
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

    if (parseInt(player.level) < config.min_level) {
      return interaction.editReply({
        content: `❌ Tu dois être au moins niveau **${config.min_level}** pour ce donjon.`
      });
    }

    if (activeCombatUsers.has(userId)) {
      return interaction.editReply({ content: '❌ Tu es déjà en combat !' });
    }
    if (activePvpUsers.has(userId)) {
      return interaction.editReply({ content: '❌ Tu es en duel PVP !' });
    }

    // Zones 30+ — avertissement à la première entrée (sendTutorialTip est
    // verrouillé < niveau 10, inapplicable ici — voir sendZoneWarning).
    const ZONE_WARNINGS = {
      void_primordial: ['entered_void_primordial', "🌑 **Le Vide Primordial** — Tes invocations seront dévorées ici. Nécromancien, Forgeur, Invocateur : soyez vigilants."],
      midas_kingdom:   ['entered_midas_kingdom', "👑 **Royaume de Midas** — Les monstres volent ton or. Si tu perds contre le Roi, il prendra un de tes items équipés pour toujours."],
      beyond:          ['entered_beyond', "✨ **L'Au-delà** — La zone finale. Les monstres se régénèrent, renvoient tes dégâts et ignorent parfois tes attaques. Seuls les meilleurs survivent."],
    };
    if (ZONE_WARNINGS[zone]) {
      const [flag, message] = ZONE_WARNINGS[zone];
      await sendZoneWarning(userId, flag, interaction.channel, message).catch(() => {});
    }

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

    // ── PARTIES 1-8 — Mise en place, même moteur que /attack ─────────────────
    const { weapon, armor, accessory } = await fetchEquipped(player);
    // Capturé en entier (pas seulement déstructuré) pour computeMobScaling(),
    // qui a besoin de l'objet complet { atk, maxHp } — puissance réelle du
    // joueur, équipement inclus.
    const playerStatsFullDng = computeStats(player, weapon, armor, accessory);
    const {
      atk: baseAtk, def: pDef, maxHp,
      poisonBoost, summonPower, elementalAmp, adaptiveArmor, healPower,
      critDevastation, turretPower, rageFuel, soulHarvest, manaShield,
    } = playerStatsFullDng;
    const availSkills = getPlayerSkillsWithChoices(player);
    const skillSpecs = player.skill_specs || {};

    // Maîtrise des sorts (identique au solo /attack)
    const { rows: masteryRows } = await pool.query(
      'SELECT skill_id, uses, mastery_level FROM spell_mastery WHERE user_id = $1',
      [userId]
    );
    const masteryMap = {};
    for (const row of masteryRows) {
      const lvl = parseInt(row.mastery_level) - 1;
      masteryMap[row.skill_id] = {
        uses: parseInt(row.uses),
        level: lvl,
        multiplier: MASTERY_MULTIPLIERS[lvl] || 1.0,
      };
    }

    // Invocateur — précharge la collection (restaure les créatures mortes au
    // combat précédent), comme en solo/groupe.
    let invCollectionCache = [];
    let invCaptureModePending = false;
    if (player.specialization === 'invocateur') {
      await pool.query(
        `UPDATE summoner_collection SET hp = max_hp WHERE user_id = $1 AND hp <= 0`,
        [userId]
      ).catch(() => {});
      const { rows: collRows } = await pool.query(
        'SELECT * FROM summoner_collection WHERE user_id = $1',
        [userId]
      );
      invCollectionCache = collRows;
      if (!invCollectionCache.length) {
        await ensureSummonerStarters(userId).catch(err => console.error('[INVOCATEUR] ensureSummonerStarters:', err.message));
        const { rows: reloaded } = await pool.query('SELECT * FROM summoner_collection WHERE user_id = $1', [userId]);
        invCollectionCache = reloaded;
      }
      invCaptureModePending = !!player.summoner_capture_pending;
      if (invCaptureModePending) {
        await pool.query('UPDATE players SET summoner_capture_pending = false WHERE user_id = $1', [userId]).catch(() => {});
      }
    }

    activeCombatUsers.add(userId);

    const monster = await generateRoomMonster(zone);
    if (!monster) {
      activeCombatUsers.delete(userId);
      return interaction.editReply({ content: '❌ Impossible de générer un monstre pour cette zone.' });
    }
    const mobScalingTierDng = applyMobScalingDng(monster, zone, playerStatsFullDng);

    // TODO(temp diagnostic — HP NaN donjon) : à retirer une fois la cause confirmée.
    console.log('[DONJON NaN] player.hp:', player.hp, typeof player.hp);
    console.log('[DONJON NaN] player.max_hp:', player.max_hp, typeof player.max_hp);
    console.log('[DONJON NaN] playerStatsFullDng.maxHp:', playerStatsFullDng?.maxHp, typeof playerStatsFullDng?.maxHp);

    // Filet de sécurité — parseInt(player.hp) peut valoir NaN (valeur absente/
    // corrompue), et Math.min(NaN, x) retourne toujours NaN quel que soit x.
    // On ne peut pas utiliser `parseInt(player.hp) || fallback` tel quel : un
    // joueur à 0 HP ferait basculer sur le fallback à cause du 0 falsy.
    let safePHp = parseInt(player.hp);
    if (!Number.isFinite(safePHp)) safePHp = parseInt(player.max_hp) || maxHp || 100;
    const safeMaxHp = Number.isFinite(maxHp) ? maxHp : (parseInt(player.max_hp) || 100);

    console.log('[DONJON NaN] state.pHp init:', Math.min(safePHp, safeMaxHp), typeof safePHp);

    const state = {
      room: 1, totalRooms: config.rooms, isBoss: false,
      pHp: Math.min(safePHp, safeMaxHp), maxHp: safeMaxHp, pDef, baseAtk,
      mobScalingTier: mobScalingTierDng,
      monsters: [monster], targetIndex: 0, monsterBase: monster,
      skillPage: 0, availSkills, skillSpecs, skillCooldowns: initCooldowns(availSkills),
      combatLog: [], turn: 0, combatOver: false, processing: false,
      username: player.username, specialization: player.specialization || null,
      weapon, armor, accessory,
      // Poison/brûlure infligés PAR le joueur AU monstre (sorts/poison d'item)
      poisonTurns: 0, poisonDmg: 0, burnTurns: 0, burnDmg: 0,
      // Brûlure infligée par le BOSS au joueur (mécanique donjon "Flammes") —
      // nommage distinct de burnTurns/burnDmg (monstre) pour éviter toute confusion.
      bossBurnTurns: 0, skipTurn: false,
      monsterSkipTurns: 0, monsterBlindTurns: 0,
      immuneTurns: 0, absorbTurns: 0, absorbPct: 60, absorbUsed: false,
      dmgReduceTurns: 0, dmgReducePct: 0,
      brsRageTurns: 0, brsRageAtkBonus: 0, brsLifestealTurns: 0, brsLifestealPct: 0, brsIgnoreDefTurns: 0,
      dkConvertTurns: 0, dkConvertPct: 0, dkAtkMult: 1, dkAtkTurns: 0,
      // Nécromancien
      necUndeads: [], necDeathBonus: 0, necMiasmeActive: false, necMiasmeDmg: 0, necLifeLink: false,
      necAutoSummon: false, necDeathAura: false, necMaxUndead: 3, necEliteSummons: false,
      necSkeletonWarrior: false, necArcherFast: false, necSouls: 0, necUltUsed: false,
      // Forgeur
      forTurrets: [], forBombTicks: [], forMaxTurrets: 5, forMiasmeActive: false, forArmorPlating: false,
      forDoubleShot: false, forSalveThisTurn: false, forSuraTurns: 0,
      // Rôdeur
      wolfActive: false, wolfAtk: 0.25, wolfExtraTurns: 0, wolfExtraCount: 0,
      wolfFuryTurns: 0, wolfFuryMult: 3, wolfCritThisTurn: false, wolfTripleThisTurn: false,
      // Invocateur
      invActiveCreatures: [], invCollectionCache,
      invMaxActive: (player.level >= 20 && player.specialization === 'invocateur') ? 4 : 3,
      invMaxCollection: player.level >= 20 ? 7 : 6,
      invCaptureMode: invCaptureModePending, invResurrectionReady: false, invUltUsed: false,
      invFusionActive: false, invFusionStats: null, invFusionMembers: null, invFusionTurns: 0,
      invPackInstinct: 0, invLinkedRegen: false, invAutoCapture: false, invForcedEvolution: false,
      invTotalMastery: false, invSyncNextSkill: false,
      invDeadThisCombat: new Set(), invCreaturesThatFought: new Set(), invPactBoostActive: false,
      // Élémentaliste
      eleFireActive: false, eleFireTurns: 0, eleIceActive: false, eleIceTurns: 0,
      eleLightningActive: false, eleLightningTurns: 0, eleFreeze: 0, eleBurnTurns: 0, eleBurnDmg: 0,
      eleCatalyst: false, eleOverheat: false, eleFrostExtend: false, eleConduit: false,
      eleManaShield: false, eleAvatarChoice: false, pendingBonusDmg: 0,
      // Barde / Assassin / Familiers génériques
      brdAtkBuff: 0, brdAtkBuffTurns: 0, brdMissTurns: 0, brdSelfDmgTurns: 0, barRegenTurns: 0, brdCrescendo: false,
      assDoubleTurns: 0, assEvadePending: false, assEvadeCharges: 1,
      familiarTurns: 0, familiarAtk: 0, familiarCount: 1,
      mDefDebuffTurns: 0, mDefDebuffPct: 0, mDefPreDebuff: 0,
      ultUsed: false, ultUsesRemaining: 1,
      goldStolen: 0, atkReduceTurns: 0, atkReducePct: 15,
      itemAbsorbPct: getStatBonus(weapon, armor, 'absorb', accessory), itemAbsorbUsed: false, itemPoisonApplied: false,
      // Effets d'items/enchantements (audit complet — voir computeStats)
      itemPoisonBoost:   poisonBoost     || 0,
      itemSummonPower:   summonPower     || 0,
      itemElementalAmp:  elementalAmp    || 0,
      itemAdaptiveArmor: adaptiveArmor   || 0,
      itemHealPower:     healPower       || 0,
      itemCritDev:       critDevastation || 0,
      itemTurretPower:   turretPower     || 0,
      itemRageFuel:      rageFuel        || 0,
      itemSoulHarvest:   soulHarvest     || 0,
      itemManaShield:    manaShield      || 0,
      resistanceStacks: 0,
      masteryMap,
    };

    applyPassiveSkillChoices(player, state);
    if (mobScalingTierDng > 0) {
      const tierLabels = ['', '⚡ Monstres renforcés', '💀 Monstres puissants', '☠️ Monstres légendaires'];
      state.combatLog.push(`${tierLabels[mobScalingTierDng]} — ils ont senti ta puissance !`);
    }
    activeDungeonStates.set(userId, state);

    await interaction.editReply({ content: `🏚️ Tu entres dans **${config.name}**…` });
    const msg = await interaction.channel.send({
      embeds: [buildDungeonEmbed(state, config)],
      components: buildDungeonRow(state, userId),
    });

    function endDungeon() {
      activeCombatUsers.delete(userId);
      activeDungeonStates.delete(userId);
    }

    // Item ignore_def — bonus fixe (indépendant des buffs temporaires de sort)
    const itemIgnoreDef = getStatBonus(weapon, armor, 'ignore_def', accessory);
    const itemLifesteal = getStatBonus(weapon, armor, 'lifesteal', accessory);
    const itemCritBonus = getStatBonus(weapon, armor, 'crit_bonus', accessory);

    function basicAttack() {
      const target = state.monsters[0];
      const effIgnoreDef = (state.ignoreDefTurns > 0 ? 100 : 0) + itemIgnoreDef;
      const isCrit = Math.random() < critChance(player.class, itemCritBonus);
      return Math.max(1, calcDamage(state.baseAtk, target.def, {
        ignoreDef: effIgnoreDef,
        isCrit,
        critMult: 1.8,
        critDevastation: state.itemCritDev || 0,
      }));
    }

    // ── PARTIE 9 — fin de salle normale : matériau (40%), item (taux réduit),
    // écran de récompense avec bouton pour continuer ─────────────────────────
    async function handleRoomClear() {
      const monster = state.monsters[0];
      state.combatLog.push(`💀 **${monster.name}** est vaincu !`);

      if (state.isBoss) {
        state.combatOver = true;
        await completeDungeon(msg, state, player, config, zone);
        endDungeon();
        return;
      }

      await pool.query('UPDATE players SET hp = $1 WHERE user_id = $2', [state.pHp, userId]).catch(() => {});

      const rewardLines = [];
      const roomItem = await rollLootForVictory(zone, false, null, userId, 0.5, false).catch(() => null);
      if (roomItem) {
        const rData = RARITY[roomItem.rarity];
        rewardLines.push(`🎁 ${rData?.emoji || '⚪'} **${roomItem.name}** (${rData?.label || roomItem.rarity}) droppé !`);
      }
      const material = await rollRoomMaterial(userId, monster.baseName || monster.name).catch(() => null);
      if (material) rewardLines.push(`🧪 **${material}** obtenu !`);
      if (!rewardLines.length) rewardLines.push('*(Aucun butin cette fois.)*');

      const isLastRoom = state.room >= state.totalRooms;
      await msg.edit({
        embeds: [buildRoomVictoryEmbed(config, state, rewardLines)],
        components: buildRoomVictoryRow(userId, isLastRoom),
      }).catch(() => {});
    }

    // Bouton "Salle suivante" / "Affronter le boss" — génère le nouveau
    // monstre, réinitialise SES stats (poison/burn/debuffs), mais conserve les
    // invocations et buffs du joueur (PARTIE 10 — persistent entre salles).
    async function advanceRoom() {
      state.room++;
      state.poisonTurns = 0; state.poisonDmg = 0; state.burnTurns = 0; state.burnDmg = 0;
      state.monsterSkipTurns = 0; state.monsterBlindTurns = 0;
      state.mDefDebuffTurns = 0; state.mDefPreDebuff = 0;

      let nextMonster;
      if (state.room > state.totalRooms) {
        state.isBoss = true;
        nextMonster = buildBossMonster(config);
        state.combatLog = [`👑 Le boss **${config.boss.name}** apparaît !`];
      } else {
        nextMonster = await generateRoomMonster(zone);
        if (!nextMonster) {
          state.combatOver = true;
          endDungeon();
          await msg.edit({ content: '❌ Impossible de générer un monstre pour cette zone.', embeds: [], components: [] }).catch(() => {});
          return;
        }
        state.combatLog = [`✅ Salle ${state.room - 1} libérée ! Salle ${state.room}/${state.totalRooms}…`];
      }
      const roomScalingTier = applyMobScalingDng(nextMonster, zone, playerStatsFullDng);
      state.mobScalingTier = roomScalingTier;
      if (roomScalingTier > 0) {
        const tierLabels = ['', '⚡ Monstres renforcés', '💀 Monstres puissants', '☠️ Monstres légendaires'];
        state.combatLog.push(`${tierLabels[roomScalingTier]} — ils ont senti ta puissance !`);
      }
      state.monsters = [nextMonster];
      state.monsterBase = nextMonster;
      state.targetIndex = 0;

      await msg.edit({
        embeds: [buildDungeonEmbed(state, config)],
        components: buildDungeonRow(state, userId),
      }).catch(() => {});
    }

    const collector = msg.createMessageComponentCollector({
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
          components: buildDungeonRow(state, userId),
        }).catch(() => {});
        return;
      }

      if (state.processing) return;
      state.processing = true;

      try {
        // ── Abandon
        if (btn.customId === `dng_flee_${userId}`) {
          state.combatOver = true;
          collector.stop('fled');
          await pool.query('UPDATE players SET hp = $1 WHERE user_id = $2', [state.pHp, userId]).catch(() => {});
          endDungeon();
          await msg.edit({
            content: `🏃 Tu abandonnes **${config.name}** à la salle ${state.room}/${state.totalRooms}.`,
            embeds: [], components: [],
          }).catch(() => {});
          return;
        }

        // ── Salle suivante (depuis l'écran de récompense)
        if (btn.customId === `dng_next_${userId}`) {
          await advanceRoom();
          return;
        }

        state.skillPage = 0;
        state.turn++;
        const target = state.monsters[0];
        let pdmg = 0;
        let skIdUsed = null;

        // ── Action du joueur (skip si le boss a posé un Séisme) ─────────────
        const playerSkipped = state.skipTurn;
        if (playerSkipped) {
          state.skipTurn = false;
          state.combatLog.push(`⏭️ **Séisme** — ton tour est sauté !`);
        } else {
          const cds = effectiveSkillCooldowns(state);
          const effIgnoreDef = (state.ignoreDefTurns > 0 ? 100 : 0) + itemIgnoreDef;
          if (btn.customId.startsWith('dng_sk_')) {
            const skillId = parseSkillIdFromCustomId(btn.customId, 'dng', userId);
            const skill = state.availSkills.find(s => s.id === skillId);
            if (skill && !(cds[skillId] > 0)) {
              skIdUsed = skillId;
              // transcendent_boss (Au-delà) — mémorise le dernier sort utilisé
              // pour que Le Transcendant puisse le recopier contre toi à son tour.
              state.lastPlayerSkill = skillId;
              const pow = skillPower(skillId, player.level);
              pdmg = Math.max(0, computeSkillDamage(skillId, pow, state.baseAtk, target.def, effIgnoreDef, target.hp, target.maxHp, state));
              state.skillCooldowns[skillId] = skill.cooldownTurns || 3;
              if (skillId.endsWith('_ult')) {
                state.ultUsed = true;
                state.ultUsesRemaining = Math.max(0, (state.ultUsesRemaining || 1) - 1);
              }
              const _mastMult = state.masteryMap?.[skillId]?.multiplier ?? 1.0;
              if (_mastMult > 1.0 && pdmg > 0) pdmg = Math.floor(pdmg * _mastMult);
              const sideDesc = applySkillSideEffects(skillId, pow, state, pdmg, state.skillSpecs);
              if (state.pendingBonusDmg) { pdmg += Math.floor(state.pendingBonusDmg || 0); state.pendingBonusDmg = 0; }
              state.combatLog.push(pdmg > 0
                ? `⚡ **${skill.name}** → **${pdmg}** dégâts !${sideDesc ? ' ' + sideDesc : ''}`
                : `⚡ **${skill.name}** !${sideDesc ? ' ' + sideDesc : ''}`);
            } else {
              pdmg = basicAttack();
              state.combatLog.push(`⚔️ Tu attaques **${target.name}** → **${pdmg}** dégâts.`);
            }
          } else {
            pdmg = basicAttack();
            state.combatLog.push(`⚔️ Tu attaques **${target.name}** → **${pdmg}** dégâts.`);
          }

          if (target.alive) {
            // phase_shield (Au-delà) — le mob était intangible pendant son
            // tour précédent (30% chance) : ton attaque de ce tour est annulée.
            if (target.phaseShieldThisTurn) {
              state.combatLog.push(`🛡️ **${target.name}** était en phase — ton attaque est annulée !`);
              pdmg = 0;
              target.phaseShieldThisTurn = false;
            }
            target.hp = Math.max(0, target.hp - pdmg);
            // reflect_15 (Au-delà) — renvoie 15% des dégâts encaissés au joueur.
            // Vérifie trait ET extraTraits (monstres à mécaniques combinées).
            if ((target.trait === 'reflect_15' || target.extraTraits?.includes('reflect_15')) && pdmg > 0) {
              const reflected = Math.floor(pdmg * 0.15);
              state.pHp = Math.max(0, state.pHp - reflected);
              state.combatLog.push(`🔄 **${target.name}** renvoie **${reflected}** dégâts !`);
            }
            if (target.hp <= 0) checkMobDeath(target, state, state.combatLog, player.specialization === 'necro');
          }

          // Item/enchant lifesteal (exclu m2, déjà auto-heal identique aux dégâts infligés)
          if (itemLifesteal > 0 && pdmg > 0 && skIdUsed !== 'm2') {
            state.pHp = Math.min(state.maxHp, state.pHp + Math.floor((pdmg * itemLifesteal) / 100));
          }
          // Item/enchant rage_fuel — réduit un CD aléatoire par frappe réussie
          if ((state.itemRageFuel || 0) > 0 && pdmg > 0) {
            const onCdKeys = Object.keys(state.skillCooldowns || {}).filter(k => state.skillCooldowns[k] > 0);
            if (onCdKeys.length) {
              const randKey = onCdKeys[Math.floor(Math.random() * onCdKeys.length)];
              state.skillCooldowns[randKey] = Math.max(0, state.skillCooldowns[randKey] - state.itemRageFuel);
            }
          }

          // Maîtrise du sort utilisé
          if (skIdUsed) {
            incrementSpellUse(userId, skIdUsed).then(({ uses, level: newMastLevel }) => {
              const prevMastLevel = state.masteryMap[skIdUsed]?.level ?? 0;
              state.masteryMap[skIdUsed] = { uses, level: newMastLevel, multiplier: MASTERY_MULTIPLIERS[newMastLevel] };
              if (newMastLevel > prevMastLevel) {
                const _sk = state.availSkills.find(s => s.id === skIdUsed);
                const _bonus = Math.round(MASTERY_MULTIPLIERS[newMastLevel] * 100 - 100);
                msg.channel?.send(`✨ **Maîtrise améliorée !** **${player.username}** maîtrise mieux **${_sk?.name || skIdUsed}** — Niveau **${MASTERY_NAMES[newMastLevel]}** ★${newMastLevel + 1} (+${_bonus}% efficacité) !`).catch(() => {});
              }
            }).catch(() => {});
          }

          for (const sid of Object.keys(state.skillCooldowns)) {
            if (state.skillCooldowns[sid] > 0) state.skillCooldowns[sid]--;
          }

          // ── Invocations — attaquent chaque tour (même moteur que /attack) ──
          if (target.alive) {
            // Nécromancien
            if (Array.isArray(state.necUndeads) && state.necUndeads.length > 0) {
              const necAtkBonus = 1 + (state.necDeathBonus || 0) * 0.08;
              const necSummonMult = 1 + ((state.itemSummonPower || 0) / 100);
              if (state.necDeathAura && target.alive) {
                const auraMult = Math.max(0.01, 1 - state.necUndeads.length * 0.03);
                target.atk = Math.max(1, Math.floor(target.atk * auraMult));
              }
              if (state.necMiasmeActive && (state.necMiasmeDmg || 0) > 0 && target.alive) {
                target.hp = Math.max(0, target.hp - state.necMiasmeDmg);
                state.combatLog.push(`☣️ Miasme — **${state.necMiasmeDmg}** dmg`);
              }
              const deadUndeads = [];
              const uniqueRoles = new Set();
              for (const u of state.necUndeads) {
                if (!target.alive) break;
                const isDouble = (u.attackTwice && !uniqueRoles.has(u.role));
                uniqueRoles.add(u.role);
                const times = isDouble ? 2 : 1;
                for (let t = 0; t < times; t++) {
                  if (!target.alive) break;
                  const effectiveDef = Math.floor(target.def * (1 - (u.ignoreDefPct || 0)));
                  const uAtkMod = necAtkBonus * (u.atkMult || 1) * necSummonMult;
                  const udmg = Math.max(1, Math.floor(u.atk * uAtkMod) - effectiveDef);
                  if (u.role === 'minor_lich') {
                    const debP = u.debuffPct || 0.15;
                    target.atk = Math.max(1, Math.floor(target.atk * (1 - debP)));
                    target.def = Math.max(0, Math.floor(target.def * (1 - debP)));
                  }
                  target.hp = Math.max(0, target.hp - udmg);
                  state.combatLog.push(`🦴 **${u.role}** → **${target.name}** — **${udmg}** dégâts`);
                  if (target.hp <= 0) checkMobDeath(target, state, state.combatLog, true);
                  if (state.necLifeLink) state.pHp = Math.min(state.maxHp, state.pHp + Math.floor(state.maxHp * 0.05));
                }
                if (u.hp !== undefined && u.hp <= 0) deadUndeads.push(u);
              }
              if (deadUndeads.length) {
                state.necDeathBonus = (state.necDeathBonus || 0) + deadUndeads.length;
                for (const alive of state.necUndeads.filter(u => !deadUndeads.includes(u))) {
                  alive.atkMult = (alive.atkMult || 1) + 0.12 * deadUndeads.length;
                }
                state.necUndeads = state.necUndeads.filter(u => !deadUndeads.includes(u));
                state.combatLog.push(`🌟 Lien des Morts — ${deadUndeads.length} mort(s) → +${deadUndeads.length * 8}% ATK nécro !`);
                if (state.necAutoSummon && state.necUndeads.length < (state.necMaxUndead || 3)) {
                  state.necUndeads.push({ role: 'skeleton', atk: Math.floor((state.baseAtk || 10) * 0.20), hp: 50, maxHp: 50, shieldReady: true, shieldCount: 1 });
                  state.combatLog.push(`🦴 Légion Croissante — squelette auto-invoqué !`);
                }
              }
            }

            // Rôdeur
            if (state.wolfActive && target.alive) {
              const totalWolves = 1 + (state.wolfExtraTurns > 0 ? (state.wolfExtraCount || 0) : 0);
              const furyMult = state.wolfFuryTurns > 0 ? (state.wolfFuryMult || 3) : 1;
              const wolfCritMult = state.wolfCritThisTurn ? 2 : 1;
              const tripleCount = state.wolfTripleThisTurn ? 3 : 1;
              const predatorMult = state.rngPredator ? 1.30 : 1;
              const wolfSummonMult = 1 + ((state.itemSummonPower || 0) / 100);
              const wolfDmg = Math.floor(state.baseAtk * (state.wolfAtk || 0.25) * furyMult * wolfCritMult * predatorMult * tripleCount * wolfSummonMult) * totalWolves;
              target.hp = Math.max(0, target.hp - wolfDmg);
              state.combatLog.push(`🐺 **Loup**${totalWolves > 1 ? ` ×${totalWolves}` : ''} → **${target.name}** — **${wolfDmg}** dégâts`);
              if (state.wolfExtraTurns > 0) state.wolfExtraTurns--;
              if (state.wolfFuryTurns > 0) state.wolfFuryTurns--;
              state.wolfCritThisTurn = false; state.wolfTripleThisTurn = false;
              if (target.hp <= 0) checkMobDeath(target, state, state.combatLog, false);
            }

            // Forgeur
            if (player.specialization === 'forgeur') {
              const forSummonMult = 1 + ((state.itemSummonPower || 0) / 100);
              if (state.forTurrets.length > 0 && target.alive) {
                const attackTimes = state.forSalveThisTurn ? 2 : 1;
                state.forSalveThisTurn = false;
                for (const turret of state.forTurrets) {
                  for (let at = 0; at < attackTimes; at++) {
                    if (!target.alive) break;
                    const tAtk = Math.max(1, Math.floor(turret.atk * (turret.atkMult || 1) * forSummonMult) - Math.floor(target.def * 0.3));
                    target.hp = Math.max(0, target.hp - tAtk);
                    if (state.forDoubleShot && Math.random() < 0.30) {
                      const bonus = Math.max(1, Math.floor(turret.atk * (turret.atkMult || 1) * forSummonMult) - Math.floor(target.def * 0.3));
                      target.hp = Math.max(0, target.hp - bonus);
                    }
                    if (target.hp <= 0) checkMobDeath(target, state, state.combatLog, false);
                  }
                }
                state.combatLog.push(`🔧 **Tourelles** ×${state.forTurrets.length}${attackTimes > 1 ? ' (salve)' : ''} → **${target.name}**`);
              }
              for (const bomb of state.forBombTicks) bomb.turns--;
              const exploding = state.forBombTicks.filter(b => b.turns <= 0);
              for (const bomb of exploding) {
                if (target.alive) {
                  target.hp = Math.max(0, target.hp - bomb.dmg);
                  if (target.hp <= 0) checkMobDeath(target, state, state.combatLog, false);
                }
                state.combatLog.push(`💣 BOOM — **${bomb.dmg}** dégâts !`);
              }
              state.forBombTicks = state.forBombTicks.filter(b => b.turns > 0);
            }

            // Invocateur
            if (player.specialization === 'invocateur' && state.invActiveCreatures.length > 0 && target.alive) {
              if (state.invFusionActive && state.invFusionStats) {
                const fusionDmg = Math.max(1, state.invFusionStats.atk);
                target.hp = Math.max(0, target.hp - fusionDmg);
                state.combatLog.push(`🌟 **Entité Fusionnée** → **${target.name}** — **${fusionDmg}** dégâts`);
                if (target.hp <= 0) checkMobDeath(target, state, state.combatLog, false);
                state.invFusionTurns--;
                if (state.invFusionTurns <= 0) {
                  state.invFusionActive = false;
                  state.invActiveCreatures = (state.invFusionMembers || []).filter(c => c.isAlive);
                  state.invFusionMembers = null;
                  state.combatLog.push(`✨ La fusion se dissout — tes créatures reprennent leur forme.`);
                }
              } else {
                for (const creature of [...state.invActiveCreatures]) {
                  if (!creature.isAlive) continue;

                  if (creature.ability === 'heal_totem') {
                    const healAmt = Math.floor(state.maxHp * 0.08);
                    state.pHp = Math.min(state.maxHp, state.pHp + healAmt);
                    state.combatLog.push(`💚 **${creature.name}** → soigne **+${healAmt}** HP !`);
                    continue;
                  }

                  if (!target.alive) continue;
                  const packBonus = state.invPackInstinct
                    ? 1 + (state.invActiveCreatures.filter(c => c.isAlive).length * state.invPackInstinct)
                    : 1.0;
                  const summonMult = 1 + ((state.itemSummonPower || 0) / 100);
                  let creatureDmg;
                  if (creature.ignoreDefPct) {
                    const defIgnored = Math.floor(target.def * creature.ignoreDefPct);
                    creatureDmg = Math.max(1, Math.floor(creature.atk * creature.atkMult * packBonus * summonMult) - target.def + defIgnored);
                  } else {
                    creatureDmg = Math.max(1, Math.floor(creature.atk * creature.atkMult * packBonus * summonMult) - Math.floor(target.def * 0.5));
                  }
                  const attacks = creature.doubleAttack ? 2 : (creature.tripleAttackThisTurn ? 3 : 1);
                  let totalCreatureDmg = 0;
                  for (let i = 0; i < attacks; i++) {
                    if (!target.alive) break;
                    target.hp = Math.max(0, target.hp - creatureDmg);
                    totalCreatureDmg += creatureDmg;
                    if (target.hp <= 0) checkMobDeath(target, state, state.combatLog, false);
                  }
                  creature.tripleAttackThisTurn = false;
                  state.combatLog.push(`✨ **${creature.name}** → **${target.name}** — **${totalCreatureDmg}** dégâts${attacks > 1 ? ` (×${attacks})` : ''}`);
                  if (state.invLinkedRegen) state.pHp = Math.min(state.maxHp, state.pHp + Math.floor(state.maxHp * 0.03));
                  if (creature.ability === 'regen') creature.hp = Math.min(creature.maxHp, creature.hp + Math.floor(creature.maxHp * 0.05));
                  if (creature.ability === 'drain') state.pHp = Math.min(state.maxHp, state.pHp + Math.floor(totalCreatureDmg * 0.10));
                  if (creature.ability === 'lifesteal') creature.hp = Math.min(creature.maxHp, creature.hp + Math.floor(totalCreatureDmg * 0.15));
                  if (creature.ability === 'poison' && target.alive) { target.poisonTurns = Math.max(target.poisonTurns || 0, 3); target.poisonDmg = (target.poisonDmg || 0) + 8; }
                  if (creature.ability === 'burn' && target.alive) { target.burnTurns = Math.max(target.burnTurns || 0, 2); target.burnDmg = (target.burnDmg || 0) + 10; }
                  if (creature.tempTurns !== undefined) {
                    creature.tempTurns--;
                    if (creature.tempTurns <= 0) { creature.isAlive = false; state.combatLog.push(`💨 **${creature.name}** disparaît.`); }
                  }
                }
                if (state.invPactBoostActive) {
                  for (const c of state.invActiveCreatures) c.atkMult = Math.max(1.0, (c.atkMult || 1) - 0.30);
                  state.invPactBoostActive = false;
                }
                for (const c of state.invActiveCreatures) {
                  if (c.hp <= 0 && c.isAlive) {
                    if (state.invResurrectionReady) {
                      c.hp = Math.floor(c.maxHp * 0.30);
                      state.invResurrectionReady = false;
                      state.combatLog.push(`💫 **${c.name}** est ressuscité(e) à 30% HP !`);
                    } else {
                      c.isAlive = false;
                      state.invDeadThisCombat?.add(c.name);
                      state.combatLog.push(`💀 **${c.name}** est détruit(e) !`);
                    }
                  }
                }
                state.invActiveCreatures = state.invActiveCreatures.filter(c => c.isAlive);
              }
            }
          }

          // ── Poison/brûlure infligés au monstre — tick de fin de tour ────────
          if (target.alive && state.poisonTurns > 0) {
            target.hp = Math.max(0, target.hp - state.poisonDmg);
            state.poisonTurns--;
            state.combatLog.push(`☠️ Poison — **${state.poisonDmg}** dégâts (${state.poisonTurns} restant${state.poisonTurns !== 1 ? 's' : ''})`);
            if (target.hp <= 0) checkMobDeath(target, state, state.combatLog, player.specialization === 'necro');
          }
          if (target.alive && state.burnTurns > 0) {
            target.hp = Math.max(0, target.hp - state.burnDmg);
            state.burnTurns--;
            state.combatLog.push(`🔥 Brûlure — **${state.burnDmg}** dégâts (${state.burnTurns} restant${state.burnTurns !== 1 ? 's' : ''})`);
            if (target.hp <= 0) checkMobDeath(target, state, state.combatLog, player.specialization === 'necro');
          }
        } // end if (!playerSkipped)

        // ── Monstre vaincu → écran de fin de salle / fin de donjon ──────────
        if (!target.alive || target.hp <= 0) {
          await handleRoomClear();
          return;
        }

        // ── Tour du monstre ──────────────────────────────────────────────────
        let mobDmg = 0;

        if (state.bossBurnTurns > 0) {
          state.bossBurnTurns--;
          // Passe par le pipeline tank (Golem de Pierre) au lieu de toucher
          // state.pHp directement — sinon la brûlure du boss bypassait le Golem.
          let burnTickDmg = Math.floor(state.maxHp * 0.05);
          burnTickDmg = applyGolemAbsorb(state, burnTickDmg, state.combatLog, player.username);
          if (burnTickDmg > 0) {
            state.pHp = Math.max(0, state.pHp - burnTickDmg);
            state.combatLog.push(`🔥 Brûlure — **${burnTickDmg}** dégâts !`);
          }
        }

        // Item/enchant adaptive_armor — DEF bonus croissant avec les HP manquants
        const hpMissingPct = state.maxHp > 0 ? Math.max(0, 1 - state.pHp / state.maxHp) : 0;
        const adaptiveArmorBonus = Math.floor(state.pDef * ((state.itemAdaptiveArmor || 0) / 100) * hpMissingPct);
        const effectivePDef = state.pDef + adaptiveArmorBonus;

        // ── Zones 30+ — mécaniques de début de tour monstre (même comportement
        // qu'en solo/groupe — voir attack.js/group_combat.js) ──────────────────
        if (target.trait === 'absorption_invoc') {
          let absorbed = null;
          if (state.necUndeads?.length) {
            state.necUndeads.shift();
            absorbed = 'un mort-vivant';
          } else if (state.forTurrets?.length) {
            state.forTurrets.shift();
            absorbed = 'une tourelle';
          } else if (state.invActiveCreatures?.length) {
            const victim = state.invActiveCreatures.shift();
            absorbed = victim.name;
          } else if (state.wolfActive) {
            state.wolfActive = false;
            absorbed = 'le loup';
          }
          state.combatLog.push(absorbed
            ? `🌑 **${target.name}** absorbe **${absorbed}** dans le vide !`
            : `🌑 **${target.name}** scrute le vide... rien à absorber.`);
        }

        if (target.trait === 'malediction_croissante') {
          target.curseTurns = (target.curseTurns || 0) + 1;
          target.atk = Math.floor((target.baseAtk || target.atk) * (1 + target.curseTurns * 0.10));
          state.combatLog.push(`😈 **${target.name}** gagne +10% ATK ! (×${target.curseTurns} stacks → ATK: ${target.atk})`);
        }

        if (target.trait === 'eradicator' && state.turn === 1) {
          const destroyed = [];
          if (state.necUndeads?.length) { destroyed.push(`${state.necUndeads.length} mort(s)-vivant(s)`); state.necUndeads = []; }
          if (state.forTurrets?.length) { destroyed.push(`${state.forTurrets.length} tourelle(s)`); state.forTurrets = []; }
          if (state.invActiveCreatures?.length) { destroyed.push(...state.invActiveCreatures.map(c => c.name)); state.invActiveCreatures = []; }
          if (state.wolfActive) { destroyed.push('le loup'); state.wolfActive = false; }
          if (destroyed.length) state.combatLog.push(`💀 **${target.name}** annihile : ${destroyed.join(', ')} !`);
        }

        if ((target.trait === 'regen_15' || target.extraTraits?.includes('regen_15')) && target.hp > 0) {
          const regenAmt = Math.floor(target.maxHp * 0.15);
          target.hp = Math.min(target.maxHp, target.hp + regenAmt);
          state.combatLog.push(`💚 **${target.name}** régénère **${regenAmt}** HP !`);
        }

        if ((target.trait === 'phase_shield' || target.extraTraits?.includes('phase_shield')) && Math.random() < 0.30) {
          target.phaseShieldThisTurn = true;
          state.combatLog.push(`🛡️ **${target.name}** entre en phase — ta prochaine attaque sera annulée !`);
        }

        if (target.trait === 'midas_king') {
          target.midasTouches = (target.midasTouches || 0) + 1;
          target.atk = Math.floor((target.baseAtk || target.atk) * (1 + target.midasTouches * 0.05));
          const touched = ['ton arme', 'ton armure', 'ton accessoire'][Math.floor(Math.random() * 3)];
          state.combatLog.push(`👑 **${target.name}** touche ${touched} — +5% ATK (total +${target.midasTouches * 5}%) !`);
        }

        if (state.isBoss) {
          const bossSkillRoll = Math.random();
          if (zone === 'dragon' && bossSkillRoll < 0.3) {
            mobDmg = Math.floor(state.pHp * 0.5);
            state.combatLog.push(`🔥 **${target.name}** utilise **Souffle** → **${mobDmg}** dégâts !`);
          } else if (zone === 'abyss' && bossSkillRoll < 0.3) {
            mobDmg = Math.floor(state.pHp * 0.7);
            state.combatLog.push(`☠️ **${target.name}** utilise **Apocalypse** → **${mobDmg}** dégâts !`);
          } else if (zone === 'void' && bossSkillRoll < 0.2) {
            if (Math.random() < 0.20) {
              // Si un tank (Golem de Pierre) est actif, l'instakill le détruit
              // à la place du joueur au lieu de bypasser le Golem.
              if (!applyGolemLethalAbsorb(state, state.combatLog, player.username, target.name)) {
                state.pHp = 0;
                state.combatLog.push(`💀 **${target.name}** utilise **Annihilation** — instakill !`);
              }
            } else {
              mobDmg = Math.max(1, Math.floor(calcMobDamage(target.atk, effectivePDef) * 0.7));
              state.combatLog.push(`⬛ **${target.name}** attaque → **${mobDmg}** dégâts.`);
            }
          } else if (zone === 'castle' && bossSkillRoll < 0.25) {
            state.bossBurnTurns = 5;
            mobDmg = Math.max(1, Math.floor(calcMobDamage(target.atk, effectivePDef) * 0.6));
            state.combatLog.push(`🔥 **${target.name}** utilise **Flammes** — brûlure 5 tours ! **${mobDmg}** dégâts.`);
          } else if (zone === 'mines' && bossSkillRoll < 0.25) {
            state.skipTurn = true;
            mobDmg = Math.max(1, Math.floor(calcMobDamage(target.atk, effectivePDef) * 0.6));
            state.combatLog.push(`💢 **${target.name}** utilise **Séisme** — ton prochain tour est sauté ! **${mobDmg}** dégâts.`);
          } else if (zone === 'ruins' && bossSkillRoll < 0.25) {
            mobDmg = Math.max(1, Math.floor(calcMobDamage(target.atk, effectivePDef) * 3.0));
            state.combatLog.push(`🔮 **${target.name}** utilise **Nova Arcanique** → **${mobDmg}** dégâts !`);
          } else {
            mobDmg = Math.max(1, Math.floor(calcMobDamage(target.atk, effectivePDef) * (0.65 + Math.random() * 0.35)));
            state.combatLog.push(`👑 **${target.name}** attaque → **${mobDmg}** dégâts.`);
          }
        } else if (state.pHp > 0) {
          mobDmg = Math.max(1, Math.floor(calcMobDamage(target.atk, effectivePDef) * (0.85 + Math.random() * 0.3)));
          state.combatLog.push(`👹 **${target.name}** attaque → **${mobDmg}** dégâts.`);
        }

        // Item/enchant mana_shield — 25% chance d'absorber X% + réduit un CD aléatoire
        if ((state.itemManaShield || 0) > 0 && mobDmg > 0 && Math.random() < 0.25) {
          const shielded = Math.floor(mobDmg * (state.itemManaShield / 100));
          mobDmg -= shielded;
          state.combatLog.push(`🔮 Bouclier Runique — absorbe **${shielded}** dégâts !`);
          const onCdKeys = Object.keys(state.skillCooldowns || {}).filter(k => state.skillCooldowns[k] > 0);
          if (onCdKeys.length) {
            const randKey = onCdKeys[Math.floor(Math.random() * onCdKeys.length)];
            state.skillCooldowns[randKey] = Math.max(0, state.skillCooldowns[randKey] - 1);
          }
        }

        // Invocateur — créature tank (Golem de Pierre) absorbe TOUS les dégâts tant qu'elle est active
        mobDmg = applyGolemAbsorb(state, mobDmg, state.combatLog, player.username);

        // gold_steal_pct (Royaume de Midas) — vol immédiat en DB de 5-15% de
        // l'or ACTUEL du joueur, distinct du trait gold_steal générique.
        if (target.trait === 'gold_steal_pct' && mobDmg > 0) {
          const { rows: goldRowsDng } = await pool.query('SELECT gold FROM players WHERE user_id = $1', [userId]);
          const currentGoldDng = goldRowsDng[0]?.gold || 0;
          const stealPctDng = Math.random() * 0.10 + 0.05;
          const stolenDng = Math.floor(currentGoldDng * stealPctDng);
          if (stolenDng > 0) {
            await pool.query('UPDATE players SET gold = GREATEST(0, gold - $1) WHERE user_id = $2', [stolenDng, userId]);
            state.combatLog.push(`💰 **${target.name}** vous vole **${stolenDng}** or !`);
          }
        }

        state.pHp = Math.max(0, state.pHp - mobDmg);

        if (state.pHp <= 0) {
          state.pHp = 0;
          state.combatOver = true;
          collector.stop('dead');
          endDungeon();

          const respawnHp = Math.max(1, Math.floor(state.maxHp * 0.15));
          await pool.query('UPDATE players SET hp = $1 WHERE user_id = $2', [respawnHp, userId]).catch(() => {});

          // midas_king (Royaume de Midas) — défaite contre le Roi = vol
          // définitif d'un item équipé au hasard, + notification en DM.
          let midasStolenLineDng = '';
          if (target.trait === 'midas_king') {
            try {
              const { rows: freshPlayerRowsDng } = await pool.query('SELECT * FROM players WHERE user_id=$1', [userId]);
              const stolenDngItem = freshPlayerRowsDng[0] ? await stealRandomEquippedItem(freshPlayerRowsDng[0]) : null;
              if (stolenDngItem) {
                midasStolenLineDng = `\n👑 Le Roi de Midas s'empare de **${stolenDngItem.itemName}** — perdu à jamais !`;
                try {
                  const user = await msg.client.users.fetch(userId);
                  await user.send(`👑 Le **Roi de Midas** t'a vaincu et s'est emparé de ton **${stolenDngItem.itemName}** (${stolenDngItem.slotLabel}) — cet objet est perdu à jamais.`).catch(() => {});
                } catch {}
              }
            } catch (err) {
              console.error('[MIDAS] Erreur vol item (donjon):', err.message);
            }
          }

          const deadEmbed = new EmbedBuilder()
            .setTitle('💀 Tu es mort !')
            .setColor(0x2c3e50)
            .setDescription(
              `Tu tombes face à **${target.name}** à la salle **${state.room}/${state.totalRooms}**.\n` +
              `Tu respawn à ${respawnHp} HP. Soigne-toi avant de repartir !${midasStolenLineDng}`
            );
          await msg.edit({ embeds: [deadEmbed], components: [] }).catch(() => {});
          return;
        }

        // transcendent_boss (Au-delà) — copie le dernier sort du joueur et le
        // lui inflige, après son attaque normale. Rien au tour 1, rien si le
        // dernier sort ne produit pas de dégâts directs (heals/buffs purs).
        if (target.trait === 'transcendent_boss' && state.lastPlayerSkill && state.turn > 1 && state.pHp > 0) {
          try {
            const transPow = skillPower(state.lastPlayerSkill, player.level);
            const skillDmg = computeSkillDamage(state.lastPlayerSkill, transPow, target.atk, effectivePDef, 0, state.pHp, state.maxHp, state);
            if (skillDmg > 0) {
              state.pHp = Math.max(0, state.pHp - skillDmg);
              const skDef = state.availSkills.find(s => s.id === state.lastPlayerSkill);
              state.combatLog.push(`✨ **${target.name}** copie **${skDef?.name || state.lastPlayerSkill}** — **${skillDmg}** dégâts sur toi !`);
              if (state.pHp <= 0) {
                state.pHp = 0;
                state.combatOver = true;
                collector.stop('dead');
                endDungeon();
                const respawnHpTrans = Math.max(1, Math.floor(state.maxHp * 0.15));
                await pool.query('UPDATE players SET hp = $1 WHERE user_id = $2', [respawnHpTrans, userId]).catch(() => {});
                const deadEmbedTrans = new EmbedBuilder()
                  .setTitle('💀 Tu es mort !')
                  .setColor(0x2c3e50)
                  .setDescription(
                    `**${target.name}** a copié ton dernier sort et t'a achevé à la salle **${state.room}/${state.totalRooms}**.\n` +
                    `Tu respawn à ${respawnHpTrans} HP. Soigne-toi avant de repartir !`
                  );
                await msg.edit({ embeds: [deadEmbedTrans], components: [] }).catch(() => {});
                return;
              }
            }
          } catch (err) {
            console.error('[TRANSCENDENT] Erreur copie sort (donjon):', err.message);
          }
        }

        await msg.edit({
          embeds: [buildDungeonEmbed(state, config)],
          components: buildDungeonRow(state, userId),
        }).catch(() => {});

      } finally {
        state.processing = false;
      }
    });

    collector.on('end', async (_, reason) => {
      if (reason === 'time' && !state.combatOver) {
        state.combatOver = true;
        endDungeon();
        await pool.query('UPDATE players SET hp = $1 WHERE user_id = $2', [state.pHp, userId]).catch(() => {});
        await msg.edit({
          content: `⏰ Temps écoulé — tu abandonnes **${config.name}**.`,
          embeds: [], components: [],
        }).catch(() => {});
      }
    });
  }
}
