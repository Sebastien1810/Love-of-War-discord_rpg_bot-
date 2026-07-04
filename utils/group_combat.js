import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  StringSelectMenuBuilder,
} from 'discord.js';
import { pool } from './database.js';
import { activePvpUsers } from './pvp.js';
import { activeCombatUsers, rollLootForVictory, computeSkillDamage, applySkillSideEffects, checkMobDeath, processInvocateurPostCombat, applyInvocationDamageShare } from '../commands/attack.js';
import {
  computeStats,
  getPlayerSkillsWithChoices,
  rollMobCount,
  hpBar,
  skillPower,
  calcDamage,
  calcMobDamage,
  computeMobScaling,
  getStatBonus,
  critChance,
  MONSTER_MATERIALS,
  RARITY,
  processLevelUp,
  ensureSummonerStarters,
  stealRandomEquippedItem,
  generateMidasLegendaryItem,
  sendZoneWarning,
  MASTERY_MULTIPLIERS,
  MASTERY_NAMES,
} from './game.js';
import { incrementSpellUse } from './mastery.js';
import { buildSkillButtons, getPageDirection, parseSkillIdFromCustomId } from './skillButtons.js';

// ─── STATE GLOBAL ─────────────────────────────────────────────────────────────
export const activeGroupCombats = new Map();

const ZONE_MIN_LEVEL = {
  forest: 1, ruins: 4, mines: 7, castle: 10, dragon: 15, abyss: 20, void: 30,
  void_primordial: 35, midas_kingdom: 50, beyond: 75,
};

// ─── HELPERS ──────────────────────────────────────────────────────────────────
async function fetchEquipped(member) {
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
    fetchItem(member.equipped_weapon),
    fetchItem(member.equipped_armor),
    fetchItem(member.equipped_accessory),
  ]);
  return { weapon, armor, accessory };
}

function parseSkillId(customId, userId) {
  return parseSkillIdFromCustomId(customId, 'gc', userId);
}

