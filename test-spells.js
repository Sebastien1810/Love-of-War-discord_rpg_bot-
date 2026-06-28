// test-spells.js — Vérifie tous les sorts sans dépendances Discord
import { skillPower, calcDamage } from './utils/game.js';

// ── Copie exacte de computeSkillDamage (commands/attack.js) ──────────────────
function computeSkillDamage(skillId, pow, atk, mDef, ignoreDef, mHp, monsterMaxHp) {
  if (skillId === "w1") return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * pow.mult);
  if (skillId === "w2") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "w3") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "w4") { let d = 0; for (let h = 0; h < pow.hits; h++) d += calcDamage(Math.floor(atk * pow.atkMult), mDef, { ignoreDef }); return d; }
  if (skillId === "w5") return mHp / monsterMaxHp < pow.threshold ? Math.floor(calcDamage(atk, mDef, { ignoreDef }) * pow.mult) : calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "w6") return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * pow.mult);
  if (skillId === "w_ult") return mHp / monsterMaxHp < pow.threshold ? mHp : Math.floor(calcDamage(atk, mDef, { ignoreDef }) * pow.mult);
  if (skillId === "m1") return calcDamage(atk, mDef, { ignoreDef: ignoreDef + pow.ignoreDef });
  if (skillId === "m2") return Math.floor((mHp * pow.drain) / 100);
  if (skillId === "m3") return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * pow.mult);
  if (skillId === "m4") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "m5") return Math.floor(atk * pow.familiarAtk) * pow.turns;
  if (skillId === "m6") return Math.floor(mHp * pow.drainPct);
  if (skillId === "m_ult") return Math.floor(calcDamage(atk, mDef, { ignoreDef: 100 }) * pow.mult);
  if (skillId === "a1") return calcDamage(atk, mDef, { ignoreDef, isCrit: true, critMult: pow.critMult });
  if (skillId === "a2") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "a3") { let d = 0; for (let h = 0; h < pow.hits; h++) d += calcDamage(Math.floor(atk * 0.6), mDef, { ignoreDef }); return d; }
  if (skillId === "a4") return calcDamage(atk, mDef, { ignoreDef: 100, isCrit: true, critMult: pow.critMult });
  if (skillId === "a5") return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * pow.atkMult);
  if (skillId === "a6") { let d = 0; for (let h = 0; h < pow.hits; h++) d += calcDamage(atk, mDef, { ignoreDef }); return d; }
  if (skillId === "a_ult") { let d = 0; for (let h = 0; h < pow.hits; h++) d += calcDamage(Math.floor(atk * pow.atkMult), mDef, { ignoreDef }); return d; }
  // PALADIN
  if (skillId === "pal_1") return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (pow.mult || 1));
  if (skillId === "pal_2") return 0;
  if (skillId === "pal_3") return 0;
  if (skillId === "pal_4") return mHp / monsterMaxHp < (pow.threshold || 0.5) ? Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (pow.mult || 2)) : calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "pal_5") return 0;
  if (skillId === "pal_6") return 0;
  if (skillId === "pal_7") { const lost = 1 - mHp / monsterMaxHp; return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (0.5 + lost * 2)); }
  if (skillId === "pal_ult") return Math.floor(calcDamage(atk, mDef, { ignoreDef: 100 }) * (pow.mult || 5));
  // BERSERKER
  if (skillId === "brs_1") return 0;
  if (skillId === "brs_2") return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (pow.mult || 2));
  if (skillId === "brs_3") { let d = 0; for (let h = 0; h < (pow.hits || 3); h++) d += calcDamage(Math.floor(atk * (pow.atkMult || 0.8)), mDef, { ignoreDef }); return d; }
  if (skillId === "brs_4") return 0;
  if (skillId === "brs_5") { const lost = 1 - mHp / monsterMaxHp; return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (1 + lost)); }
  if (skillId === "brs_6") { let d = 0; const n = pow.hits || 5; for (let h = 0; h < n; h++) d += calcDamage(Math.floor(atk * (0.6 + Math.random() * 0.9)), mDef, { ignoreDef }); return d; }
  if (skillId === "brs_7") return Math.floor(calcDamage(atk, mDef, { ignoreDef: 100 }) * 2);
  if (skillId === "brs_ult") return Math.floor(mHp * (pow.pct || 0.8));
  // DK
  if (skillId === "dk_1") return Math.floor(mHp * ((pow.drainPct || 20) / 100));
  if (skillId === "dk_2") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "dk_3") return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * 1.5);
  if (skillId === "dk_4") return 0;
  if (skillId === "dk_5") return 0;
  if (skillId === "dk_6") return Math.floor(mHp * ((pow.drainPct || 35) / 100));
  if (skillId === "dk_7") { let d = 0; for (let h = 0; h < (pow.hits || 4); h++) d += calcDamage(atk, mDef, { ignoreDef }); return d; }
  if (skillId === "dk_ult") return mHp / monsterMaxHp < (pow.threshold || 0.35) ? mHp : Math.floor(mHp * (pow.drainPct || 0.6));
  // NECRO
  if (skillId === "nec_1") return 0;
  if (skillId === "nec_2") return 0;
  if (skillId === "nec_3") return 0;
  // nec_4 et nec_7 : damage calculé dans le loop après computeSkillDamage
  if (skillId === "nec_4") return 0; // remplacé dans loop par armée × squelettes
  if (skillId === "nec_5") return 0;
  if (skillId === "nec_6") return 0;
  if (skillId === "nec_7") return 0; // remplacé dans loop par calcDamage × squelettes
  if (skillId === "nec_ult") return 0;
  // ELEMENTALISTE
  if (skillId === "ele_1") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "ele_2") { const n = (pow.minHits || 2) + Math.floor(Math.random() * ((pow.maxHits || 4) - (pow.minHits || 2) + 1)); let d = 0; for (let h = 0; h < n; h++) d += calcDamage(Math.floor(atk * (pow.atkMult || 0.6)), mDef, { ignoreDef }); return d; }
  if (skillId === "ele_3") return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (pow.mult || 1.2));
  if (skillId === "ele_4") return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (pow.mult || 1.5));
  if (skillId === "ele_5") return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (pow.mult || 3));
  if (skillId === "ele_6") return Math.floor(calcDamage(atk, mDef, { ignoreDef: 100 }) * (pow.mult || 4));
  if (skillId === "ele_7") { let d = 0; for (let h = 0; h < (pow.hits || 5); h++) d += calcDamage(Math.floor(atk * (pow.atkMult || 0.8)), mDef, { ignoreDef }); return d; }
  if (skillId === "ele_ult") return Math.floor(calcDamage(atk, mDef, { ignoreDef: 100 }) * (pow.baseMult || 10));
  // BARDE
  if (skillId === "brd_1") return 0;
  if (skillId === "brd_2") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "brd_3") return 0;
  if (skillId === "brd_4") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "brd_5") return 0;
  if (skillId === "brd_6") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "brd_7") { if (mHp / monsterMaxHp < (pow.threshold || 0.4) && Math.random() < (pow.instakillChance || 0.3)) return mHp; return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (pow.mult || 2)); }
  if (skillId === "brd_ult") return 0;
  // ASSASSIN
  if (skillId === "ass_1") return calcDamage(atk, mDef, { ignoreDef: ignoreDef + (pow.ignoreDef || 50), isCrit: true, critMult: pow.critMult || 2.5 });
  if (skillId === "ass_2") return 0;
  if (skillId === "ass_3") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "ass_4") { if (Math.random() < (pow.instakillChance || 0.3)) return mHp; return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (pow.mult || 3)); }
  if (skillId === "ass_5") { let d = 0; for (let h = 0; h < (pow.hits || 4); h++) d += calcDamage(Math.floor(atk * (pow.atkMult || 0.8)), mDef, { ignoreDef, isCrit: true, critMult: pow.critMult || 2.0 }); return d; }
  if (skillId === "ass_6") return mHp / monsterMaxHp > (pow.threshold || 0.7) ? Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (pow.mult || 4)) : calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "ass_7") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "ass_ult") return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (pow.mult || 6));
  // RODEUR
  if (skillId === "rng_1") return 0;
  if (skillId === "rng_2") return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (pow.dmgBonus || 1.3));
  if (skillId === "rng_3") return 0;
  if (skillId === "rng_4") return 0;
  if (skillId === "rng_5") return 0; // damage calculé dans loop (wolfActive requis)
  if (skillId === "rng_6") return 0; // damage calculé dans loop (wolfActive requis)
  if (skillId === "rng_7") return 0;
  if (skillId === "rng_ult") return 0;
  // CHASSEUR
  if (skillId === "bnt_1") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "bnt_2") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "bnt_3") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "bnt_4") return Math.floor(calcDamage(atk, mDef, { ignoreDef: 100 }) * (pow.mult || 2));
  if (skillId === "bnt_5") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "bnt_6") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "bnt_7") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "bnt_ult") { if (Math.random() < (pow.instakillChance || 0.25)) return mHp; return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * (pow.mult || 5)); }
  return calcDamage(atk, mDef, { ignoreDef });
}

