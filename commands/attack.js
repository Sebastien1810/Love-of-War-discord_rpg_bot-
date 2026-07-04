import fs from 'node:fs';
import path from 'node:path';
import {
  SlashCommandBuilder,
  EmbedBuilder,
  AttachmentBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  MessageFlags,
  StringSelectMenuBuilder,
} from "discord.js";
import { pool, rollItemStats } from "../utils/database.js";
import { activePvpUsers } from "../utils/pvp.js";
import {
  CLASSES,
  ZONES,
  RARITY,
  TRAITS,
  SPEC_TREE,
  SPRITES,
  pickVariant,
  pickVariantForLevel,
  getNamedMonsterStats,
  getExtraTraitsForLevel,
  getExtraSkillsForLevel,
  calcDamage,
  calcMobDamage,
  critChance,
  computeStats,
  computeMobScaling,
  getAvailableSkills,
  getPlayerSkills,
  getPlayerSkillsWithChoices,
  SPEC_SKILL_CHOICES,
  skillPower,
  getStatBonus,
  xpForNextLevel,
  statGainOnLevelUp,
  hpBar,
  formatItemEffects,
  xpPenaltyMult,
  rollMobCount,
  pickNpcAlly,
  MONSTER_MATERIALS,
  rollItemRarityWithVariant,
  getNamedBossLoot,
  sendTutorialTip,
  MASTERY_MULTIPLIERS,
  MASTERY_NAMES,
  CAPTURABLE_MONSTERS,
  CREATURE_MASTERY_MULTIPLIERS,
  getMasteryLevel,
  CREATURE_ABILITIES,
  CREATURE_SCALING,
  ensureSummonerStarters,
  sendZoneWarning,
  stealRandomEquippedItem,
  generateMidasLegendaryItem,
} from "../utils/game.js";
import { launchGroupCombat } from '../utils/group_combat.js';
import { buildSkillButtons, getPageDirection, parseSkillIdFromCustomId } from '../utils/skillButtons.js';
import { incrementSpellUse } from '../utils/mastery.js';
import { incrementQuestProgress, resetNoDeathProgress, trackZoneExplored, announceQuestCompletions } from '../utils/quests.js';
import { checkAndUnlockAchievement, updateServerScore, updateServerAvgLevel, resetAchievementProgress, isXpBonusActive } from '../utils/achievements.js';

// ─── ANTI-DOUBLE-COMBAT ────────────────────────────────────────────────────────
const pendingCombatUsers = new Set(); // sélection zone/mode/replay (peut être annulé)
export const activeCombatUsers  = new Set(); // combat actif en cours (tours) — non annulable
const pendingCollectors  = new Map(); // userId → collector actif (pour l'annuler)

export const data = new SlashCommandBuilder()
  .setName("attack")
  .setDescription("Partir à l'aventure dans une zone !");

// ─── INTERACTION SAFETY HELPERS ──────────────────────────────────────────────
async function safeEdit(msg, content) {
  try {
    return await msg.edit(content);
  } catch (err) {
    if (err.code !== 10008 && err.code !== 10062)
      console.error('[Combat] msg.edit error:', err.code, err.message);
  }
}

async function safeUpdate(btn, content) {
  try {
    return await btn.update(content);
  } catch (err) {
    if (err.code !== 10062)
      console.error('[Combat] btn.update error:', err.code, err.message);
  }
}

// ─── HELPERS ─────────────────────────────────────────────────────────────────
async function getPlayer(userId) {
  const { rows } = await pool.query("SELECT * FROM players WHERE user_id=$1", [
    userId,
  ]);
  return rows[0] || null;
}

async function getEquipped(player) {
  async function fetchInvItem(invId) {
    if (!invId) return null;
    const { rows } = await pool.query(
      `SELECT i.*, inv.rolled_atk, inv.rolled_def, inv.rolled_hp, inv.rolled_effect_val, inv.enchantments
       FROM items i JOIN inventory inv ON inv.item_id=i.id WHERE inv.id=$1`,
      [invId],
    );
    return rows[0] || null;
  }
  const [weapon, armor, accessory] = await Promise.all([
    fetchInvItem(player.equipped_weapon),
    fetchInvItem(player.equipped_armor),
    fetchInvItem(player.equipped_accessory),
  ]);
  return { weapon, armor, accessory };
}

export async function rollLootForVictory(zoneKey, isNamed, variantKey, userId, dropMult = 1.0, forced = false) {
  let rarity;
  if (isNamed) {
    rarity = getNamedBossLoot(zoneKey);
  } else if (forced) {
    rarity = rollItemRarityWithVariant(zoneKey, variantKey, 999);
  } else {
    rarity = rollItemRarityWithVariant(zoneKey, variantKey, dropMult);
  }
  if (!rarity) return null;
  const { rows } = await pool.query("SELECT * FROM items WHERE rarity=$1 AND type != 'consumable' ORDER BY RANDOM() LIMIT 1", [rarity]);
  if (!rows.length) return null;
  const item = rows[0];
  const rolled = rollItemStats(item);
  const { rows: invRows } = await pool.query(
    `INSERT INTO inventory (user_id, item_id, rolled_atk, rolled_def, rolled_hp, rolled_effect_val) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [userId, item.id, rolled.rolled_atk, rolled.rolled_def, rolled.rolled_hp, rolled.rolled_effect_val],
  );
  return { ...item, ...rolled, inv_id: invRows[0].id, isNamedBossLoot: !!isNamed };
}

const _BOSS_RARITY_ORDER = ['common', 'rare', 'epic', 'legendary'];
export async function rollDungeonBossLoot(zone, userId) {
  let rarity = rollItemRarityWithVariant(zone, null, 999);
  if (!rarity || _BOSS_RARITY_ORDER.indexOf(rarity) < _BOSS_RARITY_ORDER.indexOf('epic')) rarity = 'epic';
  const { rows } = await pool.query("SELECT * FROM items WHERE rarity=$1 AND type != 'consumable' ORDER BY RANDOM() LIMIT 1", [rarity]);
  if (!rows.length) return null;
  const item = rows[0];
  const rolled = rollItemStats(item);
  const { rows: invRows } = await pool.query(
    `INSERT INTO inventory (user_id, item_id, rolled_atk, rolled_def, rolled_hp, rolled_effect_val) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [userId, item.id, rolled.rolled_atk, rolled.rolled_def, rolled.rolled_hp, rolled.rolled_effect_val],
  );
  return { ...item, ...rolled, inv_id: invRows[0].id, rarity };
}

// ─── PASSIVE SKILL CHOICES ────────────────────────────────────────────────────
export function applyPassiveSkillChoices(player, state) {
  const choices = player.skill_choices || {};
  const spec = player.specialization;
  if (!spec) return;
  for (const [lvlStr, choiceId] of Object.entries(choices)) {
    if (!choiceId || choiceId === 'true') continue;
    const lvl = parseInt(lvlStr, 10);
    const levelChoices = SPEC_SKILL_CHOICES[spec]?.[lvl];
    if (!levelChoices) continue;
    const chosen = String(choiceId).endsWith('a') ? levelChoices.a : levelChoices.b;
    if (!chosen) continue;
    switch (chosen.effect) {
      // Nécromancien passifs
      case 'expand_slots':    state.necMaxUndead = 5; break;
      case 'elite_summons':   state.necEliteSummons = true; break;
      case 'auto_summon':     state.necAutoSummon = true; break;
      case 'life_link':       state.necLifeLink = true; break;
      case 'death_aura':      state.necDeathAura = true; break;
      case 'skeleton_warrior':state.necSkeletonWarrior = true; break;
      case 'skeleton_archer_fast': state.necArcherFast = true; break;
      case 'buff_existing':
        for (const u of state.necUndeads) u.atk = Math.floor(u.atk * 1.4);
        break;
      // Forgeur passifs
      case 'armor_plating':   state.forArmorPlating = true; break;
      case 'double_shot':     state.forDoubleShot = true; break;
      case 'iron_army':       state.forMaxTurrets = 5; for (const t of state.forTurrets) t.atkMult = (t.atkMult||1)*1.2; break;
      case 'spider_burn':     state.forMiasmeActive = true; break;
      // ── Paladin passifs ──────────────────────────────────────────────────
      case 'shield_reflect':        state.palShieldReflect = true; break;
      case 'auto_heal_30':          state.palAutoHeal30 = true; break;
      case 'execute_scaling':       state.palExecuteScaling = true; break;
      case 'heal_boost':            state.palHealBoost = true; break;
      case 'basic_attack_replace':  state.palBasicReplace = true; break;
      case 'bastion':               state.palBastion = true; break;
      case 'crit_counter':          state.palCritCounter = true; break;
      case 'sanctuary':             state.palSanctuary = true; break;
      case 'faith_avatar':          state.palFaithAvatar = true; break;
      case 'double_resurrection':   state.palResurrectCount = 2; break;
      // ── Berserker passifs ─────────────────────────────────────────────────
      case 'rage_stack':            state.brsRageStack = true; break;
      case 'thick_skin':            state.brsThickSkin = true; break;
      case 'lifesteal_boost':       state.brsLifestealBoost = true; break;
      case 'rage_duration':         state.brsRageDuration = true; break;
      case 'desperate_combat':      state.brsDesperateCombat = true; break;
      case 'brutal_endurance':      state.maxHp = Math.floor((state.maxHp||100)*1.20); state.pHp = Math.min(state.pHp, state.maxHp); state.pDef = Math.floor((state.pDef||0)*0.85); break;
      case 'decapitate':            state.brsDecapitate = true; break;
      case 'whirlwind':             state.brsWhirlwind = true; break;
      case 'rage_avatar':           state.brsRageAvatar = true; break;
      case 'unbreakable':           state.brsUnbreakable = true; break;
      // ── DK passifs ───────────────────────────────────────────────────────
      case 'vamp_blade':            state.dkVampBlade = true; break;
      case 'death_grip':            state.dkDeathGrip = true; break;
      case 'aura_enhanced':         state.dkAuraEnhanced = true; break;
      case 'pact_renewed':          state.dkPactRenewed = true; break;
      case 'poison_kill_heal':      state.dkPoisonKillHeal = true; break;
      case 'spectral_armor':        state.dkSpectralArmor = true; break;
      case 'scythe':                state.dkScythe = true; break;
      case 'dark_rebirth':          state.dkDarkRebirth = true; break;
      case 'dark_lord':             state.dkDarkLord = true; break;
      case 'soul_harvest':          state.dkSoulHarvest = true; break;
      // ── Élémentaliste passifs ─────────────────────────────────────────────
      case 'overheat':              state.eleOverheat = true; break;
      case 'frost_extend':          state.eleFrostExtend = true; break;
      case 'storm_mastered':        state.eleStormMastered = true; break;
      case 'elemental_conduit':     state.eleConduit = true; break;
      case 'chain_explosion':       state.eleChainExplosion = true; break;
      case 'mana_shield':           state.eleManaShield = true; break;
      case 'catalyst':              state.eleCatalyst = true; break;
      case 'elemental_immunity':    state.eleImmunity = true; break;
      case 'element_avatar':        state.eleAvatarChoice = true; break;
      case 'singularity_permanent': state.ultUsesRemaining = (state.ultUsesRemaining || 1) + 1; break;
      // ── Barde passifs ────────────────────────────────────────────────────
      case 'crescendo':             state.brdCrescendo = true; break;
      case 'soothing_melody':       state.brdSoothingMelody = true; break;
      case 'war_chant':             state.brdWarChant = true; break;
      case 'dissonance_boost':      state.brdDissonanceBoost = true; break;
      case 'cursed_symphony':       state.brdCursedSymphony = true; break;
      case 'stage_presence':        state.brdStagePresence = true; break;
      case 'requiem_boost':         state.brdRequiemBoost = true; break;
      case 'harmony':               state.brdHarmony = true; break;
      case 'ceremony_master':       state.brdCeremonyMaster = true; break;
      // ── Assassin passifs ─────────────────────────────────────────────────
      case 'poisoned_blades':       state.assPoisonedBlades = true; break;
      case 'sharp_reflexes':        state.assSharpReflexes = true; break;
      case 'precise_strike':        state.assPreciseStrike = true; break;
      case 'lingering_shadow':      state.assLingeringShadow = true; break;
      case 'executioner':           state.assExecutioner = true; break;
      case 'double_strike':         state.assDoubleStrike = true; break;
      case 'master_assassin':       state.assMasterAssassin = true; break;
      case 'total_evasion':         state.assTotalEvasion = true; break;
      case 'shadow_avatar':         state.assShadowAvatar = true; break;
      case 'cold_blood':            state.assColdBlood = true; break;
      // ── Ranger passifs ────────────────────────────────────────────────────
      case 'wolf_bond':             state.rngWolfBond = true; break;
      case 'larger_pack':           state.rngLargerPack = true; break;
      case 'wolf_intercept':        state.rngWolfIntercept = true; break;
      case 'wild_regen':            state.rngWildRegen = true; break;
      case 'symbiosis':             state.rngSymbiosis = true; break;
      case 'predator':              state.rngPredator = true; break;
      case 'indestructible_familiar': state.rngIndestructible = true; break;
      case 'forest_spirit':         state.pHp = Math.min((state.pHp||0) + Math.floor((state.maxHp||100)*0.10), state.maxHp); break;
      case 'coordinated_hunt':      state.rngCoordHunt = true; break;
      // ── Bounty passifs ───────────────────────────────────────────────────
      case 'merc_eye':              state.bntMercEye = true; break;
      case 'loot_bag':              state.bntLootMult = 1.20; break;
      case 'reinforced_contract':   state.bntAutoEliteContract = true; break;
      case 'boss_hunter':           state.bntBossHunter = true; break;
      case 'survival_instinct':     state.bntSurvivalInstinct = true; break;
      case 'legendary_bounty':      state.bntLegendaryBounty = true; break;
      case 'expertise_double':      state.bntExpertiseDouble = true; break;
      case 'elite_guaranteed_loot':
        for (const mob of (state.monsters || [])) if (mob.variantRef?.isElite) mob.lootGuaranteed = true;
        break;
      case 'merc_king':             state.ultUsesRemaining = (state.ultUsesRemaining || 1) + 1; break;
      // ── Invocateur passifs ────────────────────────────────────────────────
      case 'pack_instinct':         state.invPackInstinct = 0.15; break;
      case 'linked_regen':          state.invLinkedRegen = true; break;
      case 'auto_capture':          state.invAutoCapture = true; break;
      case 'forced_evolution':      state.invForcedEvolution = true; break;
      case 'extended_collection':   state.invMaxCollection = 8; break;
      case 'total_mastery':         state.invTotalMastery = true; break;
    }
  }
}

// ─── CHOIX DE SORT APRÈS LEVEL-UP ────────────────────────────────────────────
// Un combat (surtout en mode auto, ou avec un gros bonus XP) peut faire passer
// le joueur par PLUSIEURS paliers de choix d'un coup (ex: 11 → 16 saute 12 ET 15).
// On vérifie donc tous les paliers entre l'ancien et le nouveau niveau, pas
// uniquement newLevel — sinon les choix intermédiaires sont silencieusement perdus.
async function checkSkillChoiceUnlock(player, newLevel, channel) {
  const spec = player.specialization;
  if (!spec || !SPEC_SKILL_CHOICES[spec]) return;
  const tiers = Object.keys(SPEC_SKILL_CHOICES[spec])
    .map(Number)
    .filter(t => t > player.level && t <= newLevel)
    .sort((a, b) => a - b);
  for (const tier of tiers) {
    await presentSkillChoice(player, tier, channel);
  }
}

async function presentSkillChoice(player, tier, channel) {
  const spec = player.specialization;
  const levelChoices = SPEC_SKILL_CHOICES[spec]?.[tier];
  if (!levelChoices) return;
  const skillChoices = player.skill_choices || {};
  if (skillChoices[tier]) return; // déjà choisi
  const { a, b } = levelChoices;

  const container = new ContainerBuilder()
    .setAccentColor(0x9b59b6)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `🌟 **Niveau ${tier} atteint !**\n\n` +
        `Tu dois choisir un nouveau sort — ce choix est **définitif**.\n\n` +
        `**Option A — ${a.name}**\n${a.desc}\n\n` +
        `**Option B — ${b.name}**\n${b.desc}`
      )
    )
    .addSeparatorComponents(new SeparatorBuilder())
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`skill_choice_${tier}_a_${player.user_id}`)
          .setLabel(`🅰️ ${a.name}`)
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(`skill_choice_${tier}_b_${player.user_id}`)
          .setLabel(`🅱️ ${b.name}`)
          .setStyle(ButtonStyle.Primary),
      )
    );

  let choiceMsg;
  try {
    choiceMsg = await channel.send({ flags: MessageFlags.IsComponentsV2, components: [container] });
  } catch { return; }

  const collector = choiceMsg.createMessageComponentCollector({
    filter: i => i.user.id === player.user_id,
    time: 300000,
    max: 1,
  });

  collector.on('collect', async i => {
    await i.deferUpdate().catch(() => {});
    const chosen = i.customId.includes('_a_') ? 'a' : 'b';
    const chosenSkill = chosen === 'a' ? a : b;
    const updatedChoices = { ...(player.skill_choices || {}), [tier]: chosenSkill.id };
    await pool.query('UPDATE players SET skill_choices=$1 WHERE user_id=$2', [JSON.stringify(updatedChoices), player.user_id]).catch(() => {});
    await choiceMsg.edit({
      flags: MessageFlags.IsComponentsV2,
      components: [new ContainerBuilder().setAccentColor(0x2ecc71)
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(
          `✅ **${chosenSkill.name}** choisi ! Disponible dès le prochain combat.`
        ))],
    }).catch(() => {});
  });

  collector.on('end', async (_, reason) => {
    if (reason === 'time') {
      const updatedChoices = { ...(player.skill_choices || {}), [tier]: a.id };
      await pool.query('UPDATE players SET skill_choices=$1 WHERE user_id=$2', [JSON.stringify(updatedChoices), player.user_id]).catch(() => {});
      await choiceMsg.edit({
        flags: MessageFlags.IsComponentsV2,
        components: [new ContainerBuilder().setAccentColor(0x95a5a6)
          .addTextDisplayComponents(new TextDisplayBuilder().setContent(
            `⏰ Temps écoulé — **${a.name}** choisi par défaut.`
          ))],
      }).catch(() => {});
    }
  });
}

async function processVictory(
  player,
  monster,
  variant,
  zoneKey,
  userId,
  realMaxHp,
  isNamed,
  extraBonuses = {},
  currentHp = null,
) {
  const goldMult    = extraBonuses.goldMult    || 1;
  const xpMult      = (extraBonuses.xpMult || 1) * (isXpBonusActive(extraBonuses.guildId) ? 1.20 : 1.0);
  const extraLoot   = extraBonuses.extraLoot   || 0;
  const regenBonus  = extraBonuses.regenBonus  || 0;
  const goldStolen  = extraBonuses.goldStolen  || 0;
  const goldBossTriple = extraBonuses.goldBossTriple || false;
  let goldEarned =
    Math.floor(
      (Math.floor(Math.random() * (monster.gold_max - monster.gold_min + 1)) + monster.gold_min) * goldMult,
    );
  if (goldBossTriple) goldEarned *= 3;
  const penalty = xpPenaltyMult(player.level, monster.min_level || 1);
  const xpEarned = Math.floor(monster.xp_reward * variant.xpMult * penalty * xpMult * 0.5);
  let lootItem = null;
  lootItem = await rollLootForVictory(zoneKey, isNamed, variant.key, userId, 1.0, variant.lootGuaranteed || false);
  // Chasseur de Primes extra loot
  for (let i = 0; i < extraLoot; i++) {
    await rollLootForVictory(zoneKey, false, variant.key, userId, 1.0, false);
  }

  // Fragments bonus variantes élites
  let fragsBonus = variant.fragsBonus || 0;
  if (fragsBonus > 0) {
    await pool.query(
      `INSERT INTO fragments (user_id, amount) VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET amount=fragments.amount+$2`,
      [userId, fragsBonus],
    );
  }

  // Monstre nommé → level up
  if (isNamed) {
    await pool.query(
      "UPDATE monsters SET monster_xp=monster_xp+1, monster_level=monster_level+1 WHERE id=$1",
      [monster.id],
    );
  }

  let { level, xp, xp_next, atk, def, max_hp } = player;
  xp += xpEarned;
  let leveledUp = false,
    newLevel = level;
  const gains = statGainOnLevelUp(player.class);
  while (xp >= xp_next) {
    xp -= xp_next;
    level++;
    xp_next = xpForNextLevel(level);
    atk += gains.atk;
    def += gains.def;
    max_hp += gains.hp;
    leveledUp = true;
    newLevel = level;
  }
  // HP post-combat : on part du HP réel en fin de combat (pas du HP de début)
  // Equipment bonus = différence entre computeStats et la colonne brute
  const equipHpBonus = realMaxHp ? Math.max(0, realMaxHp - player.max_hp) : 0;
  const newMaxHp = max_hp + equipHpBonus;
  const hpNow = currentHp !== null ? Math.max(0, currentHp) : player.hp;
  // Si le joueur était full HP avant le combat ET monte de niveau → remplit jusqu'au nouveau max
  const wasFullHp = hpNow >= (realMaxHp || player.max_hp);
  let hpAfter;
  if (wasFullHp && leveledUp) {
    hpAfter = newMaxHp;
  } else if (leveledUp) {
    // Level up en cours de combat sans être à HP pleins → préserve le % de vie
    // (pas la valeur absolue) sur le nouveau max, pour éviter l'incohérence
    // "HP bas par rapport au nouveau max" une fois au sanctuaire.
    const oldRealMaxHp = realMaxHp || player.max_hp;
    const hpPercent = Math.max(0, Math.min(1, hpNow / oldRealMaxHp));
    hpAfter = Math.min(Math.max(1, Math.floor(newMaxHp * hpPercent)) + regenBonus, newMaxHp);
  } else {
    hpAfter = Math.min(Math.max(1, hpNow) + regenBonus, newMaxHp);
  }
  const netGold = Math.max(0, goldEarned - goldStolen);
  // hpAfter est déjà clampé à newMaxHp en JS — pas besoin du LEAST($7,$6) SQL
  // qui capait incorrectement sur max_hp base (sans bonus d'équipement)
  console.log(`[DEBUG HP] hpNow=${hpNow} regenBonus=${regenBonus} newMaxHp=${newMaxHp} hpAfter=${hpAfter}`);
  await pool.query(
    `UPDATE players SET xp=$1::integer,xp_next=$2::integer,level=$3::integer,atk=$4::integer,def=$5::integer,max_hp=$6::integer,hp=GREATEST(1,$7::integer),gold=gold+$8::integer,monsters_killed=monsters_killed+1,attacks_used=attacks_used+1 WHERE user_id=$9`,
    [
      parseInt(xp, 10)      || 0,
      parseInt(xp_next, 10) || 1,
      parseInt(level, 10)   || 1,
      parseInt(atk, 10)     || 1,
      parseInt(def, 10)     || 1,
      parseInt(max_hp, 10)  || 1,
      parseInt(hpAfter, 10) || 1,
      parseInt(netGold, 10) || 0,
      userId,
    ],
  );

  // Drop matériau
  let materialDropped = null;
  const matName = MONSTER_MATERIALS[monster.name];
  if (matName && Math.random() < 0.40) {
    const matResult = await pool.query('SELECT id FROM materials WHERE name = $1', [matName]);
    if (matResult.rows.length) {
      await pool.query(
        `INSERT INTO player_materials (user_id, material_id, quantity)
         VALUES ($1, $2, 1)
         ON CONFLICT (user_id, material_id) DO UPDATE SET quantity = player_materials.quantity + 1`,
        [userId, matResult.rows[0].id]
      );
      materialDropped = matName;
    }
  }

  // Vérifier palier spé
  let specUnlocked = null;
  if (leveledUp) {
    const tree = SPEC_TREE[player.class] || {};
    for (let lvl = player.level + 1; lvl <= newLevel; lvl++) {
      if (tree[lvl]) {
        specUnlocked = lvl;
        break;
      }
    }
  }

  // Progression quêtes journalières/hebdomadaires (1 monstre tué)
  const questCompletions = [
    ...await incrementQuestProgress(userId, 'kill_monsters', 1).catch(() => []),
    ...await incrementQuestProgress(userId, 'win_no_death', 1).catch(() => []),
    ...await trackZoneExplored(userId, zoneKey).catch(() => []),
  ];

  return {
    xpEarned,
    goldEarned,
    lootItem,
    leveledUp,
    newLevel,
    specUnlocked,
    fragsBonus,
    materialDropped,
    questCompletions,
  };
}

// ─── INVOCATEUR — capture d'âme + maîtrise des créatures en fin de combat ────
// Appelé séparément (pas dans processVictory lui-même) pour ne pas changer la
// signature d'une fonction utilisée à plusieurs endroits sans lien avec l'Invocateur.
export async function processInvocateurPostCombat(player, state, monster) {
  // Mode auto (/attack auto) n'initialise pas l'état Invocateur (pas de créatures
  // possibles hors mode interactif dans ce lot) — sortie sûre si absent.
  if (player.specialization !== 'invocateur' || !state || !Array.isArray(state.invActiveCreatures)) return;

  await pool.query(
    'UPDATE players SET summoner_combat_count = summoner_combat_count + 1 WHERE user_id = $1',
    [player.user_id]
  ).catch(() => {});

  const rollCapture = async (chance) => {
    // Filet de sécurité — au cas où un appelant future passerait un nom avec
    // suffixe de variante ("Troll des Cavernes [Enragé]") au lieu du baseName
    // déjà normalisé par les call sites actuels (processVictoryMulti, donjon.js,
    // group_combat.js utilisent tous .baseName/.name propre — voir audit ci-dessous).
    const lookupName = monster.baseName || monster.name;
    const strippedName = monster.name?.split(' [')[0];
    const capturable = CAPTURABLE_MONSTERS[lookupName] || CAPTURABLE_MONSTERS[strippedName];
    const resolvedName = CAPTURABLE_MONSTERS[lookupName] ? lookupName : strippedName;
    const roll = Math.random();
    if (!capturable || roll >= chance) {
      state.combatLog?.push(`💨 L'âme de **${monster.name}** s'échappe...`);
      return;
    }
    const { rows: countRows } = await pool.query(
      'SELECT COUNT(*) FROM summoner_collection WHERE user_id = $1',
      [player.user_id]
    );
    const maxCollection = state.invMaxCollection || (player.level >= 20 ? 7 : 6);
    if (parseInt(countRows[0].count, 10) >= maxCollection) {
      state.combatLog?.push(`❌ Collection pleine (${countRows[0].count}/${maxCollection}) ! Libère une créature dans \`/collection\`.`);
      return;
    }
    try {
      // $4/$5/$6 sont réutilisés pour DEUX colonnes de types différents chacun
      // (base_atk INTEGER / atk DOUBLE PRECISION, idem hp/def) — sans cast
      // explicite, Postgres ne peut pas déduire un type unique pour le
      // paramètre et lève "inconsistent types deduced for parameter" (42P08).
      // C'ÉTAIT la vraie cause de "Erreur lors de la capture" — chaque tentative
      // de capture échouait à l'INSERT, quel que soit le monstre (vérifié en
      // direct sur la DB), pas un problème de correspondance de nom.
      const { rows: insertRows } = await pool.query(
        `INSERT INTO summoner_collection
          (user_id, creature_name, creature_source, base_atk, base_hp, base_def, atk, hp, max_hp, def, ability)
         VALUES ($1, $2, $3, $4::integer, $5::integer, $6::integer, $4::float, $5::integer, $5::integer, $6::integer, $7)
         ON CONFLICT (user_id, creature_name) DO NOTHING
         RETURNING id`,
        [
          player.user_id, resolvedName, monster.zone_key || 'inconnue',
          Math.floor(capturable.atk * 0.5),
          Math.floor(capturable.hp * 0.5),
          Math.floor(capturable.def * 0.5),
          capturable.ability,
        ]
      );
      // ON CONFLICT DO NOTHING ne retourne aucune ligne quand cette créature
      // est déjà dans la collection — sans ce check, le message annonçait une
      // capture réussie alors que l'INSERT n'avait rien fait (bug silencieux).
      if (!insertRows.length) {
        state.combatLog?.push(`⚠️ **${resolvedName}** est déjà dans ta collection !`);
        return;
      }
      state.combatLog?.push(`🔮 **${resolvedName}** a été capturé et rejoint ta collection !`);
    } catch (err) {
      console.error('[CAPTURE] Erreur INSERT:', err.message);
      state.combatLog?.push(`❌ Erreur lors de la capture de **${monster.name}**.`);
    }
  };

  if (state.invCaptureMode) {
    state.invCaptureMode = false;
    await rollCapture(0.50);
  } else if (state.invAutoCapture) {
    await rollCapture(0.30);
  }

  // Maîtrise des créatures ayant combattu ce combat (vivantes ou mortes en cours de route)
  const fought = new Set([
    ...(state.invCreaturesThatFought || []),
    ...state.invActiveCreatures.map(c => c.name),
  ]);
  for (const name of fought) {
    const { rows } = await pool.query(
      `UPDATE summoner_collection SET mastery_uses = mastery_uses + 1
       WHERE user_id = $1 AND creature_name = $2
       RETURNING mastery_uses`,
      [player.user_id, name]
    ).catch(() => ({ rows: [] }));
    if (rows.length) {
      const newLevel = getMasteryLevel(rows[0].mastery_uses) + 1;
      await pool.query(
        'UPDATE summoner_collection SET mastery_level = $1 WHERE user_id = $2 AND creature_name = $3',
        [newLevel, player.user_id, name]
      ).catch(() => {});
      if (state.invForcedEvolution) {
        await pool.query(
          'UPDATE summoner_collection SET atk = FLOOR(atk * 1.05) WHERE user_id = $1 AND creature_name = $2',
          [player.user_id, name]
        ).catch(() => {});
      }
    }
  }

  // Créatures mortes ce combat — marquées hp=0 en DB (jamais supprimées de la
  // collection). Restaurées automatiquement au combat suivant (voir startCombat).
  for (const name of (state.invDeadThisCombat || [])) {
    await pool.query(
      'UPDATE summoner_collection SET hp = 0 WHERE user_id = $1 AND creature_name = $2',
      [player.user_id, name]
    ).catch(() => {});
  }
}

// ─── MULTI-MOB HELPERS ───────────────────────────────────────────────────────

function generateMonstersForInteractive(zone, dbRows, count, playerLevel) {
  // Réduction stats individuelles en multi-mobs : 2 mobs ×0.80, 3 mobs ×0.65
  const mobStatMult = count === 1 ? 1.0 : count === 2 ? 0.80 : 0.65;
  const result = [];
  for (let i = 0; i < count; i++) {
    const base = dbRows[Math.floor(Math.random() * dbRows.length)];
    // Filet de sécurité — anciennes lignes DB antérieures à la migration
    // base_atk, ou insert futur sans cette colonne renseignée.
    if (base.base_atk === null || base.base_atk === undefined) {
      base.base_atk = parseInt(base.atk);
    }
    const variant = pickVariantForLevel(playerLevel);
    const isNamed = base.is_named || false;
    const monsterLevel = base.monster_level || 1;
    let scaled = { ...base };
    if (isNamed && monsterLevel > 1) {
      scaled = { ...base, ...getNamedMonsterStats(base, monsterLevel) };
    }
    const hp  = Math.max(1, Math.floor(parseInt(scaled.hp  || 50) * variant.hpMult  * mobStatMult));
    const atk = Math.max(1, Math.floor(parseInt(scaled.atk || 10) * variant.atkMult * mobStatMult));
    const def = Math.max(0, Math.floor(parseInt(scaled.def ||  5) * variant.defMult * mobStatMult));
    const variantLabel = variant.label ? ` [${variant.label}]` : '';
    result.push({
      id: i,
      name: scaled.name + variantLabel,
      baseName: scaled.name,
      emoji: scaled.emoji || '👹',
      hp, maxHp: hp, atk, def,
      alive: true,
      trait: scaled.trait || null,
      // extra_traits (colonne DB) — traits secondaires pour les monstres à
      // mécaniques combinées (ex: "beyond" zone : phase_shield + regen_15 +
      // reflect_15 sur un même monstre). Zéro par défaut sur les 7 zones d'origine.
      extraTraits: scaled.extra_traits || [],
      // Zones 30+ — état requis par malediction_croissante/midas_king (ATK de
      // référence pour le calcul cumulatif) et par phase_shield (flag par tour).
      baseAtk: atk,
      base_atk: parseInt(scaled.base_atk) || atk,
      curseTurns: 0,
      midasTouches: 0,
      phaseShieldThisTurn: false,
      skillName: scaled.skill_name || null,
      skillDmgMult: parseFloat(scaled.skill_dmg_mult) || 1.0,
      skillCooldown: parseInt(scaled.skill_cooldown) || 3,
      currentSkillCd: 0,
      xpReward:    Math.floor(parseInt(scaled.xp_reward || 10) * (variant.xpMult || 1)),
      goldMin:     parseInt(scaled.gold_min) || 5,
      goldMax:     parseInt(scaled.gold_max) || 20,
      lootChance:  parseFloat(scaled.loot_chance) || 0.1,
      lootBonus:   variant.lootBonus || 0,
      lootGuaranteed: variant.lootGuaranteed || false,
      fragsBonus:  variant.fragsBonus || 0,
      zoneKey: zone,
      isNamed, monsterLevel,
      baseRef: scaled,
      variantRef: variant,
      soulAbsorbed: false,
      resurrected: false,
    });
  }
  return result;
}

// Retourne { allDead, mHp, mAtk, mDef, monsterMaxHp }
// Gère mort du mob courant, souffle nécro, passage à la cible suivante.
function handleMobHpZero(mHp, state, combatLog, isNecro) {
  if (!state.monsters) return { allDead: mHp <= 0, mHp };
  const mob = state.monsters[state.targetIndex];
  // Ne pas écraser mob.hp si le mob est déjà mort (ex: tué par nec_4/AoE dans applySkillSideEffects)
  if (mob && mob.alive) mob.hp = Math.max(0, mHp);
  if (mob && (mHp <= 0 || !mob.alive) && mob.alive) {
    mob.alive = false; mob.hp = 0;
    combatLog.push(`💀 **${mob.name}** est vaincu !`);
    if ((state.itemSoulHarvest || 0) > 0) {
      state.pHp = Math.min(state.pHp + state.itemSoulHarvest, state.maxHp);
      combatLog.push(`⚫ Moisson d'Âmes — +${state.itemSoulHarvest} HP !`);
    }
    if (isNecro && !mob.soulAbsorbed) {
      mob.soulAbsorbed = true;
      state.necSouls = Math.min(10, (state.necSouls || 0) + 1);
      combatLog.push(`💀 Âme absorbée [${state.necSouls}/10 — +${state.necSouls * 5}% ATK]`);
    }
  } else if (mob && !mob.alive && !mob.soulAbsorbed && isNecro) {
    // Mob tué en dehors du flux principal (nec_4/AoE) — absorber l'âme ici
    mob.soulAbsorbed = true;
    state.necSouls = Math.min(10, (state.necSouls || 0) + 1);
  }
  const allDead = !state.monsters.some(m => m.alive);
  if (allDead) return { allDead: true, mHp: 0 };
  const currentDead = !state.monsters[state.targetIndex]?.alive;
  if (currentDead) {
    const next = state.monsters.find(m => m.alive);
    if (next) { state.targetIndex = next.id; combatLog.push(`🎯 Nouvelle cible : **${next.name}**`); }
  }
  const tgt = state.monsters[state.targetIndex];
  return { allDead: false, mHp: tgt?.hp ?? 0, mAtk: tgt?.atk, mDef: tgt?.def, monsterMaxHp: tgt?.maxHp };
}

// ─── checkMobDeath — marque un mob mort, absorbe l'âme, retarget, détecte victoire ──
export function checkMobDeath(mob, state, combatLog, isNecro = false) {
  if (!mob || mob.hp > 0 || !mob.alive) return false;
  mob.hp = 0;
  mob.alive = false;
  if (combatLog) combatLog.push(`💀 **${mob.name}** est vaincu !`);
  if ((state.itemSoulHarvest || 0) > 0) {
    state.pHp = Math.min(state.pHp + state.itemSoulHarvest, state.maxHp);
    if (combatLog) combatLog.push(`⚫ Moisson d'Âmes — +${state.itemSoulHarvest} HP !`);
  }
  if (isNecro && !mob.soulAbsorbed) {
    mob.soulAbsorbed = true;
    state.necSouls = Math.min(10, (state.necSouls || 0) + 1);
    if (combatLog) combatLog.push(`💀 Âme absorbée [${state.necSouls}/10 — +${state.necSouls * 5}% ATK]`);
  }
  if (state.monsters) {
    if (!state.monsters[state.targetIndex]?.alive) {
      const next = state.monsters.find(m => m.alive);
      if (next) {
        state.targetIndex = next.id;
        if (combatLog) combatLog.push(`🎯 Nouvelle cible : **${next.name}**`);
      }
    }
    if (!state.monsters.some(m => m.alive)) state.combatOver = true;
  }
  return true;
}

// ─── applyGolemLethalAbsorb — variante instakill du tank d'invocation ──────────
// Pour les attaques "instakill" (ex: Annihilation du boss du Vide) qui ne
// passent pas par un montant de dégâts fini : si un tank est actif, le coup
// fatal le détruit à sa place au lieu de tuer le joueur. Retourne true si le
// coup a été détourné sur le tank (le joueur ne doit rien subir), false sinon.
export function applyGolemLethalAbsorb(state, combatLog, playerName, mobName) {
  const invTank = state.invActiveCreatures?.find(c => c.isAlive && c.ability === 'tank');
  if (!invTank) return false;
  invTank.hp = 0;
  combatLog?.push(`🪨 **${mobName}** vise **${playerName}** — **${invTank.name}** encaisse le coup fatal et est détruit !`);
  if (state.invResurrectionReady) {
    invTank.hp = Math.floor(invTank.maxHp * 0.30);
    invTank.isAlive = true;
    state.invResurrectionReady = false;
    combatLog?.push(`💫 **${invTank.name}** ressuscite à 30% HP !`);
  } else {
    invTank.isAlive = false;
    state.invActiveCreatures = state.invActiveCreatures.filter(c => c !== invTank);
    state.invDeadThisCombat?.add(invTank.name);
  }
  return true;
}