// État persistant PAR JOUEUR entre ses tours (buffs/debuffs/invocations propres
// à ce membre). Les DoT infligés à un monstre (poison/brûlure) vivent sur le
// monstre lui-même (state.monsters[i]), pas ici — ce sont des effets partagés,
// pas des effets subis par le joueur.
function createPlayerState() {
  return {
    // Buffs/debuffs sur le joueur
    immuneTurns: 0,
    dmgReducePct: 0, dmgReduceTurns: 0,
    absorbPct: 0, absorbTurns: 0, absorbUsed: false,
    brsRageAtkBonus: 0, brsRageTurns: 0,
    brsLifestealPct: 0, brsLifestealTurns: 0,
    brdAtkBuff: 0, brdAtkBuffTurns: 0,
    dkAtkMult: 1, dkAtkTurns: 0,
    dkConvertPct: 0, dkConvertTurns: 0,
    ignoreDefTurns: 0,
    barRegenTurns: 0,
    familiarTurns: 0, familiarAtk: 0, familiarCount: 0,
    condemned: false, condemnedTurns: 0,
    // Débuff monstre posé par ce joueur (def réduite + durée + valeur d'origine)
    mDefPreDebuff: 0, mDefDebuffPct: 0, mDefDebuffTurns: 0,
    // Cooldowns de sorts (déjà gérés séparément dans state.skillCooldowns,
    // conservé ici pour compat avec applySkillSideEffects qui le référence)
    skillCooldowns: {},
    // Nécromancien
    necUndeads: [], necMaxUndead: 3, necDeathBonus: 0,
    necMiasmeActive: false, necMiasmeDmg: 0,
    necEliteSummons: false, necSkeletonWarrior: false, necArcherFast: false,
    necAutoSummon: false, necLifeLink: false, necDeathAura: false, necUltUsed: false,
    // Forgeur
    forTurrets: [], forBombTicks: [], forMaxTurrets: 5,
    forArmorActive: false, forArmorAbsorbPct: 0, forSalveThisTurn: false, forSuraTurns: 0,
    // Rôdeur
    wolfActive: false, wolfAtk: 0, wolfHp: 0, wolfMaxHp: 0,
    wolfExtraTurns: 0, wolfExtraCount: 0,
    wolfFuryTurns: 0, wolfFuryMult: 3,
    wolfCritThisTurn: false, wolfTripleThisTurn: false,
    // Élémentaliste
    eleFireActive: false, eleFireTurns: 0,
    eleIceActive: false, eleIceTurns: 0,
    eleLightningActive: false, eleLightningTurns: 0,
    // Chasseur de primes
    bntGoldBonus: 1, bntXpBonus: 1, bntExtraLoot: 0,
    // Maîtrise
    masteryMap: {},
    // Invocateur — invCollectionCache/invMaxActive peuplés à part pour les
    // membres Invocateur uniquement (voir startGroupFight), le reste est un
    // état par défaut sûr pour tout le monde.
    invActiveCreatures: [],
    invCollectionCache: [],
    invMaxActive: 3,
    invMaxCollection: 6,
    invCaptureMode: false,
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
    invPendingChoice: null,
  };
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
// Zones 30+ — indicateur de mécanique active sous les HP du mob (même liste
// que buildCombatEmbed en solo, voir commands/attack.js).
function mobMechanicTag(mob) {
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
}

// Invocations actives d'un membre (Nécromancien/Forgeur/Rôdeur/Invocateur) —
// compact, affiché sous sa ligne de HP. Même infos que buildCombatEmbed en
// solo (voir commands/attack.js), condensées pour tenir à plusieurs joueurs.
function invocationSummaryLine(ps) {
  if (!ps) return '';
  const parts = [];
  for (const u of (ps.necUndeads || [])) {
    parts.push(`🧟${hpBar(u.hp, u.maxHp, 4)}${u.hp}/${u.maxHp}`);
  }
  (ps.forTurrets || []).forEach((t, i) => {
    parts.push(`🔧T${i + 1}${hpBar(t.hp, t.maxHp, 4)}${t.hp}/${t.maxHp}`);
  });
  for (const c of (ps.invActiveCreatures || [])) {
    parts.push(`✨${c.name}${hpBar(c.hp, c.maxHp, 4)}${c.hp}/${c.maxHp}`);
  }
  if (ps.wolfActive) {
    parts.push(`🐺${hpBar(ps.wolfHp, ps.wolfMaxHp, 4)}${ps.wolfHp}/${ps.wolfMaxHp}`);
  }
  return parts.join(' ');
}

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
      const invocLine = invocationSummaryLine(state.playerStates?.[m.user_id]);
      if (invocLine) display += `  ↳ ${invocLine}\n`;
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
    // Scaling dynamique (Partie 5) — tier 1 ⚡, tier 2 💀, tier 3 ☠️.
    const TIER_EMOJI = ['', '⚡', '💀', '☠️'];
    const tierPrefix = state.mobScalingTier > 0 ? `${TIER_EMOJI[state.mobScalingTier]} ` : '';
    display += `${tierPrefix}${mob.emoji} **${mob.name}** \`${bar}\` ${mob.hp}/${mob.maxHp}${isTarget}\n`;
    const mechanicTag = mobMechanicTag(mob);
    if (mechanicTag) display += `  ↳ ${mechanicTag}\n`;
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

  // Poison/brûlure infligés par les joueurs — tick une fois par round complet
  for (const mob of state.monsters.filter(m => m.alive)) {
    if (mob.poisonTurns > 0) {
      mob.hp = Math.max(0, mob.hp - mob.poisonDmg);
      mob.poisonTurns--;
      state.logs.push(`☠️ **${mob.name}** — poison **${mob.poisonDmg}** dégâts`);
      checkMobDeath(mob, state, state.logs, false);
    }
    if (mob.alive && mob.burnTurns > 0) {
      mob.hp = Math.max(0, mob.hp - mob.burnDmg);
      mob.burnTurns--;
      state.logs.push(`🔥 **${mob.name}** — brûlure **${mob.burnDmg}** dégâts`);
      checkMobDeath(mob, state, state.logs, false);
    }
  }
  if (state.combatOver) return;

  for (const mob of state.monsters.filter(m => m.alive)) {
    const target = alivePlayers[Math.floor(Math.random() * alivePlayers.length)];
    const targetPs = state.playerStates?.[target.user_id];

    // ── Zones 30+ — mécaniques de début de tour monstre (voir attack.js pour
    // le détail, même comportement porté ici) ──────────────────────────────
    if (mob.trait === 'absorption_invoc') {
      let absorbed = null;
      if (targetPs?.necUndeads?.length) {
        targetPs.necUndeads.shift();
        absorbed = 'un mort-vivant';
      } else if (targetPs?.forTurrets?.length) {
        targetPs.forTurrets.shift();
        absorbed = 'une tourelle';
      } else if (targetPs?.invActiveCreatures?.length) {
        const victim = targetPs.invActiveCreatures.shift();
        absorbed = victim.name;
      } else if (targetPs?.wolfActive) {
        targetPs.wolfActive = false;
        absorbed = 'le loup';
      }
      state.logs.push(absorbed
        ? `🌑 **${mob.name}** absorbe **${absorbed}** de **${target.username}** dans le vide !`
        : `🌑 **${mob.name}** scrute le vide... rien à absorber.`);
    }

    if (mob.trait === 'malediction_croissante') {
      mob.curseTurns = (mob.curseTurns || 0) + 1;
      mob.atk = Math.floor((mob.baseAtk || mob.atk) * (1 + mob.curseTurns * 0.10));
      state.logs.push(`😈 **${mob.name}** gagne +10% ATK ! (×${mob.curseTurns} stacks → ATK: ${mob.atk})`);
    }

    if (mob.trait === 'eradicator' && state.turn === 1) {
      const destroyed = [];
      if (targetPs?.necUndeads?.length) { destroyed.push(`${targetPs.necUndeads.length} mort(s)-vivant(s)`); targetPs.necUndeads = []; }
      if (targetPs?.forTurrets?.length) { destroyed.push(`${targetPs.forTurrets.length} tourelle(s)`); targetPs.forTurrets = []; }
      if (targetPs?.invActiveCreatures?.length) { destroyed.push(...targetPs.invActiveCreatures.map(c => c.name)); targetPs.invActiveCreatures = []; }
      if (targetPs?.wolfActive) { destroyed.push('le loup'); targetPs.wolfActive = false; }
      if (destroyed.length) state.logs.push(`💀 **${mob.name}** annihile (${target.username}) : ${destroyed.join(', ')} !`);
    }

    if ((mob.trait === 'regen_15' || mob.extraTraits?.includes('regen_15')) && mob.hp > 0) {
      const regenAmt = Math.floor(mob.maxHp * 0.15);
      mob.hp = Math.min(mob.maxHp, mob.hp + regenAmt);
      state.logs.push(`💚 **${mob.name}** régénère **${regenAmt}** HP !`);
    }

    if ((mob.trait === 'phase_shield' || mob.extraTraits?.includes('phase_shield')) && Math.random() < 0.30) {
      mob.phaseShieldThisTurn = true;
      state.logs.push(`🛡️ **${mob.name}** entre en phase — sa prochaine attaque reçue sera annulée !`);
    }

    if (mob.trait === 'midas_king') {
      mob.midasTouches = (mob.midasTouches || 0) + 1;
      mob.atk = Math.floor((mob.baseAtk || mob.atk) * (1 + mob.midasTouches * 0.05));
      const touched = ['ton arme', 'ton armure', 'ton accessoire'][Math.floor(Math.random() * 3)];
      state.logs.push(`👑 **${mob.name}** touche ${touched} de **${target.username}** — +5% ATK (total +${mob.midasTouches * 5}%) !`);
    }

    // Ignorait totalement la DEF du joueur ciblé (contrairement au solo/donjon) —
    // calcMobDamage() applique la même mitigation DEF (à 75%) que les autres
    // modes de combat, avec le même plancher de 15% ATK garanti.
    let dmg = calcMobDamage(mob.atk, target.def || 0);

    // Partage de dégâts — tank (Golem/squelette) 100%, sinon toutes les
    // invocations actives (tourelles Forgeur, créatures Invocateur, loup
    // Rôdeur) absorbent 25% chacune. Pipeline partagé avec solo/donjon
    // (applyInvocationDamageShare, attack.js) — targetPs a la même forme que
    // le `state` attendu par la fonction (necUndeads/invActiveCreatures/
    // forTurrets/wolfActive/invResurrectionReady/invDeadThisCombat).
    if (targetPs) {
      dmg = applyInvocationDamageShare(targetPs, dmg, state.logs, target.username);
    }

    target.hp = Math.max(0, target.hp - dmg);
    state.logs.push(`👹 **${mob.name}** frappe **${target.username}** → **${dmg}** dégâts !`);

    // gold_steal_pct (Royaume de Midas) — vole 5-15% de l'or ACTUEL du membre
    // touché, en DB immédiatement. "Vole l'or de TOUS les membres touchés" :
    // chaque mob ne touche qu'une cible par tour, mais sur plusieurs mobs/tours
    // différents membres sont visés, donc cumulativement tous les touchés perdent de l'or.
    if (mob.trait === 'gold_steal_pct' && dmg > 0) {
      const { rows: goldRowsGroup } = await pool.query('SELECT gold FROM players WHERE user_id = $1', [target.user_id]);
      const currentGoldGroup = goldRowsGroup[0]?.gold || 0;
      const stealPctGroup = Math.random() * 0.10 + 0.05; // 5-15%
      const stolenGroup = Math.floor(currentGoldGroup * stealPctGroup);
      if (stolenGroup > 0) {
        await pool.query('UPDATE players SET gold = GREATEST(0, gold - $1) WHERE user_id = $2', [stolenGroup, target.user_id]);
        state.logs.push(`💰 **${mob.name}** vole **${stolenGroup}** or à **${target.username}** !`);
      }
    }

    // transcendent_boss (Au-delà) — copie le dernier sort du membre ciblé et le
    // lui inflige, après l'attaque normale. Rien au tour 1, rien si le dernier
    // sort ne produit pas de dégâts directs (heals/buffs purs).
    if (mob.trait === 'transcendent_boss' && targetPs?.lastPlayerSkill && state.turn > 1 && target.hp > 0) {
      try {
        const transPow = skillPower(targetPs.lastPlayerSkill, target.level);
        const skillDmg = computeSkillDamage(targetPs.lastPlayerSkill, transPow, mob.atk, target.def || 0, 0, target.hp, target.maxHp, state);
        if (skillDmg > 0) {
          target.hp = Math.max(0, target.hp - skillDmg);
          state.logs.push(`✨ **${mob.name}** copie le dernier sort de **${target.username}** — **${skillDmg}** dégâts !`);
        }
      } catch (err) {
        console.error('[TRANSCENDENT] Erreur copie sort (groupe):', err.message);
      }
    }

    if (target.hp <= 0) {
      target.hp = 0;
      target.alive = false;
      target.spectating = true;
      state.logs.push(`💀 **${target.username}** est KO ! Il spectate le combat.`);
      await pool.query(
        'UPDATE players SET hp = $1 WHERE user_id = $2',
        [Math.max(1, Math.floor(target.maxHp * 0.15)), target.user_id]
      );
      // midas_king (Royaume de Midas) — être mis KO par le Roi coûte un item
      // équipé au hasard, perdu à jamais (même mécanique qu'en solo).
      if (mob.trait === 'midas_king') {
        try {
          const stolen = await stealRandomEquippedItem(target);
          if (stolen) {
            state.logs.push(`👑 Le Roi de Midas s'empare de **${stolen.itemName}** (${target.username}) — perdu à jamais !`);
            if (client) {
              try {
                const user = await client.users.fetch(target.user_id);
                await user.send(`👑 Le **Roi de Midas** t'a mis KO et s'est emparé de ton **${stolen.itemName}** (${stolen.slotLabel}) — cet objet est perdu à jamais.`).catch(() => {});
              } catch {}
            }
          }
        } catch (err) {
          console.error('[MIDAS] Erreur vol item (groupe):', err.message);
        }
      }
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
    let shareGold   = Math.max(1, Math.floor(totalGold * 0.6));

    // midas_king (Royaume de Midas) — vaincre le Roi double l'or partagé et
    // offre un item légendaire à 2 effets à un membre survivant au hasard
    // (un seul, pas un par membre — évite de distribuer un légendaire gratuit
    // à tout le groupe).
    let midasVictoryLine = '';
    if (state.monsters.some(m => m.trait === 'midas_king')) {
      shareGold *= 2;
      const aliveMembers = state.members.filter(m => m.alive && !m.spectating);
      const luckyMember = aliveMembers[Math.floor(Math.random() * aliveMembers.length)];
      if (luckyMember) {
        try {
          const item = await generateMidasLegendaryItem(luckyMember.user_id);
          midasVictoryLine = item
            ? `\n👑 Les trésors du Roi sont à toi, **${luckyMember.username}** ! Or ×2 + **${item.name}** obtenu (${item.effLabels.join(' + ')}) !`
            : `\n👑 Les trésors du Roi sont à vous ! Or ×2 !`;
        } catch (err) {
          console.error('[MIDAS] Erreur génération item légendaire (groupe):', err.message);
          midasVictoryLine = `\n👑 Les trésors du Roi sont à vous ! Or ×2 !`;
        }
      }
    }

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

      // Invocateur — maîtrise des créatures ayant combattu + capture d'âme.
      // state.monsters[0] sert de référence pour la capture (ambigu en multi-mobs,
      // même limite connue qu'en solo — pas de monstre "principal" évident).
      // state.monsters[i] n'a pas de champ zone_key (voir startGroupFight) — on
      // le fournit explicitement depuis state.zoneKey.
      if (p.specialization === 'invocateur') {
        const ps = state.playerStates?.[m.user_id];
        if (ps) {
          await processInvocateurPostCombat(p, ps, {
            name: state.monsters[0]?.name,
            zone_key: state.zoneKey,
          }).catch(err =>
            console.error('[INVOCATEUR] post-combat groupe:', err.message)
          );
        }
      }

      rewardLines += `**${m.username}** : +${shareXp} XP | +${shareGold} 💰\n`;
      if (result.leveledUp) {
        rewardLines += `⭐ **${m.username}** passe au niveau **${result.levelsGained[result.levelsGained.length - 1]}** !\n`;
      }
    }

    let matLine = matLines.length ? '\n🧪 **Matériaux**\n' + matLines.join('\n') : '';
    let itemLine = itemLines.length ? '\n' + itemLines.join('\n') : '';

    await state.combatMsg.edit({
      content: `🏆 **Victoire !** Le groupe a vaincu tous les ennemis !\n\n**Récompenses**\n${rewardLines}${matLine}${itemLine}${midasVictoryLine}`,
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

    const ps = state.playerStates[currentMember.user_id];

    // ─── Tick des buffs/debuffs du joueur en début de tour ─────────────────────
    if (ps.immuneTurns > 0) ps.immuneTurns--;
    if (ps.dmgReduceTurns > 0) ps.dmgReduceTurns--; else ps.dmgReducePct = 0;
    if (ps.absorbTurns > 0) ps.absorbTurns--; else ps.absorbPct = 0;
    if (ps.brsRageTurns > 0) { ps.brsRageTurns--; if (ps.brsRageTurns === 0) ps.brsRageAtkBonus = 0; }
    if (ps.brsLifestealTurns > 0) ps.brsLifestealTurns--; else ps.brsLifestealPct = 0;
    if (ps.brdAtkBuffTurns > 0) { ps.brdAtkBuffTurns--; if (ps.brdAtkBuffTurns === 0) ps.brdAtkBuff = 0; }
    if (ps.dkAtkTurns > 0) { ps.dkAtkTurns--; if (ps.dkAtkTurns === 0) ps.dkAtkMult = 1; }
    if (ps.dkConvertTurns > 0) ps.dkConvertTurns--; else ps.dkConvertPct = 0;
    if (ps.ignoreDefTurns > 0) ps.ignoreDefTurns--;
    if (ps.wolfFuryTurns > 0) ps.wolfFuryTurns--;
    if (ps.wolfExtraTurns > 0) ps.wolfExtraTurns--;
    if (ps.eleFireTurns > 0)      { ps.eleFireTurns--;      if (!ps.eleFireTurns) ps.eleFireActive = false; }
    if (ps.eleIceTurns > 0)       { ps.eleIceTurns--;       if (!ps.eleIceTurns) ps.eleIceActive = false; }
    if (ps.eleLightningTurns > 0) { ps.eleLightningTurns--; if (!ps.eleLightningTurns) ps.eleLightningActive = false; }
    if (ps.condemnedTurns > 0) { ps.condemnedTurns--; if (ps.condemnedTurns === 0) ps.condemned = false; }
    if (ps.forSuraTurns > 0) ps.forSuraTurns--;

    // Débuff DEF posé par ce joueur sur le monstre courant — revert à expiration
    if (ps.mDefDebuffTurns > 0 && ps.mDefDebuffTurns < 999) {
      ps.mDefDebuffTurns--;
      if (ps.mDefDebuffTurns === 0 && ps.mDefPreDebuff) {
        if (target) target.def = ps.mDefPreDebuff;
        ps.mDefPreDebuff = 0;
      }
    }

    // Régénération (Barde)
    if (ps.barRegenTurns > 0) {
      const barRegen = Math.floor(currentMember.maxHp * 0.05);
      currentMember.hp = Math.min(currentMember.maxHp, currentMember.hp + barRegen);
      ps.barRegenTurns--;
      state.logs.push(`🎻 **${currentMember.username}** — Mélodie Guerrière +${barRegen} HP`);
    }

    // Multiplicateurs d'ATK actifs (Rage Berserker, buff Barde, Pacte DK)
    const brsRageMult = ps.brsRageTurns > 0 ? 1 + (ps.brsRageAtkBonus || 0) / 100 : 1;
    const brdMult = ps.brdAtkBuffTurns > 0 ? 1 + (ps.brdAtkBuff || 0) / 100 : 1;
    const dkMult = ps.dkAtkTurns > 0 ? (ps.dkAtkMult || 1) : 1;
    const effectiveAtk = Math.floor(stats.atk * brsRageMult * brdMult * dkMult);
    // Items/enchantements (ignore_def, lifesteal, crit_bonus) — lus depuis
    // L'ÉQUIPEMENT DU MEMBRE COURANT (equipped.*), jamais une valeur partagée
    // entre joueurs du groupe.
    const itemIgnoreDef = getStatBonus(equipped.weapon, equipped.armor, 'ignore_def', equipped.accessory);
    const itemLifesteal = getStatBonus(equipped.weapon, equipped.armor, 'lifesteal', equipped.accessory);
    const itemCritBonus = getStatBonus(equipped.weapon, equipped.armor, 'crit_bonus', equipped.accessory);
    const effIgnoreDef = (ps.ignoreDefTurns > 0 ? 100 : 0) + itemIgnoreDef;

    let dmg;
    let sideDesc = '';
    // Contexte hybride passé à applySkillSideEffects/checkMobDeath : combine
    // l'état persistant du joueur (ps) avec le contexte du monstre ciblé et
    // les références partagées (monsters/targetIndex/combatOver).
    const hybridState = {
      ...ps,
      monsters: state.monsters,
      targetIndex: state.targetIndex,
      combatOver: state.combatOver,
      // zoneKey requis par spawnMidasBonusMob() (cha_rep1/cha_rep3) dans
      // applySkillSideEffects — absent du contexte hybride jusqu'ici.
      zoneKey: state.zoneKey,
      pHp: currentMember.hp,
      maxHp: currentMember.maxHp,
      baseAtk: effectiveAtk,
      itemSummonPower:   stats.summonPower     || 0,
      itemPoisonBoost:   stats.poisonBoost     || 0,
      itemElementalAmp:  stats.elementalAmp    || 0,
      itemAdaptiveArmor: stats.adaptiveArmor   || 0,
      itemHealPower:     stats.healPower       || 0,
      itemCritDev:       stats.critDevastation || 0,
      itemTurretPower:   stats.turretPower     || 0,
      itemRageFuel:      stats.rageFuel        || 0,
      itemSoulHarvest:   stats.soulHarvest     || 0,
      itemManaShield:    stats.manaShield      || 0,
      username: currentMember.username,
      mHp: target.hp, mAtk: target.atk, mDef: target.def, monsterMaxHp: target.maxHp,
      poisonTurns: target.poisonTurns || 0, poisonDmg: target.poisonDmg || 0,
      burnTurns: target.burnTurns || 0, burnDmg: target.burnDmg || 0,
      isNamedMonster: target.isNamed || false,
    };

    const basicAttack = () => {
      const isCrit = Math.random() < critChance(currentMember.class, itemCritBonus);
      return Math.max(1, calcDamage(effectiveAtk, target.def, {
        ignoreDef: effIgnoreDef,
        isCrit,
        critMult: 1.5,
        critDevastation: stats.critDevastation || 0,
      }));
    };

    if (skillId && !(memberCooldowns[skillId] > 0)) {
      const skill = skills.find(s => s.id === skillId);
      if (skill) {
        const pow = skillPower(skillId, currentMember.level);
        // transcendent_boss (Au-delà) — mémorise le dernier sort de CE membre
        // pour que Le Transcendant puisse le recopier contre lui à son tour.
        ps.lastPlayerSkill = skillId;
        // Vrai calcul de dégâts par sort/spé (identique au solo), avec accès à
        // l'état du joueur (tourelles/invocations/loup) pour les sorts qui en dépendent.
        dmg = Math.max(0, computeSkillDamage(skillId, pow, effectiveAtk, target.def, effIgnoreDef, target.hp, target.maxHp, hybridState));
        // Multiplicateur de maîtrise du sort (même pattern qu'en solo/donjon)
        const _mastMultGrp = ps.masteryMap?.[skillId]?.multiplier ?? 1.0;
        if (_mastMultGrp > 1.0 && dmg > 0) dmg = Math.floor(dmg * _mastMultGrp);
        state.skillCooldowns[`${currentMember.user_id}_${skill.id}`] = skill.cooldownTurns || 3;

        const specs = currentMember.skill_specs || {};
        sideDesc = applySkillSideEffects(skillId, pow, hybridState, dmg, specs);

        state.logs.push(dmg > 0
          ? `⚡ **${currentMember.username}** utilise **${skill.name}** → **${dmg}** dégâts !${sideDesc ? ' ' + sideDesc : ''}`
          : `⚡ **${currentMember.username}** utilise **${skill.name}** !${sideDesc ? ' ' + sideDesc : ''}`);

        // Tracking maîtrise des sorts — incrémente l'usage et met à jour la
        // masteryMap de CE membre (même pattern qu'en solo/donjon).
        incrementSpellUse(currentMember.user_id, skillId).then(({ uses, level: newMastLevel }) => {
          const prevMastLevel = ps.masteryMap[skillId]?.level ?? 0;
          ps.masteryMap[skillId] = { uses, level: newMastLevel, multiplier: MASTERY_MULTIPLIERS[newMastLevel] };
          if (newMastLevel > prevMastLevel) {
            const _bonusGrp = Math.round(MASTERY_MULTIPLIERS[newMastLevel] * 100 - 100);
            state.combatMsg?.channel?.send(`✨ **Maîtrise améliorée !** **${currentMember.username}** maîtrise mieux **${skill.name}** — Niveau **${MASTERY_NAMES[newMastLevel]}** ★${newMastLevel + 1} (+${_bonusGrp}% efficacité) !`).catch(() => {});
          }
        }).catch(() => {});
      } else {
        dmg = basicAttack();
        state.logs.push(`⚔️ **${currentMember.username}** attaque **${target.name}** → **${dmg}** dégâts !`);
      }
    } else {
      dmg = basicAttack();
      state.logs.push(`⚔️ **${currentMember.username}** attaque **${target.name}** → **${dmg}** dégâts !`);
    }

    // Item/enchant lifesteal — sur toute attaque (sort ou basique) infligeant des dégâts.
    // m2 (Drain de Mana) exclu : il se soigne déjà lui-même du même montant que ses
    // dégâts (voir applySkillSideEffects), le lifesteal ferait doublon dessus.
    if (itemLifesteal > 0 && dmg > 0 && skillId !== 'm2') {
      hybridState.pHp = Math.min(hybridState.maxHp, hybridState.pHp + Math.floor((dmg * itemLifesteal) / 100));
    }
    // Item/enchant rage_fuel — réduit un CD aléatoire (du membre courant) de X tour(s) par frappe.
    if ((hybridState.itemRageFuel || 0) > 0 && dmg > 0) {
      const prefix = `${currentMember.user_id}_`;
      const onCdKeys = Object.keys(state.skillCooldowns || {}).filter(k => k.startsWith(prefix) && state.skillCooldowns[k] > 0);
      if (onCdKeys.length) {
        const randKey = onCdKeys[Math.floor(Math.random() * onCdKeys.length)];
        state.skillCooldowns[randKey] = Math.max(0, state.skillCooldowns[randKey] - hybridState.itemRageFuel);
      }
    }

    // Répercute sur le monstre ciblé les effets posés par le sort (debuffs
    // ATK/DEF, poison/brûlure) — partagés, donc écrits directement sur l'objet.
    if (target.alive) {
      target.atk = hybridState.mAtk;
      target.def = hybridState.mDef;
      target.poisonTurns = hybridState.poisonTurns;
      target.poisonDmg = hybridState.poisonDmg;
      target.burnTurns = hybridState.burnTurns;
      target.burnDmg = hybridState.burnDmg;
      // Mémorise la valeur DEF d'avant debuff pour pouvoir la restaurer à expiration
      if (hybridState.mDefDebuffTurns > 0 && !ps.mDefPreDebuff) {
        ps.mDefPreDebuff = target.atk === hybridState.mAtk ? target.def : ps.mDefPreDebuff;
      }
      // phase_shield (Au-delà) — le mob était intangible pendant son tour
      // précédent (30% chance) : l'attaque de ce membre est annulée.
      if (target.phaseShieldThisTurn) {
        state.logs.push(`🛡️ **${target.name}** était en phase — l'attaque de **${currentMember.username}** est annulée !`);
        dmg = 0;
        target.phaseShieldThisTurn = false;
      }
      target.hp = Math.max(0, target.hp - dmg);
      // reflect_15 (Au-delà) — renvoie 15% des dégâts encaissés au membre
      // attaquant. Écrit dans hybridState.pHp (pas currentMember.hp directement)
      // — currentMember.hp est réassigné juste en dessous depuis hybridState.pHp,
      // une écriture directe ici serait silencieusement écrasée.
      if ((target.trait === 'reflect_15' || target.extraTraits?.includes('reflect_15')) && dmg > 0) {
        const reflected = Math.floor(dmg * 0.15);
        hybridState.pHp = Math.max(0, hybridState.pHp - reflected);
        state.logs.push(`🔄 **${target.name}** renvoie **${reflected}** dégâts sur **${currentMember.username}** !`);
      }
    }

    // Récupère les HP joueur modifiés par applySkillSideEffects (soins/sacrifices/poison propre)
    currentMember.hp = Math.max(0, Math.min(currentMember.maxHp, hybridState.pHp));

    // Réintègre l'état persistant du joueur (invocations, tourelles, buffs...)
    // sans les propriétés partagées/contextuelles déjà traitées ci-dessus.
    const {
      monsters: _hsMonsters, targetIndex: _hsTargetIndex, combatOver: _hsCombatOver,
      pHp: _hsPHp, maxHp: _hsMaxHp, baseAtk: _hsBaseAtk, username: _hsUsername,
      mHp: _hsMHp, mAtk: _hsMAtk, mDef: _hsMDef, monsterMaxHp: _hsMonsterMaxHp,
      poisonTurns: _hsPoisonTurns, poisonDmg: _hsPoisonDmg, burnTurns: _hsBurnTurns, burnDmg: _hsBurnDmg,
      isNamedMonster: _hsIsNamedMonster,
      ...restPs
    } = hybridState;
    state.playerStates[currentMember.user_id] = restPs;

    // checkMobDeath marque la mort, absorbe l'âme (necro), soigne via soul_harvest
    // (item/enchant — d'où pHp/maxHp/itemSoulHarvest dans le contexte) et retargete.
    // Helper commun à tous les points de mort de ce tour (attaque principale,
    // invocations) pour que soul_harvest se déclenche sur CHAQUE kill, pas
    // seulement les coups directs du joueur.
    const killCheck = (mob, isNecro = false) => {
      const ctx = {
        pHp: currentMember.hp, maxHp: currentMember.maxHp,
        itemSoulHarvest: restPs.itemSoulHarvest || 0,
        necSouls: restPs.necSouls,
        monsters: state.monsters, targetIndex: state.targetIndex, combatOver: state.combatOver,
      };
      const died = checkMobDeath(mob, ctx, state.logs, isNecro);
      currentMember.hp = Math.max(0, Math.min(currentMember.maxHp, ctx.pHp));
      state.targetIndex = ctx.targetIndex;
      state.combatOver = ctx.combatOver;
      restPs.necSouls = ctx.necSouls;
      return died;
    };
    killCheck(target, currentMember.specialization === 'necro');

    // ── Nécromancien — invocations attaquent chaque tour ──────────────────────
    if (currentMember.specialization === 'necro' && Array.isArray(restPs.necUndeads) && restPs.necUndeads.length > 0 && target.alive) {
      const necAtkBonus = 1 + (restPs.necDeathBonus || 0) * 0.08;
      const necSummonMult = 1 + ((restPs.itemSummonPower || 0) / 100);
      if (restPs.necDeathAura) {
        const auraMult = Math.max(0.01, 1 - restPs.necUndeads.length * 0.03);
        target.atk = Math.max(1, Math.floor(target.atk * auraMult));
      }
      if (restPs.necMiasmeActive && (restPs.necMiasmeDmg || 0) > 0 && target.alive) {
        target.hp = Math.max(0, target.hp - restPs.necMiasmeDmg);
        state.logs.push(`☣️ Miasme (${currentMember.username}) — **${restPs.necMiasmeDmg}** dmg`);
      }
      const deadUndeads = [];
      const uniqueRoles = new Set();
      for (const u of restPs.necUndeads) {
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
          state.logs.push(`🦴 **${u.role}** (${currentMember.username}) → **${target.name}** — **${udmg}** dégâts`);
          if (target.hp <= 0) killCheck(target, true);
          if (restPs.necLifeLink) currentMember.hp = Math.min(currentMember.maxHp, currentMember.hp + Math.floor(currentMember.maxHp * 0.05));
        }
        if (u.hp !== undefined && u.hp <= 0) deadUndeads.push(u);
      }
      if (deadUndeads.length) {
        restPs.necDeathBonus = (restPs.necDeathBonus || 0) + deadUndeads.length;
        for (const alive of restPs.necUndeads.filter(u => !deadUndeads.includes(u))) {
          alive.atkMult = (alive.atkMult || 1) + 0.12 * deadUndeads.length;
        }
        restPs.necUndeads = restPs.necUndeads.filter(u => !deadUndeads.includes(u));
        state.logs.push(`🌟 Lien des Morts (${currentMember.username}) — ${deadUndeads.length} mort(s) !`);
      }
    }

    // ── Rôdeur — loup attaque chaque tour ─────────────────────────────────────
    if (currentMember.specialization === 'ranger' && restPs.wolfActive && target.alive) {
      const totalWolves = 1 + (restPs.wolfExtraTurns > 0 ? (restPs.wolfExtraCount || 0) : 0);
      const furyMult = restPs.wolfFuryTurns > 0 ? (restPs.wolfFuryMult || 3) : 1;
      const wolfCritMult = restPs.wolfCritThisTurn ? 2 : 1;
      const tripleCount = restPs.wolfTripleThisTurn ? 3 : 1;
      const wolfSummonMult = 1 + ((restPs.itemSummonPower || 0) / 100);
      const wolfDmg = Math.floor(effectiveAtk * (restPs.wolfAtk || 0.25) * furyMult * wolfCritMult * tripleCount * wolfSummonMult) * totalWolves;
      target.hp = Math.max(0, target.hp - wolfDmg);
      state.logs.push(`🐺 **Loup**${totalWolves > 1 ? ` ×${totalWolves}` : ''} (${currentMember.username}) → **${target.name}** — **${wolfDmg}** dégâts`);
      if (restPs.wolfExtraTurns > 0) restPs.wolfExtraTurns--;
      if (restPs.wolfFuryTurns > 0) restPs.wolfFuryTurns--;
      restPs.wolfCritThisTurn = false; restPs.wolfTripleThisTurn = false;
      if (target.hp <= 0) killCheck(target, false);
    }

    // ── Forgeur — tourelles et bombes attaquent chaque tour ──────────────────
    if (currentMember.specialization === 'forgeur') {
      const forSummonMult = 1 + ((restPs.itemSummonPower || 0) / 100);
      if (Array.isArray(restPs.forTurrets) && restPs.forTurrets.length > 0 && target.alive) {
        const attackTimes = restPs.forSalveThisTurn ? 2 : 1;
        restPs.forSalveThisTurn = false;
        for (const turret of restPs.forTurrets) {
          for (let at = 0; at < attackTimes; at++) {
            if (!target.alive) break;
            const tAtk = Math.max(1, Math.floor(turret.atk * (turret.atkMult || 1) * forSummonMult) - Math.floor(target.def * 0.3));
            target.hp = Math.max(0, target.hp - tAtk);
            if (target.hp <= 0) killCheck(target, false);
          }
        }
        state.logs.push(`🔧 **Tourelles** (${currentMember.username}) ×${restPs.forTurrets.length}${attackTimes > 1 ? ' (salve)' : ''} → **${target.name}**`);
      }
      if (Array.isArray(restPs.forBombTicks) && restPs.forBombTicks.length > 0) {
        for (const bomb of restPs.forBombTicks) bomb.turns--;
        const exploding = restPs.forBombTicks.filter(b => b.turns <= 0);
        for (const bomb of exploding) {
          for (const mob of (state.monsters?.filter(m => m.alive) || [])) {
            mob.hp = Math.max(0, mob.hp - bomb.dmg);
            if (mob.hp <= 0) killCheck(mob, false);
          }
          state.logs.push(`💣 BOOM (${currentMember.username}) — **${bomb.dmg}** AoE !`);
        }
        restPs.forBombTicks = restPs.forBombTicks.filter(b => b.turns > 0);
      }
    }

    // ── Invocateur — les créatures actives de ce joueur attaquent ce tour ─────
    if (currentMember.specialization === 'invocateur' && restPs.invActiveCreatures.length > 0 && target.alive) {
      if (restPs.invFusionActive && restPs.invFusionStats) {
        const fusionDmg = Math.max(1, restPs.invFusionStats.atk);
        target.hp = Math.max(0, target.hp - fusionDmg);
        state.logs.push(`🌟 **Entité Fusionnée** (${currentMember.username}) → **${target.name}** — **${fusionDmg}** dégâts`);
        if (target.hp <= 0) killCheck(target, false);
        restPs.invFusionTurns--;
        if (restPs.invFusionTurns <= 0) {
          restPs.invFusionActive = false;
          restPs.invActiveCreatures = (restPs.invFusionMembers || []).filter(c => c.isAlive);
          restPs.invFusionMembers = null;
          state.logs.push(`✨ La fusion se dissout — les créatures de **${currentMember.username}** reprennent leur forme.`);
        }
      } else {
        for (const creature of [...restPs.invActiveCreatures]) {
          if (!creature.isAlive) continue;

          if (creature.ability === 'heal_totem') {
            const healAmt = Math.floor(currentMember.maxHp * 0.08);
            currentMember.hp = Math.min(currentMember.maxHp, currentMember.hp + healAmt);
            state.logs.push(`💚 **${creature.name}** (${currentMember.username}) → soigne **+${healAmt}** HP !`);
            continue;
          }

          if (!target.alive) continue;
          // packBonus (Instinct de Meute) et summonMult (summon_power — recalculé
          // depuis stats.summonPower du membre courant, pas une valeur partagée)
          // sont cohérents avec le combat solo. La DEF de la cible est bien
          // prise en compte dans les deux branches ci-dessous (vérifié).
          const packBonus = restPs.invPackInstinct
            ? 1 + (restPs.invActiveCreatures.filter(c => c.isAlive).length * restPs.invPackInstinct)
            : 1.0;
          const summonMult = 1 + ((restPs.itemSummonPower || 0) / 100);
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
            if (target.hp <= 0) killCheck(target, false);
          }
          creature.tripleAttackThisTurn = false;
          state.logs.push(`✨ **${creature.name}** (${currentMember.username}) → **${target.name}** — **${totalCreatureDmg}** dégâts${attacks > 1 ? ` (×${attacks})` : ''}`);

          if (restPs.invLinkedRegen) currentMember.hp = Math.min(currentMember.maxHp, currentMember.hp + Math.floor(currentMember.maxHp * 0.03));
          if (creature.ability === 'regen') creature.hp = Math.min(creature.maxHp, creature.hp + Math.floor(creature.maxHp * 0.05));
          if (creature.ability === 'drain') currentMember.hp = Math.min(currentMember.maxHp, currentMember.hp + Math.floor(totalCreatureDmg * 0.10));
          if (creature.ability === 'lifesteal') creature.hp = Math.min(creature.maxHp, creature.hp + Math.floor(totalCreatureDmg * 0.15));
          if (creature.ability === 'poison' && target.alive) { target.poisonTurns = Math.max(target.poisonTurns || 0, 3); target.poisonDmg = (target.poisonDmg || 0) + 8; }
          if (creature.ability === 'burn' && target.alive) { target.burnTurns = Math.max(target.burnTurns || 0, 2); target.burnDmg = (target.burnDmg || 0) + 10; }

          if (creature.tempTurns !== undefined) {
            creature.tempTurns--;
            if (creature.tempTurns <= 0) { creature.isAlive = false; state.logs.push(`💨 **${creature.name}** disparaît.`); }
          }
        }

        if (restPs.invPactBoostActive) {
          for (const c of restPs.invActiveCreatures) c.atkMult = Math.max(1.0, (c.atkMult || 1) - 0.30);
          restPs.invPactBoostActive = false;
        }
        for (const c of restPs.invActiveCreatures) {
          if (c.hp <= 0 && c.isAlive) {
            if (restPs.invResurrectionReady) {
              c.hp = Math.floor(c.maxHp * 0.30);
              restPs.invResurrectionReady = false;
              state.logs.push(`💫 **${c.name}** est ressuscité(e) à 30% HP !`);
            } else {
              c.isAlive = false;
              restPs.invDeadThisCombat?.add(c.name);
              state.logs.push(`💀 **${c.name}** est détruit(e) !`);
            }
          }
        }
        restPs.invActiveCreatures = restPs.invActiveCreatures.filter(c => c.isAlive);
      }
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

  // Zones 30+ — avertissement à la première entrée (une fois pour le membre
  // qui lance le combat, pas un message par membre pour éviter le spam de canal).
  const ZONE_WARNINGS = {
    void_primordial: ['entered_void_primordial', "🌑 **Le Vide Primordial** — Tes invocations seront dévorées ici. Nécromancien, Forgeur, Invocateur : soyez vigilants."],
    midas_kingdom:   ['entered_midas_kingdom', "👑 **Royaume de Midas** — Les monstres volent votre or. Si le groupe perd contre le Roi, il prendra un item équipé à celui qu'il aura mis KO — pour toujours."],
    beyond:          ['entered_beyond', "✨ **L'Au-delà** — La zone finale. Les monstres se régénèrent, renvoient vos dégâts et ignorent parfois vos attaques. Seuls les meilleurs survivent."],
  };
  if (ZONE_WARNINGS[zone] && members[0]) {
    const [flag, message] = ZONE_WARNINGS[zone];
    await sendZoneWarning(members[0].user_id, flag, interaction.channel, message).catch(() => {});
  }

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
    const mobAtk = Math.floor(parseInt(base.atk) * atkMult);
    monsters.push({
      id: i,
      name: base.name,
      emoji: base.emoji || '👹',
      hp: rawHp,
      maxHp: rawHp,
      atk: mobAtk,
      def: parseInt(base.def),
      alive: true,
      isNamed:      base.is_named || false,
      lootGuaranteed: false,
      variantKey:   null,
      xpReward:     Math.floor(parseInt(base.xp_reward) * hpMult),
      goldReward:   Math.floor(((parseInt(base.gold_min) + parseInt(base.gold_max)) / 2) * hpMult),
      // Le combat de groupe ne portait aucun trait de monstre jusqu'ici — requis
      // pour les mécaniques zones 30+ (absorption_invoc, malediction_croissante,
      // eradicator, gold_steal_pct, phase_shield, regen_15, reflect_15, midas_king).
      trait: base.trait || null,
      extraTraits: base.extra_traits || [],
      baseAtk: mobAtk,
      curseTurns: 0,
      midasTouches: 0,
      phaseShieldThisTurn: false,
    });
  }

  // Construit le state des membres
  const memberStates = [];
  for (const m of members) {
    const player = playerCache[m.user_id];
    if (!player) continue;
    const { weapon, armor, accessory } = await fetchEquipped(player);
    const stats = computeStats(player, weapon, armor, accessory);
    // Même garde défensive que le fix NaN HP donjon (solo + groupe) —
    // Math.min(NaN, x) retourne toujours NaN quel que soit x.
    const rawHp = parseInt(player.hp);
    const safeHp = Number.isFinite(rawHp) && rawHp >= 0
      ? Math.min(rawHp, stats.maxHp)
      : stats.maxHp;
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
      hp:                 safeHp,
      maxHp:              stats.maxHp,
      atk:                stats.atk,
      def:                stats.def,
      alive:              true,
      spectating:         false,
    });
  }

  // ── Scaling dynamique — mobs adaptés à la puissance du membre le plus fort
  // du groupe (pas une moyenne : le combat doit rester dangereux même si le
  // reste du groupe est plus faible). Boss nommés à 70% du multiplicateur.
  let mobScalingTier = 0;
  if (memberStates.length) {
    const strongestMember = memberStates.reduce((best, m) =>
      (m.atk || 0) > (best.atk || 0) ? m : best, memberStates[0]
    );
    const groupScaling = computeMobScaling({ atk: strongestMember.atk, maxHp: strongestMember.maxHp }, zone);
    mobScalingTier = groupScaling.tier;
    for (const mob of monsters) {
      const effScaling = mob.isNamed
        ? { hp: 1 + (groupScaling.hp - 1) * 0.7, atk: 1 + (groupScaling.atk - 1) * 0.7 }
        : groupScaling;
      mob.hp = Math.max(1, Math.floor(mob.hp * effScaling.hp));
      mob.maxHp = mob.hp;
      mob.atk = Math.max(1, Math.floor(mob.atk * effScaling.atk));
      mob.baseAtk = mob.atk;
    }
  }

  const playerStates = {};
  for (const m of memberStates) {
    playerStates[m.user_id] = createPlayerState();
    // Maîtrise des sorts — préchargée par membre (comme en solo/donjon). Sans
    // ceci, masteryMap restait à {} pour toute la partie et le multiplicateur
    // de maîtrise ne s'appliquait jamais en combat de groupe.
    const { rows: masteryRowsGrp } = await pool.query(
      'SELECT skill_id, uses, mastery_level FROM spell_mastery WHERE user_id = $1',
      [m.user_id]
    );
    for (const row of masteryRowsGrp) {
      const lvl = parseInt(row.mastery_level) - 1;
      playerStates[m.user_id].masteryMap[row.skill_id] = {
        uses: parseInt(row.uses),
        level: lvl,
        multiplier: MASTERY_MULTIPLIERS[lvl] || 1.0,
      };
    }
    // Invocateur — précharge la collection une seule fois ici (comme en solo),
    // pour éviter tout accès DB depuis applySkillSideEffects (synchrone).
    if (m.specialization === 'invocateur') {
      // Créatures mortes lors d'un combat précédent (hp=0 en DB) — restaurées
      // à max_hp avant chaque nouveau combat (voir startCombat en solo).
      await pool.query(
        `UPDATE summoner_collection SET hp = max_hp WHERE user_id = $1 AND hp <= 0`,
        [m.user_id]
      ).catch(() => {});
      let { rows: collRows } = await pool.query(
        'SELECT * FROM summoner_collection WHERE user_id = $1',
        [m.user_id]
      );
      // Filet de sécurité — collection vide malgré la spécialisation.
      if (!collRows.length) {
        console.warn(`[INVOCATEUR] Collection vide pour ${m.user_id} (groupe) — insertion des créatures de départ`);
        await ensureSummonerStarters(m.user_id).catch(err => console.error('[INVOCATEUR] ensureSummonerStarters:', err.message));
        const reloaded = await pool.query('SELECT * FROM summoner_collection WHERE user_id = $1', [m.user_id]);
        collRows = reloaded.rows;
      }
      playerStates[m.user_id].invCollectionCache = collRows;
      playerStates[m.user_id].invMaxActive = m.level >= 20 ? 4 : 3;
      playerStates[m.user_id].invMaxCollection = m.level >= 20 ? 7 : 6;
    }
  }

  const state = {
    groupId,
    monsters,
    members:          memberStates,
    playerStates,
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
    mobScalingTier:   mobScalingTier,
  };
  if (mobScalingTier > 0) {
    const tierLabels = ['', '⚡ Monstres renforcés', '💀 Monstres puissants', '☠️ Monstres légendaires'];
    state.logs.push(`${tierLabels[mobScalingTier]} — ils ont senti votre puissance !`);
  }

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
        { label: '🌑 Le Vide Primordial', description: 'Niveau 35+', value: 'void_primordial' },
        { label: '👑 Royaume de Midas',   description: 'Niveau 50+', value: 'midas_kingdom'   },
        { label: '✨ L\'Au-delà',         description: 'Niveau 75+', value: 'beyond' },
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
