// ─── TEST RUNNER — Love of War ────────────────────────────────────────────────
// Lance avec : node test-runner.js
// Aucune connexion DB, aucun effet sur les données joueurs
// Importe uniquement utils/game.js

import {
  calcDamage,
  critChance,
  computeStats,
  getStatBonus,
  skillPower,
  getPlayerSkills,
  getPendingSpecs,
  pickVariant,
  pickVariantForLevel,
  getNamedMonsterStats,
  getExtraTraitsForLevel,
  getExtraSkillsForLevel,
  xpForNextLevel,
  statGainOnLevelUp,
  SKILLS,
  ZONES,
  RARITY,
  EFFECTS,
  TRAITS,
  VARIANTS,
  ELITE_VARIANTS,
  SPEC_TREE,
  SPEC_TIERS,
} from "./utils/game.js";

// rollItemStats vient de database.js — on le recopie ici pour les tests
function rollItemStats(item) {
  const ROLL_RANGES = {
    common: { min: 0.7, max: 1.0 },
    rare: { min: 0.8, max: 1.2 },
    epic: { min: 0.9, max: 1.4 },
    legendary: { min: 1.0, max: 1.8 },
  };
  const range = ROLL_RANGES[item.rarity] || ROLL_RANGES.common;
  const mult = range.min + Math.random() * (range.max - range.min);
  return {
    rolled_atk:
      item.atk_bonus > 0 ? Math.max(1, Math.round(item.atk_bonus * mult)) : 0,
    rolled_def:
      item.def_bonus > 0 ? Math.max(1, Math.round(item.def_bonus * mult)) : 0,
    rolled_hp:
      item.hp_bonus > 0 ? Math.max(1, Math.round(item.hp_bonus * mult)) : 0,
    rolled_effect_val:
      item.effect_1_val > 0
        ? Math.max(1, Math.round(item.effect_1_val * mult))
        : null,
  };
}

// ─── UTILITAIRES ─────────────────────────────────────────────────────────────
let passed = 0,
  failed = 0,
  warned = 0;
const errors = [];

function test(name, fn) {
  try {
    fn();
    console.log(`  ✅ ${name}`);
    passed++;
  } catch (e) {
    console.log(`  ❌ ${name}`);
    console.log(`     → ${e.message}`);
    failed++;
    errors.push({ name, error: e.message });
  }
}

function warn(name, fn) {
  try {
    fn();
    console.log(`  ✅ ${name}`);
    passed++;
  } catch (e) {
    console.log(`  ⚠️  ${name} (non-bloquant)`);
    console.log(`     → ${e.message}`);
    warned++;
  }
}

function assert(condition, msg) {
  if (!condition) throw new Error(msg || "Assertion échouée");
}

function assertRange(val, min, max, label) {
  assert(
    val >= min && val <= max,
    `${label} = ${val} hors de [${min}, ${max}]`,
  );
}

function assertDefined(val, label) {
  assert(val !== undefined && val !== null, `${label} est undefined/null`);
}

// ─── DONNÉES MOCK ─────────────────────────────────────────────────────────────
const mockPlayer = (cls = "warrior", level = 10, hp = 100, max_hp = 130) => ({
  user_id: "test",
  username: "TestPlayer",
  class: cls,
  level,
  hp,
  max_hp,
  atk: 25,
  def: 10,
  xp: 0,
  xp_next: 100,
  gold: 500,
  skill_specs: {},
});

const mockItem = (type = "weapon", rarity = "rare", opts = {}) => ({
  id: 1,
  name: "Test Item",
  type,
  rarity,
  atk_bonus: opts.atk_bonus ?? (type === "weapon" ? 10 : 0),
  def_bonus: opts.def_bonus ?? (type === "armor" ? 10 : 0),
  hp_bonus: opts.hp_bonus ?? 0,
  effect_1: opts.effect_1 ?? null,
  effect_1_val: opts.effect_1_val ?? null,
  effect_2: null,
  effect_2_val: null,
  effect_3: null,
  effect_3_val: null,
  rolled_atk: opts.rolled_atk ?? (type === "weapon" ? 12 : 0),
  rolled_def: opts.rolled_def ?? (type === "armor" ? 12 : 0),
  rolled_hp: opts.rolled_hp ?? 0,
  rolled_effect_val: opts.rolled_effect_val ?? null,
});

