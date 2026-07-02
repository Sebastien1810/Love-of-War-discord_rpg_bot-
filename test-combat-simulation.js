/**
 * test-combat-simulation.js
 * Simulation de combat Love of War — tests unitaires de chaque sort.
 *
 * Usage : node test-combat-simulation.js
 *
 * Importe directement computeSkillDamage / applySkillSideEffects depuis attack.js
 * et skillPower / calcDamage depuis game.js. Le pool Postgres est créé mais jamais
 * utilisé (connexion lazy). Le fichier .env doit exister à la racine du projet.
 */

import { computeSkillDamage, applySkillSideEffects } from './commands/attack.js';
import { skillPower, calcDamage } from './utils/game.js';

// ─── COMPTEURS ───────────────────────────────────────────────────────────────
let passed = 0, failed = 0, warnings = 0;

function ok(label, cond, detail = '') {
  if (cond) {
    console.log(`  ✅ ${label}${detail ? ' — ' + detail : ''}`);
    passed++;
  } else {
    console.log(`  ❌ ${label}${detail ? ' — ' + detail : ''}`);
    failed++;
  }
}

function warn(label, detail = '') {
  console.log(`  ⚠️  ${label}${detail ? ' — ' + detail : ''}`);
  warnings++;
}

function section(title) {
  console.log(`\n${'═'.repeat(55)}`);
  console.log(`  ${title}`);
  console.log('═'.repeat(55));
}

// ─── FACTORY : STATE DE COMBAT ────────────────────────────────────────────────
// Correspond aux champs réels utilisés par attack.js (pas playerHp, etc.)
function createState(overrides = {}) {
  return {
    // ── Joueur ───────────────────────────────────────────────────────────
    pHp:    400,
    maxHp:  400,
    baseAtk: 100,
    // ── Monstre courant (mirror de monsters[targetIndex]) ─────────────────
    mHp:    500,
    mDef:   10,
    mAtk:   40,
    // ── Tableau des monstres ──────────────────────────────────────────────
    monsters: [{
      id: 0,
      name: 'Monstre Test',
      hp:    500,
      maxHp: 500,
      atk:   40,
      def:   10,
      alive: true,
      is_named: false,
    }],
    targetIndex: 0,
    // ── États temporaires ─────────────────────────────────────────────────
    poisonTurns: 0,
    poisonDmg:   0,
    burnTurns:   0,
    burnDmg:     0,
    eleBurnTurns: 0,
    eleBurnDmg:   0,
    monsterSkipTurns: 0,
    monsterBlindTurns: 0,
    immuneTurns:  0,
    absorbPct:    0,
    absorbTurns:  0,
    dmgReducePct:  0,
    dmgReduceTurns: 0,
    // ── Éléments DEF debuff ───────────────────────────────────────────────
    mDefPreDebuff:  null,
    mDefDebuffTurns: 0,
    mDefDebuffPct:   0,
    // ── Élémentaliste ─────────────────────────────────────────────────────
    eleFireActive:      false, eleFireTurns:      0,
    eleIceActive:       false, eleIceTurns:       0,
    eleLightningActive: false, eleLightningTurns: 0,
    // ── Nécromancien ──────────────────────────────────────────────────────
    necUndeads:     [],
    necDeathBonus:  0,
    necMiasmeActive: false,
    necMiasmeDmg:   0,
    necMaxUndead:   3,
    necEliteSummons: false,
    necUltUsed:     false,
    necSkeletonWarrior: false,
    itemPoisonBoost: 0,
    // ── Forgeur ───────────────────────────────────────────────────────────
    forTurrets:    [],
    forMaxTurrets: 5,
    forArmorActive: false,
    forBombTicks:  [],
    forSalveThisTurn: false,
    itemTurretPower: 0,
    // ── Rôdeur ────────────────────────────────────────────────────────────
    wolfActive:    false,
    wolfAtk:       0,
    wolfExtraTurns: 0,
    wolfExtraCount: 0,
    wolfFuryTurns:  0,
    wolfFuryMult:   1,
    // ── Barde ─────────────────────────────────────────────────────────────
    brdAtkBuff:       0,
    brdAtkBuffTurns:  0,
    brdAtkBuffMaxTurns: 0,
    barRegenTurns:    0,
    // ── Berserker ─────────────────────────────────────────────────────────
    brsRageAtkBonus: 0,
    brsRageTurns:    0,
    brsIgnoreDefTurns: 0,
    // ── Chasseur de primes ────────────────────────────────────────────────
    markedTarget:  false,
    markedBonus:   0,
    isNamedMonster: false,
    bntGoldBonus:  1,
    bntXpBonus:    1,
    bntExtraLoot:  0,
    monsterCannotDodge: 0,
    // ── Chevalier de la Mort ──────────────────────────────────────────────
    dkAtkMult:    1,
    dkAtkTurns:   0,
    dkConvertPct: 0,
    dkConvertTurns: 0,
    // ── Paladin ───────────────────────────────────────────────────────────
    condemned:      false,
    condemnedTurns: 0,
    // ── Divers ────────────────────────────────────────────────────────────
    skillCooldowns: {},
    ultUsed:       false,
    itemHealPower: 0,
    itemElementalAmp: 0,
    ...overrides,
  };
}