// ─── applyInvocationDamageShare — partage des dégâts monstre→joueur entre
// TOUTES les invocations actives (Nécromancien, Forgeur, Rôdeur, Invocateur),
// pas seulement le Golem de Pierre (remplace l'ancien applyGolemAbsorb(),
// supprimé — même détection de tank (ability='tank'), mêmes règles de
// résurrection/destruction, donc rétro-compatible avec le comportement
// existant du Golem).
//
// Priorité 1 — TANK (100% absorbé) : Golem de Pierre (ability='tank') ou
// squelette Nécromancien basique (shieldReady=true). Les mécaniques dédiées
// du Nécromancien (chevalier noir 20% fixe, squelette permanent 30% de
// chance, squelette guerrier + riposte) restent gérées séparément PLUS HAUT
// dans le tour du monstre en solo (handleCombatTurn) — volontairement pas
// reproduites ici pour ne jamais les faire absorber deux fois. Comme mobDmg
// vaut déjà 0 quand elles ont déjà agi, le garde-fou `if (mobDmg <= 0)`
// ci-dessous empêche de toute façon un double traitement.
//
// Priorité 2 — pas de tank : chaque invocation active (tourelles Forgeur,
// créatures Invocateur non-tank, loup Rôdeur) absorbe 25% des dégâts
// restants, plafonné à 90% absorbé au total (le joueur reçoit toujours au
// moins 10%). Les invocations Nécromancien AUTRES QUE le squelette basique
// (chevalier noir, squelette permanent, lich, archer...) ne participent PAS
// à ce partage général : elles ont leurs propres mécaniques dédiées gérées
// plus haut dans handleCombatTurn (solo) — les reprendre ici créerait un
// double-absorb. Cette exclusion n'a pas d'impact en donjon/groupe puisque
// ces mécaniques spécifiques n'y existent pas.
export function applyInvocationDamageShare(state, mobDmg, logs, playerName) {
  if (mobDmg <= 0) return mobDmg;

  const tank = [
    ...(state.necUndeads || []),
    ...(state.invActiveCreatures || []),
  ].find(c => (c.ability === 'tank' || c.shieldChance >= 1.0 || c.shieldReady === true) && c.isAlive !== false && c.hp > 0);

  if (tank) {
    tank.hp = Math.max(0, (tank.hp || 0) - mobDmg);
    logs.push(`🛡️ **${tank.name || 'Squelette'}** absorbe **${mobDmg}** dégâts pour **${playerName}**${tank.hp <= 0 ? ' — détruit' : ''}`);

    if (tank.hp <= 0) {
      if (state.invResurrectionReady) {
        tank.hp = Math.floor((tank.maxHp || 100) * 0.30);
        tank.isAlive = true;
        state.invResurrectionReady = false;
        logs.push(`💫 **${tank.name || 'Squelette'}** ressuscite à 30% HP !`);
      } else {
        tank.isAlive = false;
        if (state.necUndeads?.includes(tank)) {
          state.necUndeads = state.necUndeads.filter(u => u !== tank);
          if (state.necDeathBonus !== undefined) {
            state.necDeathBonus = (state.necDeathBonus || 0) + 1;
            for (const u of state.necUndeads) u.atkMult = (u.atkMult || 1) + 0.12;
            logs.push(`💀 **${tank.name || 'Squelette'}** tombe... Le Nécromancien gagne +8% ATK !`);
          }
        }
        if (state.invActiveCreatures?.includes(tank)) {
          state.invActiveCreatures = state.invActiveCreatures.filter(c => c !== tank);
          state.invDeadThisCombat?.add(tank.name);
          logs.push(`💀 **${tank.name}** est détruit !`);
        }
      }
    }
    return 0;
  }

  const others = [
    ...(state.forTurrets || []).filter(t => (t.hp ?? 1) > 0),
    ...(state.invActiveCreatures || []).filter(c => c.isAlive !== false && c.hp > 0),
    ...(state.wolfActive ? [{ isWolf: true, name: 'Loup' }] : []),
  ];

  if (!others.length) return mobDmg;

  // Max 90% absorbé — le joueur reçoit toujours au moins 10%.
  const totalAbsorption = Math.min(0.90, others.length * 0.25);
  const dmgAbsorbed = Math.floor(mobDmg * totalAbsorption);
  const dmgPerInvoc = Math.floor(dmgAbsorbed / others.length);
  const dmgForPlayer = mobDmg - dmgAbsorbed;

  logs.push(`🛡️ Tes invocations absorbent **${dmgAbsorbed}** dégâts !`);

  for (const invoc of others) {
    if (invoc.isWolf) {
      state.wolfHp = Math.max(0, (state.wolfHp || 0) - dmgPerInvoc);
      if (state.wolfHp <= 0) {
        state.wolfActive = false;
        logs.push(`💀 **Loup** succombe aux dégâts !`);
      }
      continue;
    }

    invoc.hp = Math.max(0, invoc.hp - dmgPerInvoc);

    if (invoc.hp <= 0) {
      invoc.isAlive = false;
      const isTurret = state.forTurrets?.includes(invoc);
      logs.push(`💀 **${invoc.name || (isTurret ? 'Tourelle' : 'Invocation')}** succombe aux dégâts !`);

      if (state.invActiveCreatures?.includes(invoc)) {
        state.invActiveCreatures = state.invActiveCreatures.filter(c => c !== invoc);
        state.invDeadThisCombat?.add(invoc.name);
      }
      if (isTurret) {
        state.forTurrets = state.forTurrets.filter(t => t !== invoc);
        // Débris récupérés — +5% ATK aux tourelles survivantes (même pattern
        // que le passif "iron_army" qui boost déjà atkMult sur state.forTurrets).
        for (const t of state.forTurrets) t.atkMult = (t.atkMult || 1) + 0.05;
        if (state.forTurrets.length) logs.push(`⚙️ Débris récupérés — +5% ATK tourelles restantes !`);
      }
    }
  }

  return dmgForPlayer;
}

// ─── ROYAUME DE MIDAS — bonus de victoire (or ×2 + item légendaire) ───────────
// Partagé par tous les points d'appel de processVictoryMulti/processVictory
// (interactif, mode auto — voir aussi group_combat.js/donjon.js pour leurs
// propres flux de victoire). Mute `outcome.goldEarned` et pousse un log —
// pas de carte de butin dédiée dans showVictoryMulti (l'item n'a pas la forme
// attendue par formatItemEffects, ses 2 effets vivent dans `enchantments`),
// mais l'item est bien créé et visible immédiatement via /inventory.
async function applyMidasVictoryBonus(defeatedMobs, outcome, userId, combatLog) {
  const hasMidasKing = (defeatedMobs || []).some(m => m?.trait === 'midas_king');
  if (!hasMidasKing) return;
  outcome.goldEarned = (outcome.goldEarned || 0) * 2;
  try {
    const item = await generateMidasLegendaryItem(userId);
    if (item) {
      combatLog?.push(`👑 Les trésors du Roi sont à toi ! Or ×2 + **${item.name}** obtenu (${item.effLabels.join(' + ')}) !`);
    } else {
      combatLog?.push(`👑 Les trésors du Roi sont à toi ! Or ×2 !`);
    }
  } catch (err) {
    console.error('[MIDAS] Erreur génération item légendaire:', err.message);
    combatLog?.push(`👑 Les trésors du Roi sont à toi ! Or ×2 !`);
  }
}

async function processVictoryMulti(state, player, userId) {
  const { weapon, armor, accessory } = state;
  let totalXp = 0, totalGold = 0;
  const lootItems = [];
  const materialsDropped = [];
  const MULTI_MULTS = [1.0, 0.6, 0.3];
  for (let mobIdx = 0; mobIdx < state.monsters.length; mobIdx++) {
    const mob = state.monsters[mobIdx];
    const goldMult = (state.bntGoldBonus || 1) * (state.bntLootMult || 1);
    const xpMult   = (state.bntXpBonus || 1) * (isXpBonusActive(state.guildId) ? 1.20 : 1.0);
    const penalty  = xpPenaltyMult(player.level, mob.baseRef?.min_level || 1);
    totalXp  += Math.floor((mob.xpReward || 0) * penalty * xpMult * 0.5);
    let gold = Math.floor(Math.random() * ((mob.goldMax || 20) - (mob.goldMin || 5) + 1)) + (mob.goldMin || 5);
    if (state.bntLegendaryBounty && mob.isNamed) gold *= 3;
    totalGold += Math.floor(gold * goldMult);
    const dropMult = MULTI_MULTS[Math.min(mobIdx, MULTI_MULTS.length - 1)];
    const item = await rollLootForVictory(mob.zoneKey, mob.isNamed, mob.variantRef?.key, userId, dropMult, mob.lootGuaranteed || false);
    if (item) lootItems.push(item);
    if ((mob.fragsBonus || 0) > 0) {
      await pool.query(`INSERT INTO fragments (user_id,amount) VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET amount=fragments.amount+$2`, [userId, mob.fragsBonus]);
    }
    if (mob.isNamed && mob.baseRef?.id) {
      pool.query("UPDATE monsters SET monster_xp=monster_xp+1,monster_level=monster_level+1 WHERE id=$1", [mob.baseRef.id]).catch(() => {});
    }
    // Drop matériau (baseName = nom sans label de variante, correspondant aux clés de MONSTER_MATERIALS)
    const matName = MONSTER_MATERIALS[mob.baseName];
    if (matName && Math.random() < 0.40) {
      const matResult = await pool.query('SELECT id FROM materials WHERE name = $1', [matName]);
      if (matResult.rows.length) {
        await pool.query(
          `INSERT INTO player_materials (user_id, material_id, quantity)
           VALUES ($1, $2, 1)
           ON CONFLICT (user_id, material_id) DO UPDATE SET quantity = player_materials.quantity + 1`,
          [userId, matResult.rows[0].id]
        );
        if (!materialsDropped.includes(matName)) materialsDropped.push(matName);
      }
    }
  }
  for (let i = 0; i < (state.bntExtraLoot || 0); i++) await rollLootForVictory(state.zoneKey, false, null, userId, 1.0, false);

  let { level, xp, xp_next, atk, def, max_hp } = player;
  xp += totalXp;
  let leveledUp = false, newLevel = level;
  const gains = statGainOnLevelUp(player.class);
  while (xp >= xp_next) { xp -= xp_next; level++; xp_next = xpForNextLevel(level); atk += gains.atk; def += gains.def; max_hp += gains.hp; leveledUp = true; newLevel = level; }
  const equipHpBonus = state.maxHp ? Math.max(0, state.maxHp - player.max_hp) : 0;
  const newMaxHp = max_hp + equipHpBonus;
  const regenBonus = getStatBonus(weapon, armor, 'regen', accessory);
  const hpNow = Math.max(0, state.pHp || 1);
  const wasFullHp = hpNow >= (state.maxHp || player.max_hp);
  let hpAfter;
  if (wasFullHp && leveledUp) {
    hpAfter = newMaxHp;
  } else if (leveledUp) {
    const oldRealMaxHp = state.maxHp || player.max_hp;
    const hpPercent = Math.max(0, Math.min(1, hpNow / oldRealMaxHp));
    hpAfter = Math.min(Math.max(1, Math.floor(newMaxHp * hpPercent)) + regenBonus, newMaxHp);
  } else {
    hpAfter = Math.min(Math.max(1, hpNow) + regenBonus, newMaxHp);
  }
  const netGold = Math.max(0, totalGold - (state.goldStolen || 0));
  const killCount = state.monsters.length;
  console.log(`[DEBUG HP] multi-mob hpNow=${hpNow} newMaxHp=${newMaxHp} hpAfter=${hpAfter}`);
  await pool.query(
    `UPDATE players SET xp=$1::integer,xp_next=$2::integer,level=$3::integer,atk=$4::integer,def=$5::integer,max_hp=$6::integer,hp=GREATEST(1,$7::integer),gold=gold+$8::integer,monsters_killed=monsters_killed+${killCount},attacks_used=attacks_used+1 WHERE user_id=$9`,
    [parseInt(xp)||0, parseInt(xp_next)||1, parseInt(level)||1, parseInt(atk)||1, parseInt(def)||1, parseInt(max_hp)||1, parseInt(hpAfter)||1, parseInt(netGold)||0, userId],
  );
  let specUnlocked = null;
  if (leveledUp) { const tree = SPEC_TREE[player.class]||{}; for (let lvl=player.level+1; lvl<=newLevel; lvl++) { if (tree[lvl]) { specUnlocked=lvl; break; } } }

  // Progression quêtes journalières/hebdomadaires (killCount monstres tués)
  const questCompletions = [
    ...await incrementQuestProgress(userId, 'kill_monsters', killCount).catch(() => []),
    ...await incrementQuestProgress(userId, 'win_no_death', 1).catch(() => []),
    ...await trackZoneExplored(userId, state.zoneKey).catch(() => []),
  ];

  // Invocateur — capture d'âme + maîtrise des créatures (dead code jusqu'ici :
  // le combat interactif passe TOUJOURS par processVictoryMulti, même pour un
  // seul monstre — voir generateMonstersForInteractive/state.monsters — donc
  // processInvocateurPostCombat n'était jamais appelée en pratique). Un seul
  // appel par combat, sur le 1er monstre (cohérent avec donjon.js). baseName/
  // zoneKey → name/zone_key : ce sont les noms de champs attendus par
  // processInvocateurPostCombat (mêmes que sur la ligne `monsters` en DB).
  const primaryMob = state.monsters[0];
  await processInvocateurPostCombat(player, state, {
    name: primaryMob?.baseName || primaryMob?.name,
    zone_key: primaryMob?.zoneKey,
  }).catch(err => console.error('[INVOCATEUR] post-combat multi:', err.message));

  return { xpEarned: totalXp, goldEarned: netGold, lootItem: lootItems[0]||null, lootItems, leveledUp, newLevel, specUnlocked, fragsBonus: 0, materialsDropped, questCompletions };
}

async function showVictoryMulti(msg, state, outcome, player, pHp, maxHp, combatLog, zoneKey) {
  const lootLines = (outcome.lootItems || []).map(item => {
    const r2 = RARITY[item.rarity]; const fx2 = formatItemEffects(item);
    return `${item.isNamedBossLoot ? '🌟 ' : ''}${r2.emoji} **${item.name}** (${r2.label})${fx2 ? '\n' + fx2 : ''}`;
  });
  const title = state.monsters.length > 1
    ? `🏆 Victoire — ${state.monsters.length} monstres vaincus !`
    : `🏆 Victoire — ${state.monsters[0]?.name} vaincu !`;
  const e = new EmbedBuilder()
    .setTitle(title).setColor(0x2ecc71)
    .setDescription(combatLog.slice(-3).join('\n') || 'Combat terminé !')
    .addFields(
      { name: '🏆', value: `+**${outcome.xpEarned}** XP | +**${outcome.goldEarned}** 💰`, inline: true },
      { name: '❤️', value: `${Math.max(0, pHp)}/${maxHp}`, inline: true },
    );
  if (state.monsters.length > 1) {
    e.addFields({ name: '⚔️ Monstres vaincus', value: state.monsters.map(m => `${m.emoji} ~~${m.name}~~`).join(' | ').slice(0, 1024) });
  }
  if (lootLines.length) e.addFields({ name: '🎁 Butin', value: lootLines.join('\n\n').slice(0, 1024) });
  if ((outcome.materialsDropped||[]).length) e.addFields({ name: '🧪 Matériaux', value: outcome.materialsDropped.map(m => `**${m}** obtenu !`).join('\n'), inline: true });
  if (outcome.leveledUp) e.addFields({ name: '⬆️', value: `Niveau **${outcome.newLevel}** !` });
  if (outcome.specUnlocked) e.addFields({ name: '⚡', value: `Utilisez \`/specialize\` — palier **${outcome.specUnlocked}** !` });
  const sp = getMonsterSprite(state.monsters[0]?.baseName);
  if (sp) e.setThumbnail(`attachment://${sp.filename}`);
  await safeEdit(msg, { embeds: [e], components: [replayRow(zoneKey)], ...(sp ? { files: [sp.file] } : {}) });
  if (outcome.leveledUp) await checkSkillChoiceUnlock(player, outcome.newLevel, msg.channel).catch(() => {});
  await announceQuestCompletions(msg.channel, outcome.questCompletions);
  // Succès multi-mob
  const _gIdM = msg.channel?.guildId;
  const _chM  = msg.channel;
  const _uidM = player.user_id;
  const _killCount = state.monsters.length;
  await checkAndUnlockAchievement(_uidM, 'win_combat',    1,           _gIdM, _chM).catch(() => {});
  await checkAndUnlockAchievement(_uidM, 'kill_monsters', _killCount,  _gIdM, _chM).catch(() => {});
  await updateServerScore(_gIdM, 'server_kills', _killCount).catch(() => {});
  if (state.monsters.some(m => m.isNamed)) await checkAndUnlockAchievement(_uidM, 'kill_named_boss', 1, _gIdM, _chM).catch(() => {});
  if (outcome.leveledUp) {
    await checkAndUnlockAchievement(_uidM, 'reach_level', outcome.newLevel, _gIdM, _chM).catch(() => {});
    await updateServerAvgLevel(_gIdM).catch(() => {});
  }
  if (pHp > Math.floor(maxHp * 0.15)) {
    await checkAndUnlockAchievement(_uidM, 'win_no_death', 1, _gIdM, _chM).catch(() => {});
  } else {
    await resetAchievementProgress(_uidM, 'survivor').catch(() => {});
  }
  // Tutorial tips
  await sendTutorialTip(_uidM, 'first_combat_win', _chM, "Tu as gagné ton premier combat ! Va dans **/inventory** pour gérer ton équipement, et **/ville** pour visiter les marchands.");
  if ((outcome.lootItems||[]).length) await sendTutorialTip(_uidM, 'first_loot', _chM, "Tu as obtenu un item ! Va dans **/inventory** → équipe-le pour améliorer tes stats.");
  if ((outcome.materialsDropped||[]).length) await sendTutorialTip(_uidM, 'first_material', _chM, "Tu as récupéré un matériau de craft ! Utilise **/craft** pour fabriquer des équipements.");
  if (outcome.leveledUp && outcome.newLevel === 5) await sendTutorialTip(_uidM, 'level_5_tip', _chM, "Tu grandis ! À niveau 10, tu pourras choisir une **spécialisation** qui définira ton style de combat. Continue à combattre !");
  if (outcome.leveledUp && outcome.newLevel === 10) await sendTutorialTip(_uidM, 'reached_level_10', _chM, "Niveau 10 atteint ! Utilise **/specialize** pour choisir ta spécialisation — Paladin, Berserker, Nécromancien et bien d'autres t'attendent !");
}

function zoneMenuEmbed(fp) {
  const availableZones = Object.entries(ZONES).filter(
    ([, z]) => z.minLevel <= fp.level,
  );
  const embed = new EmbedBuilder()
    .setTitle("🗺️ Choisissez votre zone")
    .setColor(0x2dd4bf)
    .setDescription("Choisissez votre zone de combat.")
    .addFields(
      availableZones.map(([, z]) => ({
        name: `${z.emoji} ${z.name}`,
        value: `Niv.${z.minLevel}+ | Loot : ${z.lootRarities[z.lootRarities.length - 1]}`,
        inline: true,
      })),
    );
  const buttons = availableZones.map(([key, z]) =>
    new ButtonBuilder()
      .setCustomId(`zone_${key}`)
      .setLabel(`${z.emoji} ${z.name}`)
      .setStyle(ButtonStyle.Secondary),
  );
  const rows = [];
  for (let i = 0; i < buttons.length; i += 3)
    rows.push(new ActionRowBuilder().addComponents(buttons.slice(i, i + 3)));
  return { embed, rows };
}

function modeMenuEmbed(zoneKey) {
  const zone = ZONES[zoneKey];
  return {
    embed: new EmbedBuilder()
      .setTitle(`${zone.emoji} ${zone.name}`)
      .setColor(0x2dd4bf)
      .setDescription(
        "**⚡ Automatique** — Résultat immédiat.\n**🎮 Interactif** — Tour par tour avec vos compétences.",
      ),
    row: new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("mode_auto")
        .setLabel("⚡ Automatique")
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId("mode_interactive")
        .setLabel("🎮 Interactif")
        .setStyle(ButtonStyle.Primary),
    ),
  };
}

function replayRow(zoneKey) {
  const zone = ZONES[zoneKey];
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`replay_${zoneKey}`)
      .setLabel(`🔄 Rejouer — ${zone.emoji} ${zone.name}`)
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId("replay_change")
      .setLabel("🗺️ Changer de zone")
      .setStyle(ButtonStyle.Secondary),
  );
}

export function initCooldowns(skills) {
  const cd = {};
  for (const s of skills) cd[s.id] = 0;
  return cd;
}

// ─── CALCUL DÉGÂTS SKILL ─────────────────────────────────────────────────────
export function computeSkillDamage(
  skillId,
  pow,
  atk,
  mDef,
  ignoreDef,
  mHp,
  monsterMaxHp,
  state = null,
) {
  if (skillId === "w1")
    return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * pow.mult);
  if (skillId === "w2") return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (pow.mult || 1.5));
  if (skillId === "w3") return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (pow.mult || 1.8));
  if (skillId === "w4") {
    let d = 0;
    for (let h = 0; h < pow.hits; h++)
      d += calcDamage(Math.floor(atk * pow.atkMult), mDef, { ignoreDef });
    return d;
  }
  if (skillId === "w5") {
    // Garde — arithmétique directe sur mHp/atk (pas de passage par calcDamage()).
    const safeMHp = Number.isFinite(parseInt(mHp)) ? Math.max(0, parseInt(mHp)) : 0;
    const safeAtk = Number.isFinite(parseInt(atk)) ? Math.max(0, parseInt(atk)) : 0;
    return safeMHp / monsterMaxHp < pow.threshold
      ? Math.floor(calcDamage(safeAtk, mDef, { ignoreDef }) * pow.mult)
      : calcDamage(safeAtk, mDef, { ignoreDef });
  }
  if (skillId === "w6")
    return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * pow.mult);
  if (skillId === "w_ult") {
    // Garde — mHp est directement retourné comme dégâts dans une des branches.
    const safeMHp = Number.isFinite(parseInt(mHp)) ? Math.max(0, parseInt(mHp)) : 0;
    const safeAtk = Number.isFinite(parseInt(atk)) ? Math.max(0, parseInt(atk)) : 0;
    return safeMHp / monsterMaxHp < pow.threshold
      ? safeMHp
      : Math.floor(calcDamage(safeAtk, mDef, { ignoreDef }) * pow.mult);
  }
  if (skillId === "m1")
    return calcDamage(atk, mDef, { ignoreDef: ignoreDef + pow.ignoreDef });
  if (skillId === "m2") {
    // Garde — arithmétique directe sur mHp (pas de passage par calcDamage()).
    const safeMHp = Number.isFinite(parseInt(mHp)) ? Math.max(0, parseInt(mHp)) : 0;
    return Math.floor((safeMHp * pow.drain) / 100);
  }
  if (skillId === "m3")
    return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * pow.mult);
  if (skillId === "m4") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "m5") {
    // Garde — arithmétique directe sur atk (pas de passage par calcDamage()).
    const safeAtk = Number.isFinite(parseInt(atk)) ? Math.max(0, parseInt(atk)) : 0;
    return Math.floor(safeAtk * pow.familiarAtk) * pow.turns;
  }
  if (skillId === "m6") {
    // Garde — arithmétique directe sur mHp (pas de passage par calcDamage()).
    const safeMHp = Number.isFinite(parseInt(mHp)) ? Math.max(0, parseInt(mHp)) : 0;
    return Math.floor(safeMHp * pow.drainPct);
  }
  if (skillId === "m_ult")
    return Math.floor(calcDamage(atk, mDef, { ignoreDef: 100 }) * pow.mult);
  if (skillId === "a1")
    return calcDamage(atk, mDef, {
      ignoreDef,
      isCrit: true,
      critMult: pow.critMult,
    });
  if (skillId === "a2") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "a3") {
    let d = 0;
    for (let h = 0; h < pow.hits; h++)
      d += calcDamage(Math.floor(atk * 0.6), mDef, { ignoreDef });
    return d;
  }
  if (skillId === "a4")
    return calcDamage(atk, mDef, {
      ignoreDef: pow.ignoreDef ?? 60,
      isCrit: true,
      critMult: pow.critMult,
      bypassCritCap: true,
    });
  if (skillId === "a5")
    return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * pow.atkMult);
  if (skillId === "a6") {
    let d = 0;
    for (let h = 0; h < pow.hits; h++)
      d += calcDamage(atk, mDef, { ignoreDef });
    return d;
  }
  if (skillId === "a_ult") {
    let d = 0;
    for (let h = 0; h < pow.hits; h++)
      d += calcDamage(Math.floor(atk * pow.atkMult), mDef, { ignoreDef });
    return d;
  }

  // ── PALADIN ─────────────────────────────────────────────────────────────────
  if (skillId === "pal_1") return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (pow.mult || 1));
  if (skillId === "pal_2") return 0;
  if (skillId === "pal_3") return 0;
  if (skillId === "pal_4") return mHp / monsterMaxHp < (pow.threshold || 0.5) ? Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (pow.mult || 2)) : calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "pal_5") return 0;
  if (skillId === "pal_6") return 0;
  if (skillId === "pal_7") { const lost = 1 - mHp / monsterMaxHp; return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (0.5 + lost * 2)); }
  if (skillId === "pal_ult") return Math.floor(calcDamage(atk, mDef, { ignoreDef: 100 }) * (pow.mult || 5));

  // ── BERSERKER ────────────────────────────────────────────────────────────────
  if (skillId === "brs_1") return 0;
  if (skillId === "brs_2") return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (pow.mult || 2));
  // brs_3 : dégâts calculés dans le bloc "Skills avec dégâts spéciaux" ci-dessous (3 × 80% ATK)
  if (skillId === "brs_4") return 0;
  if (skillId === "brs_5") { const lost = 1 - mHp / monsterMaxHp; return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (1 + lost) * (pow.factor || 1.5)); }
  if (skillId === "brs_6") { let d = 0; const n = pow.hits || 5; for (let h = 0; h < n; h++) d += calcDamage(Math.floor(atk * (0.6 + Math.random() * 0.9)), mDef, { ignoreDef }); return d; }
  if (skillId === "brs_7") return Math.floor(calcDamage(atk, mDef, { ignoreDef: 100 }) * (pow.atkMult || 3));
  if (skillId === "brs_ult") return Math.floor(mHp * (pow.pct || 0.8));

  // ── CHEVALIER DE LA MORT ─────────────────────────────────────────────────────
  if (skillId === "dk_1") return Math.floor(mHp * ((pow.drainPct || 20) / 100));
  if (skillId === "dk_2") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "dk_3") return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * 1.5);
  if (skillId === "dk_4") return 0;
  if (skillId === "dk_5") return 0;
  if (skillId === "dk_6") return Math.floor(mHp * ((pow.drainPct || 35) / 100));
  if (skillId === "dk_7") { let d = 0; for (let h = 0; h < (pow.hits || 4); h++) d += calcDamage(atk, mDef, { ignoreDef }); return d; }
  if (skillId === "dk_ult") return mHp / monsterMaxHp < (pow.threshold || 0.35) ? mHp : Math.floor(mHp * (pow.drainPct || 0.6));

  // ── NÉCROMANCIEN ─────────────────────────────────────────────────────────────
  if (skillId === "nec_1") return 0;
  if (skillId === "nec_2") return 0;
  if (skillId === "nec_3") return 0;
  // nec_4, nec_dmg1 : dégâts calculés dans le bloc "Skills avec dégâts spéciaux" ci-dessous
  if (skillId === "nec_poison1") return 0;
  if (skillId === "nec_5") return 0;
  // nec_6, nec_dmg2 : dégâts calculés dans le bloc "Skills avec dégâts spéciaux" ci-dessous
  if (skillId === "nec_7") return 0;
  if (skillId === "nec_poison2") return 0;
  if (skillId === "nec_ult") return 0;
  if (skillId === "nec_choice_18a") return 0;
  if (skillId === "nec_choice_21a") return 0;

  // ── FORGEUR DE COMBAT ─────────────────────────────────────────────────────────
  if (skillId === "for_1") return 0;
  if (skillId === "for_2") return 0;
  if (skillId === "for_3") return 0;
  if (skillId === "for_4") return 0;
  if (skillId === "for_5") return 0;
  // for_ult : dégâts calculés dans le bloc "Skills avec dégâts spéciaux" ci-dessous
  if (skillId === "for_choice_21a") return 0;
  if (skillId === "for_choice_24a") return 0;

  // ── INVOCATEUR ───────────────────────────────────────────────────────────────
  // Tous les sorts Invocateur n'infligent pas de dégâts directs au joueur —
  // leurs dégâts viennent des créatures invoquées, gérées dans le tick dédié.
  if (skillId === "inv_rep1") {
    const activeCount = state?.invActiveCreatures?.length || 0;
    const mult = 1.20 + (activeCount * 0.15);
    return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * mult);
  }
  if (skillId === "inv_rep2") return 0;
  if (skillId === "inv_rep3") return 0;
  if (skillId === "inv_rep4") return 0;
  if (skillId === "inv_1") return 0;
  if (skillId === "inv_2") return 0;
  if (skillId === "inv_3") return 0;
  if (skillId === "inv_4") return 0;
  if (skillId === "inv_5") return 0;
  if (skillId === "inv_6") return 0;
  if (skillId === "inv_7") return 0;
  if (skillId === "inv_8") return 0;
  if (skillId === "inv_ult") return 0;
  if (skillId === "inv_choice_12a") return 0;
  if (skillId === "inv_choice_15a") return 0;
  if (skillId === "inv_choice_21a") return 0;
  if (skillId === "inv_choice_21b") return 0;

  // ── ÉLÉMENTALISTE ────────────────────────────────────────────────────────────
  // elemental_amp (item/enchant) amplifie tous les dégâts directs élémentaires.
  const eleAmpMult = 1 + ((state?.itemElementalAmp || 0) / 100);
  if (skillId === "ele_1") return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * eleAmpMult);
  if (skillId === "ele_2") { const n = (pow.minHits || 2) + Math.floor(Math.random() * ((pow.maxHits || 4) - (pow.minHits || 2) + 1)); let d = 0; for (let h = 0; h < n; h++) d += calcDamage(Math.floor(atk * (pow.atkMult || 0.6)), mDef, { ignoreDef }); return Math.floor(d * eleAmpMult); }
  if (skillId === "ele_3") return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (pow.mult || 1.2) * eleAmpMult);
  if (skillId === "ele_4") return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (pow.mult || 1.5) * eleAmpMult);
  if (skillId === "ele_5") return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (pow.mult || 3) * eleAmpMult);
  if (skillId === "ele_6") return Math.floor(calcDamage(atk, mDef, { ignoreDef: 100 }) * (pow.mult || 4) * eleAmpMult);
  if (skillId === "ele_7") { let d = 0; for (let h = 0; h < (pow.hits || 5); h++) d += calcDamage(Math.floor(atk * (pow.atkMult || 0.8)), mDef, { ignoreDef }); return Math.floor(d * eleAmpMult); }
  if (skillId === "ele_ult") return Math.floor(calcDamage(atk, mDef, { ignoreDef: 100 }) * (pow.baseMult || 10) * eleAmpMult);

  // ── BARDE ────────────────────────────────────────────────────────────────────
  if (skillId === "brd_1") return 0;
  if (skillId === "brd_2") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "brd_3") return 0;
  if (skillId === "brd_4") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "brd_5") return 0;
  if (skillId === "brd_6") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "brd_7") {
    const instakillPct = (state?.brdRequiemBoost && mHp / monsterMaxHp < 0.4 && Math.random() < 0.50) ? 1.0 : (pow.instakillChance || 0.3);
    if (mHp / monsterMaxHp < (pow.threshold || 0.4) && Math.random() < instakillPct) return mHp;
    return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (pow.mult || 2));
  }
  if (skillId === "brd_ult") return 0;

  // ── ASSASSIN ─────────────────────────────────────────────────────────────────
  if (skillId === "ass_1") return calcDamage(atk, mDef, { ignoreDef: ignoreDef + (pow.ignoreDef || 50), isCrit: true, critMult: pow.critMult || 2.5 });
  if (skillId === "ass_2") return 0;
  if (skillId === "ass_3") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "ass_4") { if (Math.random() < (pow.instakillChance || 0.3)) return mHp; return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (pow.mult || 3)); }
  if (skillId === "ass_5") { let d = 0; for (let h = 0; h < (pow.hits || 4); h++) d += calcDamage(Math.floor(atk * (pow.atkMult || 0.7)), mDef, { ignoreDef, isCrit: true, critMult: pow.critMult || 2.0 }); return d; }
  if (skillId === "ass_6") return mHp / monsterMaxHp > (pow.threshold || 0.7) ? Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (pow.mult || 4)) : calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "ass_7") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "ass_ult") {
    const instakillChance = state?.assShadowAvatar ? 0.90 : (pow.instakillChance || 0.8);
    if (Math.random() < instakillChance) return mHp;
    return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (pow.mult || 6));
  }

  // ── RÔDEUR ───────────────────────────────────────────────────────────────────
  if (skillId === "rng_1") return 0;
  if (skillId === "rng_2") return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (pow.dmgBonus || 1.3));
  if (skillId === "rng_3") return 0;
  if (skillId === "rng_4") return 0;
  if (skillId === "rng_5") return 0;
  if (skillId === "rng_6") return 0;
  if (skillId === "rng_7") return 0;
  if (skillId === "rng_ult") return 0;

  // ── CHASSEUR DE PRIMES ───────────────────────────────────────────────────────
  if (skillId === "bnt_1") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "bnt_2") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "bnt_3") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "bnt_4") return Math.floor(calcDamage(atk, mDef, { ignoreDef: 100 }) * (pow.mult || 2));
  if (skillId === "bnt_5") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "bnt_6") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "bnt_7") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "bnt_ult") { if (Math.random() < (pow.instakillChance || 0.25)) return mHp; return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (pow.mult || 5)); }

  // ── SORTS DE REMPLACEMENT ────────────────────────────────────────────────────
  // PALADIN
  if (skillId === 'pal_r1') return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * 2.0);
  if (skillId === 'pal_r2') return 0;
  if (skillId === 'pal_r3') return 0;
  // BERSERKER
  if (skillId === 'brs_r1') return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * 3.0);
  if (skillId === 'brs_r2') return 0;
  if (skillId === 'brs_r3') return 0;
  // CHEVALIER DE LA MORT
  if (skillId === 'dk_r1') return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * 2.5);
  if (skillId === 'dk_r2') return 0;
  if (skillId === 'dk_r3') return 0;
  // NÉCROMANCIEN (nouveaux IDs)
  if (skillId === 'nec_rep1') return 0; // invocation pure
  if (skillId === 'nec_rep2') return Math.floor(mHp * 0.20); // drain 20% HP courant
  if (skillId === 'nec_rep3') return 0; // poison seul, pas de dégât direct
  if (skillId === 'nec_rep4') return Math.max(1, Math.floor((monsterMaxHp - mHp) * 0.3)); // HP manquants ×0.3
  // ÉLÉMENTALISTE (nouveaux IDs)
  if (skillId === 'ele_rep1') return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * 1.2 * eleAmpMult); // frappe + brûlure
  if (skillId === 'ele_rep2') return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * 0.8 * eleAmpMult); // frappe + skip + DEF debuff
  if (skillId === 'ele_rep3') return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * 1.40 * eleAmpMult);
  if (skillId === 'ele_rep4') return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * 1.20 * eleAmpMult); // AoE si combo, sinon frappe
  if (skillId === 'ele_rep5') {
    if (state?.eleIceActive && state?.eleLightningActive) return 0; // stun+DEF debuff pur, pas de dégât direct
    return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * eleAmpMult);
  }
  // BARDE (nouveaux IDs)
  if (skillId === 'bar_rep1') return 0; // debuff ATK pur
  if (skillId === 'bar_rep2') return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * 1.50);
  if (skillId === 'bar_rep3') return 0; // buff ATK + regen pur
  if (skillId === 'bar_rep4') return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * 0.5); // frappe + effet chaos
  if (skillId === 'bar_rep5') return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * 1.20);
  // ASSASSIN
  if (skillId === 'ass_r1') return calcDamage(atk, mDef, { ignoreDef: ignoreDef + 40, isCrit: true, critMult: 2.5 });
  if (skillId === 'ass_r2') return calcDamage(atk, mDef, { ignoreDef: ignoreDef + 30 });
  if (skillId === 'ass_r3') { let d = 0; for (let h = 0; h < 3; h++) d += calcDamage(Math.floor(atk * 0.8), mDef, { ignoreDef, isCrit: true, critMult: 2.0 }); return d; }
  // RÔDEUR (nouveaux IDs)
  if (skillId === 'rod_rep1') return 0; // invocation loup pure
  if (skillId === 'rod_rep2') return state?.wolfActive ? Math.floor((state?.baseAtk || atk) * (state?.wolfAtk || 0.25) * 2) : 0; // morsure ×2 ATK loup
  if (skillId === 'rod_rep3') return 0; // skip + poison, pas de dégât direct
  if (skillId === 'rod_rep4') return calcDamage(atk, mDef, { ignoreDef }); // attaque + combo loup
  if (skillId === 'rod_rep5') return 0; // invocation meute pure
  // CHASSEUR DE PRIMES (nouveaux IDs)
  if (skillId === 'cha_rep1') return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * 1.60);
  if (skillId === 'cha_rep2') return 0; // filet DEF debuff pur
  if (skillId === 'cha_rep3') return 0; // buff loot pur
  if (skillId === 'cha_rep4') {
    const isBoss4 = state?.isNamedMonster;
    const base4 = Math.floor(calcDamage(atk, mDef, { ignoreDef: ignoreDef + 50 }) * 2.0);
    return isBoss4 ? Math.floor(base4 * 1.5) : base4;
  }
  if (skillId === 'cha_rep5') {
    const isBoss5 = state?.isNamedMonster;
    const base5 = calcDamage(atk, 0, { ignoreDef: 100 });
    return isBoss5 ? base5 * 2 : base5;
  }
  // FORGEUR (nouveaux IDs)
  if (skillId === 'for_rep1') return 0; // déploiement tourelle pur
  if (skillId === 'for_rep2') return 0; // blindage pur
  if (skillId === 'for_rep3') { // tir salve — somme ATK tourelles
    if (!state?.forTurrets?.length) return 0;
    let salvo = 0;
    for (const t of state.forTurrets) salvo += Math.max(1, Math.floor(t.atk * (t.atkMult || 1)) - mDef);
    return salvo;
  }
  if (skillId === 'for_rep4') return 0; // suralimentation tourelles pure
  if (skillId === 'for_rep5') return 0; // soin pur

  // Skills avec dégâts spéciaux qui tombaient en default (retirés de ZERO_DMG_SKILLS)
  if (skillId === 'brs_3') { let d = 0; for (let h = 0; h < 3; h++) d += calcDamage(Math.floor(atk * 0.8), mDef, { ignoreDef }); return d; }
  if (skillId === 'nec_4') return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * 1.2); // frappe + sacrifice invocations
  if (skillId === 'nec_6') return calcDamage(atk, mDef, { ignoreDef }); // frappe normale + buff armée
  if (skillId === 'nec_dmg1') { const inv = state?.necUndeads?.length || 0; if (!inv) return 0; return Math.floor((state?.baseAtk || atk) * 0.40 * inv * (1 + (state?.necDeathBonus || 0) * 0.08)); }
  if (skillId === 'nec_dmg2') { const souls = state?.necDeathBonus || 0; if (!souls) return 0; return Math.floor((state?.baseAtk || atk) * (pow?.soulMult || 0.5) * souls); }
  if (skillId === 'for_3') return 0; // bombe posée — dégâts différés, pas immédiats
  if (skillId === 'for_ult') { const cnt = state?.forTurrets?.length || 0; if (!cnt) return 0; return Math.floor((state?.baseAtk || atk) * (pow?.dmgPerTurret || 1.5) * cnt); }

  // Compétences actives sans dommages directs (effets gérés dans applySkillSideEffects)
  if (skillId === "brd_choice_24b") return 0;
  if (skillId === "rng_choice_21a") return 0;

  return calcDamage(atk, mDef, { ignoreDef });
}