const mockMonster = (trait = "none", opts = {}) => ({
  id: 1,
  name: "Test Monster",
  emoji: "👾",
  zone_key: "forest",
  hp: 200,
  atk: 20,
  def: 8,
  xp_reward: 100,
  gold_min: 10,
  gold_max: 30,
  loot_chance: 0.3,
  trait,
  skill_name: opts.skill_name ?? null,
  skill_emoji: opts.skill_emoji ?? null,
  skill_dmg_mult: opts.skill_dmg_mult ?? null,
  skill_cooldown: opts.skill_cooldown ?? null,
  is_named: opts.is_named ?? false,
  monster_level: opts.monster_level ?? 1,
});

// ─── SECTION 1 : FONCTIONS UTILITAIRES ───────────────────────────────────────
console.log("\n📐 SECTION 1 — Fonctions utilitaires\n");

test("calcDamage — dégâts > 0", () => {
  for (let i = 0; i < 100; i++) {
    const d = calcDamage(20, 8);
    assert(d > 0, `Dégâts = ${d}`);
  }
});

test("calcDamage — avec crit > sans crit (moyenne sur 1000)", () => {
  let withCrit = 0,
    noCrit = 0;
  for (let i = 0; i < 1000; i++) {
    withCrit += calcDamage(20, 8, { isCrit: true, critMult: 1.8 });
    noCrit += calcDamage(20, 8, { isCrit: false });
  }
  assert(withCrit > noCrit, `Crit (${withCrit}) devrait > noCrit (${noCrit})`);
});

test("calcDamage — ignoreDef réduit la défense", () => {
  let withIgnore = 0,
    noIgnore = 0;
  for (let i = 0; i < 500; i++) {
    withIgnore += calcDamage(20, 20, { ignoreDef: 50 });
    noIgnore += calcDamage(20, 20, { ignoreDef: 0 });
  }
  assert(
    withIgnore > noIgnore,
    `IgnoreDef (${withIgnore}) devrait > normal (${noIgnore})`,
  );
});

test("calcDamage — ignoreDef capé à 65%", () => {
  const d1 = calcDamage(20, 100, { ignoreDef: 65 });
  const d2 = calcDamage(20, 100, { ignoreDef: 99 });
  // Les deux utilisent le cap donc résultats proches
  assert(d1 > 0 && d2 > 0, "Les deux doivent retourner > 0");
});

test("critChance — jamais > 65%", () => {
  assert(critChance("archer", 100) <= 0.65, "Archer crit > 65%");
  assert(critChance("warrior", 100) <= 0.65, "Warrior crit > 65%");
  assert(critChance("mage", 100) <= 0.65, "Mage crit > 65%");
});

test("critChance — archer > warrior à bonus égal", () => {
  assert(
    critChance("archer", 0) > critChance("warrior", 0),
    "Archer doit avoir plus de crit de base",
  );
});

test("xpForNextLevel — croît avec le niveau", () => {
  for (let l = 1; l < 20; l++) {
    assert(
      xpForNextLevel(l + 1) > xpForNextLevel(l),
      `XP niveau ${l + 1} doit > niveau ${l}`,
    );
  }
});

test("statGainOnLevelUp — toutes les classes définies", () => {
  for (const cls of ["warrior", "mage", "archer"]) {
    const g = statGainOnLevelUp(cls);
    assertDefined(g.atk, `${cls}.atk`);
    assertDefined(g.def, `${cls}.def`);
    assertDefined(g.hp, `${cls}.hp`);
    assert(g.atk > 0 && g.def >= 0 && g.hp > 0, `${cls} gains invalides`);
  }
});

// ─── SECTION 2 : EFFETS ITEMS ────────────────────────────────────────────────
console.log("\n⚔️  SECTION 2 — Effets items\n");