// Constantes de combat utilisées dans les tests
const ATK = 100;      // ATK joueur
const M_DEF = 10;     // DEF monstre
const IGN = 0;        // ignoreDef
const M_HP = 500;     // HP monstre courant
const M_MAX = 500;    // HP max monstre

// Appel simplifié pour les tests
function dmgOf(skillId, stateOverride = {}) {
  const s = createState(stateOverride);
  const pow = skillPower(skillId, 25);
  return computeSkillDamage(skillId, pow, ATK, M_DEF, IGN, s.mHp, M_MAX, s);
}

function sideEffectsOf(skillId, stateOverride = {}, pdmg = 0) {
  const s = createState(stateOverride);
  const pow = skillPower(skillId, 25);
  const actualPdmg = pdmg !== 0 ? pdmg : computeSkillDamage(skillId, pow, ATK, M_DEF, IGN, s.mHp, M_MAX, s);
  applySkillSideEffects(skillId, pow, s, actualPdmg, {});
  return s;
}

function fullTest(skillId, stateOverride = {}) {
  const s = createState(stateOverride);
  const pow = skillPower(skillId, 25);
  const pdmg = computeSkillDamage(skillId, pow, ATK, M_DEF, IGN, s.mHp, M_MAX, s);
  applySkillSideEffects(skillId, pow, s, pdmg, {});
  return { s, pdmg, pow };
}

// ─── NÉCROMANCIEN ─────────────────────────────────────────────────────────────
section('NÉCROMANCIEN');

