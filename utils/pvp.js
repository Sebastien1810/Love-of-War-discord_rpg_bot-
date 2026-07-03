import {
  CLASSES, SPEC_BRANCHES,
  calcDamage, skillPower, computeStats,
  getPlayerSkills, hpBar, getStatBonus,
} from './game.js';
import { pool } from './database.js';
import { incrementQuestProgress } from './quests.js';

// ─── IN-MEMORY STATE ─────────────────────────────────────────────────────────
export const activePvpUsers    = new Set();   // userId → currently in PVP
export const pvpFights         = new Map();   // fightId → fight state
export const challengeCooldowns = new Map();  // `${cId}-${dId}` → timestamp
export const matchmakingQueue  = new Map();   // userId → { player, interaction, msg }

// ─── RANKS ────────────────────────────────────────────────────────────────────
export const PVP_RANKS = [
  { min: 0,    max: 99,       emoji: '🥉', name: 'Bronze' },
  { min: 100,  max: 299,      emoji: '🥈', name: 'Argent' },
  { min: 300,  max: 599,      emoji: '🥇', name: 'Or' },
  { min: 600,  max: 999,      emoji: '💎', name: 'Diamant' },
  { min: 1000, max: Infinity, emoji: '👑', name: 'Légendaire' },
];

export function getRank(points) {
  return PVP_RANKS.find(r => points >= r.min && points <= r.max) ?? PVP_RANKS[0];
}