// ── Copie exacte de applySkillSideEffects (commands/attack.js) ───────────────
function applySkillSideEffects(skillId, pow, state, pdmg, specs = {}) {
  let desc = "";
  if (skillId === "w2") { state.mAtk = Math.floor(state.mAtk * (1 - pow.atkReduce / 100)); desc += `ATK -${pow.atkReduce}% ! `; }
  if (skillId === "w3") { state.absorbUsed = true; desc += `Absorption ${pow.absorb}% ! `; }
  if (skillId === "w4") {
    if (specs.w4_var === "A" || specs.w4_var2 === "A") { state.burnTurns = specs.w4_var2 === "A" ? 5 : 3; state.burnDmg = specs.w4_var2 === "A" ? 25 : 15; desc += `🔥 Brûlure ! `; }
    if (specs.w4_var === "B" || specs.w4_var2 === "B") { const pct = specs.w4_var2 === "B" ? 0.7 : 0.4; state.pHp = Math.min(state.pHp + Math.floor(pdmg * pct), state.maxHp); desc += `🩸 Vol de vie ! `; }
  }
  if (skillId === "w5") desc += `💀 Exécution ! `;
  if (skillId === "w6") { state.immuneTurns = specs.w6_var2 === "A" ? 2 : 1; desc += `🔱 Immunité ${state.immuneTurns} tour(s) ! `; }
  if (skillId === "w_ult") { state.immuneTurns = 2; desc += "💫 JUGEMENT DIVIN ! "; }
  if (skillId === "m2") { const hm = specs.m2_var === "B" ? 2 : 1; state.pHp = Math.min(state.pHp + Math.floor(pdmg * hm), state.maxHp); desc += `💜 Drain +${Math.floor(pdmg * hm)} HP ! `; }
  if (skillId === "m3") { const sd = Math.floor((pdmg * pow.selfDmg) / 100); state.pHp -= sd; desc += `⚡ x${pow.mult} (-${sd} HP) ! `; }
  if (skillId === "m4") { state.monsterSkipTurns = specs.m4_var2 === "A" ? 2 : specs.m4_var === "A" ? 1 : 0; desc += specs.m4_var === "A" ? "⏳ Gel ! " : "🔄 Inversion ! "; }
  if (skillId === "m5") { const t = specs.m5_var2 === "A" ? 5 : specs.m5_var === "A" ? 5 : specs.m5_var2 === "B" ? 4 : 3; const fc = specs.m5_var2 === "B" ? 3 : specs.m5_var === "B" ? 2 : 1; const fa = specs.m5_var2 === "A" ? 1.2 : specs.m5_var === "A" ? 0.8 : 0.5; state.familiarTurns = t; state.familiarAtk = fa; state.familiarCount = fc; desc += `🔯 x${fc} familier(s) ${t} tours ! `; }
  if (skillId === "m6") desc += `🌌 Singularité ${pdmg} HP ! `;
  if (skillId === "m_ult") desc += "💫 APOCALYPSE ARCANIQUE ! ";
  if (skillId === "a1") desc += `🎯 Crit x${pow.critMult.toFixed(1)} ! `;
  if (skillId === "a2") { const t = specs.a2_var2 === "A" ? 8 : specs.a2_var === "A" ? 5 : 3; state.poisonTurns = t; state.poisonDmg = pow.poisonDmg; desc += `🕸️ Poison x${t} ! `; }
  if (skillId === "a4") { desc += `🦅 Crit x${pow.critMult} ! `; if (specs.a4_var === "B" || specs.a4_var2 === "B") { state.ignoreDefTurns = specs.a4_var2 === "B" ? 5 : 3; } }
  if (skillId === "a5") { state.monsterSkipTurns = specs.a5_var2 === "A" ? 3 : specs.a5_var === "A" ? 2 : 1; if (specs.a5_var === "B" || specs.a5_var2 === "B") { state.poisonTurns = 3; state.poisonDmg = 15; } desc += `🌑 Pas de riposte ! `; }
  if (skillId === "a6") desc += `💥 Barrage ${pow.hits} flèches ! `;
  if (skillId === "a_ult") desc += `💫 TEMPÊTE MORTELLE ! `;
  // PALADIN
  if (skillId === "pal_1") { state.pHp = Math.min(state.pHp + Math.floor(pdmg * (pow.healPct || 15) / 100), state.maxHp); desc += `✨ +${Math.floor(pdmg * (pow.healPct || 15) / 100)} HP ! `; }
  if (skillId === "pal_2") { state.absorbTurns = pow.turns || 2; desc += `🛡️ Bouclier ${pow.absorbPct || 60}% (${pow.turns || 2} tours) ! `; }
  if (skillId === "pal_3") { const h = Math.floor(state.maxHp * (pow.healPct || 30) / 100); state.pHp = Math.min(state.pHp + h, state.maxHp); state.immuneTurns = 1; desc += `💫 +${h} HP + Immunité ! `; }
  if (skillId === "pal_4" && pdmg > 0) desc += `⚡ x2 dégâts ! `;
  if (skillId === "pal_5") { state.dmgReducePct = pow.reducePct || 40; state.dmgReduceTurns = pow.turns || 3; desc += `🌟 -${pow.reducePct || 40}% dégâts (${pow.turns || 3} tours) ! `; }
  if (skillId === "pal_6") desc += `🕊️ Résurrection passive activée ! `;
  if (skillId === "pal_7") desc += `⚖️ Jugement ${pdmg} ! `;
  if (skillId === "pal_ult") { const h = Math.floor(state.maxHp * 0.5); state.pHp = Math.min(state.pHp + h, state.maxHp); state.immuneTurns = 2; desc += `👼 WRATH DIVINE ! +${h} HP + Immunité 2 ! `; }
  // BERSERKER
  if (skillId === "brs_1") { state.brsRageAtkBonus = pow.atkBonus || 50; state.brsRageTurns = pow.turns || 3; desc += `😤 ATK +${pow.atkBonus || 50}% (${pow.turns || 3} tours) ! `; }
  if (skillId === "brs_2") { const sd = Math.floor(state.maxHp * (pow.selfDmgPct || 10) / 100); state.pHp -= sd; desc += `💢 x2 (-${sd} HP) ! `; }
  if (skillId === "brs_3") desc += `🔥 Frénésie x3 ! `;
  if (skillId === "brs_4") { state.brsLifestealPct = pow.lifestealPct || 40; state.brsLifestealTurns = pow.turns || 3; desc += `🩸 Lifesteal ${pow.lifestealPct || 40}% ! `; }
  if (skillId === "brs_5") desc += `🐗 Instinct Bestial ! `;
  if (skillId === "brs_6") desc += `🗡️ Carnage x5 ! `;
  if (skillId === "brs_7") { state.brsIgnoreDefTurns = pow.turns || 2; desc += `⚔️ Ignore DEF + x2 ATK ! `; }
  if (skillId === "brs_ult") desc += `🌋 RAGNAROK ! `;
  // DK
  if (skillId === "dk_1") { state.pHp = Math.min(state.pHp + pdmg, state.maxHp); desc += `💜 Drain +${pdmg} HP ! `; }
  if (skillId === "dk_2") { state.poisonTurns = pow.turns || 3; state.poisonDmg = pow.poisonDmg || 15; desc += `🌑 Poison ${pow.poisonDmg || 15}/tour ! `; }
  if (skillId === "dk_3") { state.mDef = Math.floor(state.mDef * (1 - (pow.defReducePct || 30) / 100)); desc += `⚫ DEF -${pow.defReducePct || 30}% ! `; }
  if (skillId === "dk_4") { const sd = Math.floor(state.maxHp * (pow.selfDmgPct || 15) / 100); state.pHp -= sd; state.dkAtkMult = pow.atkMult || 2; state.dkAtkTurns = pow.turns || 2; desc += `🖤 Pacte ! ATK x${pow.atkMult || 2} (-${sd} HP) ! `; }
  if (skillId === "dk_5") { state.dkConvertPct = pow.convertPct || 50; state.dkConvertTurns = pow.turns || 3; desc += `🛡️ Armure Ténèbres ${pow.convertPct || 50}% ! `; }
  if (skillId === "dk_6") { state.pHp = Math.min(state.pHp + pdmg, state.maxHp); state.immuneTurns = 1; desc += `🌀 Vortex +${pdmg} HP ! `; }
  if (skillId === "dk_7") { const heal = Math.floor(pdmg * (pow.lifestealPct || 25) / 100); state.pHp = Math.min(state.pHp + heal, state.maxHp); desc += `🏇 Drain +${heal} HP ! `; }
  if (skillId === "dk_ult") desc += `☠️ LA FAUCHEUSE ! `;
  // NECRO
  if (skillId === "nec_1") { const max = 3; if (state.necSkeletons < max) { state.necSkeletons++; desc += `💀 Squelette invoqué (${state.necSkeletons}/${max}) ! `; } else desc += `💀 Max squelettes atteint ! `; }
  if (skillId === "nec_2") { const sd = Math.floor(state.maxHp * (pow.selfDmgPct || 10) / 100); state.pHp -= sd; state.necSkeletons = Math.min(state.necSkeletons + (pow.count || 2), 3); desc += `🩸 +${pow.count || 2} squelettes (-${sd} HP) ! `; }
  if (skillId === "nec_3") { state.necSkelAbsorb = true; desc += `🦴 Armure d'os activée ! `; }
  if (skillId === "nec_4") desc += `👥 Légion attaque ! `;
  if (skillId === "nec_5") desc += `☀️ Résurrection squelette ! `;
  if (skillId === "nec_6") { state.necSkelAtk = (state.necSkelAtk || 0.2) * 1.3; desc += `👑 Armée renforcée ! `; }
  if (skillId === "nec_7") { desc += `💣 Apocalypse (${state.necSkeletons} squelettes) ! `; state.necSkeletons = 0; }
  if (skillId === "nec_ult") { state.immuneTurns = 1; desc += `☠️ LICHE ! Immunité + regen ! `; }
  // ELEMENTALISTE
  if (skillId === "ele_1") { state.monsterSkipTurns = 1; desc += `❄️ Gel 1 tour ! `; }
  if (skillId === "ele_2") desc += `⚡ Foudre en chaîne ! `;
  if (skillId === "ele_3") { state.eleBurnTurns = pow.burnTurns || 4; state.eleBurnDmg = pow.burnDmg || 20; desc += `🔥 Brûlure ${pow.burnDmg || 20}/tour ! `; }
  if (skillId === "ele_4") { state.eleFreeze = pow.stunTurns || 2; state.monsterSkipTurns = pow.stunTurns || 2; desc += `🌨️ Gelé ${pow.stunTurns || 2} tours ! `; }
  if (skillId === "ele_5") desc += `⚡ Surcharge x3 ! `;
  if (skillId === "ele_6") { desc += `🌪️ Fusion Élémentaire ! `; state.eleBurnTurns = 0; state.eleFreeze = 0; }
  if (skillId === "ele_7") desc += `🌌 Rift x5 éléments ! `;
  if (skillId === "ele_ult") desc += `💥 SINGULARITÉ TOTALE ! `;
  // BARDE
  if (skillId === "brd_1") { state.brdAtkBuff = pow.atkBuff || 30; state.brdAtkBuffTurns = pow.turns || 3; desc += `🎵 ATK +${pow.atkBuff || 30}% ! `; }
  if (skillId === "brd_2") { state.brdMissTurns = pow.turns || 2; desc += `🎶 Monstre rate 50% ! `; }
  if (skillId === "brd_3") { const h = Math.floor(state.maxHp * (pow.healPct || 25) / 100); state.pHp = Math.min(state.pHp + h, state.maxHp); desc += `💚 +${h} HP ! `; }
  if (skillId === "brd_4") { state.brdAtkBuff = (state.brdAtkBuff || 0) + (pow.atkBuff || 50); state.brdAtkBuffTurns = pow.turns || 2; desc += `🎺 ATK +${pow.atkBuff || 50}% ! `; }
  if (skillId === "brd_5") { state.brdSelfDmgTurns = 2; desc += `😵 Discorde — monstre se blesse ! `; }
  if (skillId === "brd_6") { state.monsterSkipTurns = pow.stunTurns || 2; state.mAtk = Math.floor(state.mAtk * (1 - (pow.atkReduce || 40) / 100)); desc += `🧜 Chant des Sirènes ! `; }
  if (skillId === "brd_7") desc += `🎻 Requiem ! `;
  if (skillId === "brd_ult") { const h = Math.floor(state.maxHp * 0.4); state.pHp = Math.min(state.pHp + h, state.maxHp); state.immuneTurns = 2; state.brdAtkBuff = (state.brdAtkBuff || 0) * 3; desc += `🎼 SYMPHONIE FINALE ! +${h} HP ! `; }
  // ASSASSIN
  if (skillId === "ass_1") desc += `🗡️ Lame de l'Ombre ! `;
  if (skillId === "ass_2") { state.assEvadePending = true; desc += `👤 Disparition — prochaine esquive ! `; }
  if (skillId === "ass_3") { state.poisonTurns = pow.turns || 4; state.poisonDmg = pow.poisonDmg || 30; desc += `☠️ Poison mortel ! `; }
  if (skillId === "ass_4") { if (pdmg >= state.mHp) desc += `💀 INSTAKILL ! `; else desc += `💀 Frappe Fatale x3 ! `; }
  if (skillId === "ass_5") desc += `⚔️ Danse x4 crits ! `;
  if (skillId === "ass_6") desc += `🌑 Exécution Silencieuse ! `;
  if (skillId === "ass_7") { state.assDoubleTurns = pow.turns || 3; desc += `👥 Ombre Jumelle x2 dégâts ! `; }
  if (skillId === "ass_ult") { if (state.assEvadePending) { desc += `💥 MORT SUBITE INSTAKILL ! `; } else desc += `💥 MORT SUBITE x6 ! `; state.assEvadePending = false; }
  // RODEUR
  if (skillId === "rng_1") { state.wolfActive = true; state.wolfAtk = pow.wolfAtk || 0.25; desc += `🐺 Loup invoqué ! `; }
  if (skillId === "rng_2") { state.monsterSkipTurns = 1; desc += `🪤 Piège ! Monstre skip + ATK +30% ! `; }
  if (skillId === "rng_3") { const h = Math.floor(state.maxHp * 0.1); state.pHp = Math.min(state.pHp + h, state.maxHp); desc += `🤝 Lien Sauvage ! +${h} HP ! `; }
  if (skillId === "rng_4") { state.wolfExtraTurns = pow.turns || 3; state.wolfExtraCount = pow.extraWolves || 2; desc += `🐾 Meute ! +${pow.extraWolves || 2} loups ! `; }
  if (skillId === "rng_5") { state.wolfCritThisTurn = true; desc += `🎯 Instinct — loup x2 dégâts ce tour ! `; }
  if (skillId === "rng_6") { state.mDef = Math.floor(state.mDef * 0.5); state.wolfTripleThisTurn = true; desc += `🔍 Traque ! DEF -50% + Loup x3 ! `; }
  if (skillId === "rng_7") { state.wolfFuryTurns = pow.turns || 2; state.wolfFuryMult = 3; desc += `🦁 Fureur Animale x3 (${pow.turns || 2} tours) ! `; }
  if (skillId === "rng_ult") { state.wolfAtk = (pow.wolfAtk || 0.25) * 5; desc += `👑 ALPHA ! Loup x5 ! `; }
  // CHASSEUR
  if (skillId === "bnt_1") { state.bntGoldBonus = pow.goldBonus || 1.5; state.bntXpBonus = pow.xpBonus || 1.5; desc += `🎯 Cible marquée ! Gold/XP x${pow.goldBonus || 1.5} ! `; }
  if (skillId === "bnt_2") { state.mDef = Math.floor(state.mDef * (1 - (pow.defReduce || 25) / 100)); desc += `🕸️ Filet ! DEF -${pow.defReduce || 25}% ! `; }
  if (skillId === "bnt_3") { state.bntExtraLoot = (state.bntExtraLoot || 0) + 1; desc += `📜 Contrat Élite ! `; }
  if (skillId === "bnt_4") desc += `🏹 Tir de Précision ! `;
  if (skillId === "bnt_5") { state.bntExtraLoot = (state.bntExtraLoot || 0) + 1; desc += `🎖️ +1 loot ! `; }
  if (skillId === "bnt_6") desc += `💎 Traque de Prime ! x3 gold si < 5 tours ! `;
  if (skillId === "bnt_7") desc += `📈 Expertise ! `;
  if (skillId === "bnt_ult") { if (pdmg >= state.mHp) desc += `🌟 LÉGENDE VIVANTE INSTAKILL ! `; else desc += `🌟 LÉGENDE VIVANTE x5 ! `; }
  return desc;
}