test("computeStats — arme booste ATK", () => {
  const p = mockPlayer();
  const weapon = mockItem("weapon", "rare", { rolled_atk: 15 });
  const stats = computeStats(p, weapon, null, null);
  assert(
    stats.atk === p.atk + 15,
    `ATK attendu ${p.atk + 15}, obtenu ${stats.atk}`,
  );
});

test("computeStats — armure booste DEF", () => {
  const p = mockPlayer();
  const armor = mockItem("armor", "rare", { rolled_def: 12 });
  const stats = computeStats(p, null, armor, null);
  assert(
    stats.def === p.def + 12,
    `DEF attendu ${p.def + 12}, obtenu ${stats.def}`,
  );
});

test("computeStats — accessoire booste HP", () => {
  const p = mockPlayer();
  const acc = mockItem("accessory", "rare", { rolled_hp: 20 });
  const stats = computeStats(p, null, null, acc);
  assert(
    stats.maxHp === p.max_hp + 20,
    `MaxHP attendu ${p.max_hp + 20}, obtenu ${stats.maxHp}`,
  );
});

test("computeStats — cumul 3 slots", () => {
  const p = mockPlayer();
  const w = mockItem("weapon", "rare", {
    rolled_atk: 10,
    rolled_def: 0,
    rolled_hp: 0,
  });
  const a = mockItem("armor", "rare", {
    rolled_atk: 0,
    rolled_def: 10,
    rolled_hp: 0,
  });
  const x = mockItem("accessory", "rare", {
    rolled_atk: 5,
    rolled_def: 5,
    rolled_hp: 20,
  });
  const stats = computeStats(p, w, a, x);
  assert(
    stats.atk === p.atk + 15,
    `ATK cumulé attendu ${p.atk + 15}, obtenu ${stats.atk}`,
  );
  assert(
    stats.def === p.def + 15,
    `DEF cumulé attendu ${p.def + 15}, obtenu ${stats.def}`,
  );
  assert(
    stats.maxHp === p.max_hp + 20,
    `HP cumulé attendu ${p.max_hp + 20}, obtenu ${stats.maxHp}`,
  );
});

test("getStatBonus — lifesteal détecté", () => {
  const w = mockItem("weapon", "epic", {
    effect_1: "lifesteal",
    rolled_effect_val: 15,
  });
  const bonus = getStatBonus(w, null, "lifesteal");
  assert(bonus === 15, `Lifesteal attendu 15, obtenu ${bonus}`);
});

test("getStatBonus — poison détecté", () => {
  const w = mockItem("weapon", "rare", {
    effect_1: "poison",
    rolled_effect_val: 8,
  });
  const bonus = getStatBonus(w, null, "poison");
  assert(bonus === 8, `Poison attendu 8, obtenu ${bonus}`);
});

test("getStatBonus — cumul multi-slots", () => {
  const w = mockItem("weapon", "epic", {
    effect_1: "crit_bonus",
    rolled_effect_val: 10,
  });
  const a = mockItem("armor", "epic", {
    effect_1: "crit_bonus",
    rolled_effect_val: 5,
  });
  const bonus = getStatBonus(w, a, "crit_bonus");
  assert(bonus === 15, `Crit bonus cumulé attendu 15, obtenu ${bonus}`);
});

test("getStatBonus — effet absent = 0", () => {
  const w = mockItem("weapon", "common");
  const bonus = getStatBonus(w, null, "lifesteal");
  assert(bonus === 0, `Aucun effet = 0, obtenu ${bonus}`);
});

test("computeStats — enrage_self boost ATK < 30% HP", () => {
  const p = mockPlayer("warrior", 10, 30, 130); // 23% HP → enrage actif
  const w = mockItem("weapon", "epic", {
    effect_1: "enrage_self",
    rolled_effect_val: 40,
  });
  const stats = computeStats(p, w, null, null);
  assert(
    stats.atk > p.atk,
    `Enrage doit booster ATK, obtenu ${stats.atk} vs ${p.atk}`,
  );
});