{
  // nec_rep1 — Squelette Permanent
  const s = sideEffectsOf('nec_rep1');
  ok('nec_rep1 invoque un squelette',       s.necUndeads.length === 1);
  ok('nec_rep1 rôle perm_skeleton',         s.necUndeads[0]?.role === 'perm_skeleton');
  ok('nec_rep1 HP basé sur maxHp',          s.necUndeads[0]?.hp === Math.floor(400 * 0.20));
}
{
  // nec_rep1 — Plafond 5 invocations
  const s = createState({ necUndeads: Array(5).fill({ role: 'perm_skeleton', atk: 10, hp: 80, maxHp: 80 }) });
  const pow = skillPower('nec_rep1', 25);
  applySkillSideEffects('nec_rep1', pow, s, 0, {});
  ok('nec_rep1 plafond 5 invocations',      s.necUndeads.length === 5);
}
{
  // nec_rep2 — Drain Vital : 20% HP courant
  const s = createState();
  const pow = skillPower('nec_rep2', 25);
  const pdmg = computeSkillDamage('nec_rep2', pow, ATK, M_DEF, IGN, M_HP, M_MAX, s);
  const expected = Math.floor(M_HP * 0.20);
  ok('nec_rep2 dmg = 20% HP monstre',       Math.abs(pdmg - expected) <= 1, `pdmg=${pdmg} attendu=${expected}`);
  s.pHp = 200;
  applySkillSideEffects('nec_rep2', pow, s, pdmg, {});
  ok('nec_rep2 soigne le joueur',            s.pHp === 200 + pdmg, `pHp=${s.pHp}`);
}
{
  // nec_rep3 — Venin des Morts
  const { s } = fullTest('nec_rep3');
  ok('nec_rep3 poison actif',               s.poisonTurns === 3);
  ok('nec_rep3 poison dégâts > 0',          s.poisonDmg >= 15);
}
{
  // nec_rep3 — avec HP manquants (monstre à 50%)
  const s2 = createState({ mHp: 250 });
  s2.monsters[0].hp = 250;
  const pow = skillPower('nec_rep3', 25);
  const pdmg2 = computeSkillDamage('nec_rep3', pow, ATK, M_DEF, IGN, 250, M_MAX, s2);
  applySkillSideEffects('nec_rep3', pow, s2, pdmg2, {});
  const expectedBase = 15 + Math.floor((500 - 250) * 0.02); // 15 + 5 = 20
  ok('nec_rep3 bonus HP manquants',         s2.poisonDmg >= expectedBase, `poisonDmg=${s2.poisonDmg} attendu>=${expectedBase}`);
}
{
  // nec_rep4 — Explosion Nécrotique : (maxHp - hp) × 0.3
  const s = createState({ mHp: 100 });
  s.monsters[0].hp = 100;
  const pow = skillPower('nec_rep4', 25);
  const pdmg = computeSkillDamage('nec_rep4', pow, ATK, M_DEF, IGN, 100, M_MAX, s);
  const expected = Math.floor((M_MAX - 100) * 0.3); // 120
  ok('nec_rep4 dmg = (maxHp-hp) × 0.3',   Math.abs(pdmg - expected) <= 1, `pdmg=${pdmg} attendu=${expected}`);
}
{
  // nec_rep4 — monstre à pleine vie → dmg = max(1, 0)
  const pow = skillPower('nec_rep4', 25);
  const pdmg = computeSkillDamage('nec_rep4', pow, ATK, M_DEF, IGN, M_HP, M_MAX, null);
  ok('nec_rep4 monstre plein vie → dmg ≥ 1', pdmg >= 1, `pdmg=${pdmg}`);
}
{
  // nec_1 — Invoquer Squelette (original)
  const { s } = fullTest('nec_1');
  ok('nec_1 invoque un squelette',          s.necUndeads.length === 1);
  ok('nec_1 rôle skeleton',                 s.necUndeads[0]?.role === 'skeleton');
}
{
  // nec_dmg1 — Toucher Nécrotique : 0.40 × ATK × nb invocations
  const s = createState({ necUndeads: [{ role: 'skeleton', atk: 20 }, { role: 'dead_archer', atk: 25 }] });
  const pow = skillPower('nec_dmg1', 25);
  const pdmg = computeSkillDamage('nec_dmg1', pow, ATK, M_DEF, IGN, M_HP, M_MAX, s);
  const expected = Math.floor(ATK * 0.40 * 2);
  ok('nec_dmg1 dmg avec 2 invocations',     pdmg === expected, `pdmg=${pdmg} attendu=${expected}`);
}
{
  // nec_dmg1 — sans invocations → 0
  const pow = skillPower('nec_dmg1', 25);
  const pdmg = computeSkillDamage('nec_dmg1', pow, ATK, M_DEF, IGN, M_HP, M_MAX, createState({ necUndeads: [] }));
  ok('nec_dmg1 sans invocations → 0',      pdmg === 0, `pdmg=${pdmg}`);
}
{
  // nec_dmg2 — Nova Funèbre : souls × 0.5 × baseAtk
  const s = createState({ necDeathBonus: 2 });
  const pow = skillPower('nec_dmg2', 25); // { soulMult: 0.5 }
  const pdmg = computeSkillDamage('nec_dmg2', pow, ATK, M_DEF, IGN, M_HP, M_MAX, s);
  const expected = Math.floor(ATK * 0.5 * 2); // 100
  ok('nec_dmg2 dmg avec 2 souls',          pdmg === expected, `pdmg=${pdmg} attendu=${expected}`);
  applySkillSideEffects('nec_dmg2', pow, s, pdmg, {});
  ok('nec_dmg2 remet necDeathBonus à 0',   s.necDeathBonus === 0, `necDeathBonus=${s.necDeathBonus}`);
}
{
  // nec_dmg2 — sans souls → 0
  const pow = skillPower('nec_dmg2', 25);
  const pdmg = computeSkillDamage('nec_dmg2', pow, ATK, M_DEF, IGN, M_HP, M_MAX, createState({ necDeathBonus: 0 }));
  ok('nec_dmg2 sans souls → 0',            pdmg === 0, `pdmg=${pdmg}`);
}
{
  // nec_4 — Pacte de Sang : 1.2 × damage + sacrifice
  const s = createState({
    necUndeads: [
      { role: 'skeleton', atk: 20, hp: 50, maxHp: 50 },
      { role: 'dead_archer', atk: 25, hp: 35, maxHp: 35 },
    ],
  });
  const pow = skillPower('nec_4', 25); // { sacrificeMult: 1.5 }
  const pdmg = computeSkillDamage('nec_4', pow, ATK, M_DEF, IGN, M_HP, M_MAX, s);
  ok('nec_4 pdmg > 0 (≈1.2 × ATK base)',  pdmg > 0, `pdmg=${pdmg}`);
  applySkillSideEffects('nec_4', pow, s, pdmg, {});
  ok('nec_4 invocations sacrifiées',        s.necUndeads.length === 0, `length=${s.necUndeads.length}`);
}
{
  // nec_6 — Commandement : frappe normale + buff armée
  const s = createState({
    necUndeads: [{ role: 'skeleton', atk: 20 }],
  });
  const pow = skillPower('nec_6', 25); // { atkBuffPct: 0.30 }
  const pdmg = computeSkillDamage('nec_6', pow, ATK, M_DEF, IGN, M_HP, M_MAX, s);
  ok('nec_6 pdmg > 0',                     pdmg > 0, `pdmg=${pdmg}`);
  const atkBefore = s.necUndeads[0].atk;
  applySkillSideEffects('nec_6', pow, s, pdmg, {});
  ok('nec_6 buff ATK armée +30%',          s.necUndeads[0].atk > atkBefore, `atk: ${atkBefore}→${s.necUndeads[0].atk}`);
}
{
  // nec_poison1 — Miasme des Morts
  const s = createState({ necUndeads: [{ role: 'skeleton', atk: 20 }, { role: 'dead_archer', atk: 25 }] });
  const pow = skillPower('nec_poison1', 25);
  applySkillSideEffects('nec_poison1', pow, s, 0, {});
  ok('nec_poison1 miasme actif',            s.necMiasmeActive === true);
  ok('nec_poison1 dmg miasme > 0',         s.necMiasmeDmg > 0, `necMiasmeDmg=${s.necMiasmeDmg}`);
}

// ─── ÉLÉMENTALISTE ────────────────────────────────────────────────────────────
section('ÉLÉMENTALISTE');