// ── État de combat simulé ─────────────────────────────────────────────────────
function makeState(o = {}) {
  return {
    pHp: 400, maxHp: 500,
    mHp: 600, mAtk: 30, mDef: 10,
    poisonTurns: 0, poisonDmg: 0,
    burnTurns: 0, burnDmg: 0,
    absorbTurns: 0, absorbUsed: false,
    immuneTurns: 0, monsterSkipTurns: 0,
    ignoreDefTurns: 0,
    necSkeletons: 2, necSkelAtk: 0.20, necSkelAbsorb: false,
    dkConvertPct: 0, dkConvertTurns: 0,
    dkAtkMult: 1, dkAtkTurns: 0,
    brsRageTurns: 0, brsRageAtkBonus: 0,
    brsLifestealPct: 0, brsLifestealTurns: 0,
    brsIgnoreDefTurns: 0,
    eleFreeze: 0, eleBurnTurns: 0, eleBurnDmg: 0, eleFuseReady: false,
    familiarTurns: 0, familiarAtk: 0, familiarCount: 1,
    wolfActive: false, wolfAtk: 0.25, wolfExtraTurns: 0, wolfExtraCount: 0,
    wolfFuryTurns: 0, wolfFuryMult: 1,
    bntGoldBonus: 1, bntXpBonus: 1, bntExtraLoot: 0,
    assEvadePending: false, assDoubleTurns: 0,
    brdAtkBuff: 0, brdAtkBuffTurns: 0, brdMissTurns: 0, brdSelfDmgTurns: 0,
    dmgReducePct: 0, dmgReduceTurns: 0,
    ...o,
  };
}