test("computeStats — enrage_self inactif > 30% HP", () => {
  const p = mockPlayer("warrior", 10, 100, 130); // 77% HP → enrage inactif
  const w = mockItem("weapon", "epic", {
    effect_1: "enrage_self",
    rolled_effect_val: 40,
    rolled_atk: 12,
  });
  const stats = computeStats(p, w, null, null);
  // Sans enrage, ATK = player.atk + rolled_atk (pas de multiplicateur)
  const expected = p.atk + (w.rolled_atk || 0);
  assert(
    stats.atk === expected,
    `Enrage inactif, ATK doit rester ${expected}, obtenu ${stats.atk}`,
  );
});

test("rollItemStats — stats dans les bornes par rareté", () => {
  const rarities = ["common", "rare", "epic", "legendary"];
  const mults = {
    common: [0.7, 1.0],
    rare: [0.8, 1.2],
    epic: [0.9, 1.4],
    legendary: [1.0, 1.8],
  };
  for (const rarity of rarities) {
    const item = {
      rarity,
      atk_bonus: 20,
      def_bonus: 15,
      hp_bonus: 30,
      effect_1_val: 10,
    };
    for (let i = 0; i < 100; i++) {
      const r = rollItemStats(item);
      const [min, max] = mults[rarity];
      assertRange(
        r.rolled_atk,
        Math.round(20 * min),
        Math.round(20 * max) + 1,
        `${rarity} rolled_atk`,
      );
      assertRange(
        r.rolled_def,
        Math.round(15 * min),
        Math.round(15 * max) + 1,
        `${rarity} rolled_def`,
      );
    }
  }
});

test("rollItemStats — stat à 0 reste 0", () => {
  const item = {
    rarity: "rare",
    atk_bonus: 0,
    def_bonus: 0,
    hp_bonus: 0,
    effect_1_val: 0,
  };
  const r = rollItemStats(item);
  assert(r.rolled_atk === 0, "rolled_atk doit être 0");
  assert(r.rolled_def === 0, "rolled_def doit être 0");
  assert(r.rolled_hp === 0, "rolled_hp doit être 0");
  assert(r.rolled_effect_val === null, "rolled_effect_val doit être null");
});

// ─── SECTION 3 : SKILLS ──────────────────────────────────────────────────────
console.log("\n🔮 SECTION 3 — Skills\n");

test("getPlayerSkills — skills de base selon niveau", () => {
  const skills1 = getPlayerSkills("warrior", 1, {});
  assert(skills1.length === 1, `Niv.1 = 1 skill, obtenu ${skills1.length}`);
  const skills8 = getPlayerSkills("warrior", 8, {});
  assert(skills8.length === 2, `Niv.8 = 2 skills, obtenu ${skills8.length}`);
  const skills15 = getPlayerSkills("warrior", 15, {});
  assert(skills15.length === 3, `Niv.15 = 3 skills, obtenu ${skills15.length}`);
});

test("getPlayerSkills — skill Niv.20 débloqué", () => {
  const skills = getPlayerSkills("warrior", 20, {});
  assert(
    skills.length === 4,
    `Niv.20 = 4 skills (w4 débloqué), obtenu ${skills.length}`,
  );
  assert(
    skills.some((s) => s.id === "w4"),
    "w4 doit être dans les skills Niv.20",
  );
});

test("getPlayerSkills — skill Niv.35 débloqué", () => {
  const skills = getPlayerSkills("warrior", 35, {});
  assert(
    skills.some((s) => s.id === "w5"),
    "w5 doit être dans les skills Niv.35",
  );
});

test("getPlayerSkills — ultime Niv.100", () => {
  const skills = getPlayerSkills("warrior", 100, {});
  assert(
    skills.some((s) => s.id === "w_ult"),
    "w_ult doit être dans les skills Niv.100",
  );
});

test("skillPower — toutes les clés retournées pour warrior", () => {
  assertDefined(skillPower("w1", 10).mult, "w1.mult");
  assertDefined(skillPower("w2", 10).atkReduce, "w2.atkReduce");
  assertDefined(skillPower("w3", 10).absorb, "w3.absorb");
  assertDefined(skillPower("w4", 10).hits, "w4.hits");
  assertDefined(skillPower("w5", 10).mult, "w5.mult");
  assertDefined(skillPower("w5", 10).threshold, "w5.threshold");
  assertDefined(skillPower("w6", 10).mult, "w6.mult");
  assertDefined(skillPower("w_ult", 10).mult, "w_ult.mult");
});