{
  const { s, pdmg } = fullTest('ele_rep1');
  ok('ele_rep1 pdmg > 0',                   pdmg > 0, `pdmg=${pdmg}`);
  ok('ele_rep1 feu actif',                  s.eleFireActive === true);
  ok('ele_rep1 brûlure active',             s.eleBurnTurns === 3 && s.eleBurnDmg > 0, `turns=${s.eleBurnTurns} dmg=${s.eleBurnDmg}`);
}
{
  const { s, pdmg } = fullTest('ele_rep2');
  ok('ele_rep2 pdmg > 0',                   pdmg > 0, `pdmg=${pdmg}`);
  ok('ele_rep2 glace active',               s.eleIceActive === true);
  ok('ele_rep2 skip tour monstre',          s.monsterSkipTurns >= 1);
  ok('ele_rep2 DEF réduite',               s.mDef < 10, `mDef=${s.mDef}`);
}
{
  const { s, pdmg } = fullTest('ele_rep3');
  ok('ele_rep3 pdmg > 0',                   pdmg > 0, `pdmg=${pdmg}`);
  ok('ele_rep3 foudre active',              s.eleLightningActive === true);
}
{
  // ele_rep4 — frappe normale (pas de combo)
  const { pdmg } = fullTest('ele_rep4', { eleFireActive: false, eleIceActive: false });
  ok('ele_rep4 sans combo pdmg > 0',        pdmg > 0, `pdmg=${pdmg}`);
}
{
  // ele_rep4 — combo Feu+Glace : AoE sur 2 monstres
  const s = createState({ eleFireActive: true, eleIceActive: true });
  s.monsters.push({ id: 1, name: 'Mob 2', hp: 300, maxHp: 300, atk: 30, def: 5, alive: true });
  const pow = skillPower('ele_rep4', 25);
  const pdmg = computeSkillDamage('ele_rep4', pow, ATK, M_DEF, IGN, M_HP, M_MAX, s);
  ok('ele_rep4 combo pdmg > 0',             pdmg > 0, `pdmg=${pdmg}`);
  applySkillSideEffects('ele_rep4', pow, s, pdmg, {});
  ok('ele_rep4 combo AoE mob secondaire',   s.monsters[1].hp < 300, `mob2.hp=${s.monsters[1].hp}`);
  ok('ele_rep4 combo mob primaire non touché par AoE', s.monsters[0].hp === 500);
}
{
  // ele_rep5 — Tempête Grêle sans combo → DEF debuff
  const { s, pdmg } = fullTest('ele_rep5', { eleIceActive: false, eleLightningActive: false });
  ok('ele_rep5 sans combo pdmg > 0',        pdmg > 0, `pdmg=${pdmg}`);
  ok('ele_rep5 sans combo DEF réduite',     s.mDef < 10, `mDef=${s.mDef}`);
}
{
  // ele_rep5 — avec Glace+Foudre → stun + DEF debuff (pdmg = 0)
  const { s, pdmg } = fullTest('ele_rep5', { eleIceActive: true, eleLightningActive: true });
  ok('ele_rep5 combo pdmg = 0',             pdmg === 0, `pdmg=${pdmg}`);
  ok('ele_rep5 combo stun 2 tours',         s.monsterSkipTurns >= 2, `skip=${s.monsterSkipTurns}`);
  ok('ele_rep5 combo DEF réduite',          s.mDef < 10, `mDef=${s.mDef}`);
}

// ─── FORGEUR DE COMBAT ────────────────────────────────────────────────────────
section('FORGEUR DE COMBAT');