// ─── INVOCATEUR — stats d'une créature recalculées depuis l'ATK/HP max du ──────
// joueur au moment du combat (au lieu des valeurs figées en DB) : les 3
// créatures de départ ont un ratio fixe (CREATURE_SCALING), les créatures
// capturées scalent selon leurs base_atk/base_hp propres.
function computeCreatureStats(state, row) {
  const effectiveAtk = state.baseAtk || 10;
  const playerMaxHp = state.maxHp || 100;
  const scaling = CREATURE_SCALING[row.creature_name];
  const rawAtk = scaling
    ? Math.floor(effectiveAtk * scaling.atkPct)
    : Math.floor(effectiveAtk * ((row.base_atk || 20) / 100));
  const hp = scaling
    ? Math.floor(playerMaxHp * scaling.hpPct)
    : Math.floor(playerMaxHp * ((row.base_hp || 100) / 500));
  const masteryMult = CREATURE_MASTERY_MULTIPLIERS[(row.mastery_level || 1) - 1] || 1.0;
  return { atk: Math.floor(rawAtk * masteryMult), hp, masteryMult };
}

// ─── INVOCATEUR — invoque une créature depuis la collection préchargée ────────
// (state.invCollectionCache, chargée une fois au début du combat — voir startCombat)
function summonCreatureFromCache(state, creatureName, abilityOverride, extraFields = {}) {
  if (state.invActiveCreatures.length >= state.invMaxActive) return { ok: false, reason: 'max' };
  if (state.invActiveCreatures.some(c => c.name === creatureName)) return { ok: false, reason: 'already_active' };
  if (state.invDeadThisCombat?.has(creatureName)) return { ok: false, reason: 'dead' };
  const row = (state.invCollectionCache || []).find(c => c.creature_name === creatureName);
  if (!row) return { ok: false, reason: 'not_found' };

  const { atk, hp, masteryMult } = computeCreatureStats(state, row);
  const creature = {
    id: row.id,
    name: row.creature_name,
    ability: abilityOverride || row.ability,
    atk,
    hp,
    maxHp: hp,
    def: row.def,
    atkMult: 1.0,
    masteryMult,
    masteryLevel: row.mastery_level || 1,
    isAlive: true,
    ...extraFields,
  };
  state.invActiveCreatures.push(creature);
  state.invCreaturesThatFought?.add(creature.name);
  return { ok: true, creature };
}

// ─── ROYAUME DE MIDAS — mob bonus attiré par Contrat de Sang/Tir Ciblé ────────
// "Stats = moyenne zone" : pas de roster figé pour cette zone en base, donc on
// dérive la moyenne des monstres RÉELLEMENT présents dans ce combat (déjà
// générés depuis la zone actuelle) plutôt que de fabriquer des stats fictives.
function spawnMidasBonusMob(state) {
  if (state.zoneKey !== 'midas_kingdom' || !state.monsters) return '';
  if (state.monsters.length >= 3 || Math.random() >= 0.20) return '';
  const alive = state.monsters.filter(m => m.alive);
  const sample = alive.length ? alive : state.monsters;
  const avgHp  = Math.max(1, Math.floor(sample.reduce((s, m) => s + m.maxHp, 0) / sample.length));
  const avgAtk = Math.max(1, Math.floor(sample.reduce((s, m) => s + m.atk, 0) / sample.length));
  const avgDef = Math.max(0, Math.floor(sample.reduce((s, m) => s + m.def, 0) / sample.length));
  const newId = state.monsters.length;
  const extraMob = {
    id: newId,
    name: 'Voleur de Midas',
    baseName: 'Voleur de Midas',
    emoji: '💰',
    hp: avgHp, maxHp: avgHp, atk: avgAtk, def: avgDef,
    alive: true,
    trait: 'gold_steal_pct',
    extraTraits: [],
    baseAtk: avgAtk, curseTurns: 0, midasTouches: 0, phaseShieldThisTurn: false,
    skillName: null, skillDmgMult: 1.0, skillCooldown: 3, currentSkillCd: 0,
    xpReward: 10, goldMin: 5, goldMax: 20, lootChance: 0.1, lootBonus: 0,
    lootGuaranteed: false, fragsBonus: 0, zoneKey: state.zoneKey,
    isNamed: false, monsterLevel: 1, soulAbsorbed: false, resurrected: false,
  };
  state.monsters.push(extraMob);
  return `🎯 Ton aura de chasseur attire un **${extraMob.name}** ! `;
}

// ─── EFFETS SECONDAIRES SKILL ─────────────────────────────────────────────────
export function applySkillSideEffects(skillId, pow, state, pdmg, specs = {}) {
  let desc = "";
  if (skillId === "w2") {
    state.mAtk = Math.floor(state.mAtk * (1 - pow.atkReduce / 100));
    desc += `ATK -${pow.atkReduce}% ! `;
  }
  if (skillId === "w3") {
    state.absorbUsed = true;
    state.absorbPct = pow.absorb || 60;
    desc += `Absorption ${pow.absorb}% ! `;
  }
  if (skillId === "w4") {
    if (specs.w4_var === "A" || specs.w4_var2 === "A") {
      state.burnTurns = specs.w4_var2 === "A" ? 5 : 3;
      state.burnDmg = specs.w4_var2 === "A" ? 25 : 15;
      desc += `🔥 Brûlure ! `;
    }
    if (specs.w4_var === "B" || specs.w4_var2 === "B") {
      const pct = specs.w4_var2 === "B" ? 0.7 : 0.4;
      state.pHp = Math.min(state.pHp + Math.floor(pdmg * pct), state.maxHp);
      desc += `🩸 Vol de vie ! `;
    }
  }
  if (skillId === "w5") desc += `💀 Exécution ! `;
  if (skillId === "w6") {
    state.immuneTurns = specs.w6_var2 === "A" ? 3 : 2;
    desc += `🔱 Immunité ${state.immuneTurns} tour(s) ! `;
  }
  if (skillId === "w_ult") {
    state.immuneTurns = 3;
    desc += "💫 JUGEMENT DIVIN ! ";
  }
  if (skillId === "m2") {
    const hm = specs.m2_var === "B" ? 2 : 1;
    state.pHp = Math.min(state.pHp + Math.floor(pdmg * hm), state.maxHp);
    desc += `💜 Drain +${Math.floor(pdmg * hm)} HP ! `;
  }
  if (skillId === "m3") {
    const sd = Math.floor((pdmg * pow.selfDmg) / 100);
    state.pHp -= sd;
    desc += `⚡ x${pow.mult} (-${sd} HP) ! `;
  }
  if (skillId === "m4") {
    state.monsterSkipTurns =
      specs.m4_var2 === "A" ? 2 : specs.m4_var === "A" ? 1 : 0;
    desc += specs.m4_var === "A" ? "⏳ Gel ! " : "🔄 Inversion ! ";
  }
  if (skillId === "m5") {
    const t =
      specs.m5_var2 === "A"
        ? 5
        : specs.m5_var === "A"
          ? 5
          : specs.m5_var2 === "B"
            ? 4
            : 3;
    const fc = specs.m5_var2 === "B" ? 3 : specs.m5_var === "B" ? 2 : 1;
    const fa = specs.m5_var2 === "A" ? 1.2 : specs.m5_var === "A" ? 0.8 : 0.5;
    state.familiarTurns = t;
    state.familiarAtk = fa;
    state.familiarCount = fc;
    desc += `🔯 x${fc} familier(s) ${t} tours ! `;
  }
  if (skillId === "m6") desc += `🌌 Singularité ${pdmg} HP ! `;
  if (skillId === "m_ult") desc += "💫 APOCALYPSE ARCANIQUE ! ";
  if (skillId === "a1") desc += `🎯 Crit x${pow.critMult.toFixed(1)} ! `;
  if (skillId === "a2") {
    const t = specs.a2_var2 === "A" ? 8 : specs.a2_var === "A" ? 5 : 3;
    // Reset le poison (remplace, ne s'additionne pas)
    state.poisonTurns = t;
    state.poisonDmg = Math.floor(pow.poisonDmg * (1 + (state.itemPoisonBoost || 0) / 100));
    desc += `🕸️ Poison x${t} ! `;
  }
  if (skillId === "a4") {
    desc += `🦅 Crit x${pow.critMult} ! `;
    if (specs.a4_var === "B" || specs.a4_var2 === "B") {
      state.ignoreDefTurns = specs.a4_var2 === "B" ? 5 : 3;
    }
  }
  if (skillId === "a5") {
    state.monsterSkipTurns =
      specs.a5_var2 === "A" ? 3 : specs.a5_var === "A" ? 2 : 1;
    if (specs.a5_var === "B" || specs.a5_var2 === "B") {
      state.poisonTurns = 3;
      state.poisonDmg = 15;
    }
    desc += `🌑 Pas de riposte ! `;
  }
  if (skillId === "a6") desc += `💥 Barrage ${pow.hits} flèches ! `;
  if (skillId === "a_ult") desc += `💫 TEMPÊTE MORTELLE ! `;

  // ── PALADIN ──────────────────────────────────────────────────────────────────
  if (skillId === "pal_1") { const healAmt = Math.floor(Math.floor(pdmg * (pow.healPct || 25) / 100) * (1 + (state.itemHealPower || 0) / 100)); state.pHp = Math.min(state.pHp + healAmt, state.maxHp); desc += `✨ +${healAmt} HP ! `; }
  if (skillId === "pal_2") { state.absorbTurns = pow.turns || 2; desc += `🛡️ Bouclier ${pow.absorbPct || 75}% (${pow.turns || 2} tours) ! `; }
  if (skillId === "pal_3") { const h = Math.floor(state.maxHp * 0.25 * (1 + (state.itemHealPower || 0) / 100)); state.pHp = Math.min(state.pHp + h, state.maxHp); state.monsterBlindTurns = 2; desc += `💫 +${h} HP + Aveugle monstre (2 tours) ! `; }
  if (skillId === "pal_4" && pdmg > 0) desc += `⚡ x2 dégâts ! `;
  if (skillId === "pal_5") { state.dmgReducePct = pow.reducePct || 40; state.dmgReduceTurns = pow.turns || 3; desc += `🌟 -${pow.reducePct || 40}% dégâts (${pow.turns || 3} tours) ! `; }
  if (skillId === "pal_6") desc += `🕊️ Résurrection passive activée ! `;
  if (skillId === "pal_7") desc += `⚖️ Jugement ${pdmg} ! `;
  if (skillId === "pal_ult") { const h = Math.floor(state.maxHp * 0.5 * (1 + (state.itemHealPower || 0) / 100)); state.pHp = Math.min(state.pHp + h, state.maxHp); state.immuneTurns = pow.immuneTurns || 3; desc += `👼 WRATH DIVINE ! +${h} HP + Immunité ${state.immuneTurns} ! `; }

  // ── BERSERKER ─────────────────────────────────────────────────────────────────
  if (skillId === "brs_1") { state.brsRageAtkBonus = pow.atkBonus || 80; const rageTurns = (pow.turns || 3) + (state.brsRageDuration ? 2 : 0); state.brsRageTurns = rageTurns; desc += `😤 ATK +${pow.atkBonus || 80}% (${rageTurns} tours) ! `; }
  if (skillId === "brs_2") { const sd = Math.floor(state.maxHp * (pow.selfDmgPct || 10) / 100); state.pHp -= sd; desc += `💢 x2 (-${sd} HP) ! `; }
  // brs_3 géré en bas (calcul dégâts dans computeSkillDamage)
  if (skillId === "brs_4") { const lsPct = (pow.lifestealPct || 40) + (state.brsLifestealBoost ? 15 : 0); state.brsLifestealPct = lsPct; state.brsLifestealTurns = pow.turns || 3; desc += `🩸 Lifesteal ${lsPct}% ! `; }
  if (skillId === "brs_5") desc += `🐗 Instinct Bestial ! `;
  if (skillId === "brs_6") desc += `🗡️ Carnage x5 ! `;
  if (skillId === "brs_7") { state.brsIgnoreDefTurns = pow.turns || 2; desc += `⚔️ Ignore DEF + x2 ATK ! `; }
  if (skillId === "brs_ult") desc += `🌋 RAGNAROK ! `;

  // ── CHEVALIER DE LA MORT ──────────────────────────────────────────────────────
  if (skillId === "dk_1") { const heal = Math.floor(pdmg * (1 + (state.itemHealPower || 0) / 100)); state.pHp = Math.min(state.pHp + heal, state.maxHp); desc += `💜 Drain +${heal} HP ! `; }
  if (skillId === "dk_2") { state.poisonTurns = pow.turns || 3; const dkPoison = Math.floor((pow.poisonDmg || 15) * (1 + (state.itemPoisonBoost || 0) / 100)); state.poisonDmg = dkPoison; if (state.dkAuraEnhanced) { state.mDef = Math.floor(state.mDef * 0.90); const tgtMob2 = state.monsters?.[state.targetIndex]; if (tgtMob2) tgtMob2.def = Math.floor(tgtMob2.def * 0.90); } desc += `🌑 Poison ${dkPoison}/tour${state.dkAuraEnhanced ? ' + DEF -10%' : ''} ! `; }
  if (skillId === "dk_3") { state.mDef = Math.floor(state.mDef * (1 - (pow.defReducePct || 45) / 100)); desc += `⚫ DEF -${pow.defReducePct || 45}% ! `; }
  if (skillId === "dk_4") { const sd = Math.floor(state.maxHp * (pow.selfDmgPct || 15) / 100); state.pHp -= sd; state.dkAtkMult = pow.atkMult || 3; state.dkAtkTurns = pow.turns || 2; if (state.dkPactRenewed && state.skillCooldowns?.['dk_4'] !== undefined) state.skillCooldowns['dk_4'] = Math.max(1, (state.skillCooldowns['dk_4'] || 4) - 2); desc += `🖤 Pacte ! ATK x${pow.atkMult || 3} (-${sd} HP)${state.dkPactRenewed ? ' [Renouvelé]' : ''} ! `; }
  if (skillId === "dk_5") { state.dkConvertPct = pow.convertPct || 65; state.dkConvertTurns = pow.turns || 3; desc += `🛡️ Armure Ténèbres ${pow.convertPct || 65}% ! `; }
  if (skillId === "dk_6") { const heal = Math.floor(pdmg * (1 + (state.itemHealPower || 0) / 100)); state.pHp = Math.min(state.pHp + heal, state.maxHp); state.immuneTurns = 1; desc += `🌀 Vortex +${heal} HP ! `; }
  if (skillId === "dk_7") { const heal = Math.floor(pdmg * (pow.lifestealPct || 25) / 100 * (1 + (state.itemHealPower || 0) / 100)); state.pHp = Math.min(state.pHp + heal, state.maxHp); desc += `🏇 Drain +${heal} HP ! `; }
  if (skillId === "dk_ult") desc += `☠️ LA FAUCHEUSE ! `;

  // ── NÉCROMANCIEN (nouveau système invocations) ────────────────────────────────
  if (skillId.startsWith("nec_") && Array.isArray(state.necUndeads)) {
    const MAX_UNDEAD = state.necMaxUndead || 3;
    const atk = state.baseAtk || 10;

    if (skillId === "nec_1") {
      if (state.necUndeads.length < MAX_UNDEAD) {
        const sMult = state.necEliteSummons ? 1.8 : 1;
        const sHp = state.necEliteSummons ? 100 : 50;
        state.necUndeads.push({ role: state.necSkeletonWarrior ? 'skeleton_warrior' : 'skeleton', atk: Math.floor(atk * (pow.atkPct || 0.20) * sMult), hp: sHp, maxHp: sHp, shieldReady: true, shieldCount: state.necSkeletonWarrior ? 2 : 1 });
        desc += `🦴 Squelette${state.necSkeletonWarrior ? ' Guerrier' : ''} invoqué ! (${state.necUndeads.length}/${MAX_UNDEAD}) `;
      } else desc += `🦴 Armée pleine (${MAX_UNDEAD}/${MAX_UNDEAD}) ! `;
    }
    if (skillId === "nec_dmg1") {
      const invocs = state.necUndeads.length;
      desc += invocs > 0 ? `🖤 Toucher Nécrotique — ${invocs} invocations → ${pdmg} dégâts ! ` : `🖤 Aucune invocation active ! `;
    }
    if (skillId === "nec_2") {
      if (state.necUndeads.length < MAX_UNDEAD) {
        const aMult = state.necEliteSummons ? 1.8 : 1; const aHp = state.necEliteSummons ? 70 : 35;
        const rFast = state.necArcherFast;
        state.necUndeads.push({ role: rFast ? 'dead_archer_fast' : 'dead_archer', atk: Math.floor(atk * (pow.atkPct || 0.25) * aMult), hp: rFast ? 1 : aHp, maxHp: rFast ? 1 : aHp, ignoreDefPct: 0.30, attackTwice: rFast });
        desc += `🏹 Archer${rFast ? ' Rapide' : ''} Mort invoqué ! (${state.necUndeads.length}/${MAX_UNDEAD}) `;
      } else desc += `🏹 Armée pleine ! `;
    }
    if (skillId === "nec_poison1") {
      // Miasme des Morts — invocations empoisonnent le mob chaque tour
      state.necMiasmeActive = true;
      state.necMiasmeDmg = (pow.dmgPerInvoc || 2) * state.necUndeads.length;
      desc += `☣️ Miasme des Morts — ${state.necMiasmeDmg} dmg/tour ! `;
    }
    if (skillId === "nec_3") {
      if (state.necUndeads.length < MAX_UNDEAD) {
        const kMult = state.necEliteSummons ? 1.8 : 1; const kHp = state.necEliteSummons ? 160 : 80;
        state.necUndeads.push({ role: 'black_knight', atk: Math.floor(atk * (pow.atkPct || 0.35) * kMult), hp: kHp, maxHp: kHp, absorbPct: 0.20 });
        desc += `⚫ Chevalier Noir invoqué ! (${state.necUndeads.length}/${MAX_UNDEAD}) `;
      } else desc += `⚫ Armée pleine ! `;
    }
    if (skillId === "nec_4") {
      const sacrificeCount = state.necUndeads.length;
      if (sacrificeCount > 0) {
        const aliveMobs = state.monsters?.filter(m => m.alive) || [];
        let totalAoe = 0;
        for (const u of state.necUndeads) {
          const aoeEach = Math.floor(u.atk * (pow.sacrificeMult || 1.5));
          totalAoe += aoeEach;
          for (const mob of aliveMobs) {
            mob.hp = Math.max(0, mob.hp - aoeEach);
            if (mob.hp <= 0 && mob.alive) {
              mob.alive = false;
              state.necDeathBonus = (state.necDeathBonus || 0) + 1;
            }
          }
        }
        state.necUndeads = [];
        state.necMiasmeActive = false;
        desc += `💉 Pacte de Sang — ${sacrificeCount} sacrifices → ${totalAoe} AoE ! `;
      } else desc += `💉 Aucune invocation à sacrifier ! `;
    }
    if (skillId === "nec_poison2") {
      // Corruption d'Âme — +20% dégâts reçus par le monstre pendant 4 tours
      const tgt = state.monsters?.[state.targetIndex];
      if (tgt) {
        tgt.cursed = true;
        tgt.curseTurns = pow.curseTurns || 4;
        tgt.curseDmgMult = pow.curseDmgMult || 1.20;
      }
      desc += `🌑 Corruption d'Âme — dégâts +20% (4 tours) ! `;
    }
    if (skillId === "nec_dmg2") {
      // Nova Funèbre — cible prise par pdmgEff, AoE sur autres cibles
      const souls = state.necDeathBonus || 0;
      if (souls > 0) {
        for (const [i, mob] of (state.monsters || []).entries()) {
          if (mob.alive && i !== state.targetIndex) mob.hp = Math.max(0, mob.hp - pdmg);
        }
        state.necDeathBonus = 0;
        desc += `💫 Nova Funèbre — ${souls} âmes → ${pdmg} AoE ! Compteur reset. `;
      } else desc += `💫 Nova Funèbre — aucune âme (Lien des Morts à 0) ! `;
    }
    if (skillId === "nec_5") {
      if (state.necUndeads.length < MAX_UNDEAD) {
        state.necUndeads.push({ role: 'minor_lich', atk: Math.floor(atk * (pow.atkPct || 0.30)), hp: 45, maxHp: 45, debuffPct: pow.debuffPct || 0.15 });
        desc += `💀 Liche Mineure invoquée ! (${state.necUndeads.length}/${MAX_UNDEAD}) `;
      } else desc += `💀 Armée pleine ! `;
    }
    if (skillId === "nec_6") {
      // Commandement : +30% ATK permanent pour toutes les invocations
      for (const u of state.necUndeads) u.atk = Math.floor(u.atk * (1 + (pow.atkBuffPct || 0.30)));
      desc += `⚔️ Commandement — Armée +${Math.round((pow.atkBuffPct || 0.30)*100)}% ATK ! `;
    }
    if (skillId === "nec_7") {
      if (state.necUndeads.length < MAX_UNDEAD) {
        const tgt = state.monsters?.[state.targetIndex];
        const mobAtk = tgt ? Math.floor((tgt.atk || 10) * (pow.mobAtkPct || 0.60)) : Math.floor(atk * 0.60);
        const mobHp  = tgt ? Math.floor((tgt.maxHp || 50) * (pow.mobHpPct || 0.60)) : 200;
        state.necUndeads.push({ role: 'lord_of_dead', atk: mobAtk, hp: mobHp, maxHp: mobHp });
        desc += `👑 Seigneur des Morts invoqué (ATK:${mobAtk} HP:${mobHp}) ! `;
      } else desc += `👑 Armée pleine ! `;
    }
    if (skillId === "nec_ult") {
      state.necUltUsed = true;
      const ultMult = pow.ultMult || 1.5;
      const summonTypes = ['skeleton', 'dead_archer', 'black_knight'];
      const existing = state.necUndeads.map(u => u.role);
      for (const type of summonTypes) {
        const idx = state.necUndeads.findIndex(u => u.role === type);
        if (idx >= 0) {
          // Déjà invoqué : version +50%
          state.necUndeads[idx].atk = Math.floor(state.necUndeads[idx].atk * ultMult);
          state.necUndeads[idx].hp = Math.floor(state.necUndeads[idx].maxHp * ultMult);
          state.necUndeads[idx].maxHp = state.necUndeads[idx].hp;
          if (type === 'skeleton') state.necUndeads[idx].shieldReady = true;
        } else if (state.necUndeads.length < MAX_UNDEAD) {
          const atkBase = Math.floor(atk * (type === 'skeleton' ? 0.30 : type === 'dead_archer' ? 0.375 : 0.525));
          state.necUndeads.push({
            role: type, atk: atkBase, hp: type === 'black_knight' ? 120 : 75, maxHp: type === 'black_knight' ? 120 : 75,
            ...(type === 'skeleton' ? { shieldReady: true } : {}),
            ...(type === 'dead_archer' ? { ignoreDefPct: 0.30 } : {}),
            ...(type === 'black_knight' ? { absorbPct: 0.20 } : {}),
          });
        }
      }
      desc += `☠️ ROI DES MORTS ! Armée au maximum ! `;
    }
    // ── Sorts de remplacement nécromancien (doivent être dans ce bloc nec_) ──────
    if (skillId === 'nec_rep1') {
      if (state.necUndeads.length < 5) {
        const skelHp = Math.floor((state.maxHp || 100) * 0.20);
        const sMult = state.necEliteSummons ? 1.8 : 1;
        state.necUndeads.push({ role: 'perm_skeleton', atk: Math.floor(atk * 0.20 * sMult), hp: skelHp, maxHp: skelHp, shieldChance: 0.30, shieldReady: false });
        desc += `🦴 Squelette Permanent invoqué ! (${state.necUndeads.length}/5) `;
      } else desc += `🦴 Maximum d'invocations atteint ! `;
    }
    if (skillId === 'nec_rep2') {
      // Dégâts (20% HP courant) appliqués via pdmgEff — on soigne juste le joueur
      state.pHp = Math.min(state.pHp + pdmg, state.maxHp);
      desc += `💜 Drain Vital — ${pdmg} HP drainés ! Vous récupérez ${pdmg} HP ! `;
    }
    if (skillId === 'nec_rep3') {
      const base15 = Math.floor(15 * (1 + (state.itemPoisonBoost || 0) / 100));
      const tgtNec3 = state.monsters?.[state.targetIndex];
      const missingHpBonus = tgtNec3 ? Math.floor((tgtNec3.maxHp - tgtNec3.hp) * 0.02) : 0;
      const miasmeBonus = state.necMiasmeActive ? Math.floor(state.necMiasmeDmg * 0.5) : 0;
      state.poisonDmg = (state.poisonTurns > 0 ? state.poisonDmg : 0) + base15 + missingHpBonus + miasmeBonus;
      state.poisonTurns = 3;
      desc += `☣️ Venin des Morts — Poison ${state.poisonDmg}/tour (3 tours) ! `;
    }
    if (skillId === 'nec_rep4') {
      // Dégâts (HP manquants × 0.3) appliqués via pdmgEff
      desc += `💀 Explosion Nécrotique — ${pdmg} dmg (HP manquants × 0.3) ! `;
    }
    return desc;
  }

  // ── ÉLÉMENTALISTE ─────────────────────────────────────────────────────────────
  if (skillId === "ele_1") { state.monsterSkipTurns = 1 + (state.eleFrostExtend ? 1 : 0); desc += `❄️ Gel ${state.monsterSkipTurns} tour(s) ! `; }
  if (skillId === "ele_2") desc += `⚡ Foudre en chaîne ! `;
  if (skillId === "ele_3") { state.eleBurnTurns = pow.burnTurns || 4; const burnDmgVal = Math.floor((pow.burnDmg || 20) * (state.eleOverheat ? 1.25 : 1)); state.eleBurnDmg = burnDmgVal; desc += `🔥 Brûlure ${burnDmgVal}/tour${state.eleOverheat ? ' [Surchauffe]' : ''} ! `; }
  if (skillId === "ele_4") { const freezeTurns = (pow.stunTurns || 2) + (state.eleFrostExtend ? 1 : 0); state.eleFreeze = freezeTurns; state.monsterSkipTurns = freezeTurns; if (state.eleCatalyst) { state.eleFreeze = 0; state.monsterSkipTurns = 0; state.pendingBonusDmg = (state.pendingBonusDmg||0) + Math.floor(pdmg * 0.50); } desc += `🌨️ Gelé ${state.eleCatalyst ? 0 : freezeTurns} tours${state.eleCatalyst ? ' [Catalyseur: +50% dmg]' : ''} ! `; }
  if (skillId === "ele_5") desc += `⚡ Surcharge x3 ! `;
  if (skillId === "ele_6") { desc += `🌪️ Fusion Élémentaire ! `; state.eleBurnTurns = 0; state.eleFreeze = 0; }
  if (skillId === "ele_7") desc += `🌌 Rift x5 éléments ! `;
  if (skillId === "ele_ult") desc += `💥 SINGULARITÉ TOTALE ! `;

  // ── BARDE ─────────────────────────────────────────────────────────────────────
  if (skillId === "brd_1") { state.brdAtkBuff = pow.atkBuff || 30; state.brdAtkBuffTurns = pow.turns || 3; state.brdAtkBuffMaxTurns = state.brdAtkBuffTurns; state.brdHarmonyUsed = false; desc += `🎵 ATK +${pow.atkBuff || 30}% ! `; }
  if (skillId === "brd_2") { state.brdMissTurns = pow.turns || 2; desc += `🎶 Monstre rate 50% ! `; }
  if (skillId === "brd_3") { const h = Math.floor(state.maxHp * (pow.healPct || 25) / 100 * (1 + (state.itemHealPower || 0) / 100)); state.pHp = Math.min(state.pHp + h, state.maxHp); desc += `💚 +${h} HP ! `; }
  if (skillId === "brd_4") { state.brdAtkBuff = (state.brdAtkBuff || 0) + (pow.atkBuff || 50); state.brdAtkBuffTurns = pow.turns || 2; state.brdAtkBuffMaxTurns = state.brdAtkBuffTurns; state.brdHarmonyUsed = false; desc += `🎺 ATK +${pow.atkBuff || 50}% ! `; }
  if (skillId === "brd_5") { state.brdSelfDmgTurns = 2; desc += `😵 Discorde — monstre se blesse ! `; }
  if (skillId === "brd_6") { state.monsterSkipTurns = pow.stunTurns || 2; const atkReducePct = (pow.atkReduce || 40) + (state.brdDissonanceBoost ? 10 : 0); state.mAtk = Math.floor(state.mAtk * (1 - atkReducePct / 100)); const tgtMobBrd6 = state.monsters?.[state.targetIndex]; if (tgtMobBrd6) tgtMobBrd6.atk = state.mAtk; desc += `🧜 Chant des Sirènes ! ATK -${atkReducePct}% ! `; }
  if (skillId === "brd_7") desc += `🎻 Requiem ! `;
  if (skillId === "brd_ult") { const h = Math.floor(state.maxHp * 0.4 * (1 + (state.itemHealPower || 0) / 100)); state.pHp = Math.min(state.pHp + h, state.maxHp); state.immuneTurns = 2; state.brdAtkBuff = (state.brdAtkBuff || 0) * 3; desc += `🎼 SYMPHONIE FINALE ! +${h} HP ! `; }

  // ── ASSASSIN ──────────────────────────────────────────────────────────────────
  if (skillId === "ass_1") desc += `🗡️ Lame de l'Ombre ! `;
  if (skillId === "ass_2") { state.assEvadePending = true; state.assEvadeCharges = state.assLingeringShadow ? 2 : 1; desc += `👤 Disparition — ${state.assLingeringShadow ? '2 esquives' : 'prochaine esquive'} ! `; }
  if (skillId === "ass_3") { state.poisonTurns = pow.turns || 4; state.poisonDmg = Math.floor((pow.poisonDmg || 30) * (1 + (state.itemPoisonBoost || 0) / 100)); desc += `☠️ Poison mortel ! `; }
  if (skillId === "ass_4") { if (pdmg >= state.mHp) desc += `💀 INSTAKILL ! `; else desc += `💀 Frappe Fatale x3 ! `; }
  if (skillId === "ass_5") desc += `⚔️ Danse x4 crits ! `;
  if (skillId === "ass_6") desc += `🌑 Exécution Silencieuse ! `;
  if (skillId === "ass_7") { state.assDoubleTurns = pow.turns || 3; desc += `👥 Ombre Jumelle x2 dégâts ! `; }
  if (skillId === "ass_ult") { if (pdmg >= state.mHp) desc += `💥 MORT SUBITE INSTAKILL ! `; else desc += `💥 MORT SUBITE x6 ! `; state.assEvadePending = false; }

  // ── RÔDEUR ────────────────────────────────────────────────────────────────────
  if (skillId === "rng_1") {
    state.wolfActive = true;
    state.wolfAtk = (pow.wolfAtk || 0.25) * (state.rngWolfBond ? 1.30 : 1);
    // HP du loup — requis pour qu'il absorbe des dégâts (voir applyInvocationDamageShare).
    state.wolfHp = Math.floor((state.maxHp || 100) * 0.30);
    state.wolfMaxHp = state.wolfHp;
    desc += `🐺 Loup invoqué${state.rngWolfBond ? ' [Lien +30%]' : ''} ! `;
  }
  if (skillId === "rng_2") { state.monsterSkipTurns = 1; desc += `🪤 Piège ! Monstre skip + ATK +30% ! `; }
  if (skillId === "rng_3") { const h = Math.floor(state.maxHp * 0.1 * (1 + (state.itemHealPower || 0) / 100)); state.pHp = Math.min(state.pHp + h, state.maxHp); desc += `🤝 Lien Sauvage ! +${h} HP ! `; }
  if (skillId === "rng_4") { state.wolfExtraTurns = pow.turns || 3; state.wolfExtraCount = (pow.extraWolves || 2) + (state.rngLargerPack ? 1 : 0); desc += `🐾 Meute ! +${state.wolfExtraCount} loups ! `; }
  if (skillId === "rng_5") { state.wolfCritThisTurn = true; desc += `🎯 Instinct — loup x2 dégâts ce tour ! `; }
  if (skillId === "rng_6") { state.mDef = Math.floor(state.mDef * 0.5); state.wolfTripleThisTurn = true; desc += `🔍 Traque ! DEF -50% + Loup x3 ! `; }
  if (skillId === "rng_7") { state.wolfFuryTurns = pow.turns || 2; state.wolfFuryMult = 3; desc += `🦁 Fureur Animale x3 (${pow.turns || 2} tours) ! `; }
  if (skillId === "rng_ult") { state.wolfAtk = (pow.wolfAtk || 0.25) * 5 * (state.rngWolfBond ? 1.30 : 1); desc += `👑 ALPHA ! Loup x5${state.rngWolfBond ? ' [Lien]' : ''} ! `; }

  // ── CHASSEUR DE PRIMES ────────────────────────────────────────────────────────
  if (skillId === "bnt_1") { state.bntGoldBonus = pow.goldBonus || 1.5; state.bntXpBonus = pow.xpBonus || 1.5; desc += `🎯 Cible marquée ! Gold/XP x${pow.goldBonus || 1.5} ! `; }
  if (skillId === "bnt_2") { state.mDef = Math.floor(state.mDef * (1 - (pow.defReduce || 25) / 100)); desc += `🕸️ Filet ! DEF -${pow.defReduce || 25}% ! `; }
  if (skillId === "bnt_3") { state.bntExtraLoot = (state.bntExtraLoot || 0) + 1; desc += `📜 Contrat Élite ! `; }
  if (skillId === "bnt_4") desc += `🏹 Tir de Précision ! `;
  if (skillId === "bnt_5") { state.bntExtraLoot = (state.bntExtraLoot || 0) + 1; desc += `🎖️ +1 loot ! `; }
  if (skillId === "bnt_6") desc += `💎 Traque de Prime ! x3 gold si < 5 tours ! `;
  if (skillId === "bnt_7") desc += `📈 Expertise ! `;
  if (skillId === "bnt_ult") { if (pdmg >= state.mHp) desc += `🌟 LÉGENDE VIVANTE INSTAKILL ! `; else desc += `🌟 LÉGENDE VIVANTE x5 ! `; }

  // ── FORGEUR DE COMBAT ─────────────────────────────────────────────────────────
  if (skillId === "for_1") {
    if (state.forTurrets.length < (state.forMaxTurrets || 5)) {
      const turretAtk = Math.floor((state.baseAtk || 10) * (pow.turretAtkPct || 0.25) * (1 + (state.itemTurretPower || 0) / 100));
      // HP fixe (60) — requis pour participer au partage de dégâts (voir
      // applyInvocationDamageShare). Absente jusqu'ici, les tourelles de base
      // ne pouvaient pas être ciblées par les dégâts ni mourir.
      state.forTurrets.push({ atk: turretAtk, atkMult: 1, hp: 60, maxHp: 60 });
      desc += `🔧 Tourelle déployée ! (${state.forTurrets.length}/${state.forMaxTurrets || 5}) ATK:${turretAtk} `;
    } else desc += `🔧 Max tourelles atteint ! `;
  }
  if (skillId === "for_2") {
    state.forArmorActive = true;
    state.forArmorAbsorbPct = pow.absorbPct || 40;
    desc += `🛡️ Bouclier Mécanique — prochain coup absorbé à ${pow.absorbPct || 40}% ! `;
  }
  if (skillId === "for_3") {
    state.forBombTicks.push({ turns: pow.turnsToExplode || 2, dmg: Math.floor((state.baseAtk || 10) * (pow.dmgMult || 2.0)) });
    desc += `💣 Bombe posée — explose dans ${pow.turnsToExplode || 2} tours ! `;
  }
  if (skillId === "for_4") {
    const h = Math.floor(state.maxHp * (pow.healPct || 0.20));
    state.pHp = Math.min(state.pHp + h, state.maxHp);
    desc += `🔩 Réparation +${h} HP ! `;
  }
  if (skillId === "for_5") {
    // Surcharge — toutes les tourelles attaquent 2× ce tour (via flag)
    state.forSalveThisTurn = true;
    desc += `⚡ Surcharge — tourelles attaquent 2× ce tour ! `;
  }
  if (skillId === "for_ult") {
    const count = state.forTurrets.length;
    if (count > 0) {
      // Cible principale prise par pdmgEff, AoE sur toutes les autres cibles
      for (const [i, mob] of (state.monsters || []).entries()) {
        if (mob.alive && i !== state.targetIndex) mob.hp = Math.max(0, mob.hp - pdmg);
      }
      state.forTurrets = [];
      desc += `💥 PROTOCOLE ULTIME — ${count} tourelles explosent → ${pdmg} AoE ! `;
    } else desc += `💥 Aucune tourelle active ! `;
  }

  // ── CHOIX ACTIFS NÉCROMANCIEN ──────────────────────────────────────────────
  if (skillId === "nec_choice_18a" && Array.isArray(state.necUndeads)) {
    const cost = Math.floor((state.maxHp || 100) * 0.15);
    state.pHp = Math.max(1, (state.pHp || 0) - cost);
    const MAX_UNDEAD = state.necMaxUndead || 3;
    const atk = state.baseAtk || 10;
    let summoned = 0;
    for (let i = 0; i < 2; i++) {
      if (state.necUndeads.length < MAX_UNDEAD) {
        const sMult = state.necEliteSummons ? 1.8 : 1;
        state.necUndeads.push({ role: 'skeleton', atk: Math.floor(atk * 0.20 * sMult), hp: 50, maxHp: 50 });
        summoned++;
      }
    }
    desc += `😈 Pacte Démoniaque — -${cost} HP → ${summoned} squelette(s) invoqué(s) ! `;
  }
  if (skillId === "nec_choice_21a" && Array.isArray(state.necUndeads)) {
    const tgt = state.monsters?.[state.targetIndex];
    let totalDmg = 0;
    for (const u of state.necUndeads) totalDmg += u.atk || 0;
    if (tgt && tgt.alive && totalDmg > 0) {
      tgt.hp = Math.max(0, tgt.hp - totalDmg);
      if (tgt.hp <= 0) tgt.alive = false;
      state.mHp = tgt.hp;
    }
    desc += `🎯 Commandement Brutal — armée concentrée : ${totalDmg} dmg ! `;
  }

  // ── CHOIX ACTIFS FORGEUR ───────────────────────────────────────────────────
  if (skillId === "for_choice_21a" && Array.isArray(state.forTurrets)) {
    const tgt = state.monsters?.[state.targetIndex];
    let totalTurretDmg = 0;
    for (const t of state.forTurrets) totalTurretDmg += t.atk || 0;
    if (tgt && tgt.alive && totalTurretDmg > 0) {
      tgt.hp = Math.max(0, tgt.hp - totalTurretDmg);
      if (tgt.hp <= 0) tgt.alive = false;
      state.mHp = tgt.hp;
    }
    desc += `🎯 Salve Coordonnée — ${state.forTurrets.length} tourelles → ${totalTurretDmg} dmg ! `;
  }
  if (skillId === "for_choice_24a" && Array.isArray(state.forTurrets)) {
    const MAX_TURRETS = state.forMaxTurrets || 5;
    if (state.forTurrets.length < MAX_TURRETS) {
      const tgt = state.monsters?.[state.targetIndex];
      const golemAtk = Math.floor((tgt ? Math.floor(tgt.atk * 0.50) : Math.floor((state.baseAtk || 10) * 1.5)) * (1 + (state.itemTurretPower || 0) / 100));
      const golemHp  = tgt ? Math.floor((tgt.maxHp || 100) * 0.50) : 300;
      state.forTurrets.push({ role: 'colossus', atk: golemAtk, hp: golemHp, maxHp: golemHp });
      desc += `🏰 Golem Colossal déployé (ATK:${golemAtk} HP:${golemHp}) ! `;
    } else desc += `🏰 Emplacements pleins — Golem Colossal annulé ! `;
  }

  // ── SORTS DE REMPLACEMENT ────────────────────────────────────────────────────
  // PALADIN
  if (skillId === 'pal_r1') { const h = Math.floor(pdmg * 0.15 * (1 + (state.itemHealPower || 0) / 100)); state.pHp = Math.min(state.pHp + h, state.maxHp); desc += `✨ ×2 + Soin +${h} HP ! `; }
  if (skillId === 'pal_r2') { state.mAtk = Math.floor(state.mAtk * 0.60); const tm = state.monsters?.[state.targetIndex]; if (tm) tm.atk = state.mAtk; state.immuneTurns = 1; desc += `📯 ATK monstre -40% + Immunité 1 tour ! `; }
  if (skillId === 'pal_r3') {
    // Condamnation : DEF -15% + crits stunnent (3 fois)
    if (!state.mDefPreDebuff) state.mDefPreDebuff = state.mDef;
    state.mDef = Math.floor(state.mDef * 0.85);
    const tmPalR3 = state.monsters?.[state.targetIndex]; if (tmPalR3) tmPalR3.def = state.mDef;
    state.mDefDebuffPct = 15; state.mDefDebuffTurns = 999; // permanent jusqu'à fin combat
    state.condemned = true; state.condemnedTurns = 3;
    desc += `⚖️ Condamnation — DEF -15% + Crits stunnent (3×) ! `;
  }
  // BERSERKER
  if (skillId === 'brs_r1') { const sd = Math.floor(state.maxHp * 0.08); state.pHp = Math.max(1, state.pHp - sd); desc += `💢 ×3 dégâts (-${sd} HP) ! `; }
  if (skillId === 'brs_r2') { state.mAtk = Math.floor(state.mAtk * 0.50); const tm = state.monsters?.[state.targetIndex]; if (tm) tm.atk = state.mAtk; state.brsRageAtkBonus = 50; state.brsRageTurns = 3; desc += `😤 ATK monstre -50% + ATK +50% (3 tours) ! `; }
  if (skillId === 'brs_r3') { state.dmgReducePct = 70; state.dmgReduceTurns = 2; desc += `🪨 Peau de Roc — dégâts -70% (2 tours) ! `; }
  // CHEVALIER DE LA MORT
  if (skillId === 'dk_r1') { state.poisonTurns = 3; state.poisonDmg = Math.floor(15 * (1 + (state.itemPoisonBoost || 0) / 100)); desc += `💀 ×2.5 + Poison ${state.poisonDmg}/tour (3 tours) ! `; }
  if (skillId === 'dk_r2') { state.mAtk = Math.floor(state.mAtk * 0.65); const tm2 = state.monsters?.[state.targetIndex]; if (tm2) { tm2.atk = state.mAtk; tm2.def = Math.floor(tm2.def * 0.80); } state.mDef = Math.floor(state.mDef * 0.80); desc += `🌑 ATK monstre -35% + DEF -20% ! `; }
  if (skillId === 'dk_r3') { state.dkConvertPct = 50; state.dkConvertTurns = 3; desc += `🩸 Armure de Sang — 50% dégâts → soin (3 tours) ! `; }
  // ÉLÉMENTALISTE
  if (skillId === 'ele_rep1') {
    state.eleFireActive = true; state.eleFireTurns = 3;
    state.eleBurnTurns = 3; state.eleBurnDmg = Math.floor(8 * (1 + (state.itemElementalAmp || 0) / 100));
    desc += `🔥 Étincelle — Brûlure ${state.eleBurnDmg}/tour (3 tours) + Feu actif ! `;
  }
  if (skillId === 'ele_rep2') {
    state.eleIceActive = true; state.eleIceTurns = 3;
    state.monsterSkipTurns = (state.monsterSkipTurns || 0) + 1;
    if (!state.mDefPreDebuff) state.mDefPreDebuff = state.mDef;
    state.mDef = Math.floor(state.mDef * 0.80);
    const tmEleRep2 = state.monsters?.[state.targetIndex]; if (tmEleRep2) tmEleRep2.def = state.mDef;
    state.mDefDebuffTurns = 3; state.mDefDebuffPct = 20;
    desc += `❄️ Souffle Glacial — Skip tour + DEF -20% + Glace active ! `;
  }
  if (skillId === 'ele_rep3') {
    state.eleLightningActive = true; state.eleLightningTurns = 3;
    const eleRep3Stun = Math.random() < 0.25;
    if (eleRep3Stun) state.monsterSkipTurns = (state.monsterSkipTurns || 0) + 1;
    desc += `⚡ Éclair — 140% ATK + Foudre active${eleRep3Stun ? ' + STUN !' : ' !'} `;
  }
  if (skillId === 'ele_rep4') {
    if (state.eleFireActive && state.eleIceActive) {
      // Cible principale prise par pdmgEff, AoE sur les autres
      for (const [i, mob] of (state.monsters || []).entries()) {
        if (mob.alive && i !== state.targetIndex) { mob.hp = Math.max(0, mob.hp - pdmg); if (mob.hp <= 0) mob.alive = false; }
      }
      desc += `💥 Combo Élémentaire — Feu+Glace → Explosion AoE ${pdmg} ! `;
    } else desc += `💥 Combo Élémentaire — 120% ATK ! `;
  }
  if (skillId === 'ele_rep5') {
    if (state.eleIceActive && state.eleLightningActive) {
      state.monsterSkipTurns = (state.monsterSkipTurns || 0) + 2;
      if (!state.mDefPreDebuff) state.mDefPreDebuff = state.mDef;
      state.mDef = Math.floor(state.mDef * 0.70);
      const tmEleRep5 = state.monsters?.[state.targetIndex]; if (tmEleRep5) tmEleRep5.def = state.mDef;
      state.mDefDebuffTurns = 4; state.mDefDebuffPct = 30;
      desc += `🌨️ Tempête de Grêle — Glace+Foudre → Stun 2 tours + DEF -30% ! `;
    } else {
      if (!state.mDefPreDebuff) state.mDefPreDebuff = state.mDef;
      state.mDef = Math.floor(state.mDef * 0.85);
      const tmEleRep5b = state.monsters?.[state.targetIndex]; if (tmEleRep5b) tmEleRep5b.def = state.mDef;
      state.mDefDebuffTurns = 3; state.mDefDebuffPct = 15;
      desc += `🌨️ Tempête de Grêle — 100% ATK + DEF -15% ! `;
    }
  }
  // BARDE
  if (skillId === 'bar_rep1') {
    state.mAtk = Math.floor(state.mAtk * 0.70);
    const tmBar1 = state.monsters?.[state.targetIndex]; if (tmBar1) tmBar1.atk = state.mAtk;
    if (Math.random() < 0.40) state.monsterSkipTurns = (state.monsterSkipTurns || 0) + 1;
    desc += `🎵 Note Discordante — ATK -30%${state.monsterSkipTurns > 0 ? ' + Rate ce tour' : ''} ! `;
  }
  if (skillId === 'bar_rep2') {
    if (!state.mDefPreDebuff) state.mDefPreDebuff = state.mDef;
    state.mDef = Math.floor(state.mDef * 0.80);
    const tmBar2 = state.monsters?.[state.targetIndex]; if (tmBar2) tmBar2.def = state.mDef;
    state.mDefDebuffTurns = 2; state.mDefDebuffPct = 20;
    desc += `🎶 Accord Brisé — 150% ATK + DEF -20% (2 tours) ! `;
  }
  if (skillId === 'bar_rep3') {
    state.brdAtkBuff = (state.brdAtkBuff || 0) + 35; state.brdAtkBuffTurns = 3; state.brdAtkBuffMaxTurns = 3;
    state.barRegenTurns = 3;
    desc += `🎻 Mélodie Guerrière — ATK +35% (3 tours) + Regen 5% HP/tour ! `;
  }
  if (skillId === 'bar_rep4') {
    // Frappe de base (50% ATK) appliquée via pdmgEff + effet chaos aléatoire
    const roll = Math.random();
    if (roll < 0.333) {
      state.monsterSkipTurns = (state.monsterSkipTurns || 0) + 1;
      desc += `😵 Chant du Chaos — Frappe + Stun 1 tour ! `;
    } else if (roll < 0.667) {
      const drain = Math.floor((state.mHp || 0) * 0.20);
      state.pHp = Math.min(state.pHp + drain, state.maxHp);
      desc += `😵 Chant du Chaos — Frappe + Vol de vie +${drain} HP ! `;
    } else {
      state.brdAtkBuff = (state.brdAtkBuff || 0) + 50; state.brdAtkBuffTurns = 2; state.brdAtkBuffMaxTurns = 2;
      desc += `😵 Chant du Chaos — Frappe + ATK +50% (2 tours) ! `;
    }
  }
  if (skillId === 'bar_rep5') {
    state.poisonTurns = 3; state.poisonDmg = Math.floor(15 * (1 + (state.itemPoisonBoost || 0) / 100));
    desc += `🎺 Ballade de Mort — 120% ATK + Poison ${state.poisonDmg}/tour (3 tours) ! `;
  }
  // ASSASSIN
  if (skillId === 'ass_r1') desc += `🗡️ Lame Rapide — Crit ×2.5 ignore 40% DEF ! `;
  if (skillId === 'ass_r2') { state.poisonTurns = 3; state.poisonDmg = Math.floor(25 * (1 + (state.itemPoisonBoost || 0) / 100)); desc += `☠️ Poison ${state.poisonDmg}/tour (3 tours) ! `; }
  if (skillId === 'ass_r3') desc += `⚔️ Barrage ×3 crits 80% ATK ! `;
  // RÔDEUR
  if (skillId === 'rod_rep1') {
    if (!state.wolfActive) {
      state.wolfActive = true;
      state.wolfAtk = 0.25;
      state.wolfHp = Math.floor((state.maxHp || 100) * 0.30);
      state.wolfMaxHp = state.wolfHp;
      desc += `🐺 Loup invoqué (25% ATK/tour permanent) ! `;
    }
    else desc += `🐺 Le loup est déjà avec toi ! `;
  }
  if (skillId === 'rod_rep2') {
    // Dégâts (×2 ATK loup) appliqués via pdmgEff
    if (state.wolfActive) desc += `🦷 Morsure du Loup — ${pdmg} dmg (×2 ATK loup) ! `;
    else desc += `🦷 Morsure du Loup — Pas de loup actif ! `;
  }
  if (skillId === 'rod_rep3') {
    state.monsterSkipTurns = (state.monsterSkipTurns || 0) + 1;
    state.poisonTurns = 3; state.poisonDmg = Math.floor(10 * (1 + (state.itemPoisonBoost || 0) / 100));
    desc += `🪤 Piège Venimeux — Skip 1 tour + Poison ${state.poisonDmg}/tour (3 tours) ! `;
  }
  if (skillId === 'rod_rep4') {
    if (state.wolfActive) {
      const wolfComboDmg = Math.floor((state.baseAtk || 10) * (state.wolfAtk || 0.25));
      const tgtWolf4 = state.monsters?.[state.targetIndex];
      if (tgtWolf4 && tgtWolf4.alive) { tgtWolf4.hp = Math.max(0, tgtWolf4.hp - wolfComboDmg); state.mHp = tgtWolf4.hp; }
      desc += `🐾 Instinct de Meute — Attaque combinée +${wolfComboDmg} ! `;
    } else desc += `🐾 Instinct de Meute — Pas de loup actif ! `;
  }
  if (skillId === 'rod_rep5') {
    state.wolfExtraTurns = 2; state.wolfExtraCount = 2;
    desc += `👑 Meute — 2 loups temporaires (2 tours) ! `;
  }
  // CHASSEUR DE PRIMES
  if (skillId === 'cha_rep1') {
    state.markedTarget = true; state.markedBonus = 0.15;
    desc += `🎯 Tir Ciblé — 160% ATK + Cible marquée (+15% dégâts permanent) ! `;
    desc += spawnMidasBonusMob(state);
  }
  if (skillId === 'cha_rep2') {
    if (!state.mDefPreDebuff) state.mDefPreDebuff = state.mDef;
    state.mDef = Math.floor(state.mDef * 0.65);
    const tmCha2 = state.monsters?.[state.targetIndex]; if (tmCha2) tmCha2.def = state.mDef;
    state.mDefDebuffTurns = 2; state.mDefDebuffPct = 35;
    state.monsterCannotDodge = 2;
    desc += `🕸️ Filet de Capture — DEF -35% + Pas d'esquive (2 tours) ! `;
  }
  if (skillId === 'cha_rep3') {
    state.bntGoldBonus = Math.max(state.bntGoldBonus || 1, 1.50);
    state.bntXpBonus = Math.max(state.bntXpBonus || 1, 1.50);
    state.bntExtraLoot = Math.max(state.bntExtraLoot || 0, 0.30);
    desc += `📜 Contrat de Sang — Gold/XP +50% + 30% loot garanti ! `;
    desc += spawnMidasBonusMob(state);
  }
  if (skillId === 'cha_rep4') {
    const isNamedBoss = state.isNamedMonster;
    if (isNamedBoss) desc += `💀 Tir Mortel — 200% ATK ×1.5 boss nommé, ignore 50% DEF ! `;
    else desc += `💀 Tir Mortel — 200% ATK, ignore 50% DEF ! `;
  }
  if (skillId === 'cha_rep5') {
    const isNamedBoss5 = state.isNamedMonster;
    if (isNamedBoss5) desc += `🏹 Tir de Précision — Ignore DEF + ×2 boss nommé ! `;
    else desc += `🏹 Tir de Précision — Ignore DEF totale ! `;
  }
  // FORGEUR
  if (skillId === 'for_rep1') {
    if (Array.isArray(state.forTurrets) && state.forTurrets.length < (state.forMaxTurrets || 5)) {
      const tAtk = Math.floor((state.baseAtk || 10) * 0.25 * (1 + (state.itemTurretPower || 0) / 100));
      state.forTurrets.push({ atk: tAtk, atkMult: 1, hp: 60, maxHp: 60 });
      desc += `🔧 Tourelle déployée (ATK:${tAtk}) — ${state.forTurrets.length}/5 actives ! `;
    } else desc += `🔧 Maximum de tourelles atteint ! `;
  }
  if (skillId === 'for_rep2') {
    state.absorbTurns = 1; state.absorbPct = 40;
    desc += `🛡️ Blindage d'Urgence — Absorbe 40% des dégâts ce tour ! `;
  }
  if (skillId === 'for_rep3') {
    // Dégâts salve (somme ATK tourelles - DEF) appliqués via pdmgEff
    const tCount = state.forTurrets?.length || 0;
    if (tCount > 0) desc += `🎯 Tir de Tourelle — ${tCount} tourelles tirent simultanément (${pdmg} dmg) ! `;
    else desc += `🎯 Tir de Tourelle — Aucune tourelle active ! `;
  }
  if (skillId === 'for_rep4') {
    for (const t of (state.forTurrets || [])) t.atkMult = (t.atkMult || 1) * 1.50;
    state.forSuraTurns = 2;
    desc += `⚡ Suralimentation — ATK tourelles +50% (2 tours) ! `;
  }
  if (skillId === 'for_rep5') {
    const repH = Math.floor(state.maxHp * 0.20 * (1 + (state.itemHealPower || 0) / 100));
    state.pHp = Math.min(state.pHp + repH, state.maxHp);
    desc += `🔩 Réparation d'Urgence — +${repH} HP ! `;
  }
  // BERSERKER FRÉNÉSIE — dégâts totaux calculés dans computeSkillDamage (3 × 80% ATK)
  if (skillId === 'brs_3') {
    desc += `🔥 Frénésie x3 — ${pdmg} dmg total ! `;
  }

  // ── CHOIX ACTIFS BARDE ─────────────────────────────────────────────────────
  if (skillId === 'brd_choice_24b') {
    state.monsterSkipTurns = Math.max(state.monsterSkipTurns, 1) + 1;
    desc += `🌌 Voix du Destin — monstre forcé à passer ${state.monsterSkipTurns} tour(s) ! `;
  }

  // ── CHOIX ACTIFS RÔDEUR ────────────────────────────────────────────────────
  if (skillId === 'rng_choice_21a') {
    state.wolfAtk = (state.wolfAtk || 0.25) * 5;
    desc += `👑 Alpha Précoce ! Loup ATK ×5 ! `;
  }

  // ── INVOCATEUR ─────────────────────────────────────────────────────────────
  if (skillId === 'inv_rep1') {
    const activeCount = state.invActiveCreatures?.length || 0;
    const bonusPct = activeCount * 15;
    desc += `🤝 Frappe du Pacte — 120%${bonusPct ? ` +${bonusPct}%` : ''} ATK${activeCount ? ` (${activeCount} créature(s) active(s))` : ''} ! `;
  }
  if (skillId === 'inv_rep2') {
    const r = summonCreatureFromCache(state, 'Loup des Ombres', 'double_attack', { doubleAttack: true });
    if (r.ok) desc += `🐺 **Loup des Ombres** invoqué ! ATK: ${r.creature.atk} × 2/tour ! `;
    else if (r.reason === 'max') desc += `❌ Maximum de créatures actives atteint ! `;
    else if (r.reason === 'already_active') desc += `❌ Le Loup des Ombres est déjà invoqué ! `;
    else if (r.reason === 'dead') desc += `❌ Le Loup des Ombres est mort ce combat ! `;
    else desc += `❌ Loup des Ombres introuvable dans ta collection ! Utilise /collection pour vérifier tes créatures. `;
  }
  if (skillId === 'inv_rep3') {
    const r = summonCreatureFromCache(state, 'Golem de Pierre', 'tank');
    if (r.ok) desc += `🪨 **Golem de Pierre** invoqué ! Il absorbera TOUS les coups à ta place ! `;
    else if (r.reason === 'max') desc += `❌ Maximum de créatures actives atteint ! `;
    else if (r.reason === 'already_active') desc += `❌ Le Golem de Pierre est déjà invoqué ! `;
    else if (r.reason === 'dead') desc += `❌ Le Golem de Pierre est mort ce combat ! `;
    else desc += `❌ Golem introuvable dans ta collection ! Utilise /collection pour vérifier tes créatures. `;
  }
  if (skillId === 'inv_rep4') {
    const r = summonCreatureFromCache(state, 'Totem de Soin', 'heal_totem');
    if (r.ok) desc += `💚 **Totem de Soin** invoqué ! Il te soignera de 8% HP max chaque tour ! `;
    else if (r.reason === 'max') desc += `❌ Maximum de créatures actives atteint ! `;
    else if (r.reason === 'already_active') desc += `❌ Le Totem de Soin est déjà invoqué ! `;
    else if (r.reason === 'dead') desc += `❌ Le Totem de Soin est mort ce combat ! `;
    else desc += `❌ Totem introuvable dans ta collection ! Utilise /collection pour vérifier tes créatures. `;
  }
  if (skillId === 'inv_1') {
    // state.invPendingChoice est posé par resolveInvocateurSelection() dans
    // handleCombatTurn (StringSelectMenu) avant l'appel à applySkillSideEffects.
    // Fallback sur la première créature disponible si absent (ex: 1 seul choix).
    const activeNames = new Set(state.invActiveCreatures.map(c => c.name));
    const chosenName = state.invPendingChoice || (state.invCollectionCache || []).find(
      c => c.creature_source !== 'starter' && !activeNames.has(c.creature_name) && !state.invDeadThisCombat?.has(c.creature_name)
    )?.creature_name;
    state.invPendingChoice = null;
    if (!chosenName) {
      desc += `❌ Aucune créature capturée disponible ! Utilise Capture d'Âme pour en capturer. `;
    } else {
      const r = summonCreatureFromCache(state, chosenName);
      if (r.ok) desc += `🔮 **${chosenName}** invoqué ! `;
      else if (r.reason === 'max') desc += `❌ Maximum de créatures actives atteint ! `;
      else desc += `❌ Impossible d'invoquer ${chosenName} ! `;
    }
  }
  if (skillId === 'inv_2') {
    state.invCaptureMode = true;
    desc += `🔮 Mode Capture activé ! Le prochain monstre tué sera peut-être capturé (50% chance) ! `;
  }
  if (skillId === 'inv_3') {
    if (!state.invActiveCreatures.length) {
      desc += `❌ Aucune créature active ! `;
    } else {
      for (const c of state.invActiveCreatures) c.atkMult = (c.atkMult || 1) + 0.30;
      state.invPactBoostActive = true; // retiré après le tick de ce tour
      desc += `🤝 Pacte de Combat — toutes tes créatures gagnent +30% ATK ce tour ! `;
    }
  }
  if (skillId === 'inv_4') {
    state.invLienVital = true;
    desc += `💞 Lien Vital activé — 20% des dégâts reçus ce tour seront répartis sur tes créatures ! `;
  }
  if (skillId === 'inv_5') {
    // state.invPendingChoice posé par resolveInvocateurSelection() (StringSelectMenu).
    // Fallback sur la créature active la plus puissante si absent.
    const chosenName = state.invPendingChoice;
    state.invPendingChoice = null;
    const best = chosenName
      ? state.invActiveCreatures.find(c => c.isAlive && c.name === chosenName)
      : [...state.invActiveCreatures].filter(c => c.isAlive).sort((a, b) => b.atk - a.atk)[0];
    if (!best) desc += `❌ Aucune créature active à éveiller ! `;
    else { best.tripleAttackThisTurn = true; desc += `⚡ **${best.name}** s'éveille — attaque 3× ce tour ! `; }
  }
  if (skillId === 'inv_6') {
    if (!state.invActiveCreatures.length) {
      desc += `❌ Aucune créature active ! `;
    } else {
      for (const c of state.invActiveCreatures) c.atkMult = (c.atkMult || 1) + 0.20;
      state.invUnleashThisTurn = true;
      desc += `🐾 Meute Déchaînée — toutes tes créatures attaquent et gagnent +20% ATK permanent ! `;
    }
  }
  if (skillId === 'inv_7') {
    state.invResurrectionReady = true;
    desc += `✨ Résurrection Liée — la prochaine créature qui mourrait reviendra à 30% HP ! `;
  }
  if (skillId === 'inv_8') {
    if (!state.invActiveCreatures.length) {
      desc += `❌ Aucune créature active à fusionner ! `;
    } else {
      const totalAtk = state.invActiveCreatures.reduce((sum, c) => sum + c.atk, 0);
      const totalHp = state.invActiveCreatures.reduce((sum, c) => sum + c.hp, 0);
      const fusedAtk = Math.floor(totalAtk * 1.5);
      const fusedHp = Math.floor(totalHp * 1.5);
      state.invFusionMembers = state.invActiveCreatures; // reprennent forme normale après la fusion
      state.invFusionActive = true;
      state.invFusionTurns = 3;
      state.invFusionStats = { atk: fusedAtk, hp: fusedHp, maxHp: fusedHp };
      state.invActiveCreatures = [];
      desc += `🌟 Pacte Ultime ! Fusion en entité colossale — ATK: ${fusedAtk}, HP: ${fusedHp} ! `;
    }
  }
  if (skillId === 'inv_ult') {
    if (state.invUltUsed) {
      desc += `❌ Déjà utilisé ce combat ! `;
    } else {
      state.invUltUsed = true;
      let summoned = 0;
      for (const row of (state.invCollectionCache || [])) {
        const { atk, hp, masteryMult } = computeCreatureStats(state, row);
        state.invActiveCreatures.push({
          id: row.id, name: row.creature_name, ability: row.ability,
          atk, hp, maxHp: hp, def: row.def,
          atkMult: 1.0, masteryMult, masteryLevel: row.mastery_level || 1, isAlive: true, tempTurns: 3,
        });
        state.invCreaturesThatFought?.add(row.creature_name);
        summoned++;
      }
      desc += summoned > 0
        ? `👑 LÉGION DES PACTES ! ${summoned} créature(s) combattent pour toi pendant 3 tours ! `
        : `❌ Ta collection est vide ! `;
    }
  }

  // ── CHOIX ACTIFS INVOCATEUR ─────────────────────────────────────────────────
  if (skillId === 'inv_choice_12a') {
    state.invSyncNextSkill = true;
    desc += `🔗 Synchronisation — tes créatures répliqueront ton prochain sort ! `;
  }
  if (skillId === 'inv_choice_15a') {
    if (!state.invActiveCreatures.length) {
      desc += `❌ Aucune créature à sacrifier ! `;
    } else {
      const sacrificed = state.invActiveCreatures.shift();
      state.invEnergyTransferTurns = 3;
      state.invEnergyTransferMult = 1.5;
      desc += `⚡ Transfert d'Énergie — **${sacrificed.name}** sacrifié(e) → +50% ATK (3 tours) ! `;
    }
  }
  if (skillId === 'inv_choice_21a') {
    if (state.invActiveCreatures.length < 2) {
      desc += `❌ Il faut au moins 2 créatures actives pour fusionner ! `;
    } else {
      const [c1, c2] = state.invActiveCreatures.splice(0, 2);
      const fused = {
        id: c1.id, name: `${c1.name} Fusionné`, ability: c1.ability,
        atk: Math.floor((c1.atk + c2.atk) * 1.8),
        hp: Math.floor((c1.hp + c2.hp) * 1.8),
        maxHp: Math.floor((c1.maxHp + c2.maxHp) * 1.8),
        def: Math.floor((c1.def + c2.def) * 1.8),
        atkMult: 1.0, masteryMult: 1.0, isAlive: true,
      };
      state.invActiveCreatures.push(fused);
      desc += `🌀 Fusion — **${c1.name}** + **${c2.name}** → **${fused.name}** (+80% stats) ! `;
    }
  }
  if (skillId === 'inv_choice_21b') {
    if (!state.invActiveCreatures.length) {
      desc += `❌ Aucune créature à copier ! `;
    } else {
      const source = state.invActiveCreatures[0];
      for (let i = 0; i < 2; i++) {
        state.invActiveCreatures.push({ ...source, name: `${source.name} (copie)`, tempTurns: 2, isAlive: true });
      }
      desc += `👥 Essaim — 2 copies de **${source.name}** invoquées (2 tours) ! `;
    }
  }

  return desc;
}