// ── Catalogue de tous les sorts ───────────────────────────────────────────────
// dmgExpected: true = doit retourner > 0 | false = 0 autorisé (buff pur)
// stateOk: fn(state, prevState) => null si OK, sinon message d'erreur
const SKILL_META = {
  // Guerrier base
  w1:      { dmgExpected: true },
  w2:      { dmgExpected: true },
  w3:      { dmgExpected: true },
  w4:      { dmgExpected: true },
  w5:      { dmgExpected: true, mHpRatio: 0.2 }, // monstre < 30% HP
  w6:      { dmgExpected: true },
  w_ult:   { dmgExpected: true },
  // Paladin
  pal_1:   { dmgExpected: true },
  pal_2:   { dmgExpected: false, stateOk: (s) => s.absorbTurns > 0 ? null : 'absorbTurns non défini' },
  pal_3:   { dmgExpected: false, stateOk: (s) => s.immuneTurns > 0 ? null : 'immuneTurns non défini' },
  pal_4:   { dmgExpected: true, mHpRatio: 0.4 }, // monstre < 50%
  pal_5:   { dmgExpected: false, stateOk: (s) => s.dmgReduceTurns > 0 ? null : 'dmgReduceTurns non défini' },
  pal_6:   { dmgExpected: false },
  pal_7:   { dmgExpected: true, mHpRatio: 0.5 },
  pal_ult: { dmgExpected: true },
  // Berserker
  brs_1:   { dmgExpected: false, stateOk: (s) => s.brsRageTurns > 0 ? null : 'brsRageTurns non défini' },
  brs_2:   { dmgExpected: true, selfDmg: true },
  brs_3:   { dmgExpected: true },
  brs_4:   { dmgExpected: false, stateOk: (s) => s.brsLifestealTurns > 0 ? null : 'brsLifestealTurns non défini' },
  brs_5:   { dmgExpected: true },
  brs_6:   { dmgExpected: true },
  brs_7:   { dmgExpected: true },
  brs_ult: { dmgExpected: true },
  // Chevalier de la Mort
  dk_1:    { dmgExpected: true },
  dk_2:    { dmgExpected: true, stateOk: (s) => s.poisonTurns > 0 ? null : 'poisonTurns non défini après dk_2' },
  dk_3:    {
    dmgExpected: true,
    stateOk: (s, prev) => {
      if (s.mAtk !== prev.mAtk) return `dk_3: réduit mAtk (${prev.mAtk}→${s.mAtk}) au lieu de mDef — BUG non corrigé`;
      if (s.mDef === prev.mDef) return `dk_3: mDef inchangé (devrait être réduit de 30%)`;
      return null;
    },
  },
  dk_4:    { dmgExpected: false, selfDmg: true, stateOk: (s) => s.dkAtkTurns > 0 ? null : 'dkAtkTurns non défini' },
  dk_5:    { dmgExpected: false, stateOk: (s) => s.dkConvertTurns > 0 ? null : 'dkConvertTurns non défini' },
  dk_6:    { dmgExpected: true },
  dk_7:    { dmgExpected: true },
  dk_ult:  { dmgExpected: true },
  // Mage base
  m1:      { dmgExpected: true },
  m2:      { dmgExpected: true },
  m3:      { dmgExpected: true, selfDmg: true },
  m4:      { dmgExpected: true },
  m5:      { dmgExpected: true, stateOk: (s) => s.familiarTurns > 0 ? null : 'familiarTurns non défini' },
  m6:      { dmgExpected: true },
  m_ult:   { dmgExpected: true },
  // Nécromancien
  nec_1:   { dmgExpected: false, stateOk: (s, prev) => s.necSkeletons > prev.necSkeletons ? null : 'necSkeletons non incrémenté' },
  nec_2:   { dmgExpected: false, selfDmg: true, stateOk: (s, prev) => s.necSkeletons > prev.necSkeletons ? null : 'necSkeletons non incrémenté' },
  nec_3:   { dmgExpected: false, stateOk: (s) => s.necSkelAbsorb ? null : 'necSkelAbsorb non activé' },
  nec_4:   { dmgExpected: false }, // dégâts gérés dans loop (pas dans computeSkillDamage)
  nec_5:   { dmgExpected: false },
  nec_6:   { dmgExpected: false, stateOk: (s, prev) => s.necSkelAtk > prev.necSkelAtk ? null : 'necSkelAtk non augmenté' },
  nec_7:   { dmgExpected: false, stateOk: (s) => s.necSkeletons === 0 ? null : 'necSkeletons non remis à 0' }, // dégâts gérés dans loop
  nec_ult: { dmgExpected: false, stateOk: (s) => s.immuneTurns > 0 ? null : 'immuneTurns non défini' },
  // Élémentaliste
  ele_1:   { dmgExpected: true, stateOk: (s) => s.monsterSkipTurns > 0 ? null : 'monsterSkipTurns non défini' },
  ele_2:   { dmgExpected: true },
  ele_3:   { dmgExpected: true, stateOk: (s) => s.eleBurnTurns > 0 ? null : 'eleBurnTurns non défini' },
  ele_4:   { dmgExpected: true, stateOk: (s) => s.monsterSkipTurns > 0 ? null : 'monsterSkipTurns non défini' },
  ele_5:   { dmgExpected: true },
  ele_6:   { dmgExpected: true },
  ele_7:   { dmgExpected: true },
  ele_ult: { dmgExpected: true },
  // Barde
  brd_1:   { dmgExpected: false, stateOk: (s) => s.brdAtkBuffTurns > 0 ? null : 'brdAtkBuffTurns non défini' },
  brd_2:   { dmgExpected: true, stateOk: (s) => s.brdMissTurns > 0 ? null : 'brdMissTurns non défini' },
  brd_3:   { dmgExpected: false },
  brd_4:   { dmgExpected: true, stateOk: (s) => s.brdAtkBuffTurns > 0 ? null : 'brdAtkBuffTurns non défini' },
  brd_5:   { dmgExpected: false, stateOk: (s) => s.brdSelfDmgTurns > 0 ? null : 'brdSelfDmgTurns non défini' },
  brd_6:   { dmgExpected: true, stateOk: (s, prev) => s.monsterSkipTurns > 0 && s.mAtk < prev.mAtk ? null : 'brd_6: stun ou mAtk non appliqué' },
  brd_7:   { dmgExpected: true },
  brd_ult: { dmgExpected: false },
  // Archer base
  a1:      { dmgExpected: true },
  a2:      { dmgExpected: true, stateOk: (s) => s.poisonTurns > 0 ? null : 'poisonTurns non défini' },
  a3:      { dmgExpected: true },
  a4:      { dmgExpected: true },
  a5:      { dmgExpected: true, stateOk: (s) => s.monsterSkipTurns > 0 ? null : 'monsterSkipTurns non défini' },
  a6:      { dmgExpected: true },
  a_ult:   { dmgExpected: true },
  // Assassin
  ass_1:   { dmgExpected: true },
  ass_2:   { dmgExpected: false, stateOk: (s) => s.assEvadePending ? null : 'assEvadePending non activé' },
  ass_3:   { dmgExpected: true, stateOk: (s) => s.poisonTurns > 0 ? null : 'poisonTurns non défini' },
  ass_4:   { dmgExpected: true },
  ass_5:   { dmgExpected: true },
  ass_6:   { dmgExpected: true, mHpRatio: 0.9 }, // monstre > 70%
  ass_7:   { dmgExpected: true, stateOk: (s) => s.assDoubleTurns > 0 ? null : 'assDoubleTurns non défini' },
  ass_ult: { dmgExpected: true },
  // Rôdeur
  rng_1:   { dmgExpected: false, stateOk: (s) => s.wolfActive ? null : 'wolfActive non activé' },
  rng_2:   { dmgExpected: true, stateOk: (s) => s.monsterSkipTurns > 0 ? null : 'monsterSkipTurns non défini' },
  rng_3:   { dmgExpected: false },
  rng_4:   { dmgExpected: false, stateOk: (s) => s.wolfExtraTurns > 0 ? null : 'wolfExtraTurns non défini' },
  rng_5:   { dmgExpected: false, stateOk: (s) => s.wolfCritThisTurn ? null : 'wolfCritThisTurn non activé' },
  rng_6:   { dmgExpected: false, stateOk: (s, prev) => (s.mDef < prev.mDef && s.wolfTripleThisTurn) ? null : 'mDef non réduit ou wolfTripleThisTurn absent' },
  rng_7:   { dmgExpected: false, stateOk: (s) => s.wolfFuryTurns > 0 ? null : 'wolfFuryTurns non défini' },
  rng_ult: { dmgExpected: false, stateOk: (s, prev) => s.wolfAtk > prev.wolfAtk ? null : 'wolfAtk non augmenté' },
  // Chasseur de primes
  bnt_1:   { dmgExpected: true, stateOk: (s) => s.bntGoldBonus > 1 ? null : 'bntGoldBonus non défini' },
  bnt_2:   { dmgExpected: true, stateOk: (s, prev) => s.mDef < prev.mDef ? null : 'mDef non réduit' },
  bnt_3:   { dmgExpected: true, stateOk: (s, prev) => s.bntExtraLoot > prev.bntExtraLoot ? null : 'bntExtraLoot non incrémenté' },
  bnt_4:   { dmgExpected: true },
  bnt_5:   { dmgExpected: true, stateOk: (s, prev) => s.bntExtraLoot > prev.bntExtraLoot ? null : 'bntExtraLoot non incrémenté' },
  bnt_6:   { dmgExpected: true },
  bnt_7:   { dmgExpected: true },
  bnt_ult: { dmgExpected: true },
};