{
  const { s } = fullTest('for_rep1');
  ok('for_rep1 tourelle déployée',          s.forTurrets.length === 1, `tourelles=${s.forTurrets.length}`);
  ok('for_rep1 tourelle ATK > 0',           s.forTurrets[0]?.atk > 0, `atk=${s.forTurrets[0]?.atk}`);
}
{
  // for_rep1 — plafond 5 tourelles
  const s = createState({ forTurrets: Array(5).fill({ atk: 25, atkMult: 1 }) });
  const pow = skillPower('for_rep1', 25);
  applySkillSideEffects('for_rep1', pow, s, 0, {});
  ok('for_rep1 plafond 5 tourelles',        s.forTurrets.length === 5);
}
{
  const { s } = fullTest('for_rep2');
  ok('for_rep2 blindage absorb > 0',       s.absorbPct > 0 || s.absorbTurns > 0, `absorbPct=${s.absorbPct} turns=${s.absorbTurns}`);
}
{
  // for_rep3 — Tir de Tourelle : somme ATK tourelles − DEF
  const s = createState({ forTurrets: [{ atk: 30, atkMult: 1 }, { atk: 25, atkMult: 1 }] });
  const pow = skillPower('for_rep3', 25);
  const pdmg = computeSkillDamage('for_rep3', pow, ATK, M_DEF, IGN, M_HP, M_MAX, s);
  // floor(30 * 1) - 10 = 20, floor(25 * 1) - 10 = 15 → total = 35
  ok('for_rep3 pdmg ≥ 30 (2 tourelles)',   pdmg >= 30, `pdmg=${pdmg}`);
}
{
  // for_rep3 — sans tourelle → 0
  const pow = skillPower('for_rep3', 25);
  const pdmg = computeSkillDamage('for_rep3', pow, ATK, M_DEF, IGN, M_HP, M_MAX, createState({ forTurrets: [] }));
  ok('for_rep3 sans tourelle → 0',         pdmg === 0, `pdmg=${pdmg}`);
}
{
  // for_rep4 — Suralimentation : atkMult +50%
  const s = createState({ forTurrets: [{ atk: 25, atkMult: 1 }] });
  const pow = skillPower('for_rep4', 25);
  applySkillSideEffects('for_rep4', pow, s, 0, {});
  ok('for_rep4 atkMult tourelle +50%',     s.forTurrets[0].atkMult === 1.50, `atkMult=${s.forTurrets[0].atkMult}`);
}
{
  // for_rep5 — Réparation d'Urgence : +20% HP joueur
  const s = createState({ pHp: 200 });
  const pow = skillPower('for_rep5', 25);
  applySkillSideEffects('for_rep5', pow, s, 0, {});
  const expected = Math.floor(400 * 0.20); // 80
  ok('for_rep5 soin +20% maxHp',           s.pHp >= 200 + expected, `pHp=${s.pHp} (was 200 + ${expected})`);
}
{
  // for_1 — Tourelle originale
  const { s } = fullTest('for_1');
  ok('for_1 tourelle déployée',             s.forTurrets.length === 1);
}
{
  // for_ult — Protocole Ultime (3 tourelles) : pdmg = baseAtk × 1.5 × count
  const s = createState({
    forTurrets: [{ atk: 25, atkMult: 1 }, { atk: 25, atkMult: 1 }, { atk: 25, atkMult: 1 }],
    baseAtk: 100,
  });
  const pow = skillPower('for_ult', 25); // { dmgPerTurret: 1.5 }
  const pdmg = computeSkillDamage('for_ult', pow, ATK, M_DEF, IGN, M_HP, M_MAX, s);
  const expected = Math.floor(ATK * 1.5 * 3); // 450
  ok('for_ult pdmg = baseAtk × 1.5 × 3',  pdmg === expected, `pdmg=${pdmg} attendu=${expected}`);
  applySkillSideEffects('for_ult', pow, s, pdmg, {});
  ok('for_ult tourelles détruites',         s.forTurrets.length === 0, `remaining=${s.forTurrets.length}`);
}
{
  // for_ult — sans tourelle → 0
  const pow = skillPower('for_ult', 25);
  const pdmg = computeSkillDamage('for_ult', pow, ATK, M_DEF, IGN, M_HP, M_MAX, createState({ forTurrets: [] }));
  ok('for_ult sans tourelle → 0',          pdmg === 0, `pdmg=${pdmg}`);
}

// ─── BARDE ─────────────────────────────────────────────────────────────────────
section('BARDE');

{
  // bar_rep1 — Note Discordante : ATK monstre -30%
  const { s } = fullTest('bar_rep1');
  ok('bar_rep1 ATK monstre réduite',        s.mAtk < 40, `mAtk=${s.mAtk}`);
}
{
  // bar_rep2 — Accord Brisé : 150% ATK + DEF -20%
  const { s, pdmg } = fullTest('bar_rep2');
  ok('bar_rep2 pdmg > 0',                   pdmg > 0, `pdmg=${pdmg}`);
  ok('bar_rep2 DEF réduite',                s.mDef < 10, `mDef=${s.mDef}`);
}
{
  // bar_rep3 — Mélodie Guerrière : ATK +35%
  const { s } = fullTest('bar_rep3');
  ok('bar_rep3 ATK buff actif',             s.brdAtkBuff >= 35, `brdAtkBuff=${s.brdAtkBuff}`);
  ok('bar_rep3 buff dure 3 tours',          s.brdAtkBuffTurns === 3);
}
{
  // bar_rep4 — Chant du Chaos : 50% ATK + effet aléatoire
  const { pdmg } = fullTest('bar_rep4');
  ok('bar_rep4 pdmg > 0',                   pdmg > 0, `pdmg=${pdmg}`);
}
{
  // bar_rep5 — Ballade de Mort : 120% ATK + poison
  const { s, pdmg } = fullTest('bar_rep5');
  ok('bar_rep5 pdmg > 0',                   pdmg > 0, `pdmg=${pdmg}`);
  ok('bar_rep5 poison actif',               s.poisonTurns === 3 && s.poisonDmg >= 15, `turns=${s.poisonTurns} dmg=${s.poisonDmg}`);
}

// ─── RÔDEUR ───────────────────────────────────────────────────────────────────
section('RÔDEUR');