// ─── EXECUTE ──────────────────────────────────────────────────────────────────
export async function execute(interaction) {
  await interaction.deferReply();
  const userId = interaction.user.id;
  let player = await getPlayer(userId);
  if (!player || !player.class)
    return interaction.editReply("⚔️ Tu n'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !");
  if (player.hp <= 0)
    return interaction.editReply("❌ Tu es trop blessé pour combattre ! Soigne-toi au `/sanctuaire` d'abord.");
  if (activeCombatUsers.has(userId))
    return interaction.editReply("⚔️ Tu es déjà en combat actif ! Termine ton combat avant de relancer.");
  if (activePvpUsers.has(userId))
    return interaction.editReply('❌ Tu es en duel PVP ! Termine ton combat avant de partir à l\'aventure.');
  // Sélection en cours : on annule l'ancien et on relance
  if (pendingCombatUsers.has(userId)) {
    pendingCollectors.get(userId)?.stop('superseded');
    pendingCombatUsers.delete(userId);
  }

  // Vérifie si le joueur est dans un groupe → combat de groupe automatique
  const { rows: grpRows } = await pool.query(
    `SELECT g.id, g.leader_id, g.invite_code, g.status,
      json_agg(json_build_object('user_id', gm.user_id, 'username', gm.username)) as members
     FROM groups g
     JOIN group_members gm ON g.id = gm.group_id
     WHERE g.id = (SELECT group_id FROM group_members WHERE user_id = $1)
     GROUP BY g.id`,
    [userId]
  );
  if (grpRows.length > 0) {
    console.log('[GROUP] membres récupérés pour le combat:', grpRows[0].members.map(m => m.username));
    return await launchGroupCombat(interaction, grpRows[0], grpRows[0].members);
  }

  if ((Date.now() - new Date(player.last_attack_reset)) / 3600000 >= 1) {
    await pool.query(
      "UPDATE players SET attacks_used=0, last_attack_reset=NOW() WHERE user_id=$1",
      [userId],
    );
    player = await getPlayer(userId);
  }
  const { embed, rows } = zoneMenuEmbed(player);
  pendingCombatUsers.add(userId);
  let mainMsg;
  try {
    mainMsg = await interaction.editReply({ embeds: [embed], components: rows });
  } catch {
    pendingCombatUsers.delete(userId);
    return;
  }

  let state = {
    phase: "zone",
    guildId: interaction.guildId,
    zoneKey: null,
    monster: null,
    monsterBase: null,
    variant: null,
    mHp: 0,
    pHp: 0,
    mAtk: 0,
    mDef: 0,
    pDef: 0,
    maxHp: 0,
    baseAtk: 0,
    weapon: null,
    armor: null,
    accessory: null,
    availSkills: [],
    skillSpecs: {},
    skillCooldowns: {},
    monsterSkillCd: 0,
    poisonTurns: 0,
    poisonDmg: 0,
    burnTurns: 0,
    burnDmg: 0,
    absorbUsed: false,
    immuneTurns: 0,
    monsterSkipTurns: 0,
    ignoreDefTurns: 0,
    familiarTurns: 0,
    familiarAtk: 0,
    familiarCount: 1,
    ultUsed: false,
    resurrected: false,
    combatLog: [],
    turn: 0,
    monsterMaxHp: 0,
    variantLabel: "",
    traitInfo: null,
    cls: null,
    isNamedMonster: false,
    extraSkills: [],
    monsterLevel: 1,
    masteryMap: {},
    // Spec states
    absorbTurns: 0,        // paladin absorb shield
    palResurrected: false, // paladin pal_6
    dmgReducePct: 0,       // paladin pal_5 / dk_5
    dmgReduceTurns: 0,
    brsRageTurns: 0,       // berserker rage buff turns
    brsRageAtkBonus: 0,
    brsLifestealTurns: 0,  // berserker soif de sang
    brsLifestealPct: 0,
    brsIgnoreDefTurns: 0,  // berserker brs_7
    dkConvertTurns: 0,     // dk armure ténèbres
    dkConvertPct: 0,
    dkAtkMult: 1,          // dk pacte obscur
    dkAtkTurns: 0,
    necSkeletons: 0,       // necro skeleton count
    necSkelAtk: 0.20,
    necSkelAbsorb: false,  // necro armure d'os
    eleFreeze: 0,          // elementalist freeze turns
    eleBurnTurns: 0,
    eleBurnDmg: 0,
    eleFuseReady: false,
    brdAtkBuff: 0,         // bard atk buff %
    brdAtkBuffTurns: 0,
    brdMissTurns: 0,       // bard melody miss
    brdSelfDmgTurns: 0,    // bard discorde
    assDoubleTurns: 0,     // assassin ombre jumelle
    assEvadePending: false,// assassin disparition
    wolfActive: false,     // ranger wolf
    wolfAtk: 0.25,
    wolfHp: 0,
    wolfMaxHp: 0,
    wolfExtraTurns: 0,     // meute
    wolfExtraCount: 0,
    wolfFuryTurns: 0,      // rng_7 fureur animale
    wolfFuryMult: 3,
    wolfCritThisTurn: false,
    wolfTripleThisTurn: false,
    atkReduceTurns: 0,     // trait atk_reduce (araignée)
    atkReducePct: 15,
    goldStolen: 0,         // trait gold_steal
    itemAbsorbPct: 0,      // absorb item passif (1×/combat)
    itemAbsorbUsed: false,
    itemPoisonApplied: false, // poison item (1×/combat)
    absorbPct: 60,         // absorb % du skill w3
    // Effets items spécialisés (initialisés dans startCombat)
    itemPoisonBoost: 0,
    itemSummonPower: 0,
    itemElementalAmp: 0,
    itemAdaptiveArmor: 0,
    itemHealPower: 0,
    itemCritDev: 0,
    itemTurretPower: 0,
    itemRageFuel: 0,
    itemSoulHarvest: 0,
    itemManaShield: 0,
    bntGoldBonus: 1,       // bounty gold mult
    bntXpBonus: 1,
    bntExtraLoot: 0,
    bntKillCount: 0,
    bntTurnStart: 0,
    resistanceStacks: 0,   // guerrier/paladin/berserker/dk : +3% DEF par stack
    maxResistanceStacks: 5,
    // Choix passifs paladin
    palAutoHealUsed: false,
    palBastionUsed: false,
    palResurrectCount: 1,
    // Choix passifs berserker
    brsFrenzyStacks: 0,
    brsThickSkin: false,
    // Choix passifs DK
    dkPoisonKillFlag: false,
    dkPoisonKillHeal: false,
    dkRebirthUsed: false,
    // Choix passifs bard
    brdMelodyUsed: false,
    brdHarmonyUsed: false,
    brdAtkBuffMaxTurns: 0,
    brdCrescendo: false,
    brdCeremonyMaster: false,
    brdStagePresence: false,
    brdCursedSymphony: false,
    brdRequiemBoost: false,
    // Choix passifs assassin
    assEvadeCharges: 1,
    assNextCritForced: false,
    assLingeringShadow: false,
    assTotalEvasion: false,
    assPreciseStrike: false,
    assShadowAvatar: false,
    assNextCritForcedColdBlood: false,
    assDoubleStrike: false,
    assExecutioner: false,
    assPoisonedBlades: false,
    assSharpReflexes: false,
    assMasterAssassin: false,
    assColdBlood: false,
    // Choix passifs ranger
    rngFamilierUsed: false,
    rngWolfBond: false,
    rngWolfIntercept: false,
    rngWildRegen: false,
    rngSymbiosis: false,
    rngPredator: false,
    rngCoordHunt: false,
    // Choix passifs bounty
    bntLootMult: 1,
    bntLegendaryBounty: false,
    bntAutoEliteContract: false,
    bntExpertiseDouble: false,
    bntSurvivalInstinct: false,
    bntBossHunter: false,
    // Système ult étendu
    ultUsesRemaining: 1,
    // Générique
    pendingBonusDmg: 0,
    // Nouveaux états balance
    eleFireActive: false,
    eleFireTurns: 0,
    eleIceActive: false,
    eleIceTurns: 0,
    eleLightningActive: false,
    eleLightningTurns: 0,
    condemned: false,
    condemnedTurns: 0,
    monsterBlindTurns: 0,
    markedTarget: false,
    markedBonus: 0,
    mDefDebuffTurns: 0,
    mDefDebuffPct: 0,
    mDefPreDebuff: 0,
    barRegenTurns: 0,
  };

  const collector = mainMsg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: 300000,
    filter: (b) => b.user.id === userId,
  });
  pendingCollectors.set(userId, collector);

  collector.on("collect", async (btn) => {
    try {
      await btn.deferUpdate();
    } catch {
      return; // interaction expirée, ignorer ce clic
    }
    try {
      const { phase } = state;

      if (phase === "zone" && btn.customId.startsWith("zone_")) {
        const targetZoneKey = btn.customId.replace("zone_", "");
        const targetZone = ZONES[targetZoneKey];
        // Garde-fou défensif : zoneMenuEmbed() ne montre déjà que les zones
        // débloquées, mais un bouton d'un message périmé pourrait pointer vers
        // une zone désormais hors de portée (ex. re-clic tardif).
        if (targetZone?.minLevel && player.level < targetZone.minLevel) {
          // followUp (pas reply) — btn.deferUpdate() a déjà acquitté l'interaction
          // plus haut ; un reply() ici lève silencieusement (avalé par le catch)
          // et le joueur ne voyait jamais ce message de refus.
          await btn.followUp({
            content: `❌ Tu dois être niveau **${targetZone.minLevel}** pour accéder à **${targetZone.name}**.\nTu es actuellement niveau **${player.level}**.`,
            ephemeral: true,
          }).catch(() => {});
          return;
        }
        state.zoneKey = targetZoneKey;
        state.phase = "mode";
        const { embed: mEmbed, row } = modeMenuEmbed(state.zoneKey);
        await safeEdit(mainMsg, { embeds: [mEmbed], components: [row] });
      } else if (
        phase === "mode" &&
        (btn.customId === "mode_auto" || btn.customId === "mode_interactive")
      ) {
        // Transition : sélection → combat actif
        pendingCombatUsers.delete(userId);
        pendingCollectors.delete(userId);
        activeCombatUsers.add(userId);
        await startCombat(
          state,
          mainMsg,
          player,
          btn.customId === "mode_auto" ? "auto" : "interactive",
        );
        // Auto : tout le combat est résolu, retour en pending pour le replay
        if (state.phase === "replay") {
          activeCombatUsers.delete(userId);
          pendingCombatUsers.add(userId);
          pendingCollectors.set(userId, collector);
        }
      } else if (phase === "combat_interactive") {
        await handleCombatTurn(btn, state, mainMsg, player);
        // Si le combat s'est terminé (fuite / victoire / défaite / limite tours)
        if (state.phase === "replay") {
          activeCombatUsers.delete(userId);
          pendingCombatUsers.add(userId);
          pendingCollectors.set(userId, collector);
        }
      } else if (phase === "replay") {
        player = await getPlayer(userId);
        if (btn.customId === "replay_change") {
          state.phase = "zone";
          const { embed: zEmbed, rows: zRows } = zoneMenuEmbed(player);
          await safeEdit(mainMsg, { embeds: [zEmbed], components: zRows });
        } else if (btn.customId.startsWith("replay_")) {
          state.zoneKey = btn.customId.replace("replay_", "");
          state.phase = "mode";
          const { embed: mEmbed, row } = modeMenuEmbed(state.zoneKey);
          await safeEdit(mainMsg, { embeds: [mEmbed], components: [row] });
        }
      }
    } catch (err) {
      console.error('[Combat] Erreur dans le handler collector:', err);
      pendingCombatUsers.delete(userId);
      activeCombatUsers.delete(userId);
      pendingCollectors.delete(userId);
      collector.stop('error');
    }
  });

  collector.on("end", async (_, reason) => {
    // Auto-unstuck — retire TOUJOURS le joueur de activeCombatUsers/pendingCombatUsers
    // quelle que soit la raison de fin (timeout, erreur, stop manuel). Sans ce
    // nettoyage inconditionnel, un combat interrompu en plein milieu (state.combatOver
    // resté false) laisserait le joueur bloqué avec "Tu es déjà en combat actif !"
    // à son prochain /attack, jusqu'au redémarrage du bot.
    pendingCombatUsers.delete(userId);
    activeCombatUsers.delete(userId);
    pendingCollectors.delete(userId);
    if (reason === "superseded") return; // annulé par un nouveau /attack — pas de message
    if (reason === "time") {
      safeEdit(mainMsg, {
        content: state.combatOver
          ? '⏰ Menu expiré — utilise `/attack` pour rejouer.'
          : '⏰ Combat abandonné (inactivité) — utilise `/attack` pour recommencer.',
        embeds: [],
        components: [],
      });
    }
  });
}

// ─── SPRITE HELPER ───────────────────────────────────────────────────────────
function getMonsterSprite(monsterName) {
  const spritePath = monsterName && SPRITES.monsters[monsterName];
  if (!spritePath || !fs.existsSync(spritePath)) return null;
  const filename = path.basename(spritePath);
  return { file: new AttachmentBuilder(spritePath, { name: filename }), filename };
}