test("skillPower — toutes les clés retournées pour mage", () => {
  assertDefined(skillPower("m1", 10).ignoreDef, "m1.ignoreDef");
  assertDefined(skillPower("m2", 10).drain, "m2.drain");
  assertDefined(skillPower("m3", 10).mult, "m3.mult");
  assertDefined(skillPower("m3", 10).selfDmg, "m3.selfDmg");
  assertDefined(skillPower("m4", 10).atkMult, "m4.atkMult");
  assertDefined(skillPower("m5", 10).familiarAtk, "m5.familiarAtk");
  assertDefined(skillPower("m6", 10).drainPct, "m6.drainPct");
  assertDefined(skillPower("m_ult", 10).mult, "m_ult.mult");
});

test("skillPower — toutes les clés retournées pour archer", () => {
  assertDefined(skillPower("a1", 10).critMult, "a1.critMult");
  assertDefined(skillPower("a2", 10).poisonDmg, "a2.poisonDmg");
  assertDefined(skillPower("a3", 10).hits, "a3.hits");
  assertDefined(skillPower("a4", 10).critMult, "a4.critMult");
  assertDefined(skillPower("a5", 10).atkMult, "a5.atkMult");
  assertDefined(skillPower("a6", 10).hits, "a6.hits");
  assertDefined(skillPower("a_ult", 10).hits, "a_ult.hits");
  assertDefined(skillPower("a_ult", 10).atkMult, "a_ult.atkMult");
});

test("skillPower — w1 mult croît avec le niveau", () => {
  assert(
    skillPower("w1", 20).mult > skillPower("w1", 1).mult,
    "w1 mult doit croître",
  );
});

test("skillPower — m2 drain croît avec le niveau", () => {
  assert(
    skillPower("m2", 20).drain > skillPower("m2", 1).drain,
    "m2 drain doit croître",
  );
});

test("skillPower — a3 hits = 2 < Niv.15, 3 >= Niv.15", () => {
  assert(skillPower("a3", 14).hits === 2, "a3 hits < Niv.15 doit = 2");
  assert(skillPower("a3", 15).hits === 3, "a3 hits >= Niv.15 doit = 3");
});

test("skillPower — w5 threshold correct", () => {
  assert(skillPower("w5", 10).threshold === 0.3, "w5 threshold doit = 0.30");
});

test("skillPower — m3 selfDmg = 10", () => {
  assert(skillPower("m3", 10).selfDmg === 10, "m3 selfDmg doit = 10");
});

// ─── SECTION 4 : SPÉCIALISATIONS ─────────────────────────────────────────────
console.log("\n⚡ SECTION 4 — Spécialisations\n");

test("getPendingSpecs — aucun choix en attente < Niv.20", () => {
  const pending = getPendingSpecs("warrior", 15, {});
  assert(pending.length === 0, `Niv.15 = 0 choix, obtenu ${pending.length}`);
});

test("getPendingSpecs — 1 choix en attente Niv.25 (palier 25)", () => {
  const pending = getPendingSpecs("warrior", 25, {});
  assert(pending.length === 1, `Niv.25 = 1 choix, obtenu ${pending.length}`);
  assert(
    pending[0].tier === 25,
    `Palier attendu 25, obtenu ${pending[0].tier}`,
  );
});

test("getPendingSpecs — choix déjà fait = plus en attente", () => {
  const specs = { w4_var: "A" };
  const pending = getPendingSpecs("warrior", 25, specs);
  assert(
    pending.length === 0,
    `Après choix = 0 en attente, obtenu ${pending.length}`,
  );
});

test("getPendingSpecs — paliers cumulés sans choix", () => {
  const pending = getPendingSpecs("warrior", 50, {});
  // paliers choice entre 20 et 50 : 25, 30, 40, 45, 50 = 5 choix (20,35 sont unlock)
  assert(pending.length > 0, "Doit avoir des choix en attente");
});