{
  // rod_rep1 — Loup invoqué
  const { s } = fullTest('rod_rep1');
  ok('rod_rep1 loup actif',                 s.wolfActive === true);
  ok('rod_rep1 wolfAtk = 0.25',            s.wolfAtk === 0.25, `wolfAtk=${s.wolfAtk}`);
}
{
  // rod_rep2 — Morsure du Loup : ×2 ATK loup
  const s = createState({ wolfActive: true, wolfAtk: 0.30, baseAtk: 100 });
  const pow = skillPower('rod_rep2', 25);
  const pdmg = computeSkillDamage('rod_rep2', pow, ATK, M_DEF, IGN, M_HP, M_MAX, s);
  const expected = Math.floor(100 * 0.30 * 2); // 60
  ok('rod_rep2 pdmg = wolfAtk × baseAtk × 2', pdmg === expected, `pdmg=${pdmg} attendu=${expected}`);
}
{
  // rod_rep2 — sans loup → 0
  const pow = skillPower('rod_rep2', 25);
  const pdmg = computeSkillDamage('rod_rep2', pow, ATK, M_DEF, IGN, M_HP, M_MAX, createState({ wolfActive: false }));
  ok('rod_rep2 sans loup → 0',             pdmg === 0, `pdmg=${pdmg}`);
}
{
  // rod_rep3 — Piège Venimeux : skip + poison
  const { s } = fullTest('rod_rep3');
  ok('rod_rep3 skip tour',                  s.monsterSkipTurns >= 1);
  ok('rod_rep3 poison actif',               s.poisonTurns === 3 && s.poisonDmg >= 10, `turns=${s.poisonTurns} dmg=${s.poisonDmg}`);
}
{
  // rod_rep4 — Instinct de Meute : attaque normale + bonus loup direct
  const s = createState({ wolfActive: true, wolfAtk: 0.25, baseAtk: 100 });
  const pow = skillPower('rod_rep4', 25);
  const pdmg = computeSkillDamage('rod_rep4', pow, ATK, M_DEF, IGN, M_HP, M_MAX, s);
  ok('rod_rep4 pdmg > 0 (attaque de base)', pdmg > 0, `pdmg=${pdmg}`);
  applySkillSideEffects('rod_rep4', pow, s, pdmg, {});
  ok('rod_rep4 coup bonus loup réduit HP',  s.monsters[0].hp < M_HP, `mob.hp=${s.monsters[0].hp}`);
}
{
  // rod_rep5 — Meute : 2 loups temporaires
  const { s } = fullTest('rod_rep5');
  ok('rod_rep5 wolfExtraTurns > 0',        s.wolfExtraTurns > 0, `wolfExtraTurns=${s.wolfExtraTurns}`);
  ok('rod_rep5 wolfExtraCount = 2',        s.wolfExtraCount === 2);
}

// ─── ASSASSIN ─────────────────────────────────────────────────────────────────
section('ASSASSIN (sorts de remplacement : ass_r1, ass_r2, ass_r3)');

{
  // ass_r1 — Lame Rapide : crit ×2.5 ignore 40% DEF
  const pow = skillPower('ass_r1', 25);
  const pdmg = computeSkillDamage('ass_r1', pow, ATK, M_DEF, IGN, M_HP, M_MAX, null);
  ok('ass_r1 pdmg > 0',                    pdmg > 0, `pdmg=${pdmg}`);
}
{
  // ass_r2 — Empoisonnement Avancé : frappe + poison
  const { s, pdmg } = fullTest('ass_r2');
  ok('ass_r2 pdmg > 0',                    pdmg > 0, `pdmg=${pdmg}`);
  ok('ass_r2 poison 3 tours',              s.poisonTurns === 3 && s.poisonDmg >= 25, `turns=${s.poisonTurns} dmg=${s.poisonDmg}`);
}
{
  // ass_r3 — Barrage ×3 crits 80% ATK
  const pow = skillPower('ass_r3', 25);
  const pdmg = computeSkillDamage('ass_r3', pow, ATK, M_DEF, IGN, M_HP, M_MAX, null);
  ok('ass_r3 pdmg > 0 (3 crits)',         pdmg > 0, `pdmg=${pdmg}`);
}
{
  // ass_3 — Poison Mortel
  const { s } = fullTest('ass_3');
  ok('ass_3 poison actif',                 s.poisonTurns === 4 && s.poisonDmg === 30, `turns=${s.poisonTurns} dmg=${s.poisonDmg}`);
}
{
  // ass_1 — Lame de l'Ombre
  const pow = skillPower('ass_1', 25);
  const pdmg = computeSkillDamage('ass_1', pow, ATK, M_DEF, IGN, M_HP, M_MAX, null);
  ok('ass_1 pdmg > 0 (crit + ignore DEF)', pdmg > 0, `pdmg=${pdmg}`);
}

// ─── PALADIN ─────────────────────────────────────────────────────────────────
section('PALADIN (sorts de remplacement : pal_r1, pal_r2, pal_r3)');