// ─── START COMBAT ─────────────────────────────────────────────────────────────
async function startCombat(state, msg, player, mode) {
  console.log(`[COMBAT] startCombat mode=${mode} player=${player.username} class=${player.class} zone=${state.zoneKey}`);
  const userId = player.user_id;
  // Zones 30+ — avertissement à la première entrée (sendTutorialTip est
  // verrouillé < niveau 10, inapplicable ici — voir sendZoneWarning).
  const ZONE_WARNINGS = {
    void_primordial: ['entered_void_primordial', "🌑 **Le Vide Primordial** — Tes invocations seront dévorées ici. Nécromancien, Forgeur, Rôdeur, Invocateur : soyez vigilants."],
    midas_kingdom:   ['entered_midas_kingdom', "👑 **Royaume de Midas** — Les monstres volent ton or à chaque attaque. Si tu perds contre le Roi de Midas, il s'empare d'un de tes items équipés pour toujours."],
    beyond:          ['entered_beyond', "✨ **L'Au-delà** — La zone finale. Les monstres se régénèrent, renvoient tes dégâts et ignorent parfois tes attaques. Seuls les meilleurs survivent ici."],
  };
  if (ZONE_WARNINGS[state.zoneKey]) {
    const [flag, message] = ZONE_WARNINGS[state.zoneKey];
    await sendZoneWarning(userId, flag, msg.channel, message).catch(() => {});
  }
  const { weapon, armor, accessory } = await getEquipped(player);
  console.log(`[COMBAT] équipement OK weapon=${weapon?.name||'aucun'} armor=${armor?.name||'aucun'}`);
  const { rows: monsters } = await pool.query(
    "SELECT * FROM monsters WHERE zone_key=$1 ORDER BY RANDOM() LIMIT 10",
    [state.zoneKey],
  );
  if (!monsters.length)
    return safeEdit(msg, { content: "❌ Aucun monstre trouvé.", embeds: [], components: [] });

  const baseMonster = monsters[0];
  const isNamed = baseMonster.is_named || false;
  const monsterLevel = baseMonster.monster_level || 1;

  // Appliquer scaling si monstre nommé
  let base;
  if (isNamed && monsterLevel > 1) {
    const scaled = getNamedMonsterStats(baseMonster, monsterLevel);
    base = { ...baseMonster, ...scaled };
  } else {
    base = baseMonster;
  }

  // Traits et skills supplémentaires selon niveau monstre
  const extraTraits = isNamed ? getExtraTraitsForLevel(monsterLevel) : [];
  const extraSkills = isNamed ? getExtraSkillsForLevel(monsterLevel) : [];

  // Variante avec élites pour joueurs Niv.20+
  const variant = pickVariantForLevel(player.level);
  const mStats = {
    hp: Math.floor(base.hp * variant.hpMult),
    atk: Math.floor(base.atk * variant.atkMult),
    def: Math.floor(base.def * variant.defMult),
  };

  // Capturé en entier (pas seulement déstructuré) pour computeMobScaling(),
  // qui a besoin de l'objet complet { atk, maxHp } — puissance réelle du
  // joueur, équipement inclus (contrairement à player.atk/player.max_hp bruts).
  const playerStatsFull = computeStats(player, weapon, armor, accessory);
  const {
    atk: baseAtk,
    def: baseDef,
    maxHp,
    poisonBoost,
    summonPower,
    elementalAmp,
    adaptiveArmor,
    healPower,
    critDevastation,
    turretPower,
    rageFuel,
    soulHarvest,
    manaShield,
  } = playerStatsFull;
  let pDef = baseDef;
  if (base.trait === "def_reduce" || extraTraits.includes("def_reduce"))
    pDef = Math.floor(pDef * 0.8);

  const variantLabel = variant.label ? ` [${variant.label}]` : "";
  const namedLabel = isNamed ? ` ✦Niv.${monsterLevel}` : "";
  const traitInfo = TRAITS[base.trait];
  const cls = CLASSES[player.class];
  const skillSpecs = player.skill_specs || {};
  const availSkills = getPlayerSkillsWithChoices(player);

  console.log(`[COMBAT] monstre=${base.name} cls=${cls ? player.class : 'UNDEFINED!'} availSkills=${availSkills.length} maxHp=${maxHp} baseAtk=${baseAtk}`);

  const fullVariantLabel = variantLabel + namedLabel;

  // PNJ allié si joueur bas niveau contre un monstre nommé
  state.npcAlly = null;
  if (player.level < 10 && isNamed) {
    state.npcAlly = pickNpcAlly(player.class);
  }

  if (mode === "auto") {
    state.phase = "combat_auto";
    await runAutoFight(
      state,
      msg,
      player,
      base,
      variant,
      mStats,
      weapon,
      armor,
      accessory,
      baseAtk,
      pDef,
      maxHp,
      fullVariantLabel,
      traitInfo,
      cls,
      availSkills,
      skillSpecs,
      isNamed,
      extraSkills,
      extraTraits,
    );
  } else {
    // Mode interactif : chargement de la maîtrise des sorts
    const masteryRows = await pool.query(
      'SELECT skill_id, uses, mastery_level FROM spell_mastery WHERE user_id = $1',
      [userId]
    );

    // Invocateur — précharge la collection une seule fois ici (au lieu de
    // requêtes DB depuis applySkillSideEffects/computeSkillDamage, qui sont
    // synchrones et ne peuvent pas awaiter).
    let invCollectionCache = [];
    let invCaptureModePending = false;
    if (player.specialization === 'invocateur') {
      // Créatures mortes lors d'un combat précédent (hp=0 en DB) — jamais
      // perdues définitivement, elles sont restaurées à max_hp avant chaque combat.
      await pool.query(
        `UPDATE summoner_collection SET hp = max_hp WHERE user_id = $1 AND hp <= 0`,
        [userId]
      ).catch(() => {});
      const { rows: collRows } = await pool.query(
        'SELECT * FROM summoner_collection WHERE user_id = $1',
        [userId]
      );
      invCollectionCache = collRows;
      // Filet de sécurité — collection vide malgré la spécialisation (échec
      // silencieux passé) : insère les 3 créatures de départ et recharge.
      if (!invCollectionCache.length) {
        console.warn(`[INVOCATEUR] Collection vide pour ${userId} — insertion des créatures de départ`);
        await ensureSummonerStarters(userId).catch(err => console.error('[INVOCATEUR] ensureSummonerStarters:', err.message));
        const { rows: reloaded } = await pool.query(
          'SELECT * FROM summoner_collection WHERE user_id = $1',
          [userId]
        );
        invCollectionCache = reloaded;
      }
      invCaptureModePending = !!player.summoner_capture_pending;
      if (invCaptureModePending) {
        await pool.query('UPDATE players SET summoner_capture_pending = false WHERE user_id = $1', [userId]).catch(() => {});
      }
    }
    const masteryMap = {};
    for (const row of masteryRows.rows) {
      const lvl = parseInt(row.mastery_level) - 1;
      masteryMap[row.skill_id] = {
        uses: parseInt(row.uses),
        level: lvl,
        multiplier: MASTERY_MULTIPLIERS[lvl] || 1.0,
      };
    }

    // Mode interactif : génération multi-mobs
    const mobCount = rollMobCount(state.zoneKey);
    const generatedMobs = generateMonstersForInteractive(state.zoneKey, monsters, mobCount, player.level);

    // Boss nommé : 30% chance d'avoir des sbires
    if (isNamed && Math.random() < 0.30) {
      const addCount = Math.random() < 0.5 ? 1 : 2;
      const nonNamedRows = monsters.filter(m => !m.is_named);
      if (nonNamedRows.length) {
        const adds = generateMonstersForInteractive(state.zoneKey, nonNamedRows, addCount, player.level);
        for (const add of adds) {
          add.hp = Math.max(1, Math.floor(add.hp * 0.5));
          add.maxHp = add.hp;
          add.atk = Math.max(1, Math.floor(add.atk * 0.5));
          add.id = generatedMobs.length;
          add.name = `Sbire [${add.baseName}]`;
          generatedMobs.push(add);
        }
      }
    }

    // ── Scaling dynamique — mobs adaptés à la puissance réelle du joueur ──────
    // Ne modifie jamais les stats de base en DB (monsters.hp/atk) : appliqué
    // uniquement sur les instances générées pour CE combat. Boss nommés
    // scalés à 70% du multiplicateur (Partie 6) pour rester battables.
    const mobScaling = computeMobScaling(playerStatsFull, state.zoneKey);
    for (const mob of generatedMobs) {
      const effScaling = mob.isNamed
        ? { hp: 1 + (mobScaling.hp - 1) * 0.7, atk: 1 + (mobScaling.atk - 1) * 0.7 }
        : mobScaling;
      mob.hp = Math.max(1, Math.floor(mob.hp * effScaling.hp));
      mob.maxHp = mob.hp;
      mob.atk = Math.max(1, Math.floor(mob.atk * effScaling.atk));
      mob.baseAtk = mob.atk; // référence pour malediction_croissante/midas_king
    }

    Object.assign(state, {
      mobScalingTier: mobScaling.tier,
      phase: "combat_interactive",
      userId,
      username: player.username,
      specialization: player.specialization || null,
      skillPage: 0,
      // Multi-mobs
      monsters: generatedMobs,
      targetIndex: 0,
      // Compat mono-mob pour buildCombatEmbed hérité
      monster: { ...base, ...mStats },
      monsterBase: base,
      variant,
      mHp: generatedMobs[0]?.hp ?? mStats.hp,
      monsterMaxHp: generatedMobs[0]?.maxHp ?? mStats.hp,
      mAtk: generatedMobs[0]?.atk ?? mStats.atk,
      mDef: generatedMobs[0]?.def ?? mStats.def,
      // Même garde défensive que le fix NaN HP donjon — parseInt(player.hp)
      // peut valoir NaN (valeur absente/corrompue) et se propager tout le combat.
      pHp: Number.isFinite(parseInt(player.hp)) && parseInt(player.hp) >= 0
        ? Math.min(parseInt(player.hp), maxHp)
        : maxHp,
      pDef,
      maxHp,
      baseAtk,
      weapon,
      armor,
      accessory,
      availSkills,
      skillSpecs,
      skillCooldowns: initCooldowns(availSkills),
      monsterSkillCd: 0,
      poisonTurns: 0,
      poisonDmg: 0,
      burnTurns: 0,
      burnDmg: 0,
      absorbUsed: false,
      immuneTurns: 0,
      monsterSkipTurns: 0,
      ignoreDefTurns: 0,
      familiarTurns: 0,
      familiarAtk: 0,
      familiarCount: 1,
      ultUsed: false,
      resurrected: false,
      combatLog: [],
      turn: 0,
      variantLabel: fullVariantLabel,
      traitInfo,
      cls,
      isNamedMonster: isNamed,
      extraSkills,
      extraTraits,
      monsterLevel,
      absorbTurns: 0,
      palResurrected: false,
      dmgReducePct: 0,
      dmgReduceTurns: 0,
      brsRageTurns: 0,
      brsRageAtkBonus: 0,
      brsLifestealTurns: 0,
      brsLifestealPct: 0,
      brsIgnoreDefTurns: 0,
      dkConvertTurns: 0,
      dkConvertPct: 0,
      dkAtkMult: 1,
      dkAtkTurns: 0,
      // Nécromancien — nouveau système (Lien des Morts)
      necUndeads: [],
      necDeathBonus: 0,        // +8% ATK nécro par invocation morte
      necUltUsed: false,
      necMiasmeActive: false,  // Miasme des Morts actif
      necMiasmeDmg: 0,
      necLifeLink: false,      // Lien de Vie — invocations soignent le joueur
      necAutoSummon: false,    // Légion Croissante — invoc auto au kill
      necDeathAura: false,     // Aura de Mort — mob ATK -3% par invoc/tour
      necMaxUndead: 3,         // max invocations (étendu par Armée Infinie)
      necEliteSummons: false,  // Invocation d'Élite — +80% ATK +100% HP
      necSkeletonWarrior: false,// Squelette Guerrier — absorbe 2 coups + riposte
      necArcherFast: false,    // Archer Squelette Rapide — attaque 2×, 1 HP
      // Ancien système désactivé en interactif (auto mode utilise ses propres vars locales)
      necSkeletons: undefined,
      necSkelAtk: undefined,
      necSkelAbsorb: undefined,
      // Forgeur de Combat
      forTurrets: [],
      forDebrisBonus: 0,
      forMaxTurrets: 5,
      forBombTicks: [],
      forMiasmeActive: false,
      forArmorPlating: false,
      forDoubleShot: false,
      forSalveThisTurn: false,
      forSalveReady: false,
      eleFreeze: 0,
      eleBurnTurns: 0,
      eleBurnDmg: 0,
      eleFuseReady: false,
      brdAtkBuff: 0,
      brdAtkBuffTurns: 0,
      brdMissTurns: 0,
      brdSelfDmgTurns: 0,
      assDoubleTurns: 0,
      assEvadePending: false,
      wolfActive: false,
      wolfAtk: 0.25,
      // HP du loup — 0 tant qu'il n'est pas invoqué (voir rng_1/rod_rep1 dans
      // applySkillSideEffects), requis pour participer au partage de dégâts.
      wolfHp: 0,
      wolfMaxHp: 0,
      wolfExtraTurns: 0,
      wolfExtraCount: 0,
      wolfFuryTurns: 0,
      wolfFuryMult: 3,
      wolfCritThisTurn: false,
      wolfTripleThisTurn: false,
      atkReduceTurns: (base.trait === 'atk_reduce' || extraTraits.includes('atk_reduce')) ? 3 : 0,
      atkReducePct: 15,
      goldStolen: 0,
      itemAbsorbPct: getStatBonus(weapon, armor, 'absorb', accessory),
      itemAbsorbUsed: false,
      itemPoisonApplied: false,
      absorbPct: 60,
      // Effets d'items spécialisés
      itemPoisonBoost:   poisonBoost   || 0,
      itemSummonPower:   summonPower   || 0,
      itemElementalAmp:  elementalAmp  || 0,
      itemAdaptiveArmor: adaptiveArmor || 0,
      itemHealPower:     healPower     || 0,
      itemCritDev:       critDevastation || 0,
      itemTurretPower:   turretPower   || 0,
      itemRageFuel:      rageFuel      || 0,
      itemSoulHarvest:   soulHarvest   || 0,
      itemManaShield:    manaShield    || 0,
      bntGoldBonus: 1,
      bntXpBonus: 1,
      bntExtraLoot: 0,
      bntKillCount: 0,
      bntTurnStart: 0,
      resistanceStacks: 0,
      maxResistanceStacks: 5,
      processing: false,
      combatOver: false,
      // Choix passifs paladin
      palAutoHealUsed: false,
      palBastionUsed: false,
      palResurrectCount: 1,
      // Choix passifs berserker
      brsFrenzyStacks: 0,
      brsThickSkin: false,
      // Choix passifs DK
      dkPoisonKillFlag: false,
      dkPoisonKillHeal: false,
      dkRebirthUsed: false,
      // Choix passifs bard
      brdMelodyUsed: false,
      brdHarmonyUsed: false,
      brdAtkBuffMaxTurns: 0,
      brdCrescendo: false,
      brdCeremonyMaster: false,
      brdStagePresence: false,
      brdCursedSymphony: false,
      brdRequiemBoost: false,
      // Choix passifs assassin
      assEvadeCharges: 1,
      assNextCritForced: false,
      assLingeringShadow: false,
      assTotalEvasion: false,
      assPreciseStrike: false,
      assShadowAvatar: false,
      assNextCritForcedColdBlood: false,
      assDoubleStrike: false,
      assExecutioner: false,
      assPoisonedBlades: false,
      assSharpReflexes: false,
      assMasterAssassin: false,
      assColdBlood: false,
      // Choix passifs ranger
      rngFamilierUsed: false,
      rngWolfBond: false,
      rngWolfIntercept: false,
      rngWildRegen: false,
      rngSymbiosis: false,
      rngPredator: false,
      rngCoordHunt: false,
      // Choix passifs bounty
      bntLootMult: 1,
      bntLegendaryBounty: false,
      bntAutoEliteContract: false,
      bntExpertiseDouble: false,
      bntSurvivalInstinct: false,
      bntBossHunter: false,
      // Système ult étendu
      ultUsesRemaining: 1,
      // Générique
      pendingBonusDmg: 0,
      // Nouveaux états balance
      eleFireActive: false,
      eleFireTurns: 0,
      eleIceActive: false,
      eleIceTurns: 0,
      eleLightningActive: false,
      eleLightningTurns: 0,
      condemned: false,
      condemnedTurns: 0,
      monsterBlindTurns: 0,
      markedTarget: false,
      markedBonus: 0,
      mDefDebuffTurns: 0,
      mDefDebuffPct: 0,
      mDefPreDebuff: 0,
      barRegenTurns: 0,
      masteryMap,
      // Invocateur
      invActiveCreatures: [], // créatures actuellement invoquées en combat
      invCollectionCache,     // collection complète du joueur, préchargée (lecture seule sauf capture)
      invMaxActive: (player.level >= 20 && player.specialization === 'invocateur') ? 4 : 3,
      invMaxCollection: player.level >= 20 ? 7 : 6,
      invCaptureMode: invCaptureModePending,
      invResurrectionReady: false,
      invUltUsed: false,
      invFusionActive: false,
      invFusionStats: null,
      invFusionMembers: null,
      invFusionTurns: 0,
      invPackInstinct: 0,
      invLinkedRegen: false,
      invAutoCapture: false,
      invForcedEvolution: false,
      invTotalMastery: false,
      invSyncNextSkill: false,
      invDeadThisCombat: new Set(),
      invCreaturesThatFought: new Set(),
    });
    applyPassiveSkillChoices(player, state);
    if (generatedMobs.length > 1) {
      state.combatLog.push(`⚠️ ${generatedMobs.length} ennemis apparaissent !`);
    }
    if (mobScaling.tier > 0) {
      const tierLabels = ['', '⚡ Monstres renforcés', '💀 Monstres puissants', '☠️ Monstres légendaires'];
      state.combatLog.push(`${tierLabels[mobScaling.tier]} — ils ont senti ta puissance !`);
    }
    if (state.npcAlly) {
      const intro = state.npcAlly.dialogue_enter[Math.floor(Math.random() * state.npcAlly.dialogue_enter.length)];
      state.combatLog.push(`${state.npcAlly.emoji} **${state.npcAlly.name}** surgit à tes côtés !\n*"${intro}"*`);
    }
    console.log(`[COMBAT] mode interactif — ${generatedMobs.length} mob(s), cls=${state.cls?.name}`);
    const initSprite = getMonsterSprite(state.monsters[0]?.baseName || state.monsterBase?.name);
    await safeEdit(msg, {
      embeds: [buildCombatEmbed(state, initSprite?.filename)],
      components: buildCombatRow(state),
      ...(initSprite ? { files: [initSprite.file] } : {}),
    });
    console.log('[COMBAT] mode interactif — embed envoyé OK');
  }
}

// ─── AUTO FIGHT ───────────────────────────────────────────────────────────────
async function runAutoFight(
  state,
  msg,
  player,
  base,
  variant,
  mStats,
  weapon,
  armor,
  accessory,
  baseAtk,
  pDef,
  maxHp,
  variantLabel,
  traitInfo,
  cls,
  availSkills,
  skillSpecs,
  isNamed,
  extraSkills,
  extraTraits,
) {
  console.log(`[AUTO] runAutoFight démarré vs ${base.name} HP=${mStats.hp} playerHP=${player.hp}`);
  const userId = player.user_id;
  const rawPlayerHp = parseInt(player.hp);
  let mHp = mStats.hp,
    pHp = Number.isFinite(rawPlayerHp) && rawPlayerHp >= 0 ? Math.min(rawPlayerHp, maxHp) : maxHp,
    mAtk = mStats.atk,
    mDef = mStats.def;
  const ignoreDef = getStatBonus(weapon, armor, "ignore_def", accessory);
  const lifesteal = getStatBonus(weapon, armor, "lifesteal", accessory);
  const thorns = getStatBonus(weapon, armor, "thorns", accessory);
  const critBonus = getStatBonus(weapon, armor, "crit_bonus", accessory);
  const critDevastation = getStatBonus(weapon, armor, "crit_devastation", accessory);
  const poisonBoostVal = getStatBonus(weapon, armor, "poison_boost", accessory);
  const cds = initCooldowns(availSkills);
  let monsterSkillCd = 0,
    poisonTurns = 0,
    poisonDmg = 0,
    burnTurns = 0,
    burnDmg = 0;
  let resurrected = false,
    absorbNext = false,
    mAtkReduced = false;
  let familiarTurns = 0,
    familiarAtk = 0,
    familiarCount = 1;
  let immuneTurns = 0,
    monsterSkipTurns = 0;
  // Nécromancien
  let necSkeletons = 0,
    necSkelAtk = 0.20;
  // Rôdeur
  let wolfActive = false,
    wolfAtk = 0.25,
    eleBurnTurns = 0,
    eleBurnDmg = 20,
    brdMissTurns = 0,
    brdSelfDmgTurns = 0,
    wolfExtraTurns = 0,
    wolfExtraCount = 0,
    wolfFuryTurns = 0,
    wolfFuryMult = 3;
  // Paladin / Berserker
  let palResurrected = false,
    brsLifestealPct = 0,
    brsLifestealTurns = 0,
    atkReduceTurns = (base.trait === 'atk_reduce' || extraTraits.includes('atk_reduce')) ? 3 : 0,
    goldStolen = 0,
    itemPoisonApplied = false;
  const itemAbsorbPct = getStatBonus(weapon, armor, 'absorb', accessory);
  let itemAbsorbUsed = false;
  const poisonItemVal = getStatBonus(weapon, armor, 'poison', accessory);
  let extraSkillIdx = 0;
  const log = [],
    monsterMaxHp = mStats.hp;
  let won = false,
    ultUsed = false;

  // Intro PNJ allié
  if (state.npcAlly) {
    const intro = state.npcAlly.dialogue_enter[Math.floor(Math.random() * state.npcAlly.dialogue_enter.length)];
    log.push(`${state.npcAlly.emoji} **${state.npcAlly.name}** surgit à tes côtés ! *"${intro}"*`);
  }

  // Double attaque variante frénétique
  const isDoublAtk = variant.doubleAtk || false;
  // Résistance aux effets variante mystique
  const effectResist = variant.effectResist || 0;

  function pickBestSkill() {
    for (const sk of [...availSkills].reverse()) {
      if (sk.id.endsWith("_ult") && ultUsed) continue;
      if (cds[sk.id] === 0) return sk;
    }
    return null;
  }

  for (let t = 1; t <= 30 && mHp > 0 && pHp > 0; t++) {
    if (base.trait === "atk_growth" || extraTraits.includes("atk_growth"))
      mAtk = Math.floor(base.atk * variant.atkMult * Math.pow(1.1, t - 1));
    if (base.trait === "def_growth" || extraTraits.includes("def_growth"))
      mDef = Math.floor(base.def * variant.defMult * Math.pow(1.1, t - 1));

    const enrageBonus = getStatBonus(weapon, armor, "enrage_self", accessory);
    const enrageMult =
      enrageBonus > 0 && pHp / maxHp < 0.3 ? 1 + enrageBonus / 100 : 1;
    const atkReduceMult = atkReduceTurns > 0 ? (1 - 15 / 100) : 1;
    if (atkReduceTurns > 0) atkReduceTurns--;
    const atk = Math.floor(baseAtk * enrageMult * atkReduceMult);
    let pdmg = 0,
      skillUsed = null;

    // Familier
    if (familiarTurns > 0) {
      const fDmg = Math.floor(atk * familiarAtk) * familiarCount;
      mHp -= fDmg;
      familiarTurns--;
      log.push(`Tour ${t} 🔯 Familier — **${fDmg}** dmg`);
      if (mHp <= 0) { won = true; break; }
    }
    // Nécromancien : squelettes attaquent chaque tour
    if (necSkeletons > 0) {
      const sDmg = Math.floor(atk * necSkelAtk) * necSkeletons;
      mHp -= sDmg;
      log.push(`Tour ${t} 💀 Armée (${necSkeletons}) — **${sDmg}** dmg`);
      if (mHp <= 0) { won = true; break; }
    }
    // Forgeur : tourelles attaquent chaque tour
    if (player.specialization === 'forgeur' && (state.forTurrets?.length || 0) > 0) {
      const forDmg = Math.floor(atk * 0.25) * state.forTurrets.length;
      mHp = Math.max(0, mHp - forDmg);
      log.push(`Tour ${t} 🔧 Tourelles (${state.forTurrets.length}) — **${forDmg}** dmg`);
      if (mHp <= 0) { won = true; break; }
    }
    // Rôdeur : loup attaque chaque tour
    if (wolfActive) {
      const totalWolves = 1 + (wolfExtraTurns > 0 ? (wolfExtraCount || 0) : 0);
      const furyMult = wolfFuryTurns > 0 ? wolfFuryMult : 1;
      const wDmg = Math.floor(atk * wolfAtk * furyMult) * totalWolves;
      mHp -= wDmg;
      if (wolfExtraTurns > 0) wolfExtraTurns--;
      if (wolfFuryTurns > 0) wolfFuryTurns--;
      log.push(`Tour ${t} 🐺 Loup x${totalWolves} — **${wDmg}** dmg`);
      if (mHp <= 0) { won = true; break; }
    }

    const sk = mHp / monsterMaxHp < 0.65 ? pickBestSkill() : null;
    if (sk) {
      const pow = skillPower(sk.id, player.level);
      cds[sk.id] = sk.cooldownTurns;
      skillUsed = sk;
      if (sk.id.endsWith("_ult")) ultUsed = true;

      if (sk.id === "w2" && !mAtkReduced) {
        mAtk = Math.floor(mAtk * 0.65);
        mAtkReduced = true;
      }
      if (sk.id === "w3") absorbNext = true;
      if (sk.id === "w4" && skillSpecs.w4_var === "A") {
        burnTurns = 3;
        burnDmg = 15;
      }
      if (sk.id === "w4" && skillSpecs.w4_var === "B") {
        /* lifesteal après */
      }
      if (sk.id === "w6" || sk.id === "w_ult")
        immuneTurns = sk.id === "w_ult" ? 3 : 2;
      if (sk.id === "m4") monsterSkipTurns = skillSpecs.m4_var === "A" ? 1 : 0;
      if (sk.id === "m5") {
        familiarTurns = 3;
        familiarAtk = 0.5;
        familiarCount = 1;
      }
      if (sk.id === "a2") {
        poisonTurns = skillSpecs.a2_var === "A" ? 5 : 3;
        poisonDmg = Math.floor(pow.poisonDmg * (1 + poisonBoostVal / 100));
      }
      if (sk.id === "a5") monsterSkipTurns = 1;
      // Nécromancien
      if (sk.id === "nec_1") necSkeletons = Math.min(necSkeletons + 1, 3);
      if (sk.id === "nec_2" || sk.id === "nec_3") necSkeletons = Math.min(necSkeletons + 1, 3);
      if (sk.id === "nec_dmg1") pdmg = Math.floor(atk * 0.40 * necSkeletons);
      if (sk.id === "nec_poison1") { /* miasme appliqué comme DoT — skip en auto */ }
      if (sk.id === "nec_poison2") { /* corruption d'âme — skip en auto */ }
      if (sk.id === "nec_dmg2") { pdmg = Math.floor(atk * 0.5 * necSkeletons); necSkeletons = 0; }
      if (sk.id === "nec_6") necSkelAtk = necSkelAtk * 1.3;
      if (sk.id === "nec_7") necSkeletons = 0;
      // Forgeur
      const forTurretsAuto = state.forTurrets?.length ?? 0;
      if (sk.id === "for_1") state.forTurrets = [...(state.forTurrets||[]), { atk: Math.floor(atk * 0.25), atkMult: 1 }];
      if (sk.id === "for_3") { pdmg += Math.floor(atk * 2.0); }
      if (sk.id === "for_4") { pHp = Math.min(pHp + Math.floor(maxHp * 0.20), maxHp); pdmg = 0; }
      if (sk.id === "for_5") { pdmg += Math.floor(atk * 0.25 * forTurretsAuto); }
      if (sk.id === "for_ult") { pdmg = Math.floor(atk * 1.5 * forTurretsAuto); state.forTurrets = []; }
      // Rôdeur
      if (sk.id === "rng_1") { wolfActive = true; wolfAtk = pow.wolfAtk || 0.25; }
      if (sk.id === "rng_4") { wolfExtraTurns = pow.turns || 3; wolfExtraCount = pow.extraWolves || 2; }
      if (sk.id === "rng_7") { wolfFuryTurns = pow.turns || 2; wolfFuryMult = 3; }
      if (sk.id === "rng_ult") wolfAtk = (pow.wolfAtk || 0.25) * 5;
      // Élémentaliste
      if (sk.id === "ele_3") { eleBurnTurns = pow.turns || 3; eleBurnDmg = pow.burnDmg || 20; }
      // Barde
      if (sk.id === "brd_2") { brdMissTurns = pow.turns || 2; }
      if (sk.id === "brd_5") { brdSelfDmgTurns = pow.turns || 2; }
      // Paladin
      if (sk.id === "pal_3") { const h = Math.floor(maxHp * 0.25); pHp = Math.min(pHp + h, maxHp); monsterSkipTurns += 1; }
      if (sk.id === "pal_6") { /* activation passive — résurrection gérée après dégâts */ }
      // Berserker
      if (sk.id === "brs_4") { brsLifestealPct = pow.lifestealPct || 40; brsLifestealTurns = pow.turns || 3; }
      if (sk.id === "brs_2") pHp -= Math.floor(maxHp * (pow.selfDmgPct || 10) / 100);
      if (sk.id === "dk_4") pHp -= Math.floor(maxHp * (pow.selfDmgPct || 15) / 100);

      pdmg = computeSkillDamage(
        sk.id,
        pow,
        atk,
        mDef,
        ignoreDef,
        mHp,
        monsterMaxHp,
        null,
      );
      // nec_4 : légion frappe en simultané
      if (sk.id === "nec_4" && necSkeletons > 0) pdmg = Math.floor(atk * necSkelAtk) * necSkeletons;
      // nec_7 : sacrifice total
      if (sk.id === "nec_7") pdmg = necSkeletons > 0 ? calcDamage(atk, mDef, { ignoreDef }) * necSkeletons : 0;
      // rng_5 : instinct — loup frappe x2 ce tour
      if (sk.id === "rng_5" && wolfActive) { const tw = 1 + (wolfExtraTurns > 0 ? (wolfExtraCount || 0) : 0); pdmg = Math.floor(atk * wolfAtk * 2) * tw; }
      // rng_6 : traque — DEF -50% + loup frappe x3
      if (sk.id === "rng_6") { mDef = Math.floor(mDef * 0.5); if (wolfActive) { const tw = 1 + (wolfExtraTurns > 0 ? (wolfExtraCount || 0) : 0); pdmg = Math.floor(atk * wolfAtk) * tw * 3; } }
      if (sk.id === "m2") pHp = Math.min(pHp + pdmg, maxHp);
      if (sk.id === "m3") pHp -= Math.floor((pdmg * pow.selfDmg) / 100);
      if (sk.id === "w4" && skillSpecs.w4_var === "B")
        pHp = Math.min(pHp + Math.floor(pdmg * 0.4), maxHp);
      if (sk.id === "dk_1" || sk.id === "dk_6") pHp = Math.min(pHp + pdmg, maxHp);
      if (brsLifestealTurns > 0) { pHp = Math.min(pHp + Math.floor(pdmg * brsLifestealPct / 100), maxHp); brsLifestealTurns--; }
    } else {
      pdmg = calcDamage(atk, mDef, {
        ignoreDef,
        isCrit: Math.random() < critChance(player.class, critBonus),
        critMult: 1.5,
        critDevastation,
      });
    }

    if (lifesteal > 0 && sk?.id !== "m2")
      pHp = Math.min(pHp + Math.floor((pdmg * lifesteal) / 100), maxHp);
    // Item poison : empoisonne le monstre à la première frappe
    if (poisonItemVal > 0 && !itemPoisonApplied && pdmg > 0) {
      poisonTurns = Math.max(poisonTurns, 3);
      poisonDmg = Math.max(poisonDmg, poisonItemVal);
      itemPoisonApplied = true;
    }
    // Élémentaliste brûlure (ele_3)
    if (eleBurnTurns > 0) { mHp -= Math.floor(eleBurnDmg * (1 - effectResist)); eleBurnTurns--; if (mHp <= 0) { won = true; break; } }
    // Barde discorde (brd_5)
    if (brdSelfDmgTurns > 0) { mHp -= Math.floor(mAtk * 0.15); brdSelfDmgTurns--; if (mHp <= 0) { won = true; break; } }
    // Effets réduits si Mystique
    const pDmgEff = Math.floor(pdmg * (1 - effectResist));
    // Trait counter : riposte si dégâts > 30
    if ((base.trait === 'counter' || extraTraits.includes('counter')) && pDmgEff > 30 && mHp > 0) {
      const counterDmg = Math.max(1, Math.floor(calcMobDamage(mAtk, pDef) * 0.6));
      pHp -= counterDmg;
      log.push(`Tour ${t} ⚔️ Contre-Attaque — **${counterDmg}** dmg`);
    }
    if (poisonTurns > 0) {
      mHp -= Math.floor(poisonDmg * (1 - effectResist));
      poisonTurns--;
      if (mHp <= 0) { won = true; break; }
    }
    if (burnTurns > 0) {
      mHp -= Math.floor(burnDmg * (1 - effectResist));
      burnTurns--;
      if (mHp <= 0) { won = true; break; }
    }
    mHp -= pDmgEff;

    if (
      mHp <= 0 &&
      (base.trait === "resurrection" || extraTraits.includes("resurrection")) &&
      !resurrected
    ) {
      mHp = Math.floor(monsterMaxHp * 0.3);
      resurrected = true;
    }
    if (mHp <= 0) {
      won = true;
      break;
    }

    // PNJ allié attaque
    if (state.npcAlly && mHp > 0) {
      const npcDmg = Math.floor(state.npcAlly.atk * (0.7 + Math.random() * 0.6));
      mHp = Math.max(0, mHp - npcDmg);
      const attackLine = state.npcAlly.dialogue_attack[
        Math.floor(Math.random() * state.npcAlly.dialogue_attack.length)
      ];
      log.push(`Tour ${t} ${state.npcAlly.emoji} ${attackLine} **(${npcDmg} dégâts)**`);
      if (mHp <= 0) { won = true; break; }
    }

    // Attaque monstre
    let mdmg = 0,
      mAtkLabel = "";
    if (monsterSkipTurns > 0) {
      monsterSkipTurns--;
      mAtkLabel = " ⏳[Annulé]";
    } else {
      const effMAtk =
        (base.trait === "enrage" || extraTraits.includes("enrage")) &&
        mHp / monsterMaxHp < 0.5
          ? Math.floor(mAtk * 2)
          : mAtk;

      // Skills supplémentaires monstres nommés
      if (
        isNamed &&
        extraSkillIdx < extraSkills.length &&
        t % (extraSkills[extraSkillIdx].cooldown || 3) === 0
      ) {
        const esk = extraSkills[extraSkillIdx];
        mdmg = Math.max(1, Math.floor(calcMobDamage(effMAtk, pDef) * esk.dmgMult));
        mAtkLabel = ` ${esk.emoji} **${esk.name}**`;
        if (t % ((extraSkills[extraSkillIdx].cooldown || 3) * 2) === 0)
          extraSkillIdx = (extraSkillIdx + 1) % extraSkills.length;
      } else if (monsterSkillCd === 0 && base.skill_name && base.skill_dmg_mult) {
        mdmg = Math.max(
          1,
          Math.floor(calcMobDamage(effMAtk, pDef) * base.skill_dmg_mult),
        );
        mAtkLabel = ` ${base.skill_emoji || "⚡"} **${base.skill_name}**`;
        monsterSkillCd = base.skill_cooldown || 3;
      } else {
        mdmg = Math.max(1, calcMobDamage(effMAtk, pDef));
      }

      // Double attaque Frénétique — repliée dans mdmg (pas pHp directement),
      // sinon ce bonus était compté deux fois : une fois ici, une fois via
      // le `pHp -= mdmg` plus bas qui inclut déjà ce même d2 (voir le fix
      // équivalent en combat interactif — même bug, jamais appliqué ici).
      if (isDoublAtk) {
        const d2 = Math.max(1, calcMobDamage(mAtk, pDef));
        mdmg += d2;
      }

      if (absorbNext) {
        mdmg = Math.floor(mdmg * 0.5);
        absorbNext = false;
      }
      // Item absorb passif : réduit dégâts une fois/combat
      if (itemAbsorbPct > 0 && !itemAbsorbUsed) {
        mdmg = Math.floor(mdmg * (1 - itemAbsorbPct / 100));
        itemAbsorbUsed = true;
      }
      if (immuneTurns > 0) {
        mdmg = 0;
        immuneTurns--;
        mAtkLabel += " [Immunité]";
      }
      if (thorns > 0)
        mHp = Math.max(0, mHp - Math.floor((mdmg * thorns) / 100));
      if (base.trait === "lifesteal" || extraTraits.includes("lifesteal"))
        mHp = Math.min(mHp + Math.floor(mdmg * 0.25), monsterMaxHp);
      if (base.trait === "double_attack" && mHp / monsterMaxHp > 0.5) {
        const d2 = Math.max(1, calcMobDamage(mAtk, pDef));
        mdmg += d2;
      }
      // Trait gold_steal : vole de l'or à chaque frappe
      if ((base.trait === 'gold_steal' || extraTraits.includes('gold_steal')) && mdmg > 0) {
        goldStolen += Math.floor(Math.random() * 5) + 3;
      }
      // Barde miss (brd_2)
      if (brdMissTurns > 0 && Math.random() < 0.5) {
        mdmg = 0;
        brdMissTurns--;
        mAtkLabel += ' [Raté]';
      } else if (brdMissTurns > 0) {
        brdMissTurns--;
      }
      pHp -= mdmg;
      // Paladin pal_6 : résurrection passive
      if (pHp <= 0 && !palResurrected && availSkills.some(s => s.id === 'pal_6')) {
        pHp = Math.floor(maxHp * 0.4);
        palResurrected = true;
        log.push(`Tour ${t} 🕊️ Résurrection divine !`);
      }
    }

    log.push(
      `Tour ${t}${skillUsed ? " " + skillUsed.emoji : ""} — Vous **${pdmg}** | Monstre${mAtkLabel} **${mdmg}**`,
    );
    for (const id of Object.keys(cds)) if (cds[id] > 0) cds[id]--;
    if (monsterSkillCd > 0) monsterSkillCd--;
  }

  state.phase = "replay";
  const monsterLevel = base.monster_level || 1;
  if (won) {
    const outcome = await processVictory(
      player,
      base,
      variant,
      state.zoneKey,
      userId,
      maxHp,
      isNamed,
      {
        regenBonus: getStatBonus(weapon, armor, 'regen', accessory),
        goldStolen,
        guildId: state.guildId,
      },
      pHp,
    );
    const r = outcome.lootItem ? RARITY[outcome.lootItem.rarity] : null;
    const fx = outcome.lootItem ? formatItemEffects(outcome.lootItem) : null;
    const embed = new EmbedBuilder()
      .setTitle(`⚔️ ${base.emoji}${variantLabel} ${base.name} — Victoire !`)
      .setColor(0x2ecc71)
      .setDescription(log.slice(-5).join("\n") || "Combat éclair !")
      .addFields(
        {
          name: "🏆",
          value: `+**${outcome.xpEarned}** XP | +**${outcome.goldEarned}** 💰`,
          inline: true,
        },
        { name: "❤️", value: `${Math.max(0, pHp)}/${maxHp}`, inline: true },
      );
    if (outcome.lootItem)
      embed.addFields({
        name: isNamed ? "🌟 Butin de boss !" : "🎁 Butin",
        value: `${r.emoji} **${outcome.lootItem.name}** (${r.label})${fx ? "\n" + fx : ""}`,
      });
    if (outcome.fragsBonus > 0)
      embed.addFields({
        name: "💎 Bonus fragments",
        value: `+${outcome.fragsBonus} fragments (variante élite)`,
        inline: true,
      });
    if (outcome.leveledUp)
      embed.addFields({
        name: "⬆️ Niveau !",
        value: `Niveau **${outcome.newLevel}** atteint !`,
      });
    if (outcome.specUnlocked)
      embed.addFields({
        name: "⚡ Spécialisation !",
        value: `Utilisez \`/specialize\` — palier **${outcome.specUnlocked}** disponible !`,
      });
    if (outcome.materialDropped)
      embed.addFields({ name: '🧪 Matériau', value: `**${outcome.materialDropped}** obtenu !`, inline: true });
    if (isNamed)
      embed.addFields({
        name: `👹 ${base.name} évolue !`,
        value: `Passé au niveau **${monsterLevel + 1}** — devient plus puissant pour tout le monde !`,
        inline: false,
      });
    if (state.npcAlly) {
      const endLine = state.npcAlly.dialogue_end_victory[
        Math.floor(Math.random() * state.npcAlly.dialogue_end_victory.length)
      ];
      embed.addFields({ name: `${state.npcAlly.emoji} ${state.npcAlly.name}`, value: `*"${endLine}"*` });
    }
    const autoWinSprite = getMonsterSprite(base.name);
    if (autoWinSprite) embed.setThumbnail(`attachment://${autoWinSprite.filename}`);
    state.phase = "replay";
    if (outcome.leveledUp) await checkSkillChoiceUnlock(player, outcome.newLevel, msg.channel).catch(() => {});
    await announceQuestCompletions(msg.channel, outcome.questCompletions);
    // Succès auto-fight
    const _gIdA = state.guildId;
    const _chA  = msg.channel;
    await checkAndUnlockAchievement(userId, 'win_combat',    1,                _gIdA, _chA).catch(() => {});
    await checkAndUnlockAchievement(userId, 'kill_monsters', 1,                _gIdA, _chA).catch(() => {});
    await updateServerScore(_gIdA, 'server_kills', 1).catch(() => {});
    if (isNamed) await checkAndUnlockAchievement(userId, 'kill_named_boss', 1, _gIdA, _chA).catch(() => {});
    if (outcome.leveledUp) {
      await checkAndUnlockAchievement(userId, 'reach_level', outcome.newLevel, _gIdA, _chA).catch(() => {});
      await updateServerAvgLevel(_gIdA).catch(() => {});
    }
    if (pHp > Math.floor(maxHp * 0.15)) {
      await checkAndUnlockAchievement(userId, 'win_no_death', 1, _gIdA, _chA).catch(() => {});
    } else {
      await resetAchievementProgress(userId, 'survivor').catch(() => {});
    }
    return safeEdit(msg, {
      embeds: [embed],
      components: [replayRow(state.zoneKey)],
      ...(autoWinSprite ? { files: [autoWinSprite.file] } : {}),
    });
  } else {
    const respawnHp = Math.max(1, Math.floor(maxHp * 0.15));
    await pool.query(
      "UPDATE players SET hp=$1,attacks_used=attacks_used+1 WHERE user_id=$2",
      [respawnHp, userId],
    );
    await resetNoDeathProgress(userId).catch(() => {});
    const autoDefeatEmbed = new EmbedBuilder()
      .setTitle(`💀 ${base.emoji}${variantLabel} ${base.name} — Défaite`)
      .setColor(0xe74c3c)
      .setDescription(log.slice(-5).join("\n") || "Combat terminé !")
      .addFields({ name: "😵", value: `Réveil à **${respawnHp}** HP.`, inline: true });
    const autoDefeatSprite = getMonsterSprite(base.name);
    if (autoDefeatSprite) autoDefeatEmbed.setThumbnail(`attachment://${autoDefeatSprite.filename}`);
    state.phase = "replay";
    await sendTutorialTip(userId, 'first_death', msg.channel, "Tu es tombé au combat... Va te soigner chez **/sanctuaire** avant de repartir !").catch(() => {});
    return safeEdit(msg, {
      embeds: [autoDefeatEmbed],
      components: [replayRow(state.zoneKey)],
      ...(autoDefeatSprite ? { files: [autoDefeatSprite.file] } : {}),
    });
  }
}