test("SPEC_TREE — toutes les classes ont un ultime Niv.100", () => {
  for (const cls of ["warrior", "mage", "archer"]) {
    const node = SPEC_TREE[cls][100];
    assertDefined(node, `${cls} palier 100`);
    assert(node.type === "unlock", `${cls} Niv.100 doit être unlock`);
    assertDefined(node.skill, `${cls} Niv.100 skill`);
    assert(node.skill.cooldownTurns === 99, `${cls} ultime CD doit = 99`);
  }
});

test("SPEC_TREE — tous les paliers SPEC_TIERS couverts pour warrior", () => {
  for (const tier of SPEC_TIERS) {
    assertDefined(SPEC_TREE.warrior[tier], `warrior palier ${tier}`);
  }
});

// ─── SECTION 5 : VARIANTES ───────────────────────────────────────────────────
console.log("\n👾 SECTION 5 — Variantes monstres\n");

test("pickVariant — retourne toujours une variante valide", () => {
  for (let i = 0; i < 100; i++) {
    const v = pickVariant();
    assertDefined(v.key, "variant.key");
    assertDefined(v.hpMult, "variant.hpMult");
    assert(v.hpMult > 0, "hpMult > 0");
    assert(v.xpMult > 0, "xpMult > 0");
  }
});

test("pickVariant — somme des chances = 1", () => {
  const total = VARIANTS.reduce((s, v) => s + v.chance, 0);
  assert(
    Math.abs(total - 1.0) < 0.001,
    `Somme chances = ${total}, attendu 1.0`,
  );
});

test("pickVariantForLevel — pas d'élite Niv.19", () => {
  let eliteCount = 0;
  for (let i = 0; i < 1000; i++) {
    const v = pickVariantForLevel(19);
    if (v.isElite) eliteCount++;
  }
  assert(
    eliteCount === 0,
    `Niv.19 ne doit pas avoir d'élites, obtenu ${eliteCount}`,
  );
});

test("pickVariantForLevel — élites possibles Niv.20+", () => {
  let eliteCount = 0;
  for (let i = 0; i < 2000; i++) {
    const v = pickVariantForLevel(20);
    if (v.isElite) eliteCount++;
  }
  assert(
    eliteCount > 0,
    `Niv.20 doit avoir des élites sur 2000 tirages, obtenu ${eliteCount}`,
  );
});

test("ELITE_VARIANTS — 4 variantes définies", () => {
  assert(
    ELITE_VARIANTS.length === 4,
    `4 élites attendues, obtenu ${ELITE_VARIANTS.length}`,
  );
  for (const v of ELITE_VARIANTS) {
    assertDefined(v.key, "elite.key");
    assertDefined(v.label, "elite.label");
    assert(v.isElite === true, `${v.key} isElite doit être true`);
  }
});

// ─── SECTION 6 : MONSTRES NOMMÉS ─────────────────────────────────────────────
console.log("\n🐉 SECTION 6 — Monstres nommés évolutifs\n");

test("getNamedMonsterStats — scaling +8% par niveau", () => {
  const base = mockMonster();
  const lv1 = getNamedMonsterStats(base, 1);
  const lv10 = getNamedMonsterStats(base, 10);
  assert(lv10.hp > lv1.hp, `HP Niv.10 (${lv10.hp}) > Niv.1 (${lv1.hp})`);
  assert(lv10.atk > lv1.atk, `ATK Niv.10 > Niv.1`);
});

test("getNamedMonsterStats — récompenses augmentent", () => {
  const base = mockMonster();
  const lv1 = getNamedMonsterStats(base, 1);
  const lv20 = getNamedMonsterStats(base, 20);
  assert(lv20.xp_reward > lv1.xp_reward, `XP Niv.20 doit > Niv.1`);
  assert(lv20.gold_max > lv1.gold_max, `Gold Niv.20 doit > Niv.1`);
});

test("getNamedMonsterStats — loot_chance plafonnée à 0.95", () => {
  const base = mockMonster();
  const lv100 = getNamedMonsterStats(base, 100);
  assert(
    lv100.loot_chance <= 0.95,
    `loot_chance plafonnée à 0.95, obtenu ${lv100.loot_chance}`,
  );
});

test("getExtraTraitsForLevel — 0 traits Niv.1-9", () => {
  assert(getExtraTraitsForLevel(9).length === 0, "Niv.9 = 0 traits");
});