{
  // pal_r1 — ×2 + Soin 15% des dégâts
  const { s, pdmg } = fullTest('pal_r1', { pHp: 200 });
  ok('pal_r1 pdmg > 0',                    pdmg > 0, `pdmg=${pdmg}`);
  ok('pal_r1 soin appliqué',               s.pHp > 200, `pHp=${s.pHp}`);
}
{
  // pal_r2 — ATK monstre -40% + Immunité 1 tour
  const { s } = fullTest('pal_r2');
  ok('pal_r2 ATK monstre réduite',         s.mAtk < 40, `mAtk=${s.mAtk}`);
  ok('pal_r2 immunité 1 tour',             s.immuneTurns === 1);
}
{
  // pal_r3 — Condamnation : DEF -15% + condemned
  const { s } = fullTest('pal_r3');
  ok('pal_r3 condamné',                    s.condemned === true);
  ok('pal_r3 condemnedTurns = 3',         s.condemnedTurns === 3);
  ok('pal_r3 DEF monstre réduite',         s.mDef < 10, `mDef=${s.mDef}`);
}
{
  // pal_3 — Lumière Aveuglante : soin + aveugle 2 tours
  const { s } = fullTest('pal_3', { pHp: 200 });
  ok('pal_3 soin joueur',                  s.pHp > 200, `pHp=${s.pHp}`);
  ok('pal_3 monstre aveugle 2 tours',     s.monsterBlindTurns === 2);
}
{
  // pal_1 — Frappe Sacrée (normale)
  const { pdmg, s } = fullTest('pal_1', { pHp: 200 });
  ok('pal_1 pdmg > 0',                     pdmg > 0, `pdmg=${pdmg}`);
  ok('pal_1 soin du joueur',               s.pHp > 200, `pHp=${s.pHp}`);
}

// ─── BERSERKER ───────────────────────────────────────────────────────────────
section('BERSERKER (sorts de remplacement : brs_r1, brs_r2, brs_r3)');

{
  // brs_r1 — ×3 dégâts − 8% HP propre
  const { s, pdmg } = fullTest('brs_r1');
  ok('brs_r1 pdmg > 0',                    pdmg > 0, `pdmg=${pdmg}`);
  ok('brs_r1 pHp réduit',                  s.pHp < 400, `pHp=${s.pHp}`);
}
{
  // brs_r2 — ATK monstre -50% + ATK +50%
  const { s } = fullTest('brs_r2');
  ok('brs_r2 ATK monstre réduite',         s.mAtk < 40, `mAtk=${s.mAtk}`);
  ok('brs_r2 rage buff actif',             s.brsRageAtkBonus >= 50);
}
{
  // brs_r3 — Peau de Roc : dégâts -70%
  const { s } = fullTest('brs_r3');
  ok('brs_r3 dmgReducePct = 70',           s.dmgReducePct === 70, `dmgReducePct=${s.dmgReducePct}`);
}
{
  // brs_3 — Frénésie ×3 : 3 × calcDamage(80% ATK)
  const pow = skillPower('brs_3', 25);
  const pdmg = computeSkillDamage('brs_3', pow, ATK, M_DEF, IGN, M_HP, M_MAX, null);
  const minExpected = Math.max(1, Math.floor(ATK * 0.8) - Math.floor(M_DEF / 2)) * 3;
  ok('brs_3 pdmg > 0 (3 frappes)',         pdmg > 0, `pdmg=${pdmg}`);
  ok('brs_3 pdmg ≥ 3 frappes',            pdmg >= minExpected, `pdmg=${pdmg} min=${minExpected}`);
}
{
  // brs_1 — Rage
  const { s } = fullTest('brs_1');
  ok('brs_1 rage active',                  s.brsRageAtkBonus >= 80 && s.brsRageTurns >= 3, `atkBonus=${s.brsRageAtkBonus} turns=${s.brsRageTurns}`);
}

// ─── CHEVALIER DE LA MORT ─────────────────────────────────────────────────────
section('CHEVALIER DE LA MORT (sorts de remplacement : dk_r1, dk_r2, dk_r3)');

{
  // dk_r1 — ×2.5 + Poison
  const { s, pdmg } = fullTest('dk_r1');
  ok('dk_r1 pdmg > 0',                     pdmg > 0, `pdmg=${pdmg}`);
  ok('dk_r1 poison actif',                 s.poisonTurns === 3 && s.poisonDmg >= 15, `turns=${s.poisonTurns} dmg=${s.poisonDmg}`);
}
{
  // dk_r2 — ATK -35% + DEF -20%
  const { s } = fullTest('dk_r2');
  ok('dk_r2 ATK monstre réduite',          s.mAtk < 40, `mAtk=${s.mAtk}`);
  ok('dk_r2 DEF monstre réduite',          s.mDef < 10, `mDef=${s.mDef}`);
}
{
  // dk_r3 — Armure de Sang : 50% dégâts → soin
  const { s } = fullTest('dk_r3');
  ok('dk_r3 dkConvertPct = 50',            s.dkConvertPct === 50, `convertPct=${s.dkConvertPct}`);
}
{
  // dk_2 — Toucher Nécrotique (base)
  const { s } = fullTest('dk_2');
  ok('dk_2 poison actif',                  s.poisonTurns === 3 && s.poisonDmg === 15, `turns=${s.poisonTurns} dmg=${s.poisonDmg}`);
}
{
  // dk_1 — Drain de Vie : 30% HP monstre
  const pow = skillPower('dk_1', 25); // { drainPct: 30 }
  const pdmg = computeSkillDamage('dk_1', pow, ATK, M_DEF, IGN, M_HP, M_MAX, null);
  const expected = Math.floor(M_HP * 30 / 100); // 150
  ok('dk_1 pdmg = 30% mHp',               pdmg === expected, `pdmg=${pdmg} attendu=${expected}`);
}