// ─── COMBAT EMBED & ROW ───────────────────────────────────────────────────────
const CREATURE_EMOJI_COMBAT = {
  'Loup des Ombres': '🐺', 'Golem de Pierre': '🪨', 'Totem de Soin': '💚',
  'Gobelin': '👺', 'Araignée Géante': '🕷️', 'Fantôme': '👻',
  'Squelette': '💀', 'Troll des Cavernes': '🧌', 'Chevalier Noir': '⚫',
  'Dragon Rouge': '🐉', 'Démon des Abysses': '😈', 'Liche Ancienne': '☠️', 'Spectre du Néant': '🌌',
};

function buildCombatEmbed(state, spriteFilename = null) {
  const {
    cls, variantLabel, traitInfo, zoneKey, monster, monsters, targetIndex,
    mHp, monsterMaxHp, pHp, maxHp, combatLog, turn,
    familiarTurns, immuneTurns, monsterSkipTurns, isNamedMonster, monsterLevel,
  } = state;

  // ── Ligne joueur ──────────────────────────────────────────────────────────
  const playerLine = `❤️ **${state.username || 'Vous'}** ${hpBar(pHp, maxHp)} ${pHp}/${maxHp}`;

  // ── États joueur (filtrés par spé) ────────────────────────────────────────
  const resistStr = cls?.name === "Guerrier" && (state.resistanceStacks || 0) > 0
    ? `🛡️ Résistance ${"█".repeat(state.resistanceStacks)}${"░".repeat(5 - state.resistanceStacks)} (${state.resistanceStacks}/5 +${state.resistanceStacks * 3}% DEF)` : "";
  const playerStates = [
    state.poisonTurns > 0 ? `☠️ Poison (${state.poisonTurns})` : "",
    (state.burnTurns > 0 || state.eleBurnTurns > 0)
      ? `🔥 Brûlure (${Math.max(state.burnTurns || 0, state.eleBurnTurns || 0)})` : "",
    immuneTurns > 0 ? `🛡️ Immunité (${immuneTurns})` : "",
    familiarTurns > 0 ? `🔯 Familier (${familiarTurns})` : "",
    state.brdAtkBuff > 0 && state.brdAtkBuffTurns > 0
      ? `⚡ ATK +${state.brdAtkBuff}% (${state.brdAtkBuffTurns})` : "",
    state.brsRageTurns > 0
      ? `😤 Rage +${state.brsRageAtkBonus}% (${state.brsRageTurns})` : "",
    state.brsFrenzyStacks > 0 && state.brsRageStack
      ? `🩸 Frénésie ×${state.brsFrenzyStacks}` : "",
    resistStr,
    state.absorbTurns > 0 ? `🌟 Bouclier (${state.absorbTurns})` : "",
    state.dmgReduceTurns > 0 ? `🔰 Réduction -${state.dmgReducePct}% (${state.dmgReduceTurns})` : "",
    state.assEvadePending ? `👤 Esquive prête` : "",
  ].filter(Boolean).join(" | ");

  // ── Infos globales monstres ───────────────────────────────────────────────
  const traitStr = traitInfo?.label ? `⚠️ **${traitInfo.label}** — *${traitInfo.desc}*` : "";
  const namedStr = isNamedMonster ? `✦ Monstre Nommé Niv.**${monsterLevel}**` : "";
  const globalMobStates = [
    monsterSkipTurns > 0 ? `⏳ Gelé (${monsterSkipTurns})` : "",
    state.monsterBlindTurns > 0 ? `👁️ Aveuglé (${state.monsterBlindTurns})` : "",
  ].filter(Boolean).join(" | ");

  // ── Section monstres ──────────────────────────────────────────────────────
  const monsterSection = [];
  if (namedStr) monsterSection.push(namedStr);
  if (traitStr) monsterSection.push(traitStr);

  // Invocateur — indicateur discret sur les monstres capturables, visible même
  // hors mode Capture d'Âme. En mode Capture actif, l'émoji du mob est remplacé
  // par 🔮 ; sinon l'émoji d'origine est conservé et un tag *(capturable)* suffit.
  const isInvocateurPlayer = state.specialization === 'invocateur';
  const captureModeOn = isInvocateurPlayer && state.invCaptureMode === true;
  const isCapturableMob = (mob) => isInvocateurPlayer && !!CAPTURABLE_MONSTERS[mob.baseName || mob.name];
  const mobDisplayEmoji = (mob) => (isCapturableMob(mob) && captureModeOn) ? '🔮' : mob.emoji;
  const captureTag = (mob) => {
    if (!isCapturableMob(mob)) return '';
    return captureModeOn ? ' *(capturable — MODE CAPTURE)*' : ' *(capturable)*';
  };
  // Zones 30+ — indicateur de mécanique active sous les HP du mob. Vérifie le
  // trait principal ET extraTraits (monstres "beyond" à mécaniques combinées,
  // ex: phase_shield + regen_15 + reflect_15 sur un même monstre).
  const mobMechanicTag = (mob) => {
    if (!mob) return "";
    const singleTag = (t) => {
      switch (t) {
        case 'gold_steal_pct':          return "💰 Vol d'or actif";
        case 'malediction_croissante':  return `😈 Malédiction ×${mob.curseTurns || 0} (+${(mob.curseTurns || 0) * 10}% ATK)`;
        case 'midas_king':              return `👑 Toucher ×${mob.midasTouches || 0} (+${(mob.midasTouches || 0) * 5}% ATK)`;
        case 'regen_15':                return "💚 Regen 15%/tour";
        case 'reflect_15':              return "🔄 Renvoi 15%";
        case 'phase_shield':            return mob.phaseShieldThisTurn ? "🛡️ Phase shield" : "";
        default: return "";
      }
    };
    const allTraits = [...new Set([mob.trait, ...(mob.extraTraits || [])])];
    return allTraits.map(singleTag).filter(Boolean).join(' | ');
  };
  // Scaling dynamique (Partie 5) — indicateur visuel devant le nom du mob :
  // tier 1 ⚡, tier 2 💀, tier 3 ☠️. S'ajoute à l'émoji du mob, ne le remplace pas.
  const TIER_EMOJI = ['', '⚡', '💀', '☠️'];
  const tierPrefix = () => state.mobScalingTier > 0 ? `${TIER_EMOJI[state.mobScalingTier]} ` : '';

  if (monsters?.length > 1) {
    for (const mob of monsters) {
      if (mob.alive) {
        const isTarget = mob.id === (targetIndex ?? 0);
        const targetMark = isTarget ? ' **◄ CIBLE**' : '';
        monsterSection.push(`${tierPrefix()}${mobDisplayEmoji(mob)} **${mob.name}** ${hpBar(mob.hp, mob.maxHp, 8)} ${mob.hp}/${mob.maxHp}${targetMark}${captureTag(mob)}`);
        const mobStates = [
          mob.bleedTurns > 0 ? `🩸 Saignement (${mob.bleedTurns})` : "",
          mob.cursed ? `🟣 Maudit` : "",
          mob.skipNextTurn ? `😱 Terrorisé` : "",
          (mob.silenced || mob.silenceTurns > 0) ? `🔇 Silencié (${mob.silenceTurns || 1})` : "",
          mob.dominated ? `👑 Dominé` : "",
          mobMechanicTag(mob),
        ].filter(Boolean).join(" | ");
        if (mobStates) monsterSection.push(`  ↳ ${mobStates}`);
      } else {
        monsterSection.push(`~~${mob.emoji} ${mob.name}~~ 💀`);
      }
    }
    if (globalMobStates) monsterSection.push(globalMobStates);
  } else {
    const m = monsters?.[0] ?? monster;
    const hp = monsters?.[0]?.hp ?? mHp;
    const maxH = monsters?.[0]?.maxHp ?? monsterMaxHp;
    if (m.skill_name) monsterSection.push(`⚡ **${m.skill_name}** (CD:${m.skill_cooldown})`);
    monsterSection.push(`${tierPrefix()}${mobDisplayEmoji(m)}${variantLabel} **${m.name}** ${hpBar(hp, maxH, 8)} ${hp}/${maxH}${captureTag(m)}`);
    const mono = monsters?.[0];
    const mobStates = [
      mono?.bleedTurns > 0 ? `🩸 Saignement (${mono.bleedTurns})` : "",
      mono?.cursed ? `🟣 Maudit` : "",
      mono?.skipNextTurn ? `😱 Terrorisé` : "",
      (mono?.silenced || mono?.silenceTurns > 0) ? `🔇 Silencié (${mono.silenceTurns || 1})` : "",
      mono?.dominated ? `👑 Dominé` : "",
      mobMechanicTag(mono),
      globalMobStates,
    ].filter(Boolean).join(" | ");
    if (mobStates) monsterSection.push(mobStates);
  }

  // ── Sections conditionnelles (Armée / Tourelles / Loup / Éléments) ────────
  const conditionalSections = [];

  if ((state.necUndeads?.length || 0) > 0 || (state.necSouls || 0) > 0) {
    const UNDEAD_LABEL = {
      perm_skeleton:    '🦴 Squelette Gardien',
      skeleton:         '🦴 Squelette',
      skeleton_warrior: '🦴 Squelette Guerrier',
      dead_archer:      '🏹 Archer Mort',
      dead_archer_fast: '🏹 Archer Rapide',
      black_knight:     '⚫ Chevalier Noir',
      minor_lich:       '💀 Liche Mineure',
      lord_of_dead:     '👑 Seigneur des Morts',
    };
    const necLines = (state.necUndeads || []).map(u =>
      `${UNDEAD_LABEL[u.role] || u.role} ${hpBar(u.hp, u.maxHp, 6)} ${u.hp}/${u.maxHp} ATK:${u.atk}${u.shieldReady ? ' 🛡️' : ''}${u.debuffPct ? ` -${Math.round(u.debuffPct * 100)}%` : ''}`
    );
    if ((state.necSouls || 0) > 0) necLines.push(`💀 Âmes ${state.necSouls}/10 +${state.necSouls * 5}% ATK`);
    conditionalSections.push(`🧟 **Armée :** ${necLines.join(' | ')}`);
  }

  if ((state.forTurrets?.length || 0) > 0) {
    const parts = state.forTurrets.map((t, i) =>
      `${t.role === 'colossus' ? '🤖 Golem' : `🔧 T${i + 1}`} ${hpBar(t.hp, t.maxHp, 6)} ${t.hp}/${t.maxHp} ATK:${t.atk}`
    );
    conditionalSections.push(`🏭 **Tourelles (${state.forTurrets.length}/${state.forMaxTurrets || 5}) :** ${parts.join(' | ')}`);
  }

  if (state.wolfActive) {
    const wolfPct = Math.round((state.wolfAtk || 0.25) * 100);
    const furyStr = state.wolfFuryTurns > 0 ? ` 🔥 Fureur ×${state.wolfFuryMult} (${state.wolfFuryTurns})` : '';
    conditionalSections.push(`🐺 **Loup** ${hpBar(state.wolfHp, state.wolfMaxHp, 8)} ${state.wolfHp}/${state.wolfMaxHp} — ${wolfPct}% ATK/tour${furyStr}`);
  }

  const eleActive = [
    state.eleFireActive ? `🔥 Feu (${state.eleFireTurns})` : '',
    state.eleIceActive ? `🧊 Glace (${state.eleIceTurns})` : '',
    state.eleLightningActive ? `⚡ Foudre (${state.eleLightningTurns})` : '',
  ].filter(Boolean);
  if (eleActive.length) conditionalSections.push(`🌀 **Éléments :** ${eleActive.join(' | ')}`);

  if ((state.invActiveCreatures?.length || 0) > 0) {
    conditionalSections.push('✨ **Collection active :**');
    for (const c of state.invActiveCreatures) {
      conditionalSections.push(`${CREATURE_EMOJI_COMBAT[c.name] || '✨'} **${c.name}** ★${c.masteryLevel || 1} ${hpBar(c.hp, c.maxHp, 8)} ${c.hp}/${c.maxHp}`);
    }
  } else if (state.invFusionActive && state.invFusionStats) {
    conditionalSections.push(`🌟 **Entité Fusionnée :** ATK ${state.invFusionStats.atk} — ${state.invFusionStats.maxHp} HP (${state.invFusionTurns} tour(s) restant(s))`);
  }

  // ── Composition description ───────────────────────────────────────────────
  const SEP = "────────────────────";
  const desc = [
    playerLine,
    playerStates || null,
    ...monsterSection,
    conditionalSections.length ? SEP : null,
    ...conditionalSections,
    SEP,
    combatLog.slice(-4).map(l => `• ${l}`).join("\n") || "…",
  ].filter(Boolean).join("\n");

  const embed = new EmbedBuilder()
    .setTitle(`⚔️ ${ZONES[zoneKey].emoji} ${ZONES[zoneKey].name} — Tour ${turn + 1}`)
    .setColor(cls.color)
    .setDescription(desc);
  if (spriteFilename) embed.setThumbnail(`attachment://${spriteFilename}`);
  return embed;
}

// Sorts ultimes déjà utilisés → marqués indisponibles (cooldown infini) sans
// modifier state.skillCooldowns, qui doit rester intact pour la logique de combat.
export function effectiveSkillCooldowns(state) {
  const { availSkills, skillCooldowns, ultUsed, necUltUsed } = state;
  const cds = { ...skillCooldowns };
  const ultExhausted = ultUsed || necUltUsed || (state.ultUsesRemaining !== undefined && state.ultUsesRemaining <= 0);
  if (ultExhausted) {
    for (const s of availSkills) if (s.id.endsWith("_ult")) cds[s.id] = Infinity;
  }
  return cds;
}

function buildCombatRow(state) {
  const { availSkills, monsters, targetIndex, userId } = state;
  const rows = buildSkillButtons(availSkills, effectiveSkillCooldowns(state), userId, state.skillPage || 0, 'atk', state.masteryMap || {});

  rows.push(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`atk_flee_${userId}`).setLabel("🏃 Fuir").setStyle(ButtonStyle.Secondary),
    ),
  );

  // Boutons de ciblage : seulement si plusieurs mobs vivants
  const aliveMobs = monsters?.filter(m => m.alive) || [];
  if (aliveMobs.length > 1) {
    const targetBtns = aliveMobs.map(mob =>
      new ButtonBuilder()
        .setCustomId(`target_${mob.id}`)
        .setLabel(`${mob.id === (targetIndex ?? 0) ? '◄ ' : ''}${mob.emoji} ${mob.baseName.slice(0, 15)}`)
        .setStyle(mob.id === (targetIndex ?? 0) ? ButtonStyle.Success : ButtonStyle.Secondary),
    );
    for (let i = 0; i < targetBtns.length; i += 5)
      rows.push(new ActionRowBuilder().addComponents(targetBtns.slice(i, i + 5)));
  }
  return rows;
}

// ─── INTERACTIVE TURN ─────────────────────────────────────────────────────────
// ─── INVOCATEUR — sélection interactive (inv_1 Invoquer Familier, inv_5 Éveil) ─
// Affiche un StringSelectMenu quand plusieurs choix valides existent. Résout
// via un collector dédié (30s timeout → 1er candidat). Utilisée par
// handleCombatTurn AVANT d'appeler applySkillSideEffects, pour que le choix
// soit déjà connu (state.invPendingChoice) au moment où le sort se résout.
async function resolveInvocateurSelection(msg, state, player, skillId) {
  let candidates = [];
  if (skillId === 'inv_1') {
    const activeNames = new Set(state.invActiveCreatures.map(c => c.name));
    candidates = (state.invCollectionCache || [])
      .filter(c => c.creature_source !== 'starter' && !activeNames.has(c.creature_name) && !state.invDeadThisCombat?.has(c.creature_name))
      .map(c => {
        const preview = computeCreatureStats(state, c);
        return { name: c.creature_name, atk: preview.atk, hp: preview.hp, ability: c.ability };
      });
  } else if (skillId === 'inv_5') {
    candidates = state.invActiveCreatures
      .filter(c => c.isAlive)
      .map(c => ({ name: c.name, atk: c.atk, hp: c.hp, ability: c.ability }));
  }

  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0].name;

  const abilityLabel = (ab) => CREATURE_ABILITIES[ab] || ab;
  const options = candidates.slice(0, 25).map(c => ({
    label: `${c.name} — ATK:${c.atk} HP:${c.hp}`.slice(0, 100),
    description: abilityLabel(c.ability).slice(0, 100),
    value: c.name,
  }));

  const selectRow = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`inv_select_${player.user_id}`)
      .setPlaceholder(skillId === 'inv_1' ? 'Choisis une créature à invoquer...' : 'Choisis une créature à éveiller...')
      .addOptions(options)
  );

  await safeEdit(msg, { content: '🔮 **Choisis une créature...**', components: [selectRow] });

  const chosen = await new Promise((resolve) => {
    const selCollector = msg.createMessageComponentCollector({
      componentType: ComponentType.StringSelect,
      time: 30000,
      max: 1,
      filter: (i) => i.user.id === player.user_id && i.customId === `inv_select_${player.user_id}`,
    });

    let resolved = false;
    selCollector.on('collect', async (sel) => {
      resolved = true;
      try { await sel.deferUpdate(); } catch {}
      resolve(sel.values[0]);
    });

    selCollector.on('end', () => {
      if (!resolved) resolve(candidates[0].name); // timeout → 1er candidat
    });
  });

  // Efface le texte/menu temporaires — le prochain rendu normal du tour
  // (buildCombatEmbed/buildCombatRow) remplace embeds/components mais ne
  // touche pas `content` s'il n'est pas explicitement fourni.
  await safeEdit(msg, { content: '' });
  return chosen;
}