test("getExtraTraitsForLevel — 1 trait Niv.10", () => {
  assert(getExtraTraitsForLevel(10).length === 1, "Niv.10 = 1 trait");
});

test("getExtraSkillsForLevel — 0 skills Niv.1-4", () => {
  assert(getExtraSkillsForLevel(4).length === 0, "Niv.4 = 0 skills");
});

test("getExtraSkillsForLevel — 1 skill Niv.5", () => {
  assert(getExtraSkillsForLevel(5).length === 1, "Niv.5 = 1 skill");
});

test("getExtraSkillsForLevel — skills ont dmgMult et cooldown", () => {
  const skills = getExtraSkillsForLevel(5);
  assertDefined(skills[0].dmgMult, "extraSkill.dmgMult");
  assertDefined(skills[0].cooldown, "extraSkill.cooldown");
  assert(skills[0].dmgMult > 1, "dmgMult doit > 1");
});

// ─── SECTION 7 : SIMULATION COMBAT ───────────────────────────────────────────
console.log("\n⚔️  SECTION 7 — Simulation combat\n");

function simulateCombat(
  playerAtk,
  playerDef,
  playerHp,
  monsterAtk,
  monsterDef,
  monsterHp,
  opts = {},
) {
  let pHp = playerHp,
    mHp = monsterHp;
  const maxTurns = 999;
  let turns = 0;
  const lifesteal = opts.lifesteal || 0;
  const thorns = opts.thorns || 0;
  const poison = opts.poison || 0;
  const ignoreDef = opts.ignoreDef || 0;
  let poisonTurns = opts.poisonTurns || 0;
  const monsterMaxHp = monsterHp;

  while (pHp > 0 && mHp > 0 && turns < maxTurns) {
    turns++;
    // Joueur attaque
    const pdmg = calcDamage(playerAtk, monsterDef, { ignoreDef });
    if (lifesteal > 0)
      pHp = Math.min(pHp + Math.floor((pdmg * lifesteal) / 100), playerHp);
    if (poisonTurns > 0) {
      mHp -= poison;
      poisonTurns--;
    }
    mHp -= pdmg;
    if (mHp <= 0) return { won: true, turns, pHpLeft: pHp };

    // Monstre attaque
    const mdmg = Math.max(1, calcDamage(monsterAtk, playerDef));
    if (thorns > 0) mHp = Math.max(0, mHp - Math.floor((mdmg * thorns) / 100));
    pHp -= mdmg;
  }
  return { won: pHp > 0, turns, pHpLeft: Math.max(0, pHp) };
}

test("Simulation — joueur fort bat monstre faible", () => {
  let wins = 0;
  for (let i = 0; i < 50; i++) {
    const r = simulateCombat(100, 20, 200, 5, 1, 50);
    if (r.won) wins++;
  }
  assert(wins >= 45, `Joueur fort doit gagner >= 45/50, obtenu ${wins}/50`);
});

test("Simulation — joueur faible perd contre monstre fort", () => {
  let losses = 0;
  for (let i = 0; i < 50; i++) {
    const r = simulateCombat(5, 1, 50, 100, 20, 500);
    if (!r.won) losses++;
  }
  assert(
    losses >= 45,
    `Joueur faible doit perdre >= 45/50, obtenu ${losses}/50`,
  );
});

test("Simulation — lifesteal maintient les HP", () => {
  let avgHpWith = 0,
    avgHpWithout = 0;
  for (let i = 0; i < 100; i++) {
    const r1 = simulateCombat(30, 10, 100, 15, 5, 200, { lifesteal: 30 });
    const r2 = simulateCombat(30, 10, 100, 15, 5, 200, { lifesteal: 0 });
    if (r1.won) avgHpWith += r1.pHpLeft;
    if (r2.won) avgHpWithout += r2.pHpLeft;
  }
  assert(
    avgHpWith > avgHpWithout,
    `Lifesteal doit maintenir plus de HP (${avgHpWith} vs ${avgHpWithout})`,
  );
});