// ─── CHASSEUR DE PRIMES ───────────────────────────────────────────────────────
section('CHASSEUR DE PRIMES');

{
  // cha_rep1 — Tir Ciblé : 160% ATK + marque
  const { s, pdmg } = fullTest('cha_rep1');
  ok('cha_rep1 pdmg > 0',                  pdmg > 0, `pdmg=${pdmg}`);
  ok('cha_rep1 cible marquée',             s.markedTarget === true);
  ok('cha_rep1 bonus +15%',               s.markedBonus === 0.15, `markedBonus=${s.markedBonus}`);
}
{
  // cha_rep2 — Filet de Capture : DEF -35%
  const { s } = fullTest('cha_rep2');
  ok('cha_rep2 DEF monstre réduite',       s.mDef < 10, `mDef=${s.mDef}`);
  ok('cha_rep2 dodge bloqué 2 tours',     s.monsterCannotDodge === 2);
}
{
  // cha_rep3 — Contrat de Sang : loot bonus
  const { s } = fullTest('cha_rep3');
  ok('cha_rep3 gold bonus ≥ 1.5',          s.bntGoldBonus >= 1.5, `goldBonus=${s.bntGoldBonus}`);
  ok('cha_rep3 xp bonus ≥ 1.5',           s.bntXpBonus >= 1.5, `xpBonus=${s.bntXpBonus}`);
}
{
  // cha_rep4 — Tir Mortel : 200% ATK + 50% ignore DEF
  const s1 = createState({ isNamedMonster: false });
  const pow = skillPower('cha_rep4', 25);
  const pdmg = computeSkillDamage('cha_rep4', pow, ATK, M_DEF, IGN, M_HP, M_MAX, s1);
  ok('cha_rep4 pdmg > 0',                  pdmg > 0, `pdmg=${pdmg}`);
}
{
  // cha_rep4 — boss nommé × 1.5
  const sNamed = createState({ isNamedMonster: true });
  const pow = skillPower('cha_rep4', 25);
  const pdmgBoss = computeSkillDamage('cha_rep4', pow, ATK, M_DEF, IGN, M_HP, M_MAX, sNamed);
  const sNormal = createState({ isNamedMonster: false });
  const pdmgNormal = computeSkillDamage('cha_rep4', pow, ATK, M_DEF, IGN, M_HP, M_MAX, sNormal);
  ok('cha_rep4 boss > normal',             pdmgBoss > pdmgNormal, `boss=${pdmgBoss} normal=${pdmgNormal}`);
}
{
  // cha_rep5 — Tir de Précision : ignore DEF totale
  const s = createState({ isNamedMonster: false });
  const pow = skillPower('cha_rep5', 25);
  const pdmg = computeSkillDamage('cha_rep5', pow, ATK, M_DEF, IGN, M_HP, M_MAX, s);
  ok('cha_rep5 pdmg > 0 (ignore DEF)',    pdmg > 0, `pdmg=${pdmg}`);
}

// ─── TESTS ÉTAT ZERO_DMG (vérification que les sorts utilitaires ne font bien 0) ─
section('VÉRIFICATION ZERO_DMG_SKILLS');

const ZERO_DMG_LIST = [
  'nec_1', 'nec_2', 'nec_3', 'nec_5', 'nec_7', 'nec_ult',
  'nec_poison1', 'nec_poison2',
  'for_1', 'for_2', 'for_4', 'for_5',
  'nec_rep1',
  'bar_rep1', 'bar_rep3',
  'rod_rep1', 'rod_rep5',
  'cha_rep2', 'cha_rep3',
  'for_rep1', 'for_rep2', 'for_rep4', 'for_rep5',
  'pal_r3',
];

for (const skillId of ZERO_DMG_LIST) {
  const s = createState({ necUndeads: [], forTurrets: [] });
  const pow = skillPower(skillId, 25);
  const pdmg = computeSkillDamage(skillId, pow, ATK, M_DEF, IGN, M_HP, M_MAX, s);
  ok(`${skillId} → computeSkillDamage = 0`, pdmg === 0, `pdmg=${pdmg}`);
}

// ─── RAPPORT FINAL ───────────────────────────────────────────────────────────
console.log(`\n${'═'.repeat(55)}`);
console.log('  RAPPORT FINAL');
console.log('═'.repeat(55));
console.log(`  ✅ Réussis  : ${passed}`);
console.log(`  ❌ Échoués  : ${failed}`);
if (warnings > 0) console.log(`  ⚠️  Avertissements : ${warnings}`);
console.log('═'.repeat(55));

if (failed > 0) {
  console.log('\n  ❌ Des sorts ont des bugs — voir les ❌ ci-dessus.');
  process.exit(1);
} else {
  console.log('\n  ✅ Tous les sorts fonctionnent correctement !');
  process.exit(0);
}