async function handleCombatTurn(btn, state, msg, player) {
  const userId = player.user_id;

  // ── Pagination des sorts — ne consomme PAS de tour ──────────────────────────
  const pageDir = getPageDirection(btn.customId, 'atk');
  if (pageDir) {
    state.skillPage = pageDir === 'next' ? (state.skillPage || 0) + 1 : Math.max(0, (state.skillPage || 0) - 1);
    const sp = getMonsterSprite(state.monsters?.[state.targetIndex]?.baseName || state.monsterBase?.name);
    return safeEdit(msg, { embeds: [buildCombatEmbed(state, sp?.filename)], components: buildCombatRow(state), ...(sp ? { files: [sp.file] } : {}) });
  }

  // ── Changement de cible — ne consomme PAS de tour ───────────────────────────
  if (btn.customId.startsWith('target_')) {
    const newId = parseInt(btn.customId.split('_')[1]);
    if (state.monsters) {
      const mob = state.monsters.find(m => m.id === newId && m.alive);
      if (mob) {
        state.targetIndex = mob.id;
        state.mHp = mob.hp; state.mAtk = mob.atk; state.mDef = mob.def; state.monsterMaxHp = mob.maxHp;
      }
    }
    const sp = getMonsterSprite(state.monsters?.[state.targetIndex]?.baseName || state.monsterBase?.name);
    return safeEdit(msg, { embeds: [buildCombatEmbed(state, sp?.filename)], components: buildCombatRow(state), ...(sp ? { files: [sp.file] } : {}) });
  }

  // ── Invocateur — inv_1/inv_5 nécessitent une sélection interactive ──────────
  // Placé avant l'anti-double-tour : verrouille pendant l'attente de sélection,
  // puis relâche juste avant que le flux normal ne reprenne la main.
  if (btn.customId.startsWith('atk_sk_') && player.specialization === 'invocateur') {
    if (state.processing) return;
    const skIdEarly = parseSkillIdFromCustomId(btn.customId, 'atk', userId);
    if ((skIdEarly === 'inv_1' || skIdEarly === 'inv_5') && !(state.skillCooldowns?.[skIdEarly] > 0)) {
      state.processing = true;
      state.invPendingChoice = await resolveInvocateurSelection(msg, state, player, skIdEarly);
      state.processing = false;
    }
  }

  // ── Anti double-tour ─────────────────────────────────────────────────────────
  if (state.processing) return;
  state.processing = true;
  state.turn++;

  // Limite 30 tours : combat automatiquement terminé = défaite
  if (state.turn > 30) {
    state.phase = "replay"; state.pHp = 0; state.processing = false;
    const respHp = Math.max(1, Math.floor(state.maxHp * 0.15));
    await pool.query("UPDATE players SET hp=$1,attacks_used=attacks_used+1 WHERE user_id=$2", [respHp, userId]);
    await resetNoDeathProgress(userId).catch(() => {});
    const embed = new EmbedBuilder().setColor(0x2b2d31).setTitle("⏱️ Limite de temps atteinte !").setDescription("Le combat a duré 30 tours sans vainqueur. Tu restes sur le champ de bataille, épuisé...");
    return safeUpdate(btn, { embeds: [embed], components: [replayRow(state.zoneKey)] });
  }
  const {
    weapon,
    armor,
    accessory,
    zoneKey,
    monsterBase: base,
    variant,
    availSkills,
    skillSpecs,
    isNamedMonster,
    extraSkills,
    extraTraits,
  } = state;
  let {
    mHp,
    pHp,
    mAtk,
    mDef,
    pDef,
    maxHp,
    baseAtk,
    monsterMaxHp,
    skillCooldowns,
    monsterSkillCd,
    poisonTurns,
    poisonDmg,
    burnTurns,
    burnDmg,
    absorbUsed,
    resurrected,
    combatLog,
    familiarTurns,
    familiarAtk,
    familiarCount,
    immuneTurns,
    monsterSkipTurns,
    ignoreDefTurns,
  } = state;

  // ── Multi-mob : synchroniser mHp/mAtk/mDef depuis la cible courante ──────────
  if (state.monsters?.length > 0) {
    const tgt = state.monsters[state.targetIndex] || state.monsters.find(m => m.alive);
    if (tgt) {
      mHp = tgt.hp; mAtk = tgt.atk; mDef = tgt.def; monsterMaxHp = tgt.maxHp;
      state.mHp = mHp; state.mAtk = mAtk; state.mDef = mDef; state.monsterMaxHp = monsterMaxHp;
    }
  }

  if (base.trait === "atk_growth" || extraTraits?.includes("atk_growth")) {
    mAtk = Math.floor(
      base.atk * variant.atkMult * Math.pow(1.1, state.turn - 1),
    );
    state.mAtk = mAtk;
    if (state.monsters?.[state.targetIndex]) state.monsters[state.targetIndex].atk = mAtk;
  }
  if (base.trait === "def_growth" || extraTraits?.includes("def_growth")) {
    mDef = Math.floor(
      base.def * variant.defMult * Math.pow(1.1, state.turn - 1),
    );
    state.mDef = mDef;
    if (state.monsters?.[state.targetIndex]) state.monsters[state.targetIndex].def = mDef;
  }

  const enrageBonus = getStatBonus(weapon, armor, "enrage_self", accessory);
  const enrageMult =
    enrageBonus > 0 && pHp / maxHp < 0.3 ? 1 + enrageBonus / 100 : 1;
  // Berserker rage ATK bonus
  const brsRageMult = state.brsRageTurns > 0 ? 1 + (state.brsRageAtkBonus || 0) / 100 : 1;
  // Berserker rage_stack (frénésie par coup reçu)
  const brsRageStackMult = state.brsRageStack ? 1 + (state.brsFrenzyStacks || 0) * 0.05 : 1;
  // Berserker thick_skin : ATK ×0.90
  const brsThickSkinAtkMult = state.brsThickSkin ? 0.90 : 1;
  // Berserker rage_avatar : ATK ×2 si pHp < 15%
  const brsRageAvatarMult = (state.brsRageAvatar && pHp / maxHp < 0.15) ? 2 : 1;
  // DK pacte obscur ATK bonus
  const dkAtkMult = state.dkAtkTurns > 0 ? (state.dkAtkMult || 1) : 1;
  // Barde ATK buff
  const brdAtkMult = state.brdAtkBuffTurns > 0 ? 1 + (state.brdAtkBuff || 0) / 100 : 1;
  // Trait atk_reduce (araignée géante) : ATK -15% pendant 3 tours (annulé par unbreakable/elemental_immunity)
  const atkReduceBlocked = state.brsUnbreakable || state.eleImmunity;
  const atkReduceMult = (state.atkReduceTurns > 0 && !atkReduceBlocked) ? (1 - (state.atkReducePct || 15) / 100) : 1;
  if (state.atkReduceTurns > 0) { if (!atkReduceBlocked) state.atkReduceTurns--; else state.atkReduceTurns = 0; }
  const atk = Math.floor(baseAtk * enrageMult * brsRageMult * brsRageStackMult * brsThickSkinAtkMult * brsRageAvatarMult * dkAtkMult * brdAtkMult * atkReduceMult);

  // Ignorance DEF composite (équip + brs_7 + ignoreDefTurns)
  const effIgnoreDef =
    getStatBonus(weapon, armor, "ignore_def", accessory) +
    (ignoreDefTurns > 0 ? 100 : 0) +
    (state.brsIgnoreDefTurns > 0 ? 100 : 0) +
    (state.dkScythe ? 25 : 0) +
    ((state.brsRageAvatar && pHp / maxHp < 0.15) ? 100 : 0);
  const lifesteal = getStatBonus(weapon, armor, "lifesteal", accessory);
  const thorns = getStatBonus(weapon, armor, "thorns", accessory);
  const effectResist = variant.effectResist || 0;
  if (ignoreDefTurns > 0) { state.ignoreDefTurns--; ignoreDefTurns--; }
  if (state.brsRageTurns > 0) state.brsRageTurns--;
  if (state.dkAtkTurns > 0) state.dkAtkTurns--;
  if (state.brdAtkBuffTurns > 0) state.brdAtkBuffTurns--;
  if (state.brsIgnoreDefTurns > 0) state.brsIgnoreDefTurns--;

  // Nouveaux états balance — decrements per turn
  if (state.mDefDebuffTurns > 0 && state.mDefDebuffTurns < 999) {
    state.mDefDebuffTurns--;
    if (state.mDefDebuffTurns === 0 && state.mDefPreDebuff) {
      state.mDef = state.mDefPreDebuff; mDef = state.mDefPreDebuff;
      const tgtDbf = state.monsters?.[state.targetIndex]; if (tgtDbf) tgtDbf.def = mDef;
      state.mDefPreDebuff = 0;
    }
  }
  if (state.eleFireTurns > 0) { state.eleFireTurns--; if (!state.eleFireTurns) state.eleFireActive = false; }
  if (state.eleIceTurns > 0)  { state.eleIceTurns--;  if (!state.eleIceTurns)  state.eleIceActive  = false; }
  if (state.eleLightningTurns > 0) { state.eleLightningTurns--; if (!state.eleLightningTurns) state.eleLightningActive = false; }
  if (state.barRegenTurns > 0) {
    const barRegen = Math.floor(maxHp * 0.05);
    pHp = Math.min(pHp + barRegen, maxHp);
    state.barRegenTurns--;
    combatLog.push(`🎻 **${_player}** — Mélodie Guerrière +${barRegen} HP`);
  }

  let pdmg = 0,
    turnDesc = "";

  // Helpers logs lisibles
  const _player = state.username || 'Vous';
  const _UNDEAD_LABEL = {
    perm_skeleton: 'Squelette Gardien', skeleton: 'Squelette', skeleton_warrior: 'Squelette Guerrier',
    dead_archer: 'Archer Mort', dead_archer_fast: 'Archer Rapide',
    black_knight: 'Chevalier Noir', minor_lich: 'Liche Mineure', lord_of_dead: 'Seigneur des Morts',
  };

  // ── Nécromancien — invocations (Lien des Morts) ──────────────────────────────
  if (Array.isArray(state.necUndeads) && state.necUndeads.length > 0) {
    const necAtkBonus = 1 + (state.necDeathBonus || 0) * 0.08; // +8% ATK necro par mort
    const tgtMob = state.monsters?.[state.targetIndex] || null;
    // Aura de Mort : mob perd 3% ATK par invocation active
    if (state.necDeathAura && tgtMob && tgtMob.alive) {
      const auraMult = Math.max(0.01, 1 - state.necUndeads.length * 0.03);
      tgtMob.atk = Math.max(1, Math.floor(tgtMob.atk * auraMult));
      mAtk = tgtMob.atk;
    }
    // Miasme des Morts — dégâts poison par tour
    if (state.necMiasmeActive && tgtMob && tgtMob.alive) {
      const miasme = state.necMiasmeDmg || 0;
      if (miasme > 0) {
        tgtMob.hp = Math.max(0, tgtMob.hp - miasme);
        mHp = tgtMob.hp;
        combatLog.push(`☣️ Miasme — **${miasme}** dmg`);
      }
    }
    let deadUndeads = [];
    const uniqueRoles = new Set();
    for (const u of state.necUndeads) {
      const isDouble = (u.attackTwice && !uniqueRoles.has(u.role));
      uniqueRoles.add(u.role);
      const times = isDouble ? 2 : 1;
      for (let t = 0; t < times; t++) {
        const effectiveDef = tgtMob ? Math.floor(tgtMob.def * (1 - (u.ignoreDefPct || 0))) : Math.floor(mDef * (1 - (u.ignoreDefPct || 0)));
        const summonMult = 1 + ((state.itemSummonPower || 0) / 100);
        const uAtkMod = necAtkBonus * (u.atkMult || 1) * summonMult;
        const udmg = Math.max(1, Math.floor(u.atk * uAtkMod) - effectiveDef);
        if (u.role === 'minor_lich' && tgtMob) {
          const debP = u.debuffPct || 0.15;
          tgtMob.atk = Math.max(1, Math.floor(tgtMob.atk * (1 - debP)));
          tgtMob.def = Math.max(0, Math.floor(tgtMob.def * (1 - debP)));
          mAtk = tgtMob.atk; mDef = tgtMob.def;
          combatLog.push(`🟣 **Liche Mineure** maudit **${tgtMob.name}** — ATK↓ DEF↓`);
        }
        // Status effects par type d'invocation
        if (tgtMob && tgtMob.alive) {
          if (u.role === 'skeleton' || u.role === 'skeleton_warrior') {
            tgtMob.defDebuffStacks = (tgtMob.defDebuffStacks || 0) + 1;
            tgtMob.def = Math.max(0, Math.floor(tgtMob.def * 0.95));
            mDef = tgtMob.def;
          }
          if (u.role === 'dead_archer' || u.role === 'dead_archer_fast') {
            tgtMob.bleedDmg = 10; tgtMob.bleedTurns = Math.min((tgtMob.bleedTurns||0)+2, 6);
          }
          if (u.role === 'black_knight' && Math.random() < 0.20) {
            tgtMob.skipNextTurn = true;
          }
          if (u.role === 'minor_lich') {
            tgtMob.silenced = true; tgtMob.silenceTurns = Math.min((tgtMob.silenceTurns||0)+2, 4);
          }
          if (u.role === 'lord_of_dead' && Math.random() < 0.25) {
            tgtMob.dominated = true;
          }
          tgtMob.hp = Math.max(0, tgtMob.hp - udmg);
          mHp = tgtMob.hp;
          if (tgtMob.hp <= 0) checkMobDeath(tgtMob, state, combatLog, true);
        } else { mHp = Math.max(0, mHp - udmg); }
        const roleName = _UNDEAD_LABEL[u.role] || u.role;
        const _tgtNecro = tgtMob?.name || state.monsterBase?.name || 'Monstre';
        combatLog.push(`🦴 **${roleName}** → **${_tgtNecro}** — **${udmg}** dégâts`);
        // Lien de Vie — soin
        if (state.necLifeLink) { pHp = Math.min(pHp + Math.floor(maxHp * 0.05), maxHp); }
      }
      if (u.hp !== undefined && u.hp <= 0) deadUndeads.push(u);
    }
    // Lien des Morts — +8% ATK necro ET +12% ATK aux invocations restantes par mort
    if (deadUndeads.length) {
      state.necDeathBonus = (state.necDeathBonus || 0) + deadUndeads.length;
      for (const alive of state.necUndeads.filter(u => !deadUndeads.includes(u))) {
        alive.atkMult = (alive.atkMult || 1) + 0.12 * deadUndeads.length;
      }
      state.necUndeads = state.necUndeads.filter(u => !deadUndeads.includes(u));
      combatLog.push(`🌟 Lien des Morts — ${deadUndeads.length} mort(s) → +${deadUndeads.length * 8}% ATK nécro !`);
      // Auto-invocation si passif Légion Croissante
      if (state.necAutoSummon && state.necUndeads.length < (state.necMaxUndead || 3)) {
        const baseAtkN = state.baseAtk || 10;
        state.necUndeads.push({ role: 'skeleton', atk: Math.floor(baseAtkN * 0.20), hp: 50, maxHp: 50, shieldReady: true, shieldCount: 1 });
        combatLog.push(`🦴 Légion Croissante — squelette auto-invoqué !`);
      }
    }
    const necTgt = state.monsters?.[state.targetIndex];
    if (necTgt) { mHp = necTgt.hp; mAtk = necTgt.atk; mDef = necTgt.def; monsterMaxHp = necTgt.maxHp; }
    if (state.combatOver) {
      state.phase = "replay"; state.mHp = 0; state.pHp = pHp;
      const outcome = await processVictoryMulti(state, player, userId);
      await applyMidasVictoryBonus(state.monsters, outcome, userId, combatLog);
      state.processing = false;
      return showVictoryMulti(msg, state, outcome, player, pHp, maxHp, combatLog, zoneKey);
    }
  }
  // ── Rôdeur : loup attaque chaque tour ────────────────────────────────────
  if (state.wolfActive) {
    const totalWolves = 1 + (state.wolfExtraTurns > 0 ? (state.wolfExtraCount || 0) : 0);
    const furyMult = state.wolfFuryTurns > 0 ? (state.wolfFuryMult || 3) : 1;
    const critMult = state.wolfCritThisTurn ? 2 : 1;
    const tripleCount = state.wolfTripleThisTurn ? 3 : 1;
    const predatorMult = state.rngPredator ? 1.30 : 1;
    const summonMult = 1 + ((state.itemSummonPower || 0) / 100);
    const wolfDmg = Math.floor(atk * (state.wolfAtk || 0.25) * furyMult * critMult * predatorMult * summonMult) * totalWolves * tripleCount;
    mHp -= wolfDmg;
    if (state.monsters?.[state.targetIndex]) state.monsters[state.targetIndex].hp = Math.max(0, mHp);
    if (state.wolfExtraTurns > 0) state.wolfExtraTurns--;
    if (state.wolfFuryTurns > 0) state.wolfFuryTurns--;
    state.wolfCritThisTurn = false; state.wolfTripleThisTurn = false;
    const _wolfTgt = state.monsters?.[state.targetIndex]?.name || state.monsterBase?.name || 'Monstre';
    combatLog.push(`🐺 **Loup**${totalWolves > 1 ? ` ×${totalWolves}` : ''} → **${_wolfTgt}** — **${wolfDmg}** dégâts`);
  }
  // ── Forgeur de Combat — tourelles et bombes ───────────────────────────────
  if (player.specialization === 'forgeur') {
    const tgtFor = state.monsters?.[state.targetIndex];
    const attackTimes = state.forSalveThisTurn ? 2 : 1;
    state.forSalveThisTurn = false;
    const forSummonMult = 1 + ((state.itemSummonPower || 0) / 100);
    for (const turret of state.forTurrets) {
      for (let at = 0; at < attackTimes; at++) {
        const tAtk = Math.max(1, Math.floor(turret.atk * (turret.atkMult || 1) * forSummonMult) - Math.floor(mDef * 0.3));
        if (tgtFor && tgtFor.alive) {
          tgtFor.hp = Math.max(0, tgtFor.hp - tAtk);
          mHp = tgtFor.hp;
          if (state.forMiasmeActive) { tgtFor.bleedDmg = (tgtFor.bleedDmg||0)+3; tgtFor.bleedTurns = Math.min((tgtFor.bleedTurns||0)+2, 8); }
          if (tgtFor.hp <= 0) checkMobDeath(tgtFor, state, combatLog, true);
        } else mHp = Math.max(0, mHp - tAtk);
        if (state.forDoubleShot && Math.random() < 0.30) {
          const bonus = Math.max(1, Math.floor(turret.atk * (turret.atkMult || 1) * forSummonMult) - Math.floor(mDef * 0.3));
          if (tgtFor && tgtFor.alive) { tgtFor.hp = Math.max(0, tgtFor.hp - bonus); mHp = tgtFor.hp; }
          else mHp = Math.max(0, mHp - bonus);
        }
      }
    }
    if (state.forTurrets.length > 0) {
      const _forTgt = tgtFor?.name || state.monsterBase?.name || 'Monstre';
      combatLog.push(`🔧 **Tourelles** ×${state.forTurrets.length}${attackTimes > 1 ? ' (salve)' : ''} → **${_forTgt}**`);
    }
    // Bombes à retardement
    for (const bomb of state.forBombTicks) bomb.turns--;
    const explodingBombs = state.forBombTicks.filter(b => b.turns <= 0);
    for (const bomb of explodingBombs) {
      for (const mob of (state.monsters?.filter(m => m.alive) || [])) {
        mob.hp = Math.max(0, mob.hp - bomb.dmg);
        if (mob.hp <= 0) checkMobDeath(mob, state, combatLog, true);
      }
      mHp = state.monsters?.[state.targetIndex]?.hp ?? mHp;
      combatLog.push(`💣 BOOM — **${bomb.dmg}** AoE !`);
    }
    state.forBombTicks = state.forBombTicks.filter(b => b.turns > 0);
    if (state.combatOver) {
      state.phase = "replay"; state.mHp = 0; state.pHp = pHp;
      const outcome = await processVictoryMulti(state, player, userId);
      await applyMidasVictoryBonus(state.monsters, outcome, userId, combatLog);
      state.processing = false;
      return showVictoryMulti(msg, state, outcome, player, pHp, maxHp, combatLog, zoneKey);
    }
  }
  // ── Invocateur — les créatures actives attaquent chaque tour ────────────────
  if (player.specialization === 'invocateur' && state.invActiveCreatures.length > 0) {
    const tgtInv = state.monsters?.[state.targetIndex];

    if (state.invFusionActive && state.invFusionStats) {
      // Pacte Ultime — entité fusionnée, une seule attaque avec les stats combinées
      if (tgtInv && tgtInv.alive) {
        const fusionDmg = Math.max(1, state.invFusionStats.atk);
        tgtInv.hp = Math.max(0, tgtInv.hp - fusionDmg);
        mHp = tgtInv.hp;
        combatLog.push(`🌟 **Entité Fusionnée** → **${tgtInv.name}** — **${fusionDmg}** dégâts`);
        if (tgtInv.hp <= 0) checkMobDeath(tgtInv, state, combatLog, false);
      }
      state.invFusionTurns--;
      if (state.invFusionTurns <= 0) {
        state.invFusionActive = false;
        state.invActiveCreatures = (state.invFusionMembers || []).filter(c => c.isAlive);
        state.invFusionMembers = null;
        combatLog.push(`✨ La fusion se dissout — tes créatures reprennent leur forme.`);
      }
    } else {
      for (const creature of [...state.invActiveCreatures]) {
        if (!creature.isAlive) continue;

        if (creature.ability === 'heal_totem') {
          const healAmt = Math.floor(maxHp * 0.08);
          pHp = Math.min(maxHp, pHp + healAmt);
          combatLog.push(`💚 **${creature.name}** → soigne **+${healAmt}** HP !`);
          continue;
        }

        if (!tgtInv || !tgtInv.alive) continue;

        const packBonus = state.invPackInstinct
          ? 1 + (state.invActiveCreatures.filter(c => c.isAlive).length * state.invPackInstinct)
          : 1.0;
        const summonMult = 1 + ((state.itemSummonPower || 0) / 100);

        let creatureDmg;
        if (creature.ignoreDefPct) {
          const defIgnored = Math.floor(tgtInv.def * creature.ignoreDefPct);
          creatureDmg = Math.max(1, Math.floor(creature.atk * creature.atkMult * packBonus * summonMult) - tgtInv.def + defIgnored);
        } else {
          creatureDmg = Math.max(1, Math.floor(creature.atk * creature.atkMult * packBonus * summonMult) - Math.floor(tgtInv.def * 0.5));
        }

        const attacks = creature.doubleAttack ? 2 : (creature.tripleAttackThisTurn ? 3 : 1);
        let totalCreatureDmg = 0;
        for (let i = 0; i < attacks; i++) {
          if (!tgtInv.alive) break;
          tgtInv.hp = Math.max(0, tgtInv.hp - creatureDmg);
          totalCreatureDmg += creatureDmg;
          mHp = tgtInv.hp;
          if (tgtInv.hp <= 0) checkMobDeath(tgtInv, state, combatLog, false);
        }
        creature.tripleAttackThisTurn = false;

        combatLog.push(`✨ **${creature.name}** → **${tgtInv.name}** — **${totalCreatureDmg}** dégâts${attacks > 1 ? ` (×${attacks})` : ''}`);

        if (state.invLinkedRegen) pHp = Math.min(maxHp, pHp + Math.floor(maxHp * 0.03));
        if (creature.ability === 'regen') creature.hp = Math.min(creature.maxHp, creature.hp + Math.floor(creature.maxHp * 0.05));
        if (creature.ability === 'drain') pHp = Math.min(maxHp, pHp + Math.floor(totalCreatureDmg * 0.10));
        if (creature.ability === 'lifesteal') creature.hp = Math.min(creature.maxHp, creature.hp + Math.floor(totalCreatureDmg * 0.15));
        if (creature.ability === 'poison' && tgtInv.alive) { tgtInv.poisonTurns = Math.max(tgtInv.poisonTurns || 0, 3); tgtInv.poisonDmg = (tgtInv.poisonDmg || 0) + 8; }
        if (creature.ability === 'burn' && tgtInv.alive) { tgtInv.burnTurns = Math.max(tgtInv.burnTurns || 0, 2); tgtInv.burnDmg = (tgtInv.burnDmg || 0) + 10; }

        if (creature.tempTurns !== undefined) {
          creature.tempTurns--;
          if (creature.tempTurns <= 0) {
            creature.isAlive = false;
            combatLog.push(`💨 **${creature.name}** disparaît.`);
          }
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
            combatLog.push(`💫 **${c.name}** est ressuscité(e) à 30% HP !`);
          } else {
            c.isAlive = false;
            state.invDeadThisCombat?.add(c.name);
            combatLog.push(`💀 **${c.name}** est détruit(e) !`);
          }
        }
      }
      state.invActiveCreatures = state.invActiveCreatures.filter(c => c.isAlive);
    }

    if (state.combatOver) {
      state.phase = "replay"; state.mHp = 0; state.pHp = pHp;
      const outcome = await processVictoryMulti(state, player, userId);
      await applyMidasVictoryBonus(state.monsters, outcome, userId, combatLog);
      state.processing = false;
      return showVictoryMulti(msg, state, outcome, player, pHp, maxHp, combatLog, zoneKey);
    }
  }
  // ── Barde discorde — monstre se blesse ───────────────────────────────────
  if (state.brdSelfDmgTurns > 0) {
    const selfDmg = Math.floor(mAtk * (state.brdCursedSymphony ? 0.35 : 0.15));
    mHp -= selfDmg;
    if (state.monsters?.[state.targetIndex]) state.monsters[state.targetIndex].hp = Math.max(0, mHp);
    state.brdSelfDmgTurns--;
    const _discTgt = state.monsters?.[state.targetIndex]?.name || base.name || 'Monstre';
    combatLog.push(`😵 **${_discTgt}** — Discorde${state.brdCursedSymphony ? ' [Maudite]' : ''} -**${selfDmg}** HP`);
  }
  // ── DK armure de ténèbres — check en attente d'application côté monstre ──
  // (appliqué lors de l'attaque monstre plus bas)

  // Familier (existant m5)
  if (familiarTurns > 0) {
    const fDmg = Math.floor(atk * familiarAtk) * familiarCount;
    mHp -= fDmg;
    if (state.monsters?.[state.targetIndex]) state.monsters[state.targetIndex].hp = Math.max(0, mHp);
    state.familiarTurns--;
    const _famTgt = state.monsters?.[state.targetIndex]?.name || state.monsterBase?.name || 'Monstre';
    combatLog.push(`🔯 **Familier**${familiarCount > 1 ? ` ×${familiarCount}` : ''} → **${_famTgt}** — **${fDmg}** dégâts`);
    if (mHp <= 0) {
      const dr = handleMobHpZero(mHp, state, combatLog, player.specialization === 'necro');
      if (dr.allDead) {
        state.phase = "replay"; state.mHp = 0; state.pHp = pHp;
        if (state.monsters) {
          const outcome = await processVictoryMulti(state, player, userId);
      await applyMidasVictoryBonus(state.monsters, outcome, userId, combatLog);
          state.processing = false;
          return showVictoryMulti(msg, state, outcome, player, pHp, maxHp, combatLog, zoneKey);
        }
        const outcome = await processVictory(player, base, variant, zoneKey, userId, maxHp, isNamedMonster,
          { goldMult: state.bntGoldBonus||1, xpMult: state.bntXpBonus||1, extraLoot: state.bntExtraLoot||0, regenBonus: getStatBonus(weapon, armor, 'regen', accessory), goldStolen: state.goldStolen||0 }, pHp);
        await processInvocateurPostCombat(player, state, base).catch(err => console.error('[INVOCATEUR] post-combat:', err.message));
        state.processing = false;
        return showVictory(msg, state, outcome, player, base, pHp, maxHp, combatLog, zoneKey);
      } else if (dr.mAtk !== undefined) {
        mHp = dr.mHp; mAtk = dr.mAtk; mDef = dr.mDef; monsterMaxHp = dr.monsterMaxHp;
      }
    }
  }

  if (btn.customId === `atk_flee_${userId}`) {
    const fc =
      variant.key === "normal" ? 0.7 : variant.key === "ancient" ? 0.1 : 0.3;
    if (Math.random() < fc) {
      // Royaume de Midas — fuir coûte 10% de l'or actuel (immédiat, en DB).
      let fleeStealLine = '';
      if (zoneKey === 'midas_kingdom') {
        const { rows: goldRowsFlee } = await pool.query('SELECT gold FROM players WHERE user_id=$1', [userId]);
        const fleeGold = goldRowsFlee[0]?.gold || 0;
        const fleeSteal = Math.floor(fleeGold * 0.10);
        if (fleeSteal > 0) {
          await pool.query('UPDATE players SET gold = GREATEST(0, gold - $1) WHERE user_id=$2', [fleeSteal, userId]);
          fleeStealLine = `\nTu perds **${fleeSteal}** or en fuyant !`;
        }
      }
      await pool.query(
        "UPDATE players SET attacks_used=attacks_used+1 WHERE user_id=$1",
        [userId],
      );
      state.phase = "replay"; state.processing = false;
      return safeEdit(msg, {
        embeds: [new EmbedBuilder().setTitle("🏃 Fuite réussie").setColor(0x95a5a6).setDescription(`Vous fuyez dans les ombres.${fleeStealLine}`)],
        components: [replayRow(zoneKey)],
      });
    }
    combatLog.push(`🏃 Fuite échouée !`);
    state.combatLog = combatLog; state.processing = false;
    state.skillPage = 0;
    return safeEdit(msg, {
      embeds: [buildCombatEmbed(state)],
      components: buildCombatRow(state),
    });
  } else if (btn.customId === `atk_basic_${userId}`) {
    // cold_blood : force un crit
    const coldBloodCrit = state.assColdBlood && state.assNextCritForcedColdBlood;
    if (coldBloodCrit) state.assNextCritForcedColdBlood = false;
    const critBonusExtra = (state.bntMercEye ? 10 : 0) + (state.assMasterAssassin ? 25 : 0);
    const isCrit = coldBloodCrit || Math.random() <
      critChance(
        player.class,
        getStatBonus(weapon, armor, "crit_bonus", accessory) + critBonusExtra,
      );
    const basicIgnoreDef = effIgnoreDef + (state.palBasicReplace ? 10 : 0) + (isCrit && state.assPreciseStrike ? 20 : 0);
    pdmg = calcDamage(atk, mDef, {
      ignoreDef: basicIgnoreDef,
      isCrit,
      critMult: 1.8,
      critDevastation: state.itemCritDev || 0,
    });
    // Paladin basic_attack_replace : ×1.3
    if (state.palBasicReplace) pdmg = Math.floor(pdmg * 1.30);
    // Assassin double_strike : 20% chance ×2
    if (state.assDoubleStrike && Math.random() < 0.20) { pdmg *= 2; turnDesc = '⚔️ Double Frappe — '; }
    // Berserker decapitate : instakill sur crit < 20% HP
    if (state.brsDecapitate && isCrit && mHp / monsterMaxHp < 0.20 && Math.random() < 0.20) { pdmg = mHp; turnDesc = '🗡️ DÉCAPITATION — '; }
    // Condamnation : crits stunnent le monstre (3 charges)
    if (isCrit && state.condemned && state.condemnedTurns > 0) {
      monsterSkipTurns = (monsterSkipTurns || 0) + 1;
      state.monsterSkipTurns = monsterSkipTurns;
      state.condemnedTurns--;
      if (state.condemnedTurns <= 0) state.condemned = false;
      combatLog.push(`⚖️ Condamnation — stun !`);
    }
    // Assassin poisoned_blades : applique poison
    if (state.assPoisonedBlades && pdmg > 0) {
      state.poisonTurns = Math.max(state.poisonTurns || 0, 2);
      state.poisonDmg = Math.max(state.poisonDmg || 0, Math.floor(monsterMaxHp * 0.05));
    }
    state.lastPdmg = pdmg;
    turnDesc += isCrit ? "💥 CRITIQUE — " : "";
  } else if (btn.customId.startsWith("atk_sk_")) {
    const skId = parseSkillIdFromCustomId(btn.customId, 'atk', userId);
    const sk = availSkills.find((s) => s.id === skId);
    const ultExhaustedCheck = state.ultUsed || (state.ultUsesRemaining !== undefined && state.ultUsesRemaining <= 0);
    if (
      !sk ||
      skillCooldowns[skId] > 0 ||
      (skId.endsWith("_ult") && ultExhaustedCheck)
    ) { state.processing = false; return; }
    const pow = skillPower(skId, player.level);
    skillCooldowns[skId] = sk.cooldownTurns;
    // transcendent_boss (Au-delà) — mémorise le dernier sort utilisé pour que
    // Le Transcendant puisse le recopier contre toi à son tour.
    state.lastPlayerSkill = skId;
    if (skId.endsWith("_ult")) {
      state.ultUsed = true;
      state.ultUsesRemaining = Math.max(0, (state.ultUsesRemaining || 1) - 1);
    }
    // Maître des Cérémonies (brd) : cooldown -1 pour les skills bardiques
    if (state.brdCeremonyMaster && skId.startsWith('brd_') && !skId.endsWith('_ult')) {
      skillCooldowns[skId] = Math.max(1, sk.cooldownTurns - 1);
    }
    // Avatar Élémentaire : 30% chance de ne pas consommer le cooldown du skill élémentaire
    if (state.eleAvatarChoice && skId.startsWith('ele_') && Math.random() < 0.30) {
      skillCooldowns[skId] = 0;
    }
    turnDesc = `${sk.emoji} **${sk.name}** — `;
    pdmg = computeSkillDamage(
      skId,
      pow,
      atk,
      mDef,
      effIgnoreDef,
      mHp,
      monsterMaxHp,
      state,
    );
    // Skills utilitaires purs traités dans applySkillSideEffects — pdmg forcé à 0
    const ZERO_DMG_SKILLS = new Set([
      // Nécromancien — invocations et buffs/debuffs purs
      'nec_1','nec_2','nec_3','nec_5','nec_7','nec_ult',
      'nec_poison1','nec_poison2',
      'nec_choice_18a','nec_choice_21a',
      // Forgeur — déploiement, soin et buff purs
      'for_1','for_2','for_4','for_5',
      'for_choice_21a','for_choice_24a',
      // Contrôles/passifs purs
      'brd_choice_24b','rng_choice_21a',
      // Sorts de remplacement — utilitaires purs sans dégât direct
      'nec_rep1',
      'bar_rep1','bar_rep3',
      'rod_rep1','rod_rep5',
      'cha_rep2','cha_rep3',
      'for_rep1','for_rep2','for_rep4','for_rep5',
      'pal_r3',
      // Invocateur — invocations et buffs/debuffs purs (inv_rep1 exclu exprès : dégâts directs)
      'inv_rep2','inv_rep3','inv_rep4',
      'inv_1','inv_2','inv_3','inv_4','inv_5','inv_6','inv_7','inv_8','inv_ult',
      'inv_choice_12a','inv_choice_15a','inv_choice_21a','inv_choice_21b',
    ]);
    if (ZERO_DMG_SKILLS.has(skId)) { pdmg = 0; }
    // rng_5 : instinct de chasse — loup frappe en critique ce tour
    if (skId === 'rng_5' && state.wolfActive) {
      const totalWolves = 1 + (state.wolfExtraTurns > 0 ? (state.wolfExtraCount || 0) : 0);
      pdmg = Math.floor(atk * (state.wolfAtk || 0.25) * 2) * totalWolves;
    }
    // rng_6 : traque — loup frappe 3× ce tour (bonus en plus du tour normal)
    if (skId === 'rng_6' && state.wolfActive) {
      const totalWolves = 1 + (state.wolfExtraTurns > 0 ? (state.wolfExtraCount || 0) : 0);
      pdmg = Math.floor(atk * (state.wolfAtk || 0.25)) * totalWolves * 3;
    }
    // Multiplicateur de maîtrise du sort
    const _mastMult = state.masteryMap?.[skId]?.multiplier ?? 1.0;
    if (_mastMult > 1.0 && pdmg > 0) pdmg = Math.floor(pdmg * _mastMult);
    state.mAtk = mAtk;
    state.pHp = pHp;
    state.mHp = mHp;
    state.poisonTurns = poisonTurns;
    state.poisonDmg = poisonDmg;
    state.burnTurns = burnTurns;
    state.burnDmg = burnDmg;
    state.familiarTurns = familiarTurns;
    state.familiarAtk = familiarAtk;
    state.familiarCount = familiarCount;
    state.immuneTurns = immuneTurns;
    state.monsterSkipTurns = monsterSkipTurns;
    turnDesc += applySkillSideEffects(skId, pow, state, pdmg, skillSpecs);
    mAtk = state.mAtk;
    pHp = state.pHp;
    mHp = state.mHp;
    // Sync mHp si un skill AoE (nec_4, etc.) a modifié mob.hp directement dans state.monsters
    if (state.monsters?.[state.targetIndex]) {
      const tgtAfterSk = state.monsters[state.targetIndex];
      if (tgtAfterSk.hp < mHp) mHp = tgtAfterSk.hp; // prend le minimum (plus de dégâts)
    }
    poisonTurns = state.poisonTurns;
    poisonDmg = state.poisonDmg;
    burnTurns = state.burnTurns;
    burnDmg = state.burnDmg;
    familiarTurns = state.familiarTurns;
    familiarAtk = state.familiarAtk;
    familiarCount = state.familiarCount;
    immuneTurns = state.immuneTurns;
    monsterSkipTurns = state.monsterSkipTurns;
    state.skillCooldowns = skillCooldowns;
    // pendingBonusDmg (ex: eleCatalyst 50% pdmg bonus)
    if (state.pendingBonusDmg) { pdmg += Math.floor(state.pendingBonusDmg || 0); state.pendingBonusDmg = 0; }
    state.lastPdmg = pdmg;
  }

  // Berserker lifesteal
  if (state.brsLifestealTurns > 0 && pdmg > 0) {
    pHp = Math.min(pHp + Math.floor(pdmg * (state.brsLifestealPct || 40) / 100), maxHp);
    state.brsLifestealTurns--;
  }
  // DK vamp_blade : drain 10% des dégâts (×1.40 si dark_lord)
  if (state.dkVampBlade && pdmg > 0) {
    const vampAmt = Math.floor(pdmg * 0.10 * (state.dkDarkLord ? 1.40 : 1));
    pHp = Math.min(pHp + vampAmt, maxHp);
  }
  // DK death_grip : réduit ATK mob de 5%
  if (state.dkDeathGrip && pdmg > 0) {
    const tgtGrip = state.monsters?.[state.targetIndex];
    if (tgtGrip && tgtGrip.alive) { tgtGrip.atk = Math.max(1, Math.floor(tgtGrip.atk * 0.95)); mAtk = tgtGrip.atk; state.mAtk = mAtk; }
    else mAtk = Math.max(1, Math.floor(mAtk * 0.95));
  }
  // Paladin auto_heal_30 : soin automatique sous 30% HP
  if (state.palAutoHeal30 && !state.palAutoHealUsed && pHp / maxHp <= 0.30) {
    const healAmt = Math.floor(maxHp * 0.30 * (state.palHealBoost ? 1.30 : 1));
    pHp = Math.min(pHp + healAmt, maxHp);
    state.palAutoHealUsed = true;
    combatLog.push(`💊 **${_player}** — Auto-Soin +${healAmt} HP`);
  }
  // Barde soothing_melody : soin automatique sous 40% HP
  if (state.brdSoothingMelody && !state.brdMelodyUsed && pHp / maxHp <= 0.40) {
    const melodyAmt = Math.floor(maxHp * 0.30 * (state.palHealBoost ? 1.30 : 1));
    pHp = Math.min(pHp + melodyAmt, maxHp);
    state.brdMelodyUsed = true;
    combatLog.push(`💚 **${_player}** — Mélodie Apaisante +${melodyAmt} HP`);
  }
  // Élémentaliste brûlure spécifique
  if (state.eleBurnTurns > 0) {
    const eleDmg = Math.floor((state.eleBurnDmg || 20) * (1 - effectResist));
    mHp -= eleDmg;
    if (state.monsters?.[state.targetIndex]) state.monsters[state.targetIndex].hp = Math.max(0, mHp);
    state.eleBurnTurns--;
    const _eleBTgt = state.monsters?.[state.targetIndex]?.name || state.monsterBase?.name || 'Monstre';
    combatLog.push(`🔥 **${_eleBTgt}** — brûlure élémentaire **${eleDmg}** dégâts (${state.eleBurnTurns} restant${state.eleBurnTurns !== 1 ? 's' : ''})`);
  }
  // Assassin ombre jumelle : double les dégâts
  if (state.assDoubleTurns > 0 && pdmg > 0) { pdmg *= 2; state.assDoubleTurns--; }

  if (lifesteal > 0 && pdmg > 0 && !btn.customId.includes("m2"))
    pHp = Math.min(pHp + Math.floor((pdmg * lifesteal) / 100), maxHp);

  // Item/enchant rage_fuel : réduit un CD aléatoire de X tour(s) à chaque frappe réussie
  if ((state.itemRageFuel || 0) > 0 && pdmg > 0) {
    const onCdKeys = Object.keys(state.skillCooldowns || {}).filter(k => state.skillCooldowns[k] > 0);
    if (onCdKeys.length) {
      const randKey = onCdKeys[Math.floor(Math.random() * onCdKeys.length)];
      state.skillCooldowns[randKey] = Math.max(0, state.skillCooldowns[randKey] - state.itemRageFuel);
    }
  }

  // Item poison : empoisonne le monstre lors de la première frappe
  const poisonItemVal = getStatBonus(weapon, armor, 'poison', accessory);
  if (poisonItemVal > 0 && !state.itemPoisonApplied && pdmg > 0) {
    poisonTurns = Math.max(poisonTurns, 3);
    poisonDmg = Math.max(poisonDmg, Math.floor(poisonItemVal * (1 + (state.itemPoisonBoost || 0) / 100)));
    state.poisonTurns = poisonTurns;
    state.poisonDmg = poisonDmg;
    state.itemPoisonApplied = true;
  }
  if (poisonTurns > 0) {
    const _poisonHit = Math.floor(poisonDmg * (1 - effectResist));
    mHp -= _poisonHit;
    mHp = Math.max(0, mHp);
    if (state.monsters?.[state.targetIndex]?.alive) state.monsters[state.targetIndex].hp = mHp;
    state.poisonTurns--;
    const _poisTgt = state.monsters?.[state.targetIndex]?.name || state.monsterBase?.name || 'Monstre';
    combatLog.push(`☠️ **${_poisTgt}** — poison **${_poisonHit}** dégâts (${state.poisonTurns} tour${state.poisonTurns !== 1 ? 's' : ''} restant${state.poisonTurns !== 1 ? 's' : ''})`);
    // DK poison_kill_heal : flag si le poison tue
    if (state.dkPoisonKillHeal && mHp <= 0) state.dkPoisonKillFlag = true;
  }
  if (burnTurns > 0) {
    const _burnHit = Math.floor(burnDmg * (1 - effectResist));
    mHp -= _burnHit;
    mHp = Math.max(0, mHp);
    if (state.monsters?.[state.targetIndex]?.alive) state.monsters[state.targetIndex].hp = mHp;
    state.burnTurns--;
    const _burnTgt = state.monsters?.[state.targetIndex]?.name || state.monsterBase?.name || 'Monstre';
    combatLog.push(`🔥 **${_burnTgt}** — brûlure **${_burnHit}** dégâts (${state.burnTurns} tour${state.burnTurns !== 1 ? 's' : ''} restant${state.burnTurns !== 1 ? 's' : ''})`);
  }
  // ── Status effects sur le mob cible (saignement, malédiction) ────────────────
  const statusTgt = state.monsters?.[state.targetIndex];
  if (statusTgt && statusTgt.alive) {
    if (statusTgt.bleedTurns > 0) {
      statusTgt.hp = Math.max(0, statusTgt.hp - (statusTgt.bleedDmg || 10));
      mHp = statusTgt.hp;
      statusTgt.bleedTurns--;
      combatLog.push(`🩸 **${statusTgt.name || 'Monstre'}** — saignement **${statusTgt.bleedDmg || 10}** dégâts (${statusTgt.bleedTurns} restant${statusTgt.bleedTurns !== 1 ? 's' : ''})`);
    }
    if (statusTgt.cursed && (statusTgt.curseTurns || 0) > 0) {
      statusTgt.curseTurns--;
      if (statusTgt.curseTurns <= 0) { statusTgt.cursed = false; statusTgt.curseDmgMult = 1; }
    }
  }
  // ── Multiplicateurs pdmg passifs ─────────────────────────────────────────
  // Paladin execute_scaling : bonus si mHp < 40%
  if (state.palExecuteScaling && mHp / monsterMaxHp < 0.40 && pdmg > 0) {
    const execBonus = Math.floor(pdmg * (1 - mHp / monsterMaxHp) * 0.5);
    pdmg += execBonus;
  }
  // Paladin faith_avatar : skill dmg ×1.25
  if (state.palFaithAvatar && btn.customId.startsWith('atk_sk_') && pdmg > 0) pdmg = Math.floor(pdmg * 1.25);
  // Berserker desperate_combat : ×2 sous 25% HP
  if (state.brsDesperateCombat && pHp / maxHp < 0.25 && pdmg > 0) pdmg = Math.floor(pdmg * 2);
  // Assassin executioner : ×2 si mob < 30% HP
  if (state.assExecutioner && mHp / monsterMaxHp < 0.30 && pdmg > 0) pdmg = Math.floor(pdmg * 2);
  // Ranger coordinated_hunt : ×1.15 si loup actif
  if (state.rngCoordHunt && state.wolfActive && pdmg > 0) pdmg = Math.floor(pdmg * 1.15);
  // Bounty boss_hunter : ×1.30 contre monstres nommés
  if (state.bntBossHunter && isNamedMonster && pdmg > 0) pdmg = Math.floor(pdmg * 1.30);
  // Bounty expertise_double : bnt_7 kill count bonus
  if (state.bntKillCount > 0 && pdmg > 0) {
    const expPct = state.bntExpertiseDouble ? 0.20 : 0.10;
    const expCap = state.bntExpertiseDouble ? 2.0 : 1.0;
    pdmg = Math.floor(pdmg * (1 + Math.min(state.bntKillCount * expPct, expCap)));
  }
  // Cible marquée : +15% dégâts permanent ce combat
  if (state.markedTarget && state.markedBonus > 0 && pdmg > 0) pdmg = Math.floor(pdmg * (1 + state.markedBonus));
  let pdmgEff = Math.floor(pdmg * (1 - effectResist) * ((statusTgt?.cursed && statusTgt?.curseDmgMult) ? statusTgt.curseDmgMult : 1));
  // phase_shield (Au-delà) — le mob est passé intangible pendant son tour
  // précédent (30% chance) : ton attaque de ce tour est totalement annulée.
  // Flag consommé ici (une seule fois), pas de reset séparé nécessaire.
  if (statusTgt?.phaseShieldThisTurn) {
    combatLog.push(`🛡️ **${statusTgt.name}** était en phase — ton attaque est annulée !`);
    pdmgEff = 0;
    statusTgt.phaseShieldThisTurn = false;
  }
  // Trait counter : le monstre riposte si les dégâts > 30 — passe par le même
  // pipeline de partage que le tour normal des monstres (toutes invocations
  // actives, pas seulement le Golem), sinon la riposte touchait pHp directement
  // en bypassant les invocations.
  if ((base.trait === 'counter' || extraTraits?.includes('counter')) && pdmgEff > 30 && mHp > 0) {
    let counterDmg = Math.max(1, Math.floor(calcMobDamage(mAtk, pDef) * 0.6));
    const _ctrName = state.monsters?.[state.targetIndex]?.name || base.name || 'Monstre';
    counterDmg = applyInvocationDamageShare(state, counterDmg, combatLog, _player);
    if (counterDmg > 0) {
      pHp -= counterDmg;
      combatLog.push(`⚔️ **${_ctrName}** contre-attaque → **${_player}** — **${counterDmg}** dégâts`);
    }
  }
  mHp -= pdmgEff;
  // reflect_15 (Au-delà) — renvoie 15% des dégâts encaissés directement au joueur.
  // Vérifie trait ET extraTraits — certains monstres "beyond" cumulent
  // plusieurs mécaniques (ex: phase_shield + regen_15 + reflect_15).
  if ((statusTgt?.trait === 'reflect_15' || statusTgt?.extraTraits?.includes('reflect_15')) && pdmgEff > 0) {
    const reflected = Math.floor(pdmgEff * 0.15);
    pHp = Math.max(0, pHp - reflected);
    combatLog.push(`🔄 **${statusTgt.name}** renvoie **${reflected}** dégâts !`);
  }

  // ── AoE skills : applique pdmg aux autres mobs vivants ────────────────────
  const AOE_SKILLS = ['w4', 'a3', 'a6', 'ele_2', 'ele_7', 'a_ult', 'm6'];
  const skIdUsed = btn.customId.startsWith('atk_sk_') ? parseSkillIdFromCustomId(btn.customId, 'atk', userId) : null;
  // Élémentaliste storm_mastered : garantit que les AoE touchent tous les mobs (no random skip)
  const eleAoeHitAll = state.eleStormMastered;
  if (state.monsters && skIdUsed && AOE_SKILLS.includes(skIdUsed) && pdmgEff > 0) {
    for (const mob of state.monsters) {
      if (mob.alive && mob.id !== (state.targetIndex ?? 0)) {
        if (!eleAoeHitAll && (skIdUsed === 'ele_2' || skIdUsed === 'ele_7') && Math.random() < 0.20) continue;
        mob.hp = Math.max(0, mob.hp - pdmgEff);
        if (mob.hp <= 0) { mob.alive = false; combatLog.push(`💥 AoE → **${mob.name}** — vaincu !`); }
        else combatLog.push(`💥 AoE → **${mob.name}** — **${pdmgEff}** dégâts`);
      }
    }
  }
  // Berserker whirlwind : attaque basique splash à 60%
  if (state.brsWhirlwind && btn.customId === `atk_basic_${userId}` && pdmgEff > 0 && state.monsters) {
    const whirlDmg = Math.floor(pdmgEff * 0.60);
    for (const mob of state.monsters) {
      if (mob.alive && mob.id !== (state.targetIndex ?? 0)) {
        mob.hp = Math.max(0, mob.hp - whirlDmg);
        if (mob.hp <= 0) { mob.alive = false; combatLog.push(`🌪️ Tourbillon → **${mob.name}** — vaincu !`); }
        else combatLog.push(`🌪️ Tourbillon → **${mob.name}** — **${whirlDmg}** dégâts`);
      }
    }
  }

  // ── Écriture mHp vers la cible courante + résurrection ────────────────────
  if (state.monsters?.[state.targetIndex]) state.monsters[state.targetIndex].hp = Math.max(0, mHp);
  if (
    mHp <= 0 &&
    (base.trait === "resurrection" || extraTraits?.includes("resurrection")) &&
    !resurrected
  ) {
    mHp = Math.floor(monsterMaxHp * 0.3);
    if (state.monsters?.[state.targetIndex]) { state.monsters[state.targetIndex].hp = mHp; state.monsters[state.targetIndex].alive = true; }
    state.resurrected = true;
    combatLog.push(`☠️ **Résurrection !** ${state.monsterBase?.name || 'Monstre'} revient à ${mHp} HP`);
  }

  // ── PNJ allié attaque ─────────────────────────────────────────────────────
  if (state.npcAlly && mHp > 0) {
    const npcBrdMult = (state.brdWarChant && state.brdAtkBuffTurns > 0) ? (1 + (state.brdAtkBuff || 0) / 100) : 1;
    const npcDmg = Math.floor(state.npcAlly.atk * (0.7 + Math.random() * 0.6) * npcBrdMult);
    mHp = Math.max(0, mHp - npcDmg);
    if (state.monsters?.[state.targetIndex]) state.monsters[state.targetIndex].hp = mHp;
    const attackLine = state.npcAlly.dialogue_attack[
      Math.floor(Math.random() * state.npcAlly.dialogue_attack.length)
    ];
    combatLog.push(`${state.npcAlly.emoji} ${attackLine} **(${npcDmg} dégâts)**`);
  }

  // ── Check victoire multi-mob ───────────────────────────────────────────────
  if (mHp <= 0) {
    // DK poison_kill_heal : soin 30% si poison a tué
    if (state.dkPoisonKillFlag) {
      const pkHeal = Math.floor(maxHp * 0.30 * (state.dkDarkLord ? 1.40 : 1));
      pHp = Math.min(pHp + pkHeal, maxHp);
      state.dkPoisonKillFlag = false;
      combatLog.push(`☠️ **${_player}** draine par le Poison — +${pkHeal} HP !`);
    }
    // DK soul_harvest : immunité 1 tour au kill
    if (state.dkSoulHarvest) { state.immuneTurns = Math.max(state.immuneTurns || 0, 1); immuneTurns = state.immuneTurns; }
    // Bounty bnt_7 expertise : incrémenter kill count
    state.bntKillCount = (state.bntKillCount || 0) + 1;
    // Élémentaliste chain_explosion : si cible brûlée/gelée, deal 50% ATK à un autre mob vivant
    if (state.eleChainExplosion && (state.eleBurnTurns > 0 || state.eleFreeze > 0) && state.monsters) {
      const otherMobs = state.monsters.filter(m => m.alive && m.id !== (state.targetIndex ?? 0));
      if (otherMobs.length > 0) {
        const chainTgt = otherMobs[Math.floor(Math.random() * otherMobs.length)];
        const chainDmg = Math.floor(baseAtk * 0.50);
        chainTgt.hp = Math.max(0, chainTgt.hp - chainDmg);
        combatLog.push(`💥 Explosion en Chaîne → **${chainTgt.name}** — **${chainDmg}** dégâts`);
      }
    }
    // Bounty reinforced_contract : elite kill → +1 loot
    if (state.bntAutoEliteContract) {
      const deadMob = state.monsters?.[state.targetIndex];
      if (deadMob?.variantRef?.isElite) state.bntExtraLoot = (state.bntExtraLoot || 0) + 1;
    }
    // Assassin cold_blood : prochain atk_basic sera un crit
    if (state.assColdBlood) state.assNextCritForcedColdBlood = true;
    const deathResult = handleMobHpZero(mHp, state, combatLog, player.specialization === 'necro');
    if (deathResult.allDead) {
      state.phase = "replay"; state.mHp = 0; state.pHp = pHp;
      if (state.monsters) {
        const outcome = await processVictoryMulti(state, player, userId);
      await applyMidasVictoryBonus(state.monsters, outcome, userId, combatLog);
        state.processing = false;
        return showVictoryMulti(msg, state, outcome, player, pHp, maxHp, combatLog, zoneKey);
      }
      const outcome = await processVictory(player, base, variant, zoneKey, userId, maxHp, isNamedMonster,
        { goldMult: (state.bntGoldBonus||1)*(state.bntLootMult||1), xpMult: state.bntXpBonus||1, extraLoot: state.bntExtraLoot||0, regenBonus: getStatBonus(weapon, armor, 'regen', accessory), goldStolen: state.goldStolen||0, goldBossTriple: state.bntLegendaryBounty && isNamedMonster }, pHp);
      await processInvocateurPostCombat(player, state, base).catch(err => console.error('[INVOCATEUR] post-combat:', err.message));
      state.processing = false;
      return showVictory(msg, state, outcome, player, base, pHp, maxHp, combatLog, zoneKey);
    } else if (deathResult.mAtk !== undefined) {
      mHp = deathResult.mHp; mAtk = deathResult.mAtk; mDef = deathResult.mDef; monsterMaxHp = deathResult.monsterMaxHp;
      state.mHp = mHp; state.mAtk = mAtk; state.mDef = mDef; state.monsterMaxHp = monsterMaxHp;
    }
  }

  // Paladin pal_6 : résurrection joueur (supporte palResurrectCount)
  if (pHp <= 0 && (state.palResurrectCount || 1) > (state.palResurrectUsed || 0)) {
    const palSk = state.availSkills?.find(s => s.id === "pal_6");
    if (palSk && palSk.unlockLevel <= player.level) {
      pHp = Math.floor(maxHp * 0.40 * (state.palHealBoost ? 1.30 : 1));
      state.palResurrectUsed = (state.palResurrectUsed || 0) + 1;
      state.palResurrected = true;
      combatLog.push(`🕊️ **${_player}** — Résurrection Divine ! +${pHp} HP (${state.palResurrectUsed}/${state.palResurrectCount})`);
    }
  }

  // Résistance passive guerrier : DEF bonus cumulé
  const isWarriorClass = player.class === 'warrior';
  const resistanceBonus = isWarriorClass ? 1 + (state.resistanceStacks || 0) * 0.03 : 1;
  // Item/enchant adaptive_armor : DEF bonus croissant avec les HP manquants
  const hpMissingPct = maxHp > 0 ? Math.max(0, 1 - pHp / maxHp) : 0;
  const adaptiveArmorBonus = Math.floor(pDef * ((state.itemAdaptiveArmor || 0) / 100) * hpMissingPct);
  const effectivePDef = Math.floor(pDef * resistanceBonus) + adaptiveArmorBonus;

  // ── Attaque monstre(s) ─────────────────────────────────────────────────────
  let mdmg = 0;
  if (monsterSkipTurns > 0) {
    monsterSkipTurns--; state.monsterSkipTurns = monsterSkipTurns;
  } else {
    // Itération sur tous les mobs vivants (multi-mob)
    const attackingMobs = state.monsters ? state.monsters.filter(m => m.alive) : [{ atk: mAtk, def: mDef, hp: mHp, maxHp: monsterMaxHp, trait: base.trait, skillName: base.skill_name, skillDmgMult: base.skill_dmg_mult, skillCooldown: base.skill_cooldown, currentSkillCd: monsterSkillCd, emoji: base.emoji||'👹', name: base.name, isProxy: true }];
    for (const mob of attackingMobs) {
      const _mName = mob.name || base.name || 'Monstre';
      // Terror (Chevalier Noir) — 20% chance skip
      if (!mob.isProxy && mob.skipNextTurn) { mob.skipNextTurn = false; combatLog.push(`😱 **${_mName}** — sous Terreur, rate ce tour`); continue; }
      // Domination (Seigneur des Morts) — attaque un allié aléatoire
      if (!mob.isProxy && mob.dominated && state.monsters) {
        mob.dominated = false;
        const allies = state.monsters.filter(m => m.alive && m !== mob);
        if (allies.length > 0) {
          const victim = allies[Math.floor(Math.random() * allies.length)];
          const selfHit = Math.max(1, Math.floor(mob.atk * 0.5));
          victim.hp = Math.max(0, victim.hp - selfHit);
          if (victim.hp <= 0) checkMobDeath(victim, state, combatLog, player.specialization === 'necro');
          combatLog.push(`👑 **${_mName}** (Dominé) → **${victim.name}** — **${selfHit}** dégâts`);
          continue;
        }
      }
      // ── Zones 30+ — mécaniques de début de tour monstre ──────────────────────
      // Scopées à !mob.isProxy : le combat interactif passe toujours par le
      // tableau state.monsters (voir processVictoryMulti, 3 sessions plus tôt),
      // le chemin "proxy" mono-mob est du code mort qui ne peut de toute façon
      // pas porter d'état persistant (curseTurns/baseAtk/midasTouches) d'un
      // tour à l'autre puisqu'il est reconstruit à neuf à chaque tour.
      if (!mob.isProxy) {
        if (mob.trait === 'absorption_invoc') {
          let absorbed = null;
          if (state.necUndeads?.length) {
            const victim = state.necUndeads.shift();
            absorbed = _UNDEAD_LABEL[victim.role] || victim.role || 'un mort-vivant';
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
          combatLog.push(absorbed
            ? `🌑 **${_mName}** absorbe **${absorbed}** dans le vide !`
            : `🌑 **${_mName}** scrute le vide... rien à absorber.`);
        }

        if (mob.trait === 'malediction_croissante') {
          mob.curseTurns = (mob.curseTurns || 0) + 1;
          mob.atk = Math.floor((mob.baseAtk || mob.atk) * (1 + mob.curseTurns * 0.10));
          combatLog.push(`😈 **${_mName}** gagne +10% ATK ! (×${mob.curseTurns} stacks → ATK: ${mob.atk})`);
        }

        if (mob.trait === 'eradicator' && state.turn === 1) {
          const destroyed = [];
          if (state.necUndeads?.length) { destroyed.push(`${state.necUndeads.length} mort(s)-vivant(s)`); state.necUndeads = []; }
          if (state.forTurrets?.length) { destroyed.push(`${state.forTurrets.length} tourelle(s)`); state.forTurrets = []; }
          if (state.invActiveCreatures?.length) { destroyed.push(...state.invActiveCreatures.map(c => c.name)); state.invActiveCreatures = []; }
          if (state.wolfActive) { destroyed.push('le loup'); state.wolfActive = false; }
          if (destroyed.length) combatLog.push(`💀 **${_mName}** annihile : ${destroyed.join(', ')} !`);
        }

        if ((mob.trait === 'regen_15' || mob.extraTraits?.includes('regen_15')) && mob.hp > 0) {
          const regenAmt = Math.floor(mob.maxHp * 0.15);
          mob.hp = Math.min(mob.maxHp, mob.hp + regenAmt);
          combatLog.push(`💚 **${_mName}** régénère **${regenAmt}** HP !`);
        }

        if ((mob.trait === 'phase_shield' || mob.extraTraits?.includes('phase_shield')) && Math.random() < 0.30) {
          mob.phaseShieldThisTurn = true;
          combatLog.push(`🛡️ **${_mName}** entre en phase — ta prochaine attaque sera annulée !`);
        }

        if (mob.trait === 'midas_king') {
          mob.midasTouches = (mob.midasTouches || 0) + 1;
          mob.atk = Math.floor((mob.baseAtk || mob.atk) * (1 + mob.midasTouches * 0.05));
          const touched = ['ton arme', 'ton armure', 'ton accessoire'][Math.floor(Math.random() * 3)];
          combatLog.push(`👑 **${_mName}** touche ${touched} — +5% ATK (total +${mob.midasTouches * 5}%) !`);
        }
      }

      let mobAtk = mob.isProxy ? ((base.trait === "enrage" || extraTraits?.includes("enrage")) && mHp/monsterMaxHp < 0.5 ? Math.floor(mAtk*2) : mAtk) : ((mob.trait === "enrage") && mob.hp/mob.maxHp < 0.5 ? Math.floor(mob.atk*2) : mob.atk);
      let mobMdmg = 0, mobLabel = "";
      // Skill du mob
      if (mob.isProxy) {
        if (isNamedMonster && extraSkills?.length > 0 && state.turn % (extraSkills[0].cooldown||3) === 0) {
          const esk = extraSkills[Math.floor(state.turn/3) % extraSkills.length];
          mobMdmg = Math.max(1, Math.floor(calcMobDamage(mobAtk, effectivePDef) * esk.dmgMult));
          mobLabel = ` ${esk.emoji} **${esk.name}**`;
        } else if (monsterSkillCd === 0 && base.skill_name && base.skill_dmg_mult) {
          mobMdmg = Math.max(1, Math.floor(calcMobDamage(mobAtk, effectivePDef) * base.skill_dmg_mult));
          mobLabel = ` ${base.skill_emoji||'⚡'} **${base.skill_name}**`;
          state.monsterSkillCd = base.skill_cooldown||3; monsterSkillCd = state.monsterSkillCd;
        } else { mobMdmg = Math.max(1, calcMobDamage(mobAtk, effectivePDef)); }
      } else {
        if (mob.currentSkillCd === 0 && mob.skillName && mob.skillDmgMult) {
          mobMdmg = Math.max(1, Math.floor(calcMobDamage(mobAtk, effectivePDef) * mob.skillDmgMult));
          mobLabel = ` ⚡ **${mob.skillName}**`;
          mob.currentSkillCd = mob.skillCooldown || 3;
        } else { mobMdmg = Math.max(1, calcMobDamage(mobAtk, effectivePDef)); }
        if (mob.currentSkillCd > 0) mob.currentSkillCd--;
      }
      // Bonus de dégâts (variante élite doubleAtk / trait double_attack) — repliés
      // dans mobMdmg AVANT le pipeline d'absorb/tank (golem, immunité, etc.) au
      // lieu de toucher pHp directement, sinon le Golem de Pierre (et les autres
      // tanks) n'absorbaient que le coup de base et le joueur encaissait quand
      // même ce bonus en plus — c'était visible comme "dégâts simultanés".
      if (variant.doubleAtk) { const d2 = Math.max(1, calcMobDamage(mobAtk, effectivePDef)); mobMdmg += d2; }
      if ((mob.isProxy ? (base.trait === "double_attack" && mHp / monsterMaxHp > 0.5) : mob.trait === "double_attack" && mob.hp / mob.maxHp > 0.5)) {
        const d2b = Math.max(1, calcMobDamage(mobAtk, pDef)); mobMdmg += d2b;
      }

      // ── ESQUIVE (Disparition ass_2) — vérifié EN PREMIER avant tout absorb ──
      if (state.assEvadePending) {
        const counter = Math.floor(calcDamage(atk, mDef, { ignoreDef: effIgnoreDef }) * 1.5);
        mHp = Math.max(0, mHp - counter);
        if (state.monsters?.[state.targetIndex]?.alive) state.monsters[state.targetIndex].hp = mHp;
        // lingering_shadow / total_evasion : gestion des charges
        if (state.assTotalEvasion) {
          // total_evasion : garde assEvadePending pour les mobs suivants, clear après boucle
        } else {
          state.assEvadeCharges = (state.assEvadeCharges || 1) - 1;
          if ((state.assEvadeCharges || 0) <= 0) state.assEvadePending = false;
        }
        combatLog.push(`💨 **${_player}** esquive **${_mName}** et contre — **${counter}** dégâts`);
        continue;
      }
      // Assassin sharp_reflexes : 15% chance esquive passive
      if (state.assSharpReflexes && Math.random() < 0.15) {
        combatLog.push(`👁️ **${_player}** esquive **${_mName}** (Réflexes Aiguisés)`);
        continue;
      }
      // Ranger wolf_intercept : 20% chance d'interception si loup actif
      if (state.rngWolfIntercept && state.wolfActive && Math.random() < 0.20) {
        combatLog.push(`🐺 **Loup** intercepte **${_mName}**`);
        continue;
      }
      // Barde stage_presence : 25% chance mob rate
      if (state.brdStagePresence && Math.random() < 0.25) {
        combatLog.push(`🌟 **${_mName}** rate (Présence Scénique)`);
        continue;
      }
      // Aveugle (Lumière Aveuglante / pal_3) : 50% chance de rater
      if (state.monsterBlindTurns > 0) {
        if (mob.isProxy) state.monsterBlindTurns--; // décrémenter une seule fois (proxy = mob unique)
        if (Math.random() < 0.50) {
          combatLog.push(`👁️ **${_mName}** rate (Aveuglé)`);
          continue;
        }
      }

      // ── Réductions/absorb (seulement si pas esquivé) ────────────────────────
      if (absorbUsed) {
        const absorbed = mobMdmg - Math.floor(mobMdmg * (1 - (state.absorbPct||60)/100));
        mobMdmg = Math.floor(mobMdmg * (1 - (state.absorbPct||60)/100));
        state.absorbUsed = false;
        mobLabel += ' [Bouclier]';
        // Paladin shield_reflect : renvoie 50% absorbé comme dégâts
        if (state.palShieldReflect && absorbed > 0) {
          const reflectDmg = Math.floor(absorbed * 0.50);
          const tgtRefl = state.monsters?.[state.targetIndex];
          if (tgtRefl && tgtRefl.alive) { tgtRefl.hp = Math.max(0, tgtRefl.hp - reflectDmg); mHp = tgtRefl.hp; }
          else mHp = Math.max(0, mHp - reflectDmg);
          mobLabel += ` [Reflet ${reflectDmg}]`;
        }
      }
      if (state.itemAbsorbPct > 0 && !state.itemAbsorbUsed) { mobMdmg = Math.floor(mobMdmg * (1 - state.itemAbsorbPct/100)); state.itemAbsorbUsed = true; mobLabel += ` [Absorb-${state.itemAbsorbPct}%]`; }
      if ((mob.isProxy ? (base.trait === 'gold_steal' || extraTraits?.includes('gold_steal')) : mob.trait === 'gold_steal') && mobMdmg > 0) { const stolen = Math.floor(Math.random()*5)+3; state.goldStolen=(state.goldStolen||0)+stolen; mobLabel+=` [Vole ${stolen}💰]`; }
      // gold_steal_pct (Royaume de Midas) — vol immédiat en DB d'un % de l'or
      // ACTUEL du joueur, distinct de gold_steal ci-dessus qui vole un montant
      // fixe déduit de la récompense de fin de combat (state.goldStolen).
      if (!mob.isProxy && mob.trait === 'gold_steal_pct' && mobMdmg > 0) {
        const { rows: goldRowsMidas } = await pool.query('SELECT gold FROM players WHERE user_id = $1', [userId]);
        const currentGoldMidas = goldRowsMidas[0]?.gold || 0;
        const stealPct = Math.random() * 0.10 + 0.05; // 5-15%
        const stolenMidas = Math.floor(currentGoldMidas * stealPct);
        if (stolenMidas > 0) {
          await pool.query('UPDATE players SET gold = GREATEST(0, gold - $1) WHERE user_id = $2', [stolenMidas, userId]);
          combatLog.push(`💰 **${_mName}** vous vole **${stolenMidas}** or !`);
        }
      }
      if (state.absorbTurns > 0 && mob === attackingMobs[0]) { mobMdmg = Math.floor(mobMdmg * 0.25); state.absorbTurns--; mobLabel += ' [Bouclier Pal]'; }
      if (state.dmgReduceTurns > 0 && mob === attackingMobs[0]) { mobMdmg = Math.floor(mobMdmg * (1-(state.dmgReducePct||40)/100)); state.dmgReduceTurns--; }
      if (state.dkConvertTurns > 0 && mob === attackingMobs[0]) { const healed=Math.floor(mobMdmg*(state.dkConvertPct||50)/100); pHp=Math.min(pHp+healed*(state.dkDarkLord?1.40:1),maxHp); state.dkConvertTurns--; mobLabel+=` [Drain +${healed}]`; }
      if (state.brdMissTurns > 0) { if (Math.random() < 0.5) { mobMdmg=0; mobLabel+=' [Raté]'; } state.brdMissTurns--; }
      if (immuneTurns > 0) { mobMdmg = 0; state.immuneTurns--; mobLabel += ' [Immunité]'; }
      // Paladin sanctuary : -15% dégâts permanents
      if (state.palSanctuary && mobMdmg > 0) mobMdmg = Math.floor(mobMdmg * 0.85);
      // Berserker thick_skin : -20% dégâts reçus
      if (state.brsThickSkin && mobMdmg > 0) mobMdmg = Math.floor(mobMdmg * 0.80);
      // Élémentaliste mana_shield : -25% dégâts
      if (state.eleManaShield && mobMdmg > 0) mobMdmg = Math.floor(mobMdmg * 0.75);
      // Élémentaliste overheat : +5% dégâts reçus
      if (state.eleOverheat && mobMdmg > 0) mobMdmg = Math.floor(mobMdmg * 1.05);
      // Ranger symbiosis : -15% si loup actif
      if (state.rngSymbiosis && state.wolfActive && mobMdmg > 0) mobMdmg = Math.floor(mobMdmg * 0.85);
      // DK spectral_armor : 20% chance d'éviter
      if (state.dkSpectralArmor && mobMdmg > 0 && Math.random() < 0.20) { mobLabel += ' [Armure Spectrale]'; mobMdmg = 0; }
      // Item/enchant mana_shield : 25% chance d'absorber X% des dégâts + réduit un CD aléatoire de 1 tour
      if ((state.itemManaShield || 0) > 0 && mobMdmg > 0 && Math.random() < 0.25) {
        const shielded = Math.floor(mobMdmg * (state.itemManaShield / 100));
        mobMdmg -= shielded;
        mobLabel += ` [Bouclier Runique -${shielded}]`;
        const onCdKeys = Object.keys(state.skillCooldowns || {}).filter(k => state.skillCooldowns[k] > 0);
        if (onCdKeys.length) {
          const randKey = onCdKeys[Math.floor(Math.random() * onCdKeys.length)];
          state.skillCooldowns[randKey] = Math.max(0, state.skillCooldowns[randKey] - 1);
        }
      }

      // Nécro tank (squelette / squelette guerrier) absorbe un coup
      const tankSkel = state.necUndeads?.find(u => (u.role === 'skeleton' || u.role === 'skeleton_warrior') && u.shieldReady);
      if (tankSkel && mobMdmg > 0) {
        tankSkel.shieldCount = (tankSkel.shieldCount || 1) - 1;
        if (tankSkel.shieldCount <= 0) tankSkel.shieldReady = false;
        tankSkel.hp = Math.max(0, tankSkel.hp - mobMdmg);
        combatLog.push(`🦴 **${_UNDEAD_LABEL[tankSkel.role] || tankSkel.role}** absorbe **${mobMdmg}** dégâts pour **${_player}**${tankSkel.hp <= 0 ? ' — détruit' : ''}`);
        if (tankSkel.hp <= 0) {
          // Squelette Guerrier riposte
          if (tankSkel.role === 'skeleton_warrior') {
            const riposte = Math.floor((state.baseAtk||10) * 0.30);
            if (state.monsters?.[state.targetIndex]?.alive) {
              state.monsters[state.targetIndex].hp = Math.max(0, state.monsters[state.targetIndex].hp - riposte);
              mHp = state.monsters[state.targetIndex].hp;
            }
            const _rpTgt = state.monsters?.[state.targetIndex]?.name || state.monsterBase?.name || 'Monstre';
            combatLog.push(`🦴 **Squelette Guerrier** → **${_rpTgt}** riposte — **${riposte}** dégâts !`);
          }
          const wasAlive = state.necUndeads.includes(tankSkel);
          state.necUndeads = state.necUndeads.filter(u => u !== tankSkel);
          if (wasAlive) {
            state.necDeathBonus = (state.necDeathBonus || 0) + 1;
            for (const a of state.necUndeads) a.atkMult = (a.atkMult || 1) + 0.12;
          }
        }
        mobMdmg = 0;
      }
      // Nécro chevalier noir absorbe 20%
      const knight = state.necUndeads?.find(u => u.role === 'black_knight');
      if (knight && mobMdmg > 0) {
        const abs = Math.floor(mobMdmg * (knight.absorbPct || 0.20));
        knight.hp = Math.max(0, knight.hp - abs); mobMdmg -= abs;
        if (knight.hp <= 0) {
          const wasAlive2 = state.necUndeads.includes(knight);
          state.necUndeads = state.necUndeads.filter(u => u !== knight);
          if (wasAlive2) {
            state.necDeathBonus = (state.necDeathBonus || 0) + 1;
            for (const a of state.necUndeads) a.atkMult = (a.atkMult || 1) + 0.12;
          }
        }
      }
      // Nécro squelette permanent — 30% chance d'absorber un coup
      const permSkel = state.necUndeads?.find(u => u.role === 'perm_skeleton' && u.hp > 0);
      if (permSkel && Math.random() < (permSkel.shieldChance || 0.30) && mobMdmg > 0) {
        permSkel.hp = Math.max(0, permSkel.hp - mobMdmg);
        combatLog.push(`🦴 **Squelette Gardien** absorbe **${mobMdmg}** dégâts pour **${_player}**${permSkel.hp <= 0 ? ' — détruit' : ''}`);
        if (permSkel.hp <= 0) {
          state.necUndeads = state.necUndeads.filter(u => u !== permSkel);
          state.necDeathBonus = (state.necDeathBonus || 0) + 1;
          for (const a of state.necUndeads) a.atkMult = (a.atkMult || 1) + 0.12;
        }
        mobMdmg = 0;
      }
      // Partage de dégâts — tank (Golem/squelette) 100%, sinon toutes les
      // invocations actives (tourelles, créatures, loup) absorbent 25% chacune.
      mobMdmg = applyInvocationDamageShare(state, mobMdmg, combatLog, _player);
      // Invocateur — Lien Vital : redirige 20% des dégâts vers les créatures actives ce tour
      if (state.invLienVital && mobMdmg > 0 && state.invActiveCreatures?.length) {
        const redirected = Math.floor(mobMdmg * 0.20);
        const share = Math.floor(redirected / state.invActiveCreatures.length);
        for (const c of state.invActiveCreatures) c.hp = Math.max(0, c.hp - share);
        mobMdmg -= redirected;
        combatLog.push(`💞 Lien Vital — **${redirected}** dégâts répartis sur tes créatures !`);
      }
      if (state.invLienVital) state.invLienVital = false; // effet limité à ce tour

      // Forgeur — Blindage Renforcé : les tourelles absorbent 15% des dégâts
      if (state.forArmorPlating && state.forTurrets.length > 0 && mobMdmg > 0) {
        const armorAbs = Math.floor(mobMdmg * 0.15);
        mobMdmg = Math.max(0, mobMdmg - armorAbs);
        mobLabel += ` [Blindage -${armorAbs}]`;
      }
      // Forgeur — Bouclier Mécanique
      if (state.forArmorActive && mobMdmg > 0) {
        mobMdmg = Math.floor(mobMdmg * (1 - (state.forArmorAbsorbPct || 40) / 100));
        state.forArmorActive = false;
        mobLabel += ' [Bouclier Mécanique]';
      }

      if (thorns > 0 && mob.isProxy) mHp = Math.max(0, mHp - Math.floor((mobMdmg * thorns)/100));
      if ((mob.isProxy ? (base.trait==="lifesteal"||extraTraits?.includes("lifesteal")) : mob.trait==="lifesteal") && mob.isProxy)
        mHp = Math.min(mHp + Math.floor(mobMdmg*0.25), monsterMaxHp);
      pHp -= mobMdmg; mdmg += mobMdmg;
      const _mobLogTag = mobLabel.trim() ? ` ${mobLabel.trim()}` : '';
      if (mobMdmg > 0) combatLog.push(`${mob.emoji} **${_mName}** → **${_player}** — **${mobMdmg}** dégâts${_mobLogTag}`);
      else if (_mobLogTag) combatLog.push(`${mob.emoji} **${_mName}** → **${_player}** — Bloqué${_mobLogTag}`);
      // transcendent_boss (Au-delà) — copie le dernier sort du joueur et le lui
      // inflige, après son attaque normale. Rien au tour 1 (aucun sort encore
      // joué) ; les sorts sans dégât direct (heals/buffs purs) ne déclenchent
      // rien (skillDmg <= 0), conforme au comportement demandé.
      if (!mob.isProxy && mob.trait === 'transcendent_boss' && state.lastPlayerSkill && state.turn > 1 && pHp > 0) {
        try {
          const transPow = skillPower(state.lastPlayerSkill, player.level);
          const skillDmg = computeSkillDamage(state.lastPlayerSkill, transPow, mob.atk, effectivePDef, 0, pHp, maxHp, state);
          if (skillDmg > 0) {
            pHp = Math.max(0, pHp - skillDmg);
            const skDef = availSkills.find(s => s.id === state.lastPlayerSkill);
            combatLog.push(`✨ **${_mName}** copie **${skDef?.name || state.lastPlayerSkill}** — **${skillDmg}** dégâts sur toi !`);
          }
        } catch (err) {
          console.error('[TRANSCENDENT] Erreur copie sort:', err.message);
        }
      }
      if (isWarriorClass && mobMdmg > 0 && immuneTurns <= 0) {
        if ((state.resistanceStacks||0) < (state.maxResistanceStacks||5)) state.resistanceStacks = (state.resistanceStacks||0)+1;
      }
      // Berserker rage_stack : incrémente frénésie
      if (state.brsRageStack && mobMdmg > 0) state.brsFrenzyStacks = (state.brsFrenzyStacks || 0) + 1;
      // Paladin crit_counter : 25% chance de contre-attaque
      if (state.palCritCounter && mobMdmg > 0) {
        if (Math.random() < 0.25) {
          const ccDmg = Math.floor(atk * 0.80);
          const tgtCC = state.monsters?.[state.targetIndex];
          if (tgtCC && tgtCC.alive) { tgtCC.hp = Math.max(0, tgtCC.hp - ccDmg); mHp = tgtCC.hp; }
          else mHp = Math.max(0, mHp - ccDmg);
          const _ccTgt = state.monsters?.[state.targetIndex]?.name || state.monsterBase?.name || 'Monstre';
          combatLog.push(`⚡ **${_player}** contre-crit **${_ccTgt}** — **${ccDmg}** dégâts !`);
        }
      }
      // Bounty survival_instinct : 20% chance de survivre
      if (state.bntSurvivalInstinct && pHp <= 0) {
        if (Math.random() < 0.20) { pHp = 1; mobMdmg = 0; mobLabel += ' [Survie Instinct]'; }
      }
      if (pHp <= 0) break;
    }
    // Total évasion : clear assEvadePending après la boucle complète
    if (state.assTotalEvasion && state.assEvadePending) {
      state.assEvadeCharges = (state.assEvadeCharges || 1) - 1;
      if ((state.assEvadeCharges || 0) <= 0) state.assEvadePending = false;
    }
    // Safety sweep : tout mob à 0 HP et alive=true (ass_2 counter, etc.) → mort propre
    if (state.monsters) {
      const isNecroSweep = player.specialization === 'necro';
      for (const mob of state.monsters) {
        if (mob.hp <= 0 && mob.alive) checkMobDeath(mob, state, combatLog, isNecroSweep);
      }
    }
    // Ranger wild_regen : soin si loup attaque ce tour
    if (state.wolfActive && state.rngWildRegen) pHp = Math.min(pHp + Math.floor(maxHp * 0.05), maxHp);
  }

  // ── Log joueur (action + dégâts) ─────────────────────────────────────────
  {
    const _tgtNow = state.monsters?.[state.targetIndex] || state.monsterBase;
    const _tgtNameNow = _tgtNow?.name || 'Monstre';
    if (btn.customId.startsWith('atk_sk_')) {
      // Sort : "✨ player utilise emoji **Nom** — effets"
      const _td = turnDesc.trimEnd().replace(/\s*—\s*$/, '');
      if (_td) combatLog.push(`✨ **${_player}** utilise ${_td}`);
      if (pdmg > 0) combatLog.push(`⚔️ **${_player}** → **${_tgtNameNow}** — **${pdmg}** dégâts`);
    } else if (btn.customId === `atk_basic_${userId}`) {
      if (pdmg > 0) {
        const _crit = turnDesc.includes('CRITIQUE') ? ' 💥' : '';
        const _dbl  = turnDesc.includes('Double Frappe') ? ' (Double Frappe)' : '';
        const _dec  = turnDesc.includes('DÉCAPITATION') ? ' 🗡️' : '';
        combatLog.push(`⚔️ **${_player}** → **${_tgtNameNow}** — **${pdmg}** dégâts${_crit}${_dbl}${_dec}`);
      }
    }
  }
  // ── Tracking maîtrise des sorts ───────────────────────────────────────────
  if (skIdUsed) {
    incrementSpellUse(userId, skIdUsed).then(({ uses, level: newMastLevel }) => {
      const prevMastLevel = state.masteryMap[skIdUsed]?.level ?? 0;
      state.masteryMap[skIdUsed] = { uses, level: newMastLevel, multiplier: MASTERY_MULTIPLIERS[newMastLevel] };
      if (newMastLevel > prevMastLevel) {
        const _sk = availSkills.find(s => s.id === skIdUsed);
        const _bonus = Math.round(MASTERY_MULTIPLIERS[newMastLevel] * 100 - 100);
        msg.channel?.send(`✨ **Maîtrise améliorée !** **${state.username || player.username}** maîtrise mieux **${_sk?.name || skIdUsed}** — Niveau **${MASTERY_NAMES[newMastLevel]}** ★${newMastLevel + 1} (+${_bonus}% efficacité) !`).catch(() => {});
      }
    }).catch(() => {});
  }

  for (const id of Object.keys(skillCooldowns)) if (skillCooldowns[id] > 0) skillCooldowns[id]--;
  // Élémentaliste elemental_conduit : décrémenter un cooldown aléatoire
  if (state.eleConduit) {
    const cdKeys = Object.keys(skillCooldowns).filter(id => skillCooldowns[id] > 0);
    if (cdKeys.length > 0) { const randId = cdKeys[Math.floor(Math.random()*cdKeys.length)]; skillCooldowns[randId]--; }
  }
  // Barde crescendo : croissance du buff ATK
  if (state.brdCrescendo && state.brdAtkBuffTurns > 0) {
    state.brdAtkBuff = Math.floor((state.brdAtkBuff || 0) * 1.10);
  }
  // Barde harmony : ré-extension du buff ATK si expire
  if (state.brdHarmony && state.brdAtkBuffTurns === 1 && !state.brdHarmonyUsed) {
    state.brdAtkBuffTurns = Math.floor((state.brdAtkBuffMaxTurns || 3) / 2) + 1;
    state.brdHarmonyUsed = true;
  }
  if (monsterSkillCd > 0) state.monsterSkillCd--;
  state.mHp = mHp; state.pHp = pHp; state.combatLog = combatLog; state.mAtk = mAtk; state.skillCooldowns = skillCooldowns;

  // ── Survie passifs (bastion, dark_rebirth, familier indestructible) ──────────
  if (pHp <= 0) {
    if (state.palBastion && !state.palBastionUsed) { pHp = 1; state.palBastionUsed = true; combatLog.push(`🏰 **${_player}** — Bastion, mort évitée à 1 HP !`); }
    else if (state.dkDarkRebirth && !state.dkRebirthUsed && Math.random() < 0.40) { pHp = Math.floor(maxHp * 0.20); state.dkRebirthUsed = true; combatLog.push(`🌀 **${_player}** — Renaissance Sombre, revient à ${pHp} HP !`); }
    else if (state.rngIndestructible && state.wolfActive && !state.rngFamilierUsed) { pHp = 1; state.rngFamilierUsed = true; combatLog.push(`🐺 **${_player}** — Familier Indestructible, mort empêchée !`); }
  }
  if (pHp <= 0) {
    state.phase = "replay"; state.pHp = 0;
    const respHp = Math.max(1, Math.floor(state.maxHp * 0.15));
    await pool.query(
      "UPDATE players SET hp=$1::integer,attacks_used=attacks_used+1,gold=GREATEST(0,gold-$3::integer) WHERE user_id=$2",
      [parseInt(state.maxHp * 0.15)||1, userId, parseInt(state.goldStolen, 10)||0],
    );
    await resetNoDeathProgress(userId).catch(() => {});
    // midas_king (Royaume de Midas) — défaite contre le Roi = vol définitif
    // d'un item équipé au hasard (arme/armure/accessoire), + notification en DM.
    let midasStolenLine = '';
    const isMidasKing = base.trait === 'midas_king' || state.monsters?.some(m => m.trait === 'midas_king');
    if (isMidasKing) {
      try {
        const { rows: freshPlayerRows } = await pool.query('SELECT * FROM players WHERE user_id=$1', [userId]);
        const stolen = freshPlayerRows[0] ? await stealRandomEquippedItem(freshPlayerRows[0]) : null;
        if (stolen) {
          midasStolenLine = `\n👑 Le Roi de Midas s'empare de **${stolen.itemName}** — perdu à jamais !`;
          try {
            const user = await msg.client.users.fetch(userId);
            await user.send(`👑 Le **Roi de Midas** t'a vaincu et s'est emparé de ton **${stolen.itemName}** (${stolen.slotLabel}) — cet objet est perdu à jamais.`).catch(() => {});
          } catch {}
        }
      } catch (err) {
        console.error('[MIDAS] Erreur vol item:', err.message);
      }
    }
    const iDefeatEmbed = new EmbedBuilder()
      .setTitle(`💀 Défaite — ${base.emoji} ${base.name}`)
      .setColor(0xe74c3c)
      .setDescription((combatLog.slice(-3).join("\n") || "Combat terminé !") + midasStolenLine)
      .addFields({ name: "😵", value: `Réveil à **${respHp}** HP.`, inline: true });
    const iDefeatSprite = getMonsterSprite(base.name);
    if (iDefeatSprite) iDefeatEmbed.setThumbnail(`attachment://${iDefeatSprite.filename}`);
    state.processing = false;
    await sendTutorialTip(userId, 'first_death', msg.channel, "Tu es tombé au combat... Va te soigner chez **/sanctuaire** avant de repartir !").catch(() => {});
    return safeEdit(msg, { embeds: [iDefeatEmbed], components: [replayRow(zoneKey)], ...(iDefeatSprite ? { files: [iDefeatSprite.file] } : {}) });
  }

  // ── Victoire détectée par checkMobDeath (ass_2 counter, sweep, etc.) ──────────
  if (state.combatOver) {
    state.phase = "replay"; state.mHp = 0; state.pHp = pHp;
    if (state.monsters) {
      const outcome = await processVictoryMulti(state, player, userId);
      await applyMidasVictoryBonus(state.monsters, outcome, userId, combatLog);
      state.processing = false;
      return showVictoryMulti(msg, state, outcome, player, pHp, maxHp, combatLog, zoneKey);
    }
    const outcome = await processVictory(player, base, variant, zoneKey, userId, maxHp, isNamedMonster,
      { goldMult: state.bntGoldBonus||1, xpMult: state.bntXpBonus||1, extraLoot: state.bntExtraLoot||0, regenBonus: getStatBonus(weapon, armor, 'regen', accessory), goldStolen: state.goldStolen||0 }, pHp);
    await processInvocateurPostCombat(player, state, base).catch(err => console.error('[INVOCATEUR] post-combat:', err.message));
    state.processing = false;
    return showVictory(msg, state, outcome, player, base, pHp, maxHp, combatLog, zoneKey);
  }

  // ── Aussi vérifier victoire après attaque des mobs (poison/brûlure sur eux) ──
  if (state.monsters && !state.monsters.some(m => m.alive)) {
    state.phase = "replay"; state.mHp = 0; state.pHp = pHp;
    const outcome = await processVictoryMulti(state, player, userId);
    await applyMidasVictoryBonus(state.monsters, outcome, userId, combatLog);
    state.processing = false;
    return showVictoryMulti(msg, state, outcome, player, pHp, maxHp, combatLog, zoneKey);
  }

  state.processing = false;
  state.skillPage = 0;
  const turnSprite = getMonsterSprite(state.monsters?.[state.targetIndex]?.baseName || state.monsterBase?.name);
  await safeEdit(msg, {
    embeds: [buildCombatEmbed(state, turnSprite?.filename)],
    components: buildCombatRow(state),
    ...(turnSprite ? { files: [turnSprite.file] } : {}),
  });
}