// ── Runner ────────────────────────────────────────────────────────────────────
const ATK = 60, M_DEF = 12, IGNORE_DEF = 0, LEVEL = 50;

let passed = 0, failed = 0, bugs = 0;

function run(skillId, meta) {
  try {
    const pow = skillPower(skillId, LEVEL);
    const monsterMaxHp = 600;
    const mHpRaw = meta.mHpRatio != null ? Math.floor(monsterMaxHp * meta.mHpRatio) : 600;
    const mHp = Math.max(1, mHpRaw);

    // État initial (avec 2 squelettes actifs pour tester nec_4/nec_7)
    const prev = makeState({ mHp, necSkeletons: 2 });
    const state = makeState({ mHp, necSkeletons: 2 });

    // Calcul des dégâts
    const dmg = computeSkillDamage(skillId, pow, ATK, M_DEF, IGNORE_DEF, mHp, monsterMaxHp);

    // Vérification type
    if (typeof dmg !== 'number' || isNaN(dmg) || !isFinite(dmg)) {
      throw new Error(`computeSkillDamage retourne ${dmg} (invalide)`);
    }
    if (dmg < 0) {
      throw new Error(`Dégâts négatifs: ${dmg}`);
    }

    // Appliquer effets secondaires
    const desc = applySkillSideEffects(skillId, pow, state, dmg, {});
    if (typeof desc !== 'string') {
      throw new Error(`applySkillSideEffects retourne ${typeof desc} au lieu de string`);
    }

    // Vérification dégâts attendus
    if (meta.dmgExpected && dmg === 0 && !meta.note) {
      throw new Error(`Dégâts = 0 alors qu'un dommage est attendu`);
    }

    // Vérification HP joueur (ne doit pas devenir négatif sauf skills selfDmg avec buffer suffisant)
    if (state.pHp < 0 && !meta.selfDmg) {
      throw new Error(`pHp devenu négatif (${state.pHp}) sans self-damage attendu`);
    }

    // Vérification état custom
    if (meta.stateOk) {
      const err = meta.stateOk(state, prev);
      if (err) throw new Error(err);
    }

    // Skill est un bug connu?
    if (meta.note) {
      console.log(`⚠️  ${skillId.padEnd(10)} ${meta.note}`);
      bugs++;
    } else {
      console.log(`✅ ${skillId.padEnd(10)} dmg=${dmg} | ${desc.slice(0, 50) || '(buff pur)'}`);
      passed++;
    }
  } catch (e) {
    console.log(`❌ ${skillId.padEnd(10)} ${e.message}`);
    failed++;
  }
}

// ── Exécution ─────────────────────────────────────────────────────────────────
console.log('\n══════════════════════════════════════════════════════');
console.log('  TEST SORTS — Love of War (niveau 50, ATK=60, DEF=12)');
console.log('══════════════════════════════════════════════════════\n');

for (const [id, meta] of Object.entries(SKILL_META)) {
  run(id, meta);
}

console.log('\n══════════════════════════════════════════════════════');
console.log(`  ✅ ${passed} OK  |  ⚠️  ${bugs} BUGS CONNUS  |  ❌ ${failed} ERREURS`);
console.log('══════════════════════════════════════════════════════\n');
if (failed > 0) process.exit(1);