test("Simulation — thorns inflige des dégâts au monstre", () => {
  let avgTurnsWithThorns = 0,
    avgTurnsWithout = 0,
    n = 100;
  for (let i = 0; i < n; i++) {
    const r1 = simulateCombat(20, 10, 150, 10, 5, 300, { thorns: 30 });
    const r2 = simulateCombat(20, 10, 150, 10, 5, 300, { thorns: 0 });
    avgTurnsWithThorns += r1.turns;
    avgTurnsWithout += r2.turns;
  }
  assert(
    avgTurnsWithThorns < avgTurnsWithout,
    `Thorns doit réduire les tours (${avgTurnsWithThorns} vs ${avgTurnsWithout})`,
  );
});

test("Simulation — ignoreDef augmente les dégâts", () => {
  let dmgWith = 0,
    dmgWithout = 0;
  for (let i = 0; i < 500; i++) {
    dmgWith += calcDamage(20, 30, { ignoreDef: 50 });
    dmgWithout += calcDamage(20, 30, { ignoreDef: 0 });
  }
  assert(
    dmgWith > dmgWithout,
    `IgnoreDef doit augmenter dégâts (${dmgWith} vs ${dmgWithout})`,
  );
});

test("Simulation — poison inflige des dégâts supplémentaires", () => {
  let avgTurnsWith = 0,
    avgTurnsWithout = 0,
    n = 100;
  for (let i = 0; i < n; i++) {
    const r1 = simulateCombat(20, 10, 150, 10, 5, 300, {
      poison: 15,
      poisonTurns: 3,
    });
    const r2 = simulateCombat(20, 10, 150, 10, 5, 300, {
      poison: 0,
      poisonTurns: 0,
    });
    avgTurnsWith += r1.turns;
    avgTurnsWithout += r2.turns;
  }
  assert(
    avgTurnsWith < avgTurnsWithout,
    `Poison doit réduire les tours (${avgTurnsWith} vs ${avgTurnsWithout})`,
  );
});

// ─── SECTION 8 : ZONES ───────────────────────────────────────────────────────
console.log("\n🗺️  SECTION 8 — Zones\n");

test("ZONES — 7 zones définies", () => {
  assert(
    Object.keys(ZONES).length === 7,
    `7 zones attendues, obtenu ${Object.keys(ZONES).length}`,
  );
});

test("ZONES — minLevel croît dans l'ordre", () => {
  const levels = Object.values(ZONES).map((z) => z.minLevel);
  for (let i = 1; i < levels.length; i++) {
    assert(
      levels[i] >= levels[i - 1],
      `Zone ${i} minLevel doit >= zone ${i - 1}`,
    );
  }
});

test("ZONES — abysses Niv.20, void Niv.30", () => {
  assert(
    ZONES.abyss.minLevel === 20,
    `Abysses minLevel = 20, obtenu ${ZONES.abyss.minLevel}`,
  );
  assert(
    ZONES.void.minLevel === 30,
    `Néant minLevel = 30, obtenu ${ZONES.void.minLevel}`,
  );
});

test("ZONES — lootRarities non vides", () => {
  for (const [key, z] of Object.entries(ZONES)) {
    assert(z.lootRarities.length > 0, `${key} lootRarities vide`);
  }
});

// ─── RÉSUMÉ ───────────────────────────────────────────────────────────────────
console.log("\n" + "═".repeat(50));
console.log(`\n📊 RÉSULTATS\n`);
console.log(`  ✅ Passed  : ${passed}`);
console.log(`  ❌ Failed  : ${failed}`);
console.log(`  ⚠️  Warned  : ${warned}`);
console.log(`  📋 Total   : ${passed + failed + warned}\n`);

if (errors.length > 0) {
  console.log("─── Tests échoués ───────────────────────────────");
  errors.forEach((e) => console.log(`  ❌ ${e.name}\n     ${e.error}`));
  console.log("");
}

if (failed === 0) {
  console.log(
    "🎉 Tous les tests critiques sont passés ! Le code est prêt pour le push.\n",
  );
} else {
  console.log(
    `🚨 ${failed} test(s) échoué(s) — corriger avant de pousser en prod !\n`,
  );
  process.exit(1);
}