// ─── DB HELPERS ──────────────────────────────────────────────────────────────
export async function getPvpStats(userId) {
  const { rows } = await pool.query('SELECT * FROM pvp_stats WHERE user_id=$1', [userId]);
  if (rows[0]) return rows[0];
  await pool.query('INSERT INTO pvp_stats (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [userId]);
  const { rows: r2 } = await pool.query('SELECT * FROM pvp_stats WHERE user_id=$1', [userId]);
  return r2[0];
}

export async function applyPvpResult({ p1Id, p2Id, winnerId, isDraw, mise, forfeited = false }) {
  const loserId = winnerId === p1Id ? p2Id : p1Id;
  let questCompletions = [];
  if (isDraw) {
    await pool.query(
      'UPDATE pvp_stats SET points=GREATEST(0,points+5), draws=draws+1, updated_at=NOW() WHERE user_id IN ($1,$2)',
      [p1Id, p2Id],
    );
  } else {
    const losePts = forfeited ? 30 : 15;
    await pool.query(
      'UPDATE pvp_stats SET points=points+25, wins=wins+1, streak=streak+1, updated_at=NOW() WHERE user_id=$1',
      [winnerId],
    );
    await pool.query(
      'UPDATE pvp_stats SET points=GREATEST(0,points-$2), losses=losses+1, streak=0, updated_at=NOW() WHERE user_id=$1',
      [loserId, losePts],
    );
    if (mise > 0) {
      await pool.query('UPDATE players SET gold=gold+$2 WHERE user_id=$1', [winnerId, mise]);
      await pool.query('UPDATE players SET gold=GREATEST(0,gold-$2) WHERE user_id=$1', [loserId, mise]);
    }
    // Quête "win_pvp" — uniquement le vainqueur (pas en cas d'abandon forcé sans victoire réelle)
    questCompletions = await incrementQuestProgress(winnerId, 'win_pvp', 1).catch(() => []);
  }
  await pool.query(
    'INSERT INTO pvp_history (challenger_id, defender_id, winner_id, mise, points_exchanged) VALUES ($1,$2,$3,$4,$5)',
    [p1Id, p2Id, isDraw ? null : winnerId, mise, isDraw ? 5 : 25],
  );
  return { questCompletions };
}

// ─── FIGHTER STATE ────────────────────────────────────────────────────────────
async function fetchEquippedItem(invId) {
  if (!invId) return null;
  const { rows } = await pool.query(
    'SELECT i.*,inv.rolled_atk,inv.rolled_def,inv.rolled_hp,inv.rolled_effect_val,inv.enchantments FROM items i JOIN inventory inv ON inv.item_id=i.id WHERE inv.id=$1',
    [invId],
  );
  return rows[0] || null;
}

export async function buildFighterState(player) {
  const [weapon, armor, accessory] = await Promise.all([
    fetchEquippedItem(player.equipped_weapon),
    fetchEquippedItem(player.equipped_armor),
    fetchEquippedItem(player.equipped_accessory),
  ]);
  const { atk, def, maxHp, summonPower } = computeStats(player, weapon, armor, accessory);
  const skills = getPlayerSkills(player.class, player.level, player.skill_specs || {}, player.specialization);
  const cooldowns = Object.fromEntries(skills.map(s => [s.id, 0]));

  return {
    player, weapon, armor, accessory,
    hp: maxHp, maxHp,
    atk, def,
    itemSummonPower: summonPower || 0,
    skills, skillCooldowns: cooldowns,
    skillSpecs: player.skill_specs || {},
    ultUsed: false,
    // Attacker buff states
    absorbTurns: 0, absorbUsed: false, absorbPct: 60,
    dmgReduceTurns: 0, dmgReducePct: 0,
    immuneTurns: 0,
    palResurrected: false,
    brsRageTurns: 0, brsRageAtkBonus: 0,
    brsLifestealTurns: 0, brsLifestealPct: 0,
    brsIgnoreDefTurns: 0,
    dkConvertTurns: 0, dkConvertPct: 0,
    dkAtkMult: 1, dkAtkTurns: 0,
    necSkeletons: 0, necSkelAtk: 0.20,
    brdAtkBuff: 0, brdAtkBuffTurns: 0,
    assDoubleTurns: 0, assEvadePending: false,
    wolfActive: false, wolfAtk: 0.25,
    wolfExtraTurns: 0, wolfExtraCount: 0,
    wolfFuryTurns: 0, wolfFuryMult: 3,
    wolfCritThisTurn: false, wolfTripleThisTurn: false,
    familiarTurns: 0, familiarAtk: 0, familiarCount: 1,
    ignoreDefTurns: 0,
    // Debuffs on THIS player (inflicted by opponent)
    stunned: 0,
    poisonTurns: 0, poisonDmg: 0,
    burnTurns: 0, burnDmg: 0,
    brdMissTurns: 0,    // opponent's attacks may miss
    brdSelfDmgTurns: 0, // takes self-damage each of their turns
    eleBurnTurns: 0, eleBurnDmg: 0, // burn ticking on this fighter
  };
}

// ─── SKILL DAMAGE (copie exacte de attack.js computeSkillDamage) ──────────────
function pvpComputeSkillDamage(skillId, pow, atk, oppDef, ignoreDef, oppHp, oppMaxHp) {
  if (skillId === 'w1') return Math.floor(calcDamage(atk, oppDef, { ignoreDef }) * pow.mult);
  if (skillId === 'w2') return calcDamage(atk, oppDef, { ignoreDef });
  if (skillId === 'w3') return calcDamage(atk, oppDef, { ignoreDef });
  if (skillId === 'w4') { let d = 0; for (let h = 0; h < pow.hits; h++) d += calcDamage(Math.floor(atk * pow.atkMult), oppDef, { ignoreDef }); return d; }
  if (skillId === 'w5') return oppHp / oppMaxHp < pow.threshold ? Math.floor(calcDamage(atk, oppDef, { ignoreDef }) * pow.mult) : calcDamage(atk, oppDef, { ignoreDef });
  if (skillId === 'w6') return Math.floor(calcDamage(atk, oppDef, { ignoreDef }) * pow.mult);
  if (skillId === 'w_ult') return oppHp / oppMaxHp < pow.threshold ? oppHp : Math.floor(calcDamage(atk, oppDef, { ignoreDef }) * pow.mult);
  if (skillId === 'm1') return calcDamage(atk, oppDef, { ignoreDef: ignoreDef + pow.ignoreDef });
  if (skillId === 'm2') return Math.floor((oppHp * pow.drain) / 100);
  if (skillId === 'm3') return Math.floor(calcDamage(atk, oppDef, { ignoreDef }) * pow.mult);
  if (skillId === 'm4') return calcDamage(atk, oppDef, { ignoreDef });
  if (skillId === 'm5') return Math.floor(atk * pow.familiarAtk) * pow.turns;
  if (skillId === 'm6') return Math.floor(oppHp * pow.drainPct);
  if (skillId === 'm_ult') return Math.floor(calcDamage(atk, oppDef, { ignoreDef: 100 }) * pow.mult);
  if (skillId === 'a1') return calcDamage(atk, oppDef, { ignoreDef, isCrit: true, critMult: pow.critMult });
  if (skillId === 'a2') return calcDamage(atk, oppDef, { ignoreDef });
  if (skillId === 'a3') { let d = 0; for (let h = 0; h < pow.hits; h++) d += calcDamage(Math.floor(atk * 0.6), oppDef, { ignoreDef }); return d; }
  if (skillId === 'a4') return calcDamage(atk, oppDef, { ignoreDef: 100, isCrit: true, critMult: pow.critMult });
  if (skillId === 'a5') return Math.floor(calcDamage(atk, oppDef, { ignoreDef }) * pow.atkMult);
  if (skillId === 'a6') { let d = 0; for (let h = 0; h < pow.hits; h++) d += calcDamage(atk, oppDef, { ignoreDef }); return d; }
  if (skillId === 'a_ult') { let d = 0; for (let h = 0; h < pow.hits; h++) d += calcDamage(Math.floor(atk * pow.atkMult), oppDef, { ignoreDef }); return d; }
  if (skillId === 'pal_1') return Math.floor(calcDamage(atk, oppDef, { ignoreDef }) * (pow.mult || 1));
  if (skillId === 'pal_2') return 0;
  if (skillId === 'pal_3') return 0;
  if (skillId === 'pal_4') return oppHp / oppMaxHp < (pow.threshold || 0.5) ? Math.floor(calcDamage(atk, oppDef, { ignoreDef }) * (pow.mult || 2)) : calcDamage(atk, oppDef, { ignoreDef });
  if (skillId === 'pal_5') return 0;
  if (skillId === 'pal_6') return 0;
  if (skillId === 'pal_7') { const lost = 1 - oppHp / oppMaxHp; return Math.floor(calcDamage(atk, oppDef, { ignoreDef }) * (0.5 + lost * 2)); }
  if (skillId === 'pal_ult') return Math.floor(calcDamage(atk, oppDef, { ignoreDef: 100 }) * (pow.mult || 5));
  if (skillId === 'brs_1') return 0;
  if (skillId === 'brs_2') return Math.floor(calcDamage(atk, oppDef, { ignoreDef }) * (pow.mult || 2));
  if (skillId === 'brs_3') { let d = 0; for (let h = 0; h < (pow.hits || 3); h++) d += calcDamage(Math.floor(atk * (pow.atkMult || 0.8)), oppDef, { ignoreDef }); return d; }
  if (skillId === 'brs_4') return 0;
  if (skillId === 'brs_5') { const lost = 1 - oppHp / oppMaxHp; return Math.floor(calcDamage(atk, oppDef, { ignoreDef }) * (1 + lost)); }
  if (skillId === 'brs_6') { let d = 0; const n = pow.hits || 5; for (let h = 0; h < n; h++) d += calcDamage(Math.floor(atk * (0.6 + Math.random() * 0.9)), oppDef, { ignoreDef }); return d; }
  if (skillId === 'brs_7') return Math.floor(calcDamage(atk, oppDef, { ignoreDef: 100 }) * 2);
  if (skillId === 'brs_ult') return Math.floor(oppHp * (pow.pct || 0.8));
  if (skillId === 'dk_1') return Math.floor(oppHp * ((pow.drainPct || 20) / 100));
  if (skillId === 'dk_2') return calcDamage(atk, oppDef, { ignoreDef });
  if (skillId === 'dk_3') return Math.floor(calcDamage(atk, oppDef, { ignoreDef }) * 1.5);
  if (skillId === 'dk_4') return 0;
  if (skillId === 'dk_5') return 0;
  if (skillId === 'dk_6') return Math.floor(oppHp * ((pow.drainPct || 35) / 100));
  if (skillId === 'dk_7') { let d = 0; for (let h = 0; h < (pow.hits || 4); h++) d += calcDamage(atk, oppDef, { ignoreDef }); return d; }
  if (skillId === 'dk_ult') return oppHp / oppMaxHp < (pow.threshold || 0.35) ? oppHp : Math.floor(oppHp * (pow.drainPct || 0.6));
  if (skillId === 'nec_1') return 0;
  if (skillId === 'nec_2') return 0;
  if (skillId === 'nec_3') return 0;
  if (skillId === 'nec_4') return 0; // handled inline (skeleton army)
  if (skillId === 'nec_5') return 0;
  if (skillId === 'nec_6') return 0;
  if (skillId === 'nec_7') return 0; // handled inline (sacrifice)
  if (skillId === 'nec_ult') return 0;
  if (skillId === 'ele_1') return calcDamage(atk, oppDef, { ignoreDef });
  if (skillId === 'ele_2') { const n = (pow.minHits || 2) + Math.floor(Math.random() * ((pow.maxHits || 4) - (pow.minHits || 2) + 1)); let d = 0; for (let h = 0; h < n; h++) d += calcDamage(Math.floor(atk * (pow.atkMult || 0.6)), oppDef, { ignoreDef }); return d; }
  if (skillId === 'ele_3') return Math.floor(calcDamage(atk, oppDef, { ignoreDef }) * (pow.mult || 1.2));
  if (skillId === 'ele_4') return Math.floor(calcDamage(atk, oppDef, { ignoreDef }) * (pow.mult || 1.5));
  if (skillId === 'ele_5') return Math.floor(calcDamage(atk, oppDef, { ignoreDef }) * (pow.mult || 3));
  if (skillId === 'ele_6') return Math.floor(calcDamage(atk, oppDef, { ignoreDef: 100 }) * (pow.mult || 4));
  if (skillId === 'ele_7') { let d = 0; for (let h = 0; h < (pow.hits || 5); h++) d += calcDamage(Math.floor(atk * (pow.atkMult || 0.8)), oppDef, { ignoreDef }); return d; }
  if (skillId === 'ele_ult') return Math.floor(calcDamage(atk, oppDef, { ignoreDef: 100 }) * (pow.baseMult || 10));
  if (skillId === 'brd_1') return 0;
  if (skillId === 'brd_2') return calcDamage(atk, oppDef, { ignoreDef });
  if (skillId === 'brd_3') return 0;
  if (skillId === 'brd_4') return calcDamage(atk, oppDef, { ignoreDef });
  if (skillId === 'brd_5') return 0;
  if (skillId === 'brd_6') return calcDamage(atk, oppDef, { ignoreDef });
  if (skillId === 'brd_7') { if (oppHp / oppMaxHp < (pow.threshold || 0.4) && Math.random() < (pow.instakillChance || 0.3)) return oppHp; return Math.floor(calcDamage(atk, oppDef, { ignoreDef }) * (pow.mult || 2)); }
  if (skillId === 'brd_ult') return 0;
  if (skillId === 'ass_1') return calcDamage(atk, oppDef, { ignoreDef: ignoreDef + (pow.ignoreDef || 50), isCrit: true, critMult: pow.critMult || 2.5 });
  if (skillId === 'ass_2') return 0;
  if (skillId === 'ass_3') return calcDamage(atk, oppDef, { ignoreDef });
  if (skillId === 'ass_4') { if (Math.random() < (pow.instakillChance || 0.3)) return oppHp; return Math.floor(calcDamage(atk, oppDef, { ignoreDef }) * (pow.mult || 3)); }
  if (skillId === 'ass_5') { let d = 0; for (let h = 0; h < (pow.hits || 4); h++) d += calcDamage(Math.floor(atk * (pow.atkMult || 0.8)), oppDef, { ignoreDef, isCrit: true, critMult: pow.critMult || 2.0 }); return d; }
  if (skillId === 'ass_6') return oppHp / oppMaxHp > (pow.threshold || 0.7) ? Math.floor(calcDamage(atk, oppDef, { ignoreDef }) * (pow.mult || 4)) : calcDamage(atk, oppDef, { ignoreDef });
  if (skillId === 'ass_7') return calcDamage(atk, oppDef, { ignoreDef });
  if (skillId === 'ass_ult') return Math.floor(calcDamage(atk, oppDef, { ignoreDef }) * (pow.mult || 6));
  if (skillId === 'rng_1') return 0;
  if (skillId === 'rng_2') return Math.floor(calcDamage(atk, oppDef, { ignoreDef }) * (pow.dmgBonus || 1.3));
  if (skillId === 'rng_3') return 0;
  if (skillId === 'rng_4') return 0;
  if (skillId === 'rng_5') return 0; // handled inline (wolf)
  if (skillId === 'rng_6') return 0; // handled inline (wolf x3)
  if (skillId === 'rng_7') return 0;
  if (skillId === 'rng_ult') return 0;
  if (skillId === 'bnt_1') return calcDamage(atk, oppDef, { ignoreDef });
  if (skillId === 'bnt_2') return calcDamage(atk, oppDef, { ignoreDef });
  if (skillId === 'bnt_3') return calcDamage(atk, oppDef, { ignoreDef });
  if (skillId === 'bnt_4') return Math.floor(calcDamage(atk, oppDef, { ignoreDef: 100 }) * (pow.mult || 2));
  if (skillId === 'bnt_5') return calcDamage(atk, oppDef, { ignoreDef });
  if (skillId === 'bnt_6') return calcDamage(atk, oppDef, { ignoreDef });
  if (skillId === 'bnt_7') return calcDamage(atk, oppDef, { ignoreDef });
  if (skillId === 'bnt_ult') { if (Math.random() < (pow.instakillChance || 0.25)) return oppHp; return Math.floor(calcDamage(atk, oppDef, { ignoreDef }) * (pow.mult || 5)); }
  return calcDamage(atk, oppDef, { ignoreDef });
}

// ─── SKILL SIDE EFFECTS (adapté de attack.js applySkillSideEffects) ───────────
// state.pHp/maxHp = attacker, state.mHp/mAtk/mDef/monsterSkipTurns = opponent
function pvpApplySkillEffects(skillId, pow, state, pdmg, specs = {}) {
  let desc = '';
  if (skillId === 'w2') { state.mAtk = Math.floor(state.mAtk * (1 - pow.atkReduce / 100)); desc += `ATK -${pow.atkReduce}% ! `; }
  if (skillId === 'w3') { state.absorbUsed = true; state.absorbPct = pow.absorb || 60; desc += `Absorption ${pow.absorb}% ! `; }
  if (skillId === 'w4') {
    if (specs.w4_var === 'A' || specs.w4_var2 === 'A') { state.oppBurnTurns = specs.w4_var2 === 'A' ? 5 : 3; state.oppBurnDmg = specs.w4_var2 === 'A' ? 25 : 15; desc += `🔥 Brûlure ! `; }
    if (specs.w4_var === 'B' || specs.w4_var2 === 'B') { const pct = specs.w4_var2 === 'B' ? 0.7 : 0.4; state.pHp = Math.min(state.pHp + Math.floor(pdmg * pct), state.maxHp); desc += `🩸 Vol de vie ! `; }
  }
  if (skillId === 'w5') desc += `💀 Exécution ! `;
  if (skillId === 'w6') { state.immuneTurns = specs.w6_var2 === 'A' ? 2 : 1; desc += `🔱 Immunité ! `; }
  if (skillId === 'w_ult') { state.immuneTurns = 2; desc += '💫 JUGEMENT DIVIN ! '; }
  if (skillId === 'm2') { const hm = specs.m2_var === 'B' ? 2 : 1; state.pHp = Math.min(state.pHp + Math.floor(pdmg * hm), state.maxHp); desc += `💜 Drain +${Math.floor(pdmg * hm)} HP ! `; }
  if (skillId === 'm3') { const sd = Math.floor((pdmg * pow.selfDmg) / 100); state.pHp -= sd; desc += `⚡ x${pow.mult} (-${sd} HP) ! `; }
  if (skillId === 'm4') { state.monsterSkipTurns = specs.m4_var2 === 'A' ? 2 : specs.m4_var === 'A' ? 1 : 0; desc += '⏳ Tour annulé ! '; }
  if (skillId === 'm5') {
    const t = specs.m5_var2 === 'A' ? 5 : specs.m5_var === 'A' ? 5 : specs.m5_var2 === 'B' ? 4 : 3;
    const fc = specs.m5_var2 === 'B' ? 3 : specs.m5_var === 'B' ? 2 : 1;
    const fa = specs.m5_var2 === 'A' ? 1.2 : specs.m5_var === 'A' ? 0.8 : 0.5;
    state.familiarTurns = t; state.familiarAtk = fa; state.familiarCount = fc;
    desc += `🔯 x${fc} familier(s) ${t} tours ! `;
  }
  if (skillId === 'm6') desc += `🌌 Singularité ${pdmg} HP ! `;
  if (skillId === 'm_ult') desc += '💫 APOCALYPSE ARCANIQUE ! ';
  if (skillId === 'a1') desc += `🎯 Crit x${pow.critMult?.toFixed(1)} ! `;
  if (skillId === 'a2') { state.oppPoisonTurns = specs.a2_var2 === 'A' ? 8 : specs.a2_var === 'A' ? 5 : 3; state.oppPoisonDmg = pow.poisonDmg; desc += `🕸️ Poison ! `; }
  if (skillId === 'a4') { desc += `🦅 Crit x${pow.critMult} ! `; if (specs.a4_var === 'B' || specs.a4_var2 === 'B') state.ignoreDefTurns = specs.a4_var2 === 'B' ? 5 : 3; }
  if (skillId === 'a5') { state.monsterSkipTurns = specs.a5_var2 === 'A' ? 3 : specs.a5_var === 'A' ? 2 : 1; if (specs.a5_var === 'B' || specs.a5_var2 === 'B') { state.oppPoisonTurns = 3; state.oppPoisonDmg = 15; } desc += `🌑 Tour annulé ! `; }
  if (skillId === 'a6') desc += `💥 Barrage ${pow.hits} flèches ! `;
  if (skillId === 'a_ult') desc += '💫 TEMPÊTE MORTELLE ! ';
  if (skillId === 'pal_1') { const h = Math.floor(pdmg * (pow.healPct || 15) / 100); state.pHp = Math.min(state.pHp + h, state.maxHp); desc += `✨ +${h} HP ! `; }
  if (skillId === 'pal_2') { state.absorbTurns = pow.turns || 2; desc += `🛡️ Bouclier ! `; }
  if (skillId === 'pal_3') { const h = Math.floor(state.maxHp * (pow.healPct || 30) / 100); state.pHp = Math.min(state.pHp + h, state.maxHp); state.immuneTurns = 1; desc += `💫 +${h} HP + Immunité ! `; }
  if (skillId === 'pal_4' && pdmg > 0) desc += `⚡ x2 ! `;
  if (skillId === 'pal_5') { state.dmgReducePct = pow.reducePct || 40; state.dmgReduceTurns = pow.turns || 3; desc += `🌟 -${pow.reducePct || 40}% dégâts ! `; }
  if (skillId === 'pal_6') desc += `🕊️ Résurrection passive ! `;
  if (skillId === 'pal_7') desc += `⚖️ Jugement ! `;
  if (skillId === 'pal_ult') { const h = Math.floor(state.maxHp * 0.5); state.pHp = Math.min(state.pHp + h, state.maxHp); state.immuneTurns = 2; desc += `👼 WRATH DIVINE ! +${h} HP + Immunité 2 ! `; }
  if (skillId === 'brs_1') { state.brsRageAtkBonus = pow.atkBonus || 50; state.brsRageTurns = pow.turns || 3; desc += `😤 ATK +${pow.atkBonus || 50}% ! `; }
  if (skillId === 'brs_2') { const sd = Math.floor(state.maxHp * (pow.selfDmgPct || 10) / 100); state.pHp -= sd; desc += `💢 x2 (-${sd} HP) ! `; }
  if (skillId === 'brs_3') desc += `🔥 Frénésie x3 ! `;
  if (skillId === 'brs_4') { state.brsLifestealPct = pow.lifestealPct || 40; state.brsLifestealTurns = pow.turns || 3; desc += `🩸 Lifesteal ! `; }
  if (skillId === 'brs_5') desc += `🐗 Instinct Bestial ! `;
  if (skillId === 'brs_6') desc += `🗡️ Carnage x5 ! `;
  if (skillId === 'brs_7') { state.brsIgnoreDefTurns = pow.turns || 2; desc += `⚔️ Ignore DEF ! `; }
  if (skillId === 'brs_ult') desc += `🌋 RAGNAROK ! `;
  if (skillId === 'dk_1') { state.pHp = Math.min(state.pHp + pdmg, state.maxHp); desc += `💜 Drain +${pdmg} HP ! `; }
  if (skillId === 'dk_2') { state.oppPoisonTurns = pow.turns || 3; state.oppPoisonDmg = pow.poisonDmg || 15; desc += `🌑 Poison ! `; }
  if (skillId === 'dk_3') { state.mDef = Math.floor(state.mDef * (1 - (pow.defReducePct || 30) / 100)); desc += `⚫ DEF -${pow.defReducePct || 30}% ! `; }
  if (skillId === 'dk_4') { const sd = Math.floor(state.maxHp * (pow.selfDmgPct || 15) / 100); state.pHp -= sd; state.dkAtkMult = pow.atkMult || 2; state.dkAtkTurns = pow.turns || 2; desc += `🖤 Pacte ! ATK x${pow.atkMult || 2} ! `; }
  if (skillId === 'dk_5') { state.dkConvertPct = pow.convertPct || 50; state.dkConvertTurns = pow.turns || 3; desc += `🛡️ Armure Ténèbres ! `; }
  if (skillId === 'dk_6') { state.pHp = Math.min(state.pHp + pdmg, state.maxHp); state.immuneTurns = 1; desc += `🌀 Vortex +${pdmg} HP ! `; }
  if (skillId === 'dk_7') { const heal = Math.floor(pdmg * (pow.lifestealPct || 25) / 100); state.pHp = Math.min(state.pHp + heal, state.maxHp); desc += `🏇 Drain +${heal} HP ! `; }
  if (skillId === 'dk_ult') { state.pHp = Math.min(state.pHp + pdmg, state.maxHp); state.immuneTurns = 2; desc += `☠️ TYRAN ! +${pdmg} HP ! `; }
  if (skillId === 'nec_1') { state.necSkeletons = Math.min((state.necSkeletons || 0) + 1, 3); desc += `💀 +1 squelette (${state.necSkeletons}) ! `; }
  if (skillId === 'nec_2') { const sd = Math.floor(state.maxHp * (pow.selfDmgPct || 10) / 100); state.pHp -= sd; state.necSkeletons = Math.min((state.necSkeletons || 0) + (pow.count || 2), 3); desc += `💀 +${pow.count || 2} squelettes ! `; }
  if (skillId === 'nec_3') desc += `🛡️ Armure d'Os ! `;
  if (skillId === 'nec_5') desc += `☀️ Résurrection squelette ! `;
  if (skillId === 'nec_6') { state.necSkelAtk = (state.necSkelAtk || 0.20) * 1.3; desc += `👑 Armée renforcée ! `; }
  if (skillId === 'nec_7') { desc += `💣 Apocalypse (${state.necSkeletons || 0} squelettes) ! `; }
  if (skillId === 'nec_ult') { state.immuneTurns = 1; desc += `☠️ LICHE ! `; }
  if (skillId === 'ele_1') { state.monsterSkipTurns = 1; desc += `❄️ Gel 1 tour ! `; }
  if (skillId === 'ele_3') { state.oppBurnTurns = pow.burnTurns || 4; state.oppBurnDmg = pow.burnDmg || 20; desc += `🔥 Brûlure ! `; }
  if (skillId === 'ele_4') { state.monsterSkipTurns = pow.stunTurns || 2; desc += `🌨️ Gelé ! `; }
  if (skillId === 'ele_6') desc += `🌪️ Fusion Élémentaire ! `;
  if (skillId === 'ele_7') desc += `🌌 Rift x5 ! `;
  if (skillId === 'ele_ult') desc += `💥 SINGULARITÉ ! `;
  if (skillId === 'brd_1') { state.brdAtkBuff = pow.atkBuff || 30; state.brdAtkBuffTurns = pow.turns || 3; desc += `🎵 ATK +${pow.atkBuff || 30}% ! `; }
  if (skillId === 'brd_2') { state.oppMissTurns = pow.turns || 2; desc += `🎶 Monstre rate 50% ! `; }
  if (skillId === 'brd_3') { const h = Math.floor(state.maxHp * (pow.healPct || 25) / 100); state.pHp = Math.min(state.pHp + h, state.maxHp); desc += `💚 +${h} HP ! `; }
  if (skillId === 'brd_4') { state.brdAtkBuff = (state.brdAtkBuff || 0) + (pow.atkBuff || 50); state.brdAtkBuffTurns = pow.turns || 2; desc += `🎺 ATK +${pow.atkBuff || 50}% ! `; }
  if (skillId === 'brd_5') { state.oppSelfDmgTurns = 2; desc += `😵 Discorde ! `; }
  if (skillId === 'brd_6') { state.monsterSkipTurns = pow.stunTurns || 2; state.mAtk = Math.floor(state.mAtk * (1 - (pow.atkReduce || 40) / 100)); desc += `🧜 Chant des Sirènes ! `; }
  if (skillId === 'brd_7') desc += `🎻 Requiem ! `;
  if (skillId === 'brd_ult') { const h = Math.floor(state.maxHp * 0.4); state.pHp = Math.min(state.pHp + h, state.maxHp); state.immuneTurns = 2; desc += `🎼 SYMPHONIE FINALE ! +${h} HP ! `; }
  if (skillId === 'ass_1') desc += `🗡️ Lame de l'Ombre ! `;
  if (skillId === 'ass_2') { state.assEvadePending = true; desc += `👤 Disparition ! `; }
  if (skillId === 'ass_3') { state.oppPoisonTurns = pow.turns || 4; state.oppPoisonDmg = pow.poisonDmg || 30; desc += `☠️ Poison mortel ! `; }
  if (skillId === 'ass_4') desc += pdmg > 0 ? `💀 Frappe Fatale ! ` : '';
  if (skillId === 'ass_5') desc += `⚔️ Danse x4 crits ! `;
  if (skillId === 'ass_6') desc += `🌑 Exécution Silencieuse ! `;
  if (skillId === 'ass_7') { state.assDoubleTurns = pow.turns || 3; desc += `👥 Ombre Jumelle ! `; }
  if (skillId === 'ass_ult') desc += `💥 MORT SUBITE ! `;
  if (skillId === 'rng_1') { state.wolfActive = true; state.wolfAtk = pow.wolfAtk || 0.25; desc += `🐺 Loup invoqué ! `; }
  if (skillId === 'rng_2') { state.monsterSkipTurns = 1; desc += `🪤 Piège ! `; }
  if (skillId === 'rng_3') { const h = Math.floor(state.maxHp * 0.1); state.pHp = Math.min(state.pHp + h, state.maxHp); desc += `🤝 Lien Sauvage ! +${h} HP ! `; }
  if (skillId === 'rng_4') { state.wolfExtraTurns = pow.turns || 3; state.wolfExtraCount = pow.extraWolves || 2; desc += `🐾 Meute ! `; }
  if (skillId === 'rng_5') { state.wolfCritThisTurn = true; desc += `🎯 Instinct ! `; }
  if (skillId === 'rng_6') { state.mDef = Math.floor(state.mDef * 0.5); state.wolfTripleThisTurn = true; desc += `🔍 Traque ! DEF -50% ! `; }
  if (skillId === 'rng_7') { state.wolfFuryTurns = pow.turns || 2; state.wolfFuryMult = 3; desc += `🦁 Fureur ! `; }
  if (skillId === 'rng_ult') { state.wolfAtk = (pow.wolfAtk || 0.25) * 5; desc += `👑 ALPHA ! `; }
  if (skillId === 'bnt_1') { state.bntGoldBonus = 1; desc += `🎯 Cible marquée ! `; } // gold bonus irrelevant in PVP
  if (skillId === 'bnt_2') { state.mDef = Math.floor(state.mDef * (1 - (pow.defReduce || 25) / 100)); desc += `🕸️ Filet ! DEF -${pow.defReduce || 25}% ! `; }
  if (skillId === 'bnt_4') desc += `🏹 Tir de Précision ! `;
  if (skillId === 'bnt_7') desc += `📈 Expertise ! `;
  if (skillId === 'bnt_ult') desc += pdmg > 0 ? `🌟 LÉGENDE VIVANTE ! ` : '';
  return desc;
}

// ─── PROCESS ONE PVP TURN ────────────────────────────────────────────────────
export function processPvpTurn(fight, attackerKey, skillId) {
  const attacker = fight[attackerKey];
  const defKey = attackerKey === 'p1' ? 'p2' : 'p1';
  const defender = fight[defKey];
  const extraLog = [];

  // Tick attacker's own DoTs at the start of their turn
  if (attacker.poisonTurns > 0) {
    const ptDmg = attacker.poisonDmg || 10;
    attacker.hp = Math.max(0, attacker.hp - ptDmg);
    attacker.poisonTurns--;
    extraLog.push(`🕸️ Poison (toi) **-${ptDmg}** HP`);
  }
  if (attacker.burnTurns > 0) {
    const btDmg = attacker.burnDmg || 15;
    attacker.hp = Math.max(0, attacker.hp - btDmg);
    attacker.burnTurns--;
    extraLog.push(`🔥 Brûlure (toi) **-${btDmg}** HP`);
  }
  if (attacker.brdSelfDmgTurns > 0) {
    const selfDmg = Math.floor(attacker.atk * 0.15);
    attacker.hp = Math.max(0, attacker.hp - selfDmg);
    attacker.brdSelfDmgTurns--;
    extraLog.push(`😵 Discorde **-${selfDmg}** HP`);
  }
  if (attacker.eleBurnTurns > 0) {
    attacker.hp = Math.max(0, attacker.hp - attacker.eleBurnDmg);
    attacker.eleBurnTurns--;
    extraLog.push(`🔥 Brûlure **-${attacker.eleBurnDmg}** HP`);
  }

  // Effective attacker stats with buffs
  const brsRageMult = attacker.brsRageTurns > 0 ? 1 + attacker.brsRageAtkBonus / 100 : 1;
  const dkMult = attacker.dkAtkTurns > 0 ? (attacker.dkAtkMult || 1) : 1;
  const brdMult = attacker.brdAtkBuffTurns > 0 ? 1 + (attacker.brdAtkBuff || 0) / 100 : 1;
  const enrageBonus = getStatBonus(attacker.weapon, attacker.armor, 'enrage_self', attacker.accessory);
  const enrageMult = enrageBonus > 0 && attacker.hp / attacker.maxHp < 0.3 ? 1 + enrageBonus / 100 : 1;
  const effAtk = Math.floor(attacker.atk * brsRageMult * dkMult * brdMult * enrageMult);
  const ignoreDef = (attacker.ignoreDefTurns > 0 || attacker.brsIgnoreDefTurns > 0) ? 100 : 0;
  // Item/enchant summon_power — universel aux invocations (loup, squelettes...)
  const summonMult = 1 + ((attacker.itemSummonPower || 0) / 100);

  // Build state bridge for skill functions
  const state = {
    pHp: attacker.hp, maxHp: attacker.maxHp,
    mHp: defender.hp, monsterMaxHp: defender.maxHp,
    mAtk: defender.atk, mDef: defender.def,
    // Attacker buff fields (mutable by pvpApplySkillEffects)
    absorbTurns: attacker.absorbTurns,
    absorbUsed: attacker.absorbUsed,
    absorbPct: attacker.absorbPct,
    immuneTurns: attacker.immuneTurns,
    dmgReduceTurns: attacker.dmgReduceTurns,
    dmgReducePct: attacker.dmgReducePct,
    brsRageTurns: attacker.brsRageTurns,
    brsRageAtkBonus: attacker.brsRageAtkBonus,
    brsLifestealTurns: attacker.brsLifestealTurns,
    brsLifestealPct: attacker.brsLifestealPct,
    brsIgnoreDefTurns: attacker.brsIgnoreDefTurns,
    dkAtkMult: attacker.dkAtkMult,
    dkAtkTurns: attacker.dkAtkTurns,
    dkConvertTurns: attacker.dkConvertTurns,
    dkConvertPct: attacker.dkConvertPct,
    necSkeletons: attacker.necSkeletons,
    necSkelAtk: attacker.necSkelAtk,
    brdAtkBuff: attacker.brdAtkBuff,
    brdAtkBuffTurns: attacker.brdAtkBuffTurns,
    wolfActive: attacker.wolfActive,
    wolfAtk: attacker.wolfAtk,
    wolfExtraTurns: attacker.wolfExtraTurns,
    wolfExtraCount: attacker.wolfExtraCount,
    wolfFuryTurns: attacker.wolfFuryTurns,
    wolfFuryMult: attacker.wolfFuryMult,
    wolfCritThisTurn: attacker.wolfCritThisTurn,
    wolfTripleThisTurn: attacker.wolfTripleThisTurn,
    familiarTurns: attacker.familiarTurns,
    familiarAtk: attacker.familiarAtk,
    familiarCount: attacker.familiarCount,
    assDoubleTurns: attacker.assDoubleTurns,
    assEvadePending: attacker.assEvadePending,
    ignoreDefTurns: attacker.ignoreDefTurns,
    // Debuff routing placeholders (applied to defender after call)
    monsterSkipTurns: 0,
    oppPoisonTurns: 0, oppPoisonDmg: 0,
    oppBurnTurns: 0, oppBurnDmg: 0,
    oppMissTurns: 0, oppSelfDmgTurns: 0,
  };

  const pow = skillPower(skillId, attacker.player.level);
  // ass_ult instakill quand disparition active
  let pdmg = (skillId === 'ass_ult' && attacker.assEvadePending)
    ? defender.hp
    : pvpComputeSkillDamage(skillId, pow, effAtk, defender.def, ignoreDef, defender.hp, defender.maxHp);

  // Skeleton special handling
  if (skillId === 'nec_4' && attacker.necSkeletons > 0) {
    pdmg = Math.floor(effAtk * (attacker.necSkelAtk || 0.20) * summonMult) * attacker.necSkeletons;
  }
  if (skillId === 'nec_7' && attacker.necSkeletons > 0) {
    pdmg = Math.floor(calcDamage(effAtk, defender.def, { ignoreDef: ignoreDef > 0 }) * summonMult) * attacker.necSkeletons;
    state.necSkeletons = 0;
  }

  const effectDesc = pvpApplySkillEffects(skillId, pow, state, pdmg, attacker.skillSpecs);

  // Post-call: necro cleanup for nec_7
  if (skillId === 'nec_7') state.necSkeletons = 0;

  // Assasin double
  if (state.assDoubleTurns > 0 && pdmg > 0) { pdmg *= 2; state.assDoubleTurns--; }

  // Assassin evasion vs opponent attack (handled in opponent's counter attack section)
  // Here we just set the flag for next time the opponent attacks
  if (state.assEvadePending && skillId !== 'ass_2') state.assEvadePending = false;

  // Berserker lifesteal
  if (state.brsLifestealTurns > 0 && pdmg > 0) {
    state.pHp = Math.min(state.pHp + Math.floor(pdmg * (state.brsLifestealPct || 40) / 100), state.maxHp);
    state.brsLifestealTurns--;
  }

  // Wolf attacks (per-turn summon)
  if (attacker.wolfActive) {
    const totalWolves = 1 + (state.wolfExtraTurns > 0 ? (state.wolfExtraCount || 0) : 0);
    const furyMult = state.wolfFuryTurns > 0 ? (state.wolfFuryMult || 3) : 1;
    const critMult = state.wolfCritThisTurn ? 2 : 1;
    const tripleCount = state.wolfTripleThisTurn ? 3 : 1;
    if (skillId === 'rng_5') {
      pdmg = Math.floor(effAtk * (state.wolfAtk || 0.25) * 2 * summonMult) * totalWolves;
    } else if (skillId === 'rng_6') {
      pdmg = Math.floor(effAtk * (state.wolfAtk || 0.25) * summonMult) * totalWolves * 3;
    } else {
      const wDmg = Math.floor(effAtk * (state.wolfAtk || 0.25) * furyMult * critMult * summonMult) * totalWolves * tripleCount;
      state.mHp -= wDmg;
      extraLog.push(`🐺 Loup x${totalWolves} **-${wDmg}** HP`);
    }
    if (state.wolfFuryTurns > 0) state.wolfFuryTurns--;
    if (state.wolfExtraTurns > 0) state.wolfExtraTurns--;
    state.wolfCritThisTurn = false;
    state.wolfTripleThisTurn = false;
  }

  // Skeleton per-turn attacks (other than nec_4/nec_7)
  if (state.necSkeletons > 0 && skillId !== 'nec_4' && skillId !== 'nec_7') {
    const sDmg = Math.floor(effAtk * (state.necSkelAtk || 0.20) * summonMult) * state.necSkeletons;
    state.mHp -= sDmg;
    extraLog.push(`💀 Armée (${state.necSkeletons}) **-${sDmg}** HP`);
  }

  // Familiar per-turn attacks
  if (state.familiarTurns > 0) {
    const fDmg = Math.floor(effAtk * (state.familiarAtk || 0.5)) * (state.familiarCount || 1);
    state.mHp -= fDmg;
    state.familiarTurns--;
    extraLog.push(`🔯 Familier x${state.familiarCount} **-${fDmg}** HP`);
  }

  // DK convert: if opponent hits, convert portion to heal — tracked during opponent's turn
  // (not needed here, but dkConvertTurns tracked for later)

  // Apply main damage to opponent
  state.mHp = Math.max(0, state.mHp - pdmg);

  // ── Sync attacker state back ──────────────────────────────────────────────
  attacker.hp = Math.max(0, state.pHp);
  attacker.absorbTurns = state.absorbTurns;
  attacker.absorbUsed = state.absorbUsed;
  attacker.absorbPct = state.absorbPct;
  attacker.immuneTurns = state.immuneTurns;
  attacker.dmgReduceTurns = state.dmgReduceTurns;
  attacker.dmgReducePct = state.dmgReducePct;
  attacker.brsRageTurns = state.brsRageTurns;
  attacker.brsRageAtkBonus = state.brsRageAtkBonus;
  attacker.brsLifestealTurns = state.brsLifestealTurns;
  attacker.brsLifestealPct = state.brsLifestealPct;
  attacker.brsIgnoreDefTurns = state.brsIgnoreDefTurns;
  attacker.dkAtkMult = state.dkAtkMult;
  attacker.dkAtkTurns = Math.max(0, (state.dkAtkTurns || 0) - 1);
  attacker.dkConvertTurns = state.dkConvertTurns;
  attacker.dkConvertPct = state.dkConvertPct;
  attacker.necSkeletons = Math.max(0, state.necSkeletons);
  attacker.necSkelAtk = state.necSkelAtk;
  attacker.brdAtkBuff = state.brdAtkBuff;
  attacker.brdAtkBuffTurns = Math.max(0, (state.brdAtkBuffTurns || 0) - 1);
  attacker.wolfActive = state.wolfActive;
  attacker.wolfAtk = state.wolfAtk;
  attacker.wolfExtraTurns = Math.max(0, state.wolfExtraTurns);
  attacker.wolfExtraCount = state.wolfExtraCount;
  attacker.wolfFuryTurns = Math.max(0, state.wolfFuryTurns);
  attacker.wolfFuryMult = state.wolfFuryMult;
  attacker.wolfCritThisTurn = state.wolfCritThisTurn;
  attacker.wolfTripleThisTurn = state.wolfTripleThisTurn;
  attacker.familiarTurns = Math.max(0, state.familiarTurns);
  attacker.familiarAtk = state.familiarAtk;
  attacker.familiarCount = state.familiarCount;
  attacker.assDoubleTurns = Math.max(0, state.assDoubleTurns);
  attacker.assEvadePending = state.assEvadePending;
  attacker.ignoreDefTurns = Math.max(0, (state.ignoreDefTurns || 0) - (ignoreDef > 0 ? 1 : 0));
  if (attacker.brsRageTurns > 0) attacker.brsRageTurns--;

  // ── Sync defender debuffs ──────────────────────────────────────────────────
  defender.hp = Math.max(0, state.mHp);
  defender.atk = state.mAtk; // may have been reduced (w2, brd_6)
  defender.def = state.mDef; // may have been reduced (dk_3, rng_6, bnt_2)
  if (state.monsterSkipTurns > 0) defender.stunned = Math.max(defender.stunned, state.monsterSkipTurns);
  if (state.oppPoisonTurns > 0) { defender.poisonTurns = state.oppPoisonTurns; defender.poisonDmg = state.oppPoisonDmg; }
  if (state.oppBurnTurns > 0) { defender.eleBurnTurns = state.oppBurnTurns; defender.eleBurnDmg = state.oppBurnDmg; }
  if (state.oppMissTurns > 0) defender.brdMissTurns = state.oppMissTurns;
  if (state.oppSelfDmgTurns > 0) defender.brdSelfDmgTurns = state.oppSelfDmgTurns;

  // Tick attacker cooldowns
  for (const id of Object.keys(attacker.skillCooldowns)) {
    if (attacker.skillCooldowns[id] > 0) attacker.skillCooldowns[id]--;
  }
  // Set cooldown for used skill
  const usedSkill = attacker.skills.find(s => s.id === skillId);
  if (usedSkill?.cooldown) attacker.skillCooldowns[skillId] = usedSkill.cooldown;
  if (skillId?.endsWith('_ult')) attacker.ultUsed = true;

  // Paladin resurrection check (after DoT damage)
  if (attacker.hp <= 0 && !attacker.palResurrected && attacker.skills.some(s => s.id === 'pal_6')) {
    attacker.hp = Math.floor(attacker.maxHp * 0.25);
    attacker.palResurrected = true;
    extraLog.push(`🕊️ Résurrection Divine ! +${attacker.hp} HP`);
  }

  return {
    pdmg: Math.max(0, pdmg),
    effectDesc,
    extraLog: extraLog.join(' | '),
  };
}

// ─── EMBED DATA (plain object — caller wraps in EmbedBuilder) ────────────────
export function buildPvpEmbed(fight) {
  const { p1, p2, currentTurn, turnCount, combatLog, mise } = fight;
  const cls1 = CLASSES[p1.player.class] || CLASSES.warrior;
  const cls2 = CLASSES[p2.player.class] || CLASSES.warrior;
  const who = currentTurn === 'p1' ? p1 : p2;

  const statusStr = (f) => {
    const parts = [];
    if (f.poisonTurns > 0) parts.push(`🕸️P(${f.poisonTurns})`);
    if (f.eleBurnTurns > 0) parts.push(`🔥B(${f.eleBurnTurns})`);
    if (f.stunned > 0) parts.push(`⏳(${f.stunned})`);
    if (f.immuneTurns > 0) parts.push(`🛡️(${f.immuneTurns})`);
    if (f.wolfActive) parts.push('🐺');
    if (f.necSkeletons > 0) parts.push(`💀×${f.necSkeletons}`);
    return parts.length ? `*(${parts.join(' ')})*` : '';
  };

  return {
    title: `⚔️ Duel PVP — Tour ${turnCount + 1} | ⏳ **${who.player.username}** joue`,
    color: currentTurn === 'p1' ? cls1.color : cls2.color,
    description: [
      `${cls1.emoji} **${p1.player.username}** ❤️ ${hpBar(p1.hp, p1.maxHp)} ${p1.hp}/${p1.maxHp} ${statusStr(p1)}`,
      `${cls2.emoji} **${p2.player.username}** ❤️ ${hpBar(p2.hp, p2.maxHp)} ${p2.hp}/${p2.maxHp} ${statusStr(p2)}`,
      mise > 0 ? `💰 Mise : **${mise}** or` : '',
      '━━━━━━━━━━━━━━━━━━━━━━',
      ...combatLog.slice(-4),
    ].filter(Boolean).join('\n'),
  };
}