// ─── HELPER VICTOIRE ─────────────────────────────────────────────────────────
async function showVictory(
  msg,
  state,
  outcome,
  player,
  base,
  pHp,
  maxHp,
  combatLog,
  zoneKey,
) {
  const r = outcome.lootItem ? RARITY[outcome.lootItem.rarity] : null;
  const fx = outcome.lootItem ? formatItemEffects(outcome.lootItem) : null;
  const monsterLevel = base.monster_level || 1;
  const e = new EmbedBuilder()
    .setTitle(`🏆 Victoire — ${base.emoji} ${base.name} vaincu !`)
    .setColor(0x2ecc71)
    .setDescription(combatLog.slice(-3).join("\n") || "Combat terminé !")
    .addFields(
      {
        name: "🏆",
        value: `+**${outcome.xpEarned}** XP | +**${outcome.goldEarned}** 💰`,
        inline: true,
      },
      { name: "❤️", value: `${Math.max(0, pHp)}/${maxHp}`, inline: true },
    );
  if (outcome.lootItem)
    e.addFields({
      name: "🎁 Butin",
      value: `${r.emoji} **${outcome.lootItem.name}** (${r.label})${fx ? "\n" + fx : ""}`,
    });
  if (outcome.fragsBonus > 0)
    e.addFields({
      name: "💎 Fragments bonus",
      value: `+${outcome.fragsBonus}`,
      inline: true,
    });
  if (outcome.leveledUp)
    e.addFields({ name: "⬆️", value: `Niveau **${outcome.newLevel}** !` });
  if (outcome.specUnlocked)
    e.addFields({
      name: "⚡",
      value: `Utilisez \`/specialize\` — palier **${outcome.specUnlocked}** !`,
    });
  if (outcome.materialDropped)
    e.addFields({ name: '🧪 Matériau', value: `**${outcome.materialDropped}** obtenu !`, inline: true });
  if (state.isNamedMonster)
    e.addFields({
      name: `👹 ${base.name} évolue !`,
      value: `Passé au niveau **${monsterLevel + 1}** !`,
    });
  if (state.npcAlly) {
    const endLine = state.npcAlly.dialogue_end_victory[
      Math.floor(Math.random() * state.npcAlly.dialogue_end_victory.length)
    ];
    e.addFields({ name: `${state.npcAlly.emoji} ${state.npcAlly.name}`, value: `*"${endLine}"*` });
  }
  const victorySprite = getMonsterSprite(base.name);
  if (victorySprite) e.setThumbnail(`attachment://${victorySprite.filename}`);
  await safeEdit(msg, {
    embeds: [e],
    components: [replayRow(zoneKey)],
    ...(victorySprite ? { files: [victorySprite.file] } : {}),
  });
  if (outcome.leveledUp) await checkSkillChoiceUnlock(player, outcome.newLevel, msg.channel).catch(() => {});
  await announceQuestCompletions(msg.channel, outcome.questCompletions);
  // Succès interactive solo
  const _gIdI = msg.channel?.guildId;
  const _chI  = msg.channel;
  const _uidI = player.user_id;
  await checkAndUnlockAchievement(_uidI, 'win_combat',    1,                _gIdI, _chI).catch(() => {});
  await checkAndUnlockAchievement(_uidI, 'kill_monsters', 1,                _gIdI, _chI).catch(() => {});
  await updateServerScore(_gIdI, 'server_kills', 1).catch(() => {});
  if (state.isNamedMonster) await checkAndUnlockAchievement(_uidI, 'kill_named_boss', 1, _gIdI, _chI).catch(() => {});
  if (outcome.leveledUp) {
    await checkAndUnlockAchievement(_uidI, 'reach_level', outcome.newLevel, _gIdI, _chI).catch(() => {});
    await updateServerAvgLevel(_gIdI).catch(() => {});
  }
  if (pHp > Math.floor(maxHp * 0.15)) {
    await checkAndUnlockAchievement(_uidI, 'win_no_death', 1, _gIdI, _chI).catch(() => {});
  } else {
    await resetAchievementProgress(_uidI, 'survivor').catch(() => {});
  }
  // Tutorial tips
  await sendTutorialTip(_uidI, 'first_combat_win', _chI, "Tu as gagné ton premier combat ! Va dans **/inventory** pour gérer ton équipement, et **/ville** pour visiter les marchands.");
  if (outcome.lootItem) await sendTutorialTip(_uidI, 'first_loot', _chI, "Tu as obtenu un item ! Va dans **/inventory** → équipe-le pour améliorer tes stats.");
  if (outcome.materialDropped) await sendTutorialTip(_uidI, 'first_material', _chI, "Tu as récupéré un matériau de craft ! Utilise **/craft** pour fabriquer des équipements.");
  if (outcome.leveledUp && outcome.newLevel === 5) await sendTutorialTip(_uidI, 'level_5_tip', _chI, "Tu grandis ! À niveau 10, tu pourras choisir une **spécialisation** qui définira ton style de combat. Continue à combattre !");
  if (outcome.leveledUp && outcome.newLevel === 10) await sendTutorialTip(_uidI, 'reached_level_10', _chI, "Niveau 10 atteint ! Utilise **/specialize** pour choisir ta spécialisation — Paladin, Berserker, Nécromancien et bien d'autres t'attendent !");
}
