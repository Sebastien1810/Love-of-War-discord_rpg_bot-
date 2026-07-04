import fs from 'node:fs';
import path from 'node:path';
import { AttachmentBuilder } from 'discord.js';
import { pool, rollItemStats } from './database.js';

// ─── CLASSES ─────────────────────────────────────────────────────────────────
export const CLASSES = {
  warrior: {
    name: "Guerrier",
    emoji: "⚔️",
    description: "Robuste et puissant. Excelle au corps à corps.",
    base: { hp: 160, atk: 22, def: 10 },
    color: 0xe74c3c,
  },
  mage: {
    name: "Mage",
    emoji: "🔮",
    description: "Attaque explosive mais fragile. Puissance magique pure.",
    base: { hp: 90, atk: 25, def: 4 },
    color: 0x9b59b6,
  },
  archer: {
    name: "Archer",
    emoji: "🏹",
    description: "Équilibré et précis. Bonus de coup critique.",
    base: { hp: 110, atk: 18, def: 6 },
    color: 0x2ecc71,
  },
};

export const SPEC_TIERS = [
  20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100,
];

// ─── BRANCHES DE SPÉCIALISATION (niveau 10) ──────────────────────────────────
export const SPEC_BRANCHES = {
  warrior: {
    paladin: {
      name: "Paladin",
      emoji: "✨",
      color: 0xf1c40f,
      desc: "Guerrier sacré alliant force divine et soins. Survie exceptionnelle.",
    },
    berserker: {
      name: "Berserker",
      emoji: "🩸",
      color: 0xe74c3c,
      desc: "Fureur incontrôlable. Plus vos HP baissent, plus vous êtes dangereux.",
    },
    dk: {
      name: "Chevalier de la Mort",
      emoji: "💀",
      color: 0x8e44ad,
      desc: "Magie noire et drains vitaux. Vous affaiblit le monstre tout en vous soignant.",
    },
  },
  mage: {
    necro: {
      name: "Nécromancien",
      emoji: "☠️",
      color: 0x2c3e50,
      desc: "Seigneur des morts. Invoquez une armée de squelettes pour vous battre.",
    },
    elementalist: {
      name: "Élémentaliste",
      emoji: "🌪️",
      color: 0x3498db,
      desc: "Maîtrise des éléments. Combinez feu, glace et foudre pour des combos dévastateurs.",
    },
    bard: {
      name: "Barde",
      emoji: "🎵",
      color: 0xe67e22,
      desc: "Musicien de guerre. Buffs puissants et contrôle du champ de bataille.",
    },
  },
  archer: {
    assassin: {
      name: "Assassin",
      emoji: "🗡️",
      color: 0x2c3e50,
      desc: "Frappe dans l'ombre. Crits garantis, esquive et instakills.",
    },
    ranger: {
      name: "Rôdeur",
      emoji: "🌿",
      color: 0x27ae60,
      desc: "Lien avec la nature. Votre loup permanent vous accompagne au combat.",
    },
    bounty: {
      name: "Chasseur de Primes",
      emoji: "💰",
      color: 0xf39c12,
      desc: "Le combat est un business. Maximise gold, XP et loot sur chaque cible.",
    },
    forgeur: {
      name: "Forgeur de Combat",
      emoji: "🔧",
      color: 0xe67e22,
      desc: "Ingénieur de guerre. Déploie des tourelles, pose des bombes, collecte les débris.",
    },
  },
};
// Forgeur accessible depuis toutes les classes (branche secrète via /specialize → /forge)
for (const cls of ['warrior', 'mage']) {
  SPEC_BRANCHES[cls].forgeur = {
    name: "Forgeur de Combat",
    emoji: "🔧",
    color: 0xe67e22,
    desc: "Ingénieur de guerre. Déploie des tourelles, pose des bombes, collecte les débris.",
  };
}

// Invocateur accessible depuis toutes les classes (branche secrète via Kael l'Étranger)
SPEC_BRANCHES.archer.invocateur = {
  name: "Un étranger m'a parlé...",
  emoji: "🌟",
  color: 0x9b59b6,
  desc: "Une voie mystérieuse...",
};
for (const cls of ['warrior', 'mage']) {
  SPEC_BRANCHES[cls].invocateur = { ...SPEC_BRANCHES.archer.invocateur };
}

// ─── COMPÉTENCES DE SPÉCIALISATION ────────────────────────────────────────────
export const SPEC_SKILLS = {
  // ── GUERRIER : PALADIN ────────────────────────────────────────────────────
  paladin: [
    { id: "pal_1", name: "Frappe Sacrée",    emoji: "✨", unlockLevel: 10, cooldownTurns: 3,  desc: "Dégâts + soin 25% des dégâts infligés." },
    { id: "pal_2", name: "Bouclier de Foi",  emoji: "🛡️", unlockLevel: 15, cooldownTurns: 4,  desc: "Absorbe 75% des dégâts pendant 2 tours." },
    { id: "pal_3", name: "Lumière Aveuglante", emoji: "💫", unlockLevel: 20, cooldownTurns: 5,  desc: "Soin 25% HP max + aveugle le monstre (50% chance de rater ses attaques pendant 2 tours)." },
    { id: "pal_4", name: "Châtiment",        emoji: "⚡", unlockLevel: 25, cooldownTurns: 4,  desc: "2× dégâts si vos HP < 50%." },
    { id: "pal_5", name: "Aura Protectrice", emoji: "🌟", unlockLevel: 35, cooldownTurns: 5,  desc: "Réduit dégâts reçus de 40% pendant 3 tours." },
    { id: "pal_6", name: "Résurrection",     emoji: "🕊️", unlockLevel: 50, cooldownTurns: 99, desc: "Si HP = 0 → revit à 40% HP. 1×/combat. Passif." },
    { id: "pal_7", name: "Jugement",         emoji: "⚖️", unlockLevel: 80, cooldownTurns: 5,  desc: "Dégâts proportionnels aux HP perdus." },
    { id: "pal_ult", name: "Wrath Divine",   emoji: "👼", unlockLevel: 100, cooldownTurns: 99, desc: "7× dégâts + soin total + immunité 3 tours. 1×/combat." },
  ],
  // ── GUERRIER : BERSERKER ─────────────────────────────────────────────────
  berserker: [
    { id: "brs_1", name: "Rage",            emoji: "😤", unlockLevel: 10, cooldownTurns: 3,  desc: "ATK +80% pendant 3 tours. DEF -10%." },
    { id: "brs_2", name: "Coup Sauvage",    emoji: "💢", unlockLevel: 15, cooldownTurns: 3,  desc: "2.5× dégâts. Vous vous blessez de 10% HP max." },
    { id: "brs_3", name: "Frénésie",        emoji: "🔥", unlockLevel: 20, cooldownTurns: 4,  desc: "4 attaques rapides à 90% ATK chacune." },
    { id: "brs_4", name: "Soif de Sang",    emoji: "🩸", unlockLevel: 25, cooldownTurns: 5,  desc: "Lifesteal 40% pendant 3 tours." },
    { id: "brs_5", name: "Instinct Bestial",emoji: "🐗", unlockLevel: 35, cooldownTurns: 4,  desc: "Dégâts × (1 + HP perdus / HP max) × 1.5. Plus efficace à bas HP." },
    { id: "brs_6", name: "Carnage",         emoji: "🗡️", unlockLevel: 50, cooldownTurns: 5,  desc: "5 frappes aléatoires entre 60% et 150% ATK." },
    { id: "brs_7", name: "Berserk Total",   emoji: "⚔️", unlockLevel: 80, cooldownTurns: 6,  desc: "Ignore DEF + ATK × 3 pendant 2 tours." },
    { id: "brs_ult", name: "Ragnarok",      emoji: "🌋", unlockLevel: 100, cooldownTurns: 99, desc: "Dégâts = 90% HP actuels du monstre. Ignore DEF. 1×/combat." },
  ],
  // ── GUERRIER : CHEVALIER DE LA MORT ─────────────────────────────────────
  dk: [
    { id: "dk_1", name: "Drain d'Âme",         emoji: "💜", unlockLevel: 10, cooldownTurns: 3,  desc: "Vole 30% des HP actuels du monstre." },
    { id: "dk_2", name: "Aura de Mort",         emoji: "🌑", unlockLevel: 15, cooldownTurns: 4,  desc: "Empoisonne automatiquement le monstre (15 dmg/tour) pendant 3 tours." },
    { id: "dk_3", name: "Lame Maudite",         emoji: "⚫", unlockLevel: 20, cooldownTurns: 4,  desc: "Dégâts + réduit DEF monstre 45% pendant 4 tours." },
    { id: "dk_4", name: "Pacte Obscur",         emoji: "🖤", unlockLevel: 25, cooldownTurns: 4,  desc: "Sacrifie 15% HP max → ATK × 3 pendant 2 tours." },
    { id: "dk_5", name: "Armure de Ténèbres",   emoji: "🛡️", unlockLevel: 35, cooldownTurns: 5,  desc: "65% des dégâts reçus sont convertis en soin pendant 3 tours." },
    { id: "dk_6", name: "Vortex d'Âmes",        emoji: "🌀", unlockLevel: 50, cooldownTurns: 5,  desc: "Drain 35% HP monstre + immunité 1 tour." },
    { id: "dk_7", name: "Cavalcade Infernale",  emoji: "🏇", unlockLevel: 80, cooldownTurns: 6,  desc: "5 frappes drainantes — chaque frappe soigne 25% des dégâts." },
    { id: "dk_ult", name: "La Faucheuse",       emoji: "☠️", unlockLevel: 100, cooldownTurns: 99, desc: "Instakill si monstre < 45% HP, sinon drain 75% HP. 1×/combat." },
  ],
  // ── MAGE : NÉCROMANCIEN ───────────────────────────────────────────────────
  necro: [
    { id: "nec_1",      name: "Invoquer Squelette",          emoji: "🦴", unlockLevel: 10,  cooldownTurns: 3,  desc: "Invoque un Squelette Tank (20% ATK). Absorbe le prochain coup à ta place." },
    { id: "nec_dmg1",   name: "Toucher Nécrotique",          emoji: "🖤", unlockLevel: 12,  cooldownTurns: 3,  desc: "40% ATK × invocations actives. Dévastateur avec une grande armée." },
    { id: "nec_2",      name: "Invoquer Archer Mort",        emoji: "🏹", unlockLevel: 15,  cooldownTurns: 3,  desc: "Invoque un Archer Mort (25% ATK). Attaque chaque tour en ignorant 30% DEF ennemie." },
    { id: "nec_poison1",name: "Miasme des Morts",            emoji: "☣️", unlockLevel: 18,  cooldownTurns: 4,  desc: "Invocations empoisonnent le monstre à chaque attaque (2 dmg × invocs/tour)." },
    { id: "nec_3",      name: "Invoquer Chevalier Noir",     emoji: "⚫", unlockLevel: 20,  cooldownTurns: 4,  desc: "Invoque un Chevalier Noir (35% ATK). Attaque ET absorbe 20% des dégâts reçus." },
    { id: "nec_4",      name: "Pacte de Sang",               emoji: "💉", unlockLevel: 25,  cooldownTurns: 5,  desc: "Sacrifie toutes les invocations. Chaque invocation inflige 150% ATK AoE." },
    { id: "nec_poison2",name: "Corruption d'Âme",            emoji: "🌑", unlockLevel: 28,  cooldownTurns: 5,  desc: "Maudit — tous les dégâts reçus par le monstre +20% pendant 4 tours." },
    { id: "nec_dmg2",   name: "Nova Funèbre",                emoji: "💫", unlockLevel: 30,  cooldownTurns: 5,  desc: "AoE — Explose les âmes du passif (Lien des Morts) → dégâts massifs, reset compteur." },
    { id: "nec_5",      name: "Invoquer Liche Mineure",      emoji: "💀", unlockLevel: 35,  cooldownTurns: 4,  desc: "Invoque une Liche Mineure (30% ATK). Réduit ATK et DEF du mob de 15% par tour." },
    { id: "nec_6",      name: "Commandement des Morts",      emoji: "⚔️", unlockLevel: 50,  cooldownTurns: 4,  desc: "Toutes les invocations attaquent simultanément et gagnent +30% ATK permanent." },
    { id: "nec_7",      name: "Invoquer Seigneur des Morts", emoji: "👑", unlockLevel: 80,  cooldownTurns: 6,  desc: "Invoque le Seigneur des Morts (60% stats du mob actuel). L'invocation la plus puissante." },
    { id: "nec_ult",    name: "Roi des Morts",               emoji: "☠️", unlockLevel: 100, cooldownTurns: 99, desc: "ULTIME — Invoque 1 de chaque créature. Si déjà invoquées, remplace par versions +50%. 1×/combat." },
  ],
  // ── MAGE : ÉLÉMENTALISTE ──────────────────────────────────────────────────
  elementalist: [
    { id: "ele_1", name: "Nova de Givre",        emoji: "❄️", unlockLevel: 10, cooldownTurns: 3,  desc: "Dégâts + skip attaque monstre 1 tour." },
    { id: "ele_2", name: "Foudre en Chaîne",     emoji: "⚡", unlockLevel: 15, cooldownTurns: 3,  desc: "Frappe 2 à 4 fois à 60% ATK." },
    { id: "ele_3", name: "Mur de Feu",           emoji: "🔥", unlockLevel: 20, cooldownTurns: 4,  desc: "Brûlure 4 tours (20 dmg/tour) + dégâts continus." },
    { id: "ele_4", name: "Tempête de Grêle",     emoji: "🌨️", unlockLevel: 25, cooldownTurns: 5,  desc: "Dégâts Glace+Foudre combo → monstre gelé 2 tours." },
    { id: "ele_5", name: "Surcharge",            emoji: "⚡", unlockLevel: 35, cooldownTurns: 4,  desc: "Si feu ou glace actif → 3× dégâts." },
    { id: "ele_6", name: "Fusion Élémentaire",   emoji: "🌪️", unlockLevel: 50, cooldownTurns: 5,  desc: "Feu + Glace + Foudre fusionnés → dégâts massifs, ignore DEF." },
    { id: "ele_7", name: "Rift Élémentaire",     emoji: "🌌", unlockLevel: 80, cooldownTurns: 6,  desc: "5 attaques élémentaires aléatoires." },
    { id: "ele_ult", name: "Singularité Totale", emoji: "💥", unlockLevel: 100, cooldownTurns: 99, desc: "Tous les effets actifs × 10 dans une explosion. 1×/combat." },
  ],
  // ── MAGE : BARDE ─────────────────────────────────────────────────────────
  bard: [
    { id: "brd_1", name: "Chanson du Courage",    emoji: "🎵", unlockLevel: 10, cooldownTurns: 3,  desc: "ATK +30% pendant 3 tours." },
    { id: "brd_2", name: "Mélodie Ensorcelante",  emoji: "🎶", unlockLevel: 15, cooldownTurns: 4,  desc: "50% de chance que le monstre rate ses attaques pendant 2 tours." },
    { id: "brd_3", name: "Ballade de Guérison",   emoji: "💚", unlockLevel: 20, cooldownTurns: 5,  desc: "Soin 25% HP max." },
    { id: "brd_4", name: "Hymne de Guerre",       emoji: "🎺", unlockLevel: 25, cooldownTurns: 4,  desc: "ATK +50% + DEF effective +30% pendant 2 tours." },
    { id: "brd_5", name: "Discorde",              emoji: "😵", unlockLevel: 35, cooldownTurns: 4,  desc: "Le monstre se blesse lui-même (15% ATK/tour) pendant 2 tours." },
    { id: "brd_6", name: "Chant des Sirènes",     emoji: "🧜", unlockLevel: 50, cooldownTurns: 5,  desc: "Monstre gelé 2 tours + ATK monstre -40%." },
    { id: "brd_7", name: "Requiem",               emoji: "🎻", unlockLevel: 80, cooldownTurns: 5,  desc: "30% de chance d'instakill si monstre < 40% HP, sinon dégâts × 2." },
    { id: "brd_ult", name: "Symphonie Finale",    emoji: "🎼", unlockLevel: 100, cooldownTurns: 99, desc: "Tous les buffs actifs × 3 + soin 40% HP + immunité 2 tours. 1×/combat." },
  ],
  // ── ARCHER : ASSASSIN ────────────────────────────────────────────────────
  assassin: [
    { id: "ass_1", name: "Lame dans l'Ombre",      emoji: "🗡️", unlockLevel: 10, cooldownTurns: 3,  desc: "Crit garanti × 2.0 + ignore 50% DEF." },
    { id: "ass_2", name: "Disparition",            emoji: "👤", unlockLevel: 15, cooldownTurns: 4,  desc: "Esquive la prochaine attaque + contre-attaque à 150% ATK." },
    { id: "ass_3", name: "Poison Mortel",          emoji: "☠️", unlockLevel: 20, cooldownTurns: 4,  desc: "Poison intense 30 dmg/tour pendant 4 tours." },
    { id: "ass_4", name: "Frappe Fatale",          emoji: "💀", unlockLevel: 25, cooldownTurns: 4,  desc: "30% chance d'instakill, sinon 3× dégâts." },
    { id: "ass_5", name: "Danse des Lames",        emoji: "⚔️", unlockLevel: 35, cooldownTurns: 4,  desc: "4 frappes crit garanti à 70% ATK chacune." },
    { id: "ass_6", name: "Exécution Silencieuse",  emoji: "🌑", unlockLevel: 50, cooldownTurns: 5,  desc: "4× dégâts si le monstre est au-dessus de 70% HP." },
    { id: "ass_7", name: "Ombre Jumelle",          emoji: "👥", unlockLevel: 80, cooldownTurns: 6,  desc: "Votre ombre double tous vos dégâts pendant 3 tours." },
    { id: "ass_ult", name: "Mort Subite",          emoji: "💥", unlockLevel: 100, cooldownTurns: 99, desc: "Si Disparition active → instakill 80% chance, sinon 6× dégâts. 1×/combat." },
  ],
  // ── ARCHER : RÔDEUR ──────────────────────────────────────────────────────
  ranger: [
    { id: "rng_1", name: "Appel de la Bête",   emoji: "🐺", unlockLevel: 10, cooldownTurns: 4,  desc: "Invoque un loup permanent (25% ATK/tour) pour tout le combat." },
    { id: "rng_2", name: "Piège",              emoji: "🪤", unlockLevel: 15, cooldownTurns: 4,  desc: "Monstre skip son prochain tour + vos dégâts ce tour +30%." },
    { id: "rng_3", name: "Lien Sauvage",       emoji: "🤝", unlockLevel: 20, cooldownTurns: 4,  desc: "Le loup attaque 2× ce tour + soin 10% HP max." },
    { id: "rng_4", name: "Meute",              emoji: "🐾", unlockLevel: 25, cooldownTurns: 5,  desc: "Invoque 2 loups supplémentaires pour 3 tours." },
    { id: "rng_5", name: "Instinct de Chasse", emoji: "🎯", unlockLevel: 35, cooldownTurns: 4,  desc: "Tous les familiers font un crit ce tour (× 2 dégâts familiers)." },
    { id: "rng_6", name: "Traque",             emoji: "🔍", unlockLevel: 50, cooldownTurns: 5,  desc: "DEF monstre -50% permanent + le loup attaque 3×." },
    { id: "rng_7", name: "Fureur Animale",     emoji: "🦁", unlockLevel: 80, cooldownTurns: 6,  desc: "ATK de tous les familiers × 3 pendant 2 tours." },
    { id: "rng_ult", name: "Alpha",            emoji: "👑", unlockLevel: 100, cooldownTurns: 99, desc: "Le loup devient Alpha : ATK × 5 + soin 20% HP/tour pendant 3 tours. 1×/combat." },
  ],
  // ── ARCHER : CHASSEUR DE PRIMES ──────────────────────────────────────────
  bounty: [
    { id: "bnt_1", name: "Marquer la Cible",       emoji: "🎯", unlockLevel: 10, cooldownTurns: 3,  desc: "+50% gold et XP sur ce monstre pour ce combat." },
    { id: "bnt_2", name: "Filet",                  emoji: "🕸️", unlockLevel: 15, cooldownTurns: 4,  desc: "Monstre ne peut pas esquiver + DEF -25%." },
    { id: "bnt_3", name: "Contrat Élite",          emoji: "📜", unlockLevel: 20, cooldownTurns: 4,  desc: "Loot doublé garanti si le monstre est une variante élite." },
    { id: "bnt_4", name: "Tir de Précision",       emoji: "🏹", unlockLevel: 25, cooldownTurns: 4,  desc: "Ignore 100% DEF + 2× dégâts." },
    { id: "bnt_5", name: "Chasseur Expérimenté",   emoji: "🎖️", unlockLevel: 35, cooldownTurns: 4,  desc: "+1 item loot garanti ce combat." },
    { id: "bnt_6", name: "Traque de Prime",        emoji: "💎", unlockLevel: 50, cooldownTurns: 5,  desc: "3× gold si le monstre est tué en moins de 5 tours." },
    { id: "bnt_7", name: "Expertise",              emoji: "📈", unlockLevel: 80, cooldownTurns: 4,  desc: "+10% dégâts par monstre tué aujourd'hui (max +100%)." },
    { id: "bnt_ult", name: "Légende Vivante",      emoji: "🌟", unlockLevel: 100, cooldownTurns: 99, desc: "5× gold/XP/loot + 25% chance d'instakill. 1×/combat." },
  ],
  // ── FORGEUR DE COMBAT ─────────────────────────────────────────────────────
  forgeur: [
    { id: "for_1",   name: "Tourelle Offensive",      emoji: "🔧", unlockLevel: 1,   cooldownTurns: 3,  desc: "Déploie une tourelle (25% ATK/tour). Max 5 actives." },
    { id: "for_2",   name: "Bouclier Mécanique",      emoji: "🛡️", unlockLevel: 8,   cooldownTurns: 4,  desc: "Absorbe 40% du prochain coup reçu." },
    { id: "for_3",   name: "Bombe à Retardement",     emoji: "💣", unlockLevel: 15,  cooldownTurns: 5,  desc: "Explose après 2 tours — 200% ATK AoE sur tous les ennemis." },
    { id: "for_4",   name: "Réparation d'Urgence",    emoji: "🔩", unlockLevel: 20,  cooldownTurns: 4,  desc: "Soin 20% HP max." },
    { id: "for_5",   name: "Surcharge",               emoji: "⚡", unlockLevel: 35,  cooldownTurns: 5,  desc: "Toutes les tourelles attaquent 2× ce tour." },
    { id: "for_ult", name: "Protocole Ultime",        emoji: "💥", unlockLevel: 100, cooldownTurns: 99, desc: "Toutes les tourelles explosent — dégâts × nombre de tourelles. AoE dévastateur. 1×/combat." },
  ],
  // ── INVOCATEUR — accessible à toutes les classes via Kael l'Étranger ───────
  invocateur: [
    { id: "inv_1",   name: "Invoquer Familier",  emoji: "🔮", unlockLevel: 10,  cooldownTurns: 2,  desc: "Invoque n'importe quelle créature de ta collection (max actives selon niveau)." },
    { id: "inv_2",   name: "Capture d'Âme",      emoji: "🕸️", unlockLevel: 10,  cooldownTurns: 8,  desc: "Le prochain monstre tué a 50% de chance d'être capturé." },
    { id: "inv_3",   name: "Pacte de Combat",    emoji: "🤝", unlockLevel: 15,  cooldownTurns: 4,  desc: "Toutes tes créatures actives gagnent +30% ATK ce tour uniquement." },
    { id: "inv_4",   name: "Lien Vital",         emoji: "💞", unlockLevel: 20,  cooldownTurns: 5,  desc: "20% des dégâts reçus ce tour sont répartis entre tes créatures actives." },
    { id: "inv_5",   name: "Éveil du Familier",  emoji: "⚡", unlockLevel: 25,  cooldownTurns: 4,  desc: "La créature ciblée attaque 3× ce tour au lieu d'1." },
    { id: "inv_6",   name: "Meute Déchaînée",    emoji: "🐾", unlockLevel: 35,  cooldownTurns: 5,  desc: "Toutes tes créatures attaquent simultanément et gagnent +20% ATK permanent." },
    { id: "inv_7",   name: "Résurrection Liée",  emoji: "✨", unlockLevel: 50,  cooldownTurns: 6,  desc: "La prochaine créature qui mourrait revit à 30% HP. 1×/combat." },
    { id: "inv_8",   name: "Pacte Ultime",       emoji: "🌟", unlockLevel: 80,  cooldownTurns: 10, desc: "Fusionne toutes tes créatures en une entité colossale pendant 3 tours." },
    { id: "inv_ult", name: "Légion des Pactes",  emoji: "👑", unlockLevel: 100, cooldownTurns: 99, desc: "Invoque TOUTE ta collection simultanément pendant 3 tours. 1×/combat." },
  ],
};

// ─── COMPÉTENCES DE BASE ──────────────────────────────────────────────────────
export const SKILLS = {
  warrior: [
    { id: "w1", name: "Frappe Puissante", emoji: "💥", desc: "Inflige 2.5× les dégâts normaux. Puissance augmente avec le niveau.", unlockLevel: 1,  cooldownTurns: 3, baseSkill: true },
    { id: "w2", name: "Cri de Guerre",    emoji: "📣", desc: "Attaque 1.5× et réduit l'ATK du monstre de 30-45% pour le reste du combat.", unlockLevel: 8,  cooldownTurns: 4, baseSkill: true },
    { id: "w3", name: "Bouclier Divin",   emoji: "🛡️", desc: "Attaque 1.8× et absorbe 50-70% des dégâts reçus au prochain tour.",  unlockLevel: 15, cooldownTurns: 5, baseSkill: true },
  ],
  mage: [
    { id: "m1", name: "Boule de Feu",       emoji: "🔥", desc: "Ignore 25-55% de la DEF ennemie. Parfait contre les blindés.",                    unlockLevel: 1,  cooldownTurns: 3, baseSkill: true },
    { id: "m2", name: "Drain de Mana",      emoji: "💜", desc: "Draine 15-30% des HP actuels du monstre et vous soigne du même montant.",        unlockLevel: 8,  cooldownTurns: 4, baseSkill: true },
    { id: "m3", name: "Tempête Arcanique",  emoji: "⚡", desc: "Frappe à 2.5× les dégâts mais coûte 10% de vos propres HP.",                   unlockLevel: 15, cooldownTurns: 5, baseSkill: true },
  ],
  archer: [
    { id: "a1", name: "Tir Précis",          emoji: "🎯", desc: "Coup critique garanti à 1.8-2.5× les dégâts selon le niveau.",               unlockLevel: 1,  cooldownTurns: 3, baseSkill: true },
    { id: "a2", name: "Flèche Empoisonnée",  emoji: "🕸️", desc: "Empoisonne le monstre pour 8-20 dégâts/tour pendant 3 tours.",               unlockLevel: 8,  cooldownTurns: 4, baseSkill: true },
    { id: "a3", name: "Pluie de Flèches",    emoji: "🌧️", desc: "Tire 2-3 flèches à 60% ATK chacune.",                                        unlockLevel: 15, cooldownTurns: 5, baseSkill: true },
  ],
};

// ─── SORTS DE REMPLACEMENT ────────────────────────────────────────────────────
// Remplacent les sorts de base (w1/w2/w3, m1/m2/m3, a1/a2/a3) une fois spécialisé.
// 3 sorts par spécialisation × 10 spécialisations = 30 sorts.
export const REPLACEMENT_SKILLS = {
  // ── GUERRIER : PALADIN ───────────────────────────────────────────────────────
  paladin: [
    { id: 'pal_r1', name: 'Frappe de Lumière', emoji: '✨', unlockLevel: 1,  cooldownTurns: 3, desc: '2× dégâts + soin 15% des dégâts infligés.' },
    { id: 'pal_r2', name: 'Cri Sacré',         emoji: '📯', unlockLevel: 8,  cooldownTurns: 4, desc: 'ATK monstre -40% + immunité 1 tour.' },
    { id: 'pal_r3', name: 'Condamnation',       emoji: '⚖️', unlockLevel: 15, cooldownTurns: 5, desc: 'Marque monstre — tes crits le stunnent 1 tour (3 fois). DEF monstre -15%.' },
  ],
  // ── GUERRIER : BERSERKER ────────────────────────────────────────────────────
  berserker: [
    { id: 'brs_r1', name: 'Frappe Dévastatrice',   emoji: '💢', unlockLevel: 1,  cooldownTurns: 3, desc: '3× dégâts, te blesse de 8% HP max.' },
    { id: 'brs_r2', name: 'Rugissement de Guerre', emoji: '😤', unlockLevel: 8,  cooldownTurns: 4, desc: 'ATK monstre -50% + ta propre ATK +50% (3 tours).' },
    { id: 'brs_r3', name: 'Peau de Roc',           emoji: '🪨', unlockLevel: 15, cooldownTurns: 5, desc: 'Dégâts reçus -70% pendant 2 tours.' },
  ],
  // ── GUERRIER : CHEVALIER DE LA MORT ─────────────────────────────────────────
  dk: [
    { id: 'dk_r1', name: 'Frappe Corrompue', emoji: '💀', unlockLevel: 1,  cooldownTurns: 3, desc: '2.5× dégâts + poison 15/tour (3 tours).' },
    { id: 'dk_r2', name: 'Cri des Damnés',   emoji: '🌑', unlockLevel: 8,  cooldownTurns: 4, desc: 'ATK monstre -35% + DEF monstre -20%.' },
    { id: 'dk_r3', name: 'Armure de Sang',   emoji: '🩸', unlockLevel: 15, cooldownTurns: 5, desc: '50% des dégâts reçus convertis en soin (3 tours).' },
  ],
  // ── MAGE : NÉCROMANCIEN ─────────────────────────────────────────────────────
  necro: [
    { id: 'nec_rep1', name: 'Invoquer Squelette',    emoji: '🦴', unlockLevel: 1,  cooldownTurns: 3, desc: 'Invoque un squelette permanent (20% ATK/tour, 30% chance absorber coups). Max 5.' },
    { id: 'nec_rep2', name: 'Drain Vital',           emoji: '💜', unlockLevel: 8,  cooldownTurns: 4, desc: 'Vole 20% HP actuels du monstre + soin immédiat.' },
    { id: 'nec_rep3', name: 'Venin des Morts',       emoji: '☣️', unlockLevel: 15, cooldownTurns: 4, desc: 'Poison cumulable : base 15/tour + bonus HP manquants + Miasme si actif.' },
    { id: 'nec_rep4', name: 'Explosion Nécrotique',  emoji: '💀', unlockLevel: 25, cooldownTurns: 5, desc: 'Dégâts = HP manquants monstre × 0.3.' },
  ],
  // ── MAGE : ÉLÉMENTALISTE ────────────────────────────────────────────────────
  elementalist: [
    { id: 'ele_rep1', name: 'Étincelle',         emoji: '🔥', unlockLevel: 1,  cooldownTurns: 3, desc: 'Applique Feu : brûlure 8 dmg/tour (3 tours). Active eleFireActive.' },
    { id: 'ele_rep2', name: 'Souffle Glacial',   emoji: '❄️', unlockLevel: 8,  cooldownTurns: 4, desc: 'Applique Glace : skip prochain tour monstre + DEF -20%. Active eleIceActive.' },
    { id: 'ele_rep3', name: 'Éclair',            emoji: '⚡', unlockLevel: 15, cooldownTurns: 4, desc: 'Applique Foudre : 140% ATK + 25% chance stun 1 tour. Active eleLightningActive.' },
    { id: 'ele_rep4', name: 'Combo Élémentaire', emoji: '💥', unlockLevel: 20, cooldownTurns: 5, desc: 'Si Feu+Glace actifs → Explosion AoE 2× dégâts. Sinon 120% ATK.' },
    { id: 'ele_rep5', name: 'Tempête de Grêle',  emoji: '🌨️', unlockLevel: 25, cooldownTurns: 5, desc: 'Si Glace+Foudre actifs → Stun 2 tours + DEF -30%. Sinon 100% ATK + DEF -15%.' },
  ],
  // ── MAGE : BARDE ────────────────────────────────────────────────────────────
  bard: [
    { id: 'bar_rep1', name: 'Note Discordante',  emoji: '🎵', unlockLevel: 1,  cooldownTurns: 3, desc: 'Réduit ATK monstre 30% + 40% chance rate attaque ce tour.' },
    { id: 'bar_rep2', name: 'Accord Brisé',      emoji: '🎶', unlockLevel: 8,  cooldownTurns: 4, desc: '150% ATK + réduit DEF monstre 20% pendant 2 tours.' },
    { id: 'bar_rep3', name: 'Mélodie Guerrière', emoji: '🎻', unlockLevel: 15, cooldownTurns: 5, desc: '+35% ATK pendant 3 tours + régénère 5% HP/tour.' },
    { id: 'bar_rep4', name: 'Chant du Chaos',    emoji: '😵', unlockLevel: 20, cooldownTurns: 4, desc: 'Effet aléatoire : stun 1 tour, drain 20% HP, ou +50% ATK 2 tours.' },
    { id: 'bar_rep5', name: 'Ballade de Mort',   emoji: '🎺', unlockLevel: 25, cooldownTurns: 5, desc: '120% ATK + poison 15 dmg/tour pendant 3 tours.' },
  ],
  // ── ARCHER : ASSASSIN ───────────────────────────────────────────────────────
  assassin: [
    { id: 'ass_r1', name: 'Lame Rapide',       emoji: '🗡️', unlockLevel: 1,  cooldownTurns: 3, desc: 'Crit garanti ×2.5, ignore 40% DEF.' },
    { id: 'ass_r2', name: 'Lancer Empoisonné', emoji: '☠️', unlockLevel: 8,  cooldownTurns: 4, desc: 'Poison 25/tour (3 tours), ignore 30% DEF.' },
    { id: 'ass_r3', name: 'Barrage de Lames',  emoji: '⚔️', unlockLevel: 15, cooldownTurns: 5, desc: '3 frappes à 80% ATK, toutes critiques.' },
  ],
  // ── ARCHER : RÔDEUR ─────────────────────────────────────────────────────────
  ranger: [
    { id: 'rod_rep1', name: 'Appel de la Bête',  emoji: '🐺', unlockLevel: 1,  cooldownTurns: 3, desc: 'Invoque le loup permanent (25% ATK/tour) pour tout le combat.' },
    { id: 'rod_rep2', name: 'Morsure du Loup',   emoji: '🦷', unlockLevel: 8,  cooldownTurns: 4, desc: 'Le loup inflige 200% de son ATK normale ce tour.' },
    { id: 'rod_rep3', name: 'Piège Venimeux',    emoji: '🪤', unlockLevel: 15, cooldownTurns: 5, desc: 'Skip prochain tour monstre + poison 10 dmg/tour (3 tours).' },
    { id: 'rod_rep4', name: 'Instinct de Meute', emoji: '🐾', unlockLevel: 20, cooldownTurns: 5, desc: 'Toi et ton loup attaquez simultanément (dégâts combinés).' },
    { id: 'rod_rep5', name: 'Meute',             emoji: '👑', unlockLevel: 25, cooldownTurns: 5, desc: 'Invoque 2 loups temporaires supplémentaires pendant 2 tours.' },
  ],
  // ── ARCHER : CHASSEUR DE PRIMES ─────────────────────────────────────────────
  bounty: [
    { id: 'cha_rep1', name: 'Tir Ciblé',       emoji: '🎯', unlockLevel: 1,  cooldownTurns: 3, desc: '160% ATK + marque la cible (+15% dégâts permanents ce combat).' },
    { id: 'cha_rep2', name: 'Filet de Capture', emoji: '🕸️', unlockLevel: 8,  cooldownTurns: 4, desc: 'DEF monstre -35% + ne peut pas esquiver 2 tours.' },
    { id: 'cha_rep3', name: 'Contrat de Sang',  emoji: '📜', unlockLevel: 15, cooldownTurns: 5, desc: '+50% or et XP ce combat + 30% chance loot garanti.' },
    { id: 'cha_rep4', name: 'Tir Mortel',       emoji: '💀', unlockLevel: 20, cooldownTurns: 4, desc: '200% ATK, ignore 50% DEF. ×1.5 automatique vs boss nommés.' },
    { id: 'cha_rep5', name: 'Tir de Précision', emoji: '🏹', unlockLevel: 25, cooldownTurns: 5, desc: 'Ignore DEF totale + 2× dégâts sur boss nommés.' },
  ],
  // ── FORGEUR DE COMBAT ───────────────────────────────────────────────────────
  forgeur: [
    { id: 'for_rep1', name: 'Tourelle Offensive',    emoji: '🔧', unlockLevel: 1,  cooldownTurns: 3, desc: 'Déploie une tourelle (25% ATK/tour). Max 5 actives.' },
    { id: 'for_rep2', name: 'Blindage d\'Urgence',   emoji: '🛡️', unlockLevel: 8,  cooldownTurns: 4, desc: 'Absorbe 40% des dégâts reçus ce tour, partagé avec les tourelles.' },
    { id: 'for_rep3', name: 'Tir de Tourelle',       emoji: '🎯', unlockLevel: 15, cooldownTurns: 5, desc: 'Toutes les tourelles actives tirent simultanément ce tour.' },
    { id: 'for_rep4', name: 'Suralimentation',       emoji: '⚡', unlockLevel: 20, cooldownTurns: 5, desc: '+50% ATK toutes tourelles pendant 2 tours + cooldowns réduits de 1.' },
    { id: 'for_rep5', name: 'Réparation d\'Urgence', emoji: '🔩', unlockLevel: 25, cooldownTurns: 4, desc: 'Soin 20% HP max.' },
  ],
  // ── INVOCATEUR — accessible à toutes les classes via Kael l'Étranger ───────
  invocateur: [
    { id: 'inv_rep1', name: 'Frappe du Pacte',          emoji: '🤝', unlockLevel: 1,  cooldownTurns: 2, desc: 'Attaque directe : 120% ATK + 15% bonus par créature active (max +45% à 3 créatures).' },
    { id: 'inv_rep2', name: 'Invoquer Loup des Ombres', buttonLabel: 'Invoquer Loup',  emoji: '🐺', unlockLevel: 10, cooldownTurns: 3, desc: 'Invoque le Loup des Ombres — attaque 2× par tour pour 25% ATK chacune.' },
    { id: 'inv_rep3', name: 'Invoquer Golem de Pierre', buttonLabel: 'Invoquer Golem', emoji: '🪨', unlockLevel: 10, cooldownTurns: 3, desc: 'Invoque le Golem de Pierre — absorbe TOUS les coups à ta place tant qu\'il est actif.' },
    { id: 'inv_rep4', name: 'Invoquer Totem de Soin',   buttonLabel: 'Totem de Soin',  emoji: '💚', unlockLevel: 10, cooldownTurns: 3, desc: 'Invoque le Totem de Soin — soigne 8% HP max de l\'invocateur à chaque tour.' },
  ],
};

// ─── ARBRE DE SPÉCIALISATION (choices Niv.20-100 existants, inchangés) ────────
export const SPEC_TREE = {
  warrior: {
    20:  { title: "🌪️ Tourbillon débloqué !",  desc: "Frappe 4× à 80% ATK.", type: "unlock", skill: { id: "w4", name: "Tourbillon", emoji: "🌪️", desc: "Frappe 4× à 80% ATK.", cooldownTurns: 4 } },
    25:  { title: "Tourbillon évolue",           type: "choice", specId: "w4_var",   A: { label: "🔥 Tourbillon Enflammé",  desc: "Brûlure 3 tours (+15 dmg/tour)." },  B: { label: "🩸 Tourbillon Vampirique", desc: "Vol de vie 40%." } },
    30:  { title: "Tourbillon — Évolution II",   type: "choice", specId: "w4_var2",  A: { label: "🔥+ Inferno",             desc: "Brûlure 5 tours (+25 dmg/tour)." },  B: { label: "🩸+ Grand Drain",          desc: "Vol de vie 70%." } },
    35:  { title: "💀 Exécution débloquée !",    desc: "300% dégâts si monstre < 35% HP.", type: "unlock", skill: { id: "w5", name: "Exécution", emoji: "💀", desc: "300% dégâts si monstre < 35% HP.", cooldownTurns: 5 } },
    40:  { title: "Exécution évolue",            type: "choice", specId: "w5_var",   A: { label: "☠️ Décapitation",         desc: "Instakill si < 15% HP." },           B: { label: "🔱 Exécution Brutale",     desc: "300% dégâts sans condition." } },
    45:  { title: "Exécution — Évolution II",    type: "choice", specId: "w5_var2",  A: { label: "☠️+ Tranchant Absolu",    desc: "Instakill < 25% HP." },              B: { label: "🔱+ Colère Pure",          desc: "400% dégâts garantis." } },
    50:  { title: "Frappe Puissante évolue",     type: "choice", specId: "w1_var",   A: { label: "💢 Sismique",             desc: "2× dégâts + stun 1 tour." },         B: { label: "⚡ Foudre",                desc: "2.5× dégâts + DEF -20%." } },
    55:  { title: "Cri de Guerre évolue",        type: "choice", specId: "w2_var",   A: { label: "📯 Dévastateur",          desc: "ATK -60%." },                        B: { label: "🔰 Défensif",              desc: "DEF +50% pendant 4 tours." } },
    60:  { title: "Bouclier Divin évolue",       type: "choice", specId: "w3_var",   A: { label: "✨ Bouclier Sacré",       desc: "Absorb 90%." },                      B: { label: "⚡ Riposte Divine",        desc: "Renvoie 80% des dégâts." } },
    65:  { title: "Frappe — Évolution II",       type: "choice", specId: "w1_var2",  A: { label: "💢+ Méga Séisme",         desc: "3× dégâts + stun 2 tours." },        B: { label: "⚡+ Éclair Divin",         desc: "3.5× + DEF -40%." } },
    70:  { title: "Cri — Évolution II",          type: "choice", specId: "w2_var2",  A: { label: "📯+ Rugissement",         desc: "ATK -80% + DEF -30%." },             B: { label: "🔰+ Forteresse",           desc: "DEF +100% pendant 3 tours." } },
    75:  { title: "Bouclier — Évolution II",     type: "choice", specId: "w3_var2",  A: { label: "✨+ Égide",               desc: "Absorb 100% + regen 50 HP/tour." },  B: { label: "⚡+ Contre Divine",        desc: "Renvoie 120%." } },
    80:  { title: "🔱 Rage des Titans débloquée !", desc: "x5 dégâts + immunité 2 tours.", type: "unlock", skill: { id: "w6", name: "Rage des Titans", emoji: "🔱", desc: "x5 dégâts + immunité 2 tours. CD:6.", cooldownTurns: 6 } },
    85:  { title: "Rage évolue",                 type: "choice", specId: "w6_var",   A: { label: "🔱A Colère",              desc: "x4 + immunité 1 tour." },            B: { label: "🔱B Berserk",              desc: "x3 pendant 3 tours." } },
    90:  { title: "Rage — Évolution II",         type: "choice", specId: "w6_var2",  A: { label: "🔱A+ Titan",              desc: "x5 + immunité 2 tours." },           B: { label: "🔱B+ Frénésie",            desc: "x3.5 pendant 5 tours." } },
    95:  { title: "Combo ultime",                type: "choice", specId: "w_combo",  A: { label: "🌀 Combo Tourbillon",     desc: "Tourbillon + Exécution même tour." }, B: { label: "💀 Combo Exécution",      desc: "Exécution 300% après Tourbillon." } },
    100: { title: "💫 Jugement Divin — ULTIME !", desc: "x8 dégâts + instakill < 50% + immunité 3 tours.", type: "unlock", skill: { id: "w_ult", name: "Jugement Divin", emoji: "💫", desc: "x8 dégâts + instakill < 50% + immunité 3 tours. 1×/combat.", cooldownTurns: 99 } },
  },
  mage: {
    20:  { title: "🌀 Distorsion Temporelle débloquée !", desc: "Annule l'attaque ennemie + contre.", type: "unlock", skill: { id: "m4", name: "Distorsion Temporelle", emoji: "🌀", desc: "Annule l'attaque ennemie + contre-attaque 100% ATK.", cooldownTurns: 4 } },
    25:  { title: "Distorsion évolue",           type: "choice", specId: "m4_var",   A: { label: "⏳ Gel du Temps",         desc: "Monstre skip 1 tour complet." },     B: { label: "🔄 Inversion",             desc: "Renvoie l'attaque x1.5." } },
    30:  { title: "Distorsion — Évolution II",   type: "choice", specId: "m4_var2",  A: { label: "⏳+ Gel Total",           desc: "Monstre skip 2 tours." },            B: { label: "🔄+ Inversion Totale",     desc: "Renvoie x2.0." } },
    35:  { title: "🔯 Invocation débloquée !",   desc: "Familier 3 tours à 50% ATK.", type: "unlock", skill: { id: "m5", name: "Invocation", emoji: "🔯", desc: "Familier attaque 3 tours à 50% ATK.", cooldownTurns: 5 } },
    40:  { title: "Invocation évolue",           type: "choice", specId: "m5_var",   A: { label: "🐉 Grand Familier",       desc: "80% ATK pendant 5 tours." },         B: { label: "👥 Double Invocation",     desc: "2 familiers 40% ATK 4 tours." } },
    45:  { title: "Invocation — Évolution II",   type: "choice", specId: "m5_var2",  A: { label: "🐉+ Légendaire",          desc: "120% ATK 5 tours." },                B: { label: "👥+ Triple",               desc: "3 familiers 40% ATK 4 tours." } },
    50:  { title: "Boule de Feu évolue",         type: "choice", specId: "m1_var",   A: { label: "☄️ Météore",              desc: "Ignore 100% DEF + brûlure 3 tours." }, B: { label: "🧊 Blizzard",             desc: "ATK -40% pendant 3 tours." } },
    55:  { title: "Drain de Mana évolue",        type: "choice", specId: "m2_var",   A: { label: "🌑 Drain Total",          desc: "Vole 60% HP actuels." },             B: { label: "💚 Drain Vital",           desc: "Vole 30% HP + soin x2." } },
    60:  { title: "Tempête Arcanique évolue",    type: "choice", specId: "m3_var",   A: { label: "🌩️ Nova Arcanique",       desc: "x3.5 dégâts, CD doublé." },          B: { label: "🎯 Éclair Pur",            desc: "x2.5 sans coût HP." } },
    65:  { title: "Boule de Feu — Évolution II", type: "choice", specId: "m1_var2",  A: { label: "☄️+ Supernova",           desc: "Ignore DEF + brûlure 5 tours." },    B: { label: "🧊+ Tempête de Glace",     desc: "ATK -70% + slow." } },
    70:  { title: "Drain — Évolution II",        type: "choice", specId: "m2_var2",  A: { label: "🌑+ Absorption",          desc: "Vole 80% HP actuels." },             B: { label: "💚+ Régénération",         desc: "50% HP + regen 30/tour 3 tours." } },
    75:  { title: "Tempête — Évolution II",      type: "choice", specId: "m3_var2",  A: { label: "🌩️+ Armageddon",          desc: "x5, CD x3." },                       B: { label: "🎯+ Foudre Pure",          desc: "x3.5 sans coût." } },
    80:  { title: "🌌 Singularité débloquée !",  desc: "Aspire 50% HP monstre, ignore DEF.", type: "unlock", skill: { id: "m6", name: "Singularité", emoji: "🌌", desc: "Aspire 50% HP monstre, ignore DEF. CD:6.", cooldownTurns: 6 } },
    85:  { title: "Singularité évolue",          type: "choice", specId: "m6_var",   A: { label: "🌌A Trou Noir",           desc: "Aspire 50% HP + réduit dégâts reçus 20%." }, B: { label: "🌌B Explosion", desc: "x4 dégâts, ignore DEF." } },
    90:  { title: "Singularité — Évolution II",  type: "choice", specId: "m6_var2",  A: { label: "🌌A+ Néant",              desc: "Aspire 80% HP." },                   B: { label: "🌌B+ Big Bang",            desc: "x6 dégâts." } },
    95:  { title: "Combo ultime",                type: "choice", specId: "m_combo",  A: { label: "🔮 Combo Gel",            desc: "Familier x2 pendant Gel." },         B: { label: "✨ Combo Double",          desc: "Double Invocation + Distorsion même tour." } },
    100: { title: "💫 Apocalypse Arcanique — ULTIME !", desc: "x8 dégâts, ignore DEF.", type: "unlock", skill: { id: "m_ult", name: "Apocalypse Arcanique", emoji: "💫", desc: "x8 dégâts, ignore toute DEF. 1×/combat.", cooldownTurns: 99 } },
  },
  archer: {
    20:  { title: "🦅 Œil de Lynx débloqué !",  desc: "Crit x3 + ignore 100% DEF.", type: "unlock", skill: { id: "a4", name: "Œil de Lynx", emoji: "🦅", desc: "Crit x3 garanti + ignore 100% DEF.", cooldownTurns: 4 } },
    25:  { title: "Œil de Lynx évolue",          type: "choice", specId: "a4_var",   A: { label: "👁️ Vision Mortelle",      desc: "Crit x5 + instakill 30% < 20% HP." }, B: { label: "🎯 Œil Perçant",          desc: "Ignore DEF 3 tours." } },
    30:  { title: "Œil de Lynx — Évolution II",  type: "choice", specId: "a4_var2",  A: { label: "👁️+ Regard de la Mort",   desc: "Crit x7 + instakill < 15% HP." },    B: { label: "🎯+ Pénétration Totale",   desc: "Ignore DEF 5 tours." } },
    35:  { title: "🌑 Tir de l'Ombre débloqué !", desc: "150% ATK, monstre ne riposte pas.", type: "unlock", skill: { id: "a5", name: "Tir de l'Ombre", emoji: "🌑", desc: "150% ATK. Monstre ne riposte pas.", cooldownTurns: 4 } },
    40:  { title: "Tir de l'Ombre évolue",       type: "choice", specId: "a5_var",   A: { label: "👤 Double Ombre",         desc: "2 tours sans riposte." },            B: { label: "🗡️ Frappe Fantôme",        desc: "+150% dégâts + poison 2 tours." } },
    45:  { title: "Tir de l'Ombre — Évolution II", type: "choice", specId: "a5_var2", A: { label: "👤+ Triple Ombre",        desc: "3 tours sans riposte." },            B: { label: "🗡️+ Spectre",              desc: "+250% + poison 3 tours." } },
    50:  { title: "Tir Précis évolue",           type: "choice", specId: "a1_var",   A: { label: "☠️ Tir Mortel",           desc: "Crit x4 + instakill 30% < 20% HP." }, B: { label: "🏹 Tir Perforant",        desc: "Ignore DEF + crit x2.5." } },
    55:  { title: "Flèche Empoisonnée évolue",   type: "choice", specId: "a2_var",   A: { label: "🐍 Venin Mortel",         desc: "Poison 5 tours + DEF -30%." },       B: { label: "💨 Nuage Toxique",         desc: "Poison tout le combat." } },
    60:  { title: "Pluie de Flèches évolue",     type: "choice", specId: "a3_var",   A: { label: "🌊 Déluge",               desc: "5 flèches 80% ATK." },               B: { label: "🔥 Enflammées",            desc: "3 flèches + brûlure 3 tours." } },
    65:  { title: "Tir Précis — Évolution II",   type: "choice", specId: "a1_var2",  A: { label: "☠️+ Tir Ultime",          desc: "Crit x6 + instakill < 30% HP." },    B: { label: "🏹+ Sniper",               desc: "Ignore DEF + crit x3.5." } },
    70:  { title: "Poison — Évolution II",       type: "choice", specId: "a2_var2",  A: { label: "🐍+ Venin Nécrotique",    desc: "Poison 8 tours + DEF -50%." },       B: { label: "💨+ Miasme",               desc: "Poison + skip 1 tour sur 3." } },
    75:  { title: "Pluie de Flèches — Évolution II", type: "choice", specId: "a3_var2", A: { label: "🌊+ Torrent",           desc: "8 flèches 90% ATK." },               B: { label: "🔥+ Pluie de Feu",         desc: "5 flèches + brûlure 5 tours." } },
    80:  { title: "💥 Barrage Final débloqué !",  desc: "10 flèches 100% ATK.", type: "unlock", skill: { id: "a6", name: "Barrage Final", emoji: "💥", desc: "10 flèches 100% ATK. CD:6.", cooldownTurns: 6 } },
    85:  { title: "Barrage évolue",              type: "choice", specId: "a6_var",   A: { label: "💥A Déluge Final",        desc: "10 flèches 100% ATK." },             B: { label: "💥B Barrage Enflammé",     desc: "7 flèches + brûlure 5 tours." } },
    90:  { title: "Barrage — Évolution II",      type: "choice", specId: "a6_var2",  A: { label: "💥A+ Tempête",            desc: "15 flèches 100% ATK." },             B: { label: "💥B+ Apocalypse de Feu",   desc: "10 flèches + brûlure x2." } },
    95:  { title: "Combo ultime",                type: "choice", specId: "a_combo",  A: { label: "🦅 Combo Ombre",          desc: "Crit x8 invisible." },               B: { label: "🌑 Combo Barrage",         desc: "Barrage après Ombre sans riposte." } },
    100: { title: "💫 Tempête Mortelle — ULTIME !", desc: "20 flèches 120% ATK.", type: "unlock", skill: { id: "a_ult", name: "Tempête Mortelle", emoji: "💫", desc: "20 flèches 120% ATK. 1×/combat.", cooldownTurns: 99 } },
  },
};

export function getNextSpecTier(level) {
  return SPEC_TIERS.find((t) => t > level) || null;
}

export function getPendingSpecs(playerClass, level, skillSpecs) {
  const tree = SPEC_TREE[playerClass] || {};
  const pending = [];
  for (const tier of SPEC_TIERS) {
    if (tier > level) break;
    const node = tree[tier];
    if (!node || node.type === "unlock" || skillSpecs[node.specId]) continue;
    pending.push({ tier, node });
  }
  return pending;
}

export function getPlayerSkills(playerClass, level, skillSpecs = {}, specialization = null) {
  // Sorts de remplacement si spécialisé — remplacent les sorts de base de la classe
  let base;
  if (specialization && REPLACEMENT_SKILLS[specialization]) {
    base = REPLACEMENT_SKILLS[specialization].filter(s => s.unlockLevel <= level);
  } else {
    base = (SKILLS[playerClass] || []).filter((s) => s.unlockLevel <= level);
  }
  const specSkills = [];
  if (specialization && SPEC_SKILLS[specialization]) {
    for (const sk of SPEC_SKILLS[specialization]) {
      // nec_1 ("Invoquer Squelette") fait doublon avec nec_rep1 — le sort de
      // remplacement équivalent est déjà actif dès la spécialisation (unlockLevel 1),
      // donc nec_1 (unlockLevel 10) n'apporte rien de plus et affichait un bouton en double.
      if (specialization === 'necro' && sk.id === 'nec_1') continue;
      if (sk.unlockLevel <= level) specSkills.push(sk);
    }
  }
  const extra = [];
  // Forgeur et Invocateur n'héritent pas de l'arbre de leur classe de base —
  // ce sont des spécialisations transversales, pas propres à une classe.
  if (specialization !== 'forgeur' && specialization !== 'invocateur') {
    const tree = SPEC_TREE[playerClass] || {};
    for (const tier of SPEC_TIERS) {
      if (tier > level) break;
      const node = tree[tier];
      if (node?.type === "unlock") extra.push(node.skill);
    }
  }
  return [...base, ...specSkills, ...extra];
}

export function getPlayerSkillsWithChoices(player) {
  const skillSpecs = player.skill_specs || {};
  const base = getPlayerSkills(player.class, player.level, skillSpecs, player.specialization);
  const skillChoices = player.skill_choices || {};
  const spec = player.specialization;
  if (!spec || !SPEC_SKILL_CHOICES[spec]) return base;
  const chosenSkills = [];
  for (const [lvlStr, choiceId] of Object.entries(skillChoices)) {
    if (!choiceId || choiceId === 'true') continue;
    const lvl = parseInt(lvlStr, 10);
    const levelChoices = SPEC_SKILL_CHOICES[spec]?.[lvl];
    if (!levelChoices || lvl > player.level) continue;
    const chosen = String(choiceId).endsWith('a') ? levelChoices.a : levelChoices.b;
    if (chosen && !chosen.isPassive && chosen.cooldownTurns) chosenSkills.push(chosen);
  }
  return [...base, ...chosenSkills];
}

// ─── CHOIX DE SORTS PAR PALIER (Nécromancien + Forgeur) ──────────────────────
export const SPEC_SKILL_CHOICES = {
  necro: {
    12: {
      a: { id: 'nec_choice_12a', name: 'Squelette Guerrier',      emoji: '🦴', unlockLevel: 12, cooldownTurns: 3, isPassive: true,
           desc: 'Tank amélioré — absorbe 2 coups + riposte 30% ATK quand détruit.', effect: 'skeleton_warrior' },
      b: { id: 'nec_choice_12b', name: 'Archer Squelette Rapide',  emoji: '🏹', unlockLevel: 12, cooldownTurns: 3, isPassive: true,
           desc: 'DPS pur — attaque 2× par tour mais meurt en 1 coup.', effect: 'skeleton_archer_fast' },
    },
    15: {
      a: { id: 'nec_choice_15a', name: 'Légion Croissante',        emoji: '💀', unlockLevel: 15, cooldownTurns: 0, isPassive: true,
           desc: 'Chaque mob tué invoque automatiquement un squelette basique (20% ATK).', effect: 'auto_summon' },
      b: { id: 'nec_choice_15b', name: 'Invocation Renforcée',     emoji: '⬆️', unlockLevel: 15, cooldownTurns: 0, isPassive: true,
           desc: 'Tes invocations existantes gagnent +40% ATK permanent.', effect: 'buff_existing' },
    },
    18: {
      a: { id: 'nec_choice_18a', name: 'Pacte Démoniaque',         emoji: '😈', unlockLevel: 18, cooldownTurns: 6,
           desc: 'Sacrifie 15% HP → invoque 2 squelettes instantanément.', effect: 'blood_pact' },
      b: { id: 'nec_choice_18b', name: 'Lien de Vie',              emoji: '💚', unlockLevel: 18, cooldownTurns: 0, isPassive: true,
           desc: 'Tes invocations te soignent de 5% HP max à chaque attaque.', effect: 'life_link' },
    },
    21: {
      a: { id: 'nec_choice_21a', name: 'Commandement Brutal',      emoji: '🎯', unlockLevel: 21, cooldownTurns: 4,
           desc: 'Toutes les invocations attaquent la même cible simultanément ce tour.', effect: 'focus_fire' },
      b: { id: 'nec_choice_21b', name: 'Aura de Mort',             emoji: '🌑', unlockLevel: 21, cooldownTurns: 0, isPassive: true,
           desc: 'Passive — le monstre perd 3% ATK par invocation active chaque tour.', effect: 'death_aura' },
    },
    24: {
      a: { id: 'nec_choice_24a', name: 'Armée Infinie',            emoji: '♾️', unlockLevel: 24, cooldownTurns: 0, isPassive: true,
           desc: 'Le slot max d\'invocations passe à 5.', effect: 'expand_slots' },
      b: { id: 'nec_choice_24b', name: 'Invocation d\'Élite',      emoji: '⭐', unlockLevel: 24, cooldownTurns: 0, isPassive: true,
           desc: 'Slot max reste 3 mais chaque invocation a +80% ATK et +100% HP.', effect: 'elite_summons' },
    },
  },
  forgeur: {
    12: {
      a: { id: 'for_choice_12a', name: 'Tourelle Lourde',          emoji: '⚙️', unlockLevel: 12, cooldownTurns: 0, isPassive: true,
           desc: 'Remplace une tourelle par une version +80% ATK (compte pour 2 slots).', effect: 'heavy_turret' },
      b: { id: 'for_choice_12b', name: 'Essaim Mécanique',         emoji: '🔩', unlockLevel: 12, cooldownTurns: 0, isPassive: true,
           desc: 'Invoque 2 petites tourelles (15% ATK chacune) au lieu d\'une.', effect: 'swarm' },
    },
    15: {
      a: { id: 'for_choice_15a', name: 'Golem de Fer',             emoji: '🪨', unlockLevel: 15, cooldownTurns: 0, isPassive: true,
           desc: 'Tank mécanique qui absorbe les coups à ta place.', effect: 'iron_golem' },
      b: { id: 'for_choice_15b', name: 'Araignée Mécanique',       emoji: '🕷️', unlockLevel: 15, cooldownTurns: 0, isPassive: true,
           desc: 'Applique huile enflammée (brûlure 3 tours) à chaque attaque de tourelle.', effect: 'spider_burn' },
    },
    18: {
      a: { id: 'for_choice_18a', name: 'Récupération de Pièces',   emoji: '♻️', unlockLevel: 18, cooldownTurns: 0, isPassive: true,
           desc: 'Passive — chaque tourelle détruite redonne 1 slot disponible immédiatement.', effect: 'salvage' },
      b: { id: 'for_choice_18b', name: 'Blindage Renforcé',        emoji: '🛡️', unlockLevel: 18, cooldownTurns: 0, isPassive: true,
           desc: 'Toutes les tourelles absorbent 15% des dégâts que tu reçois.', effect: 'armor_plating' },
    },
    21: {
      a: { id: 'for_choice_21a', name: 'Salve Coordonnée',         emoji: '🎯', unlockLevel: 21, cooldownTurns: 4,
           desc: 'Toutes les tourelles ciblent le même mob simultanément ce tour.', effect: 'coordinated_fire' },
      b: { id: 'for_choice_21b', name: 'Canons Multiples',         emoji: '🔫', unlockLevel: 21, cooldownTurns: 0, isPassive: true,
           desc: 'Chaque tourelle a 30% de chance d\'attaquer 2× par tour.', effect: 'double_shot' },
    },
    24: {
      a: { id: 'for_choice_24a', name: 'Forteresse Mobile',        emoji: '🏰', unlockLevel: 24, cooldownTurns: 99,
           desc: 'Invoque un Golem Colossal (50% stats du monstre actuel) — 1×/combat.', effect: 'colossus' },
      b: { id: 'for_choice_24b', name: 'Armée de Fer',             emoji: '⚙️', unlockLevel: 24, cooldownTurns: 0, isPassive: true,
           desc: 'Slot max passe à 5 + toutes les tourelles gagnent +20% ATK permanent.', effect: 'iron_army' },
    },
  },
  // ─── INVOCATEUR ───────────────────────────────────────────────────────────
  invocateur: {
    12: {
      a: { id: 'inv_choice_12a', name: 'Synchronisation',       emoji: '🔗', unlockLevel: 12, cooldownTurns: 5,
           desc: 'Tes créatures copient ton prochain sort.', effect: 'sync_next_skill' },
      b: { id: 'inv_choice_12b', name: 'Instinct de Meute',     emoji: '🐾', unlockLevel: 12, cooldownTurns: 0, isPassive: true,
           desc: '+15% ATK pour chaque créature active (passif permanent).', effect: 'pack_instinct' },
    },
    15: {
      a: { id: 'inv_choice_15a', name: 'Transfert d\'Énergie',  emoji: '⚡', unlockLevel: 15, cooldownTurns: 5,
           desc: 'Sacrifie une créature → +50% ATK 3 tours.', effect: 'energy_transfer' },
      b: { id: 'inv_choice_15b', name: 'Régénération Liée',     emoji: '💚', unlockLevel: 15, cooldownTurns: 0, isPassive: true,
           desc: 'Tes créatures te soignent de 3% HP à chaque attaque.', effect: 'linked_regen' },
    },
    18: {
      a: { id: 'inv_choice_18a', name: 'Domination',           emoji: '👁️', unlockLevel: 18, cooldownTurns: 0, isPassive: true,
           desc: '30% chance de capturer automatiquement sans mode Capture.', effect: 'auto_capture' },
      b: { id: 'inv_choice_18b', name: 'Évolution Forcée',     emoji: '🧬', unlockLevel: 18, cooldownTurns: 0, isPassive: true,
           desc: 'Tes créatures gagnent +5% ATK permanent après chaque combat.', effect: 'forced_evolution' },
    },
    21: {
      a: { id: 'inv_choice_21a', name: 'Fusion',                emoji: '🌀', unlockLevel: 21, cooldownTurns: 6,
           desc: 'Combine 2 créatures en 1 plus puissante (+80% stats).', effect: 'fusion' },
      b: { id: 'inv_choice_21b', name: 'Essaim',                emoji: '👥', unlockLevel: 21, cooldownTurns: 5,
           desc: 'Invoque 2 copies temporaires d\'une créature pour 2 tours.', effect: 'swarm' },
    },
    24: {
      a: { id: 'inv_choice_24a', name: 'Collection Étendue',   emoji: '📦', unlockLevel: 24, cooldownTurns: 0, isPassive: true,
           desc: 'Capacité de collection passe à 8 créatures.', effect: 'extended_collection' },
      b: { id: 'inv_choice_24b', name: 'Maîtrise Totale',      emoji: '⭐', unlockLevel: 24, cooldownTurns: 0, isPassive: true,
           desc: 'Créatures maîtrisées ★5 ignorent complètement la DEF ennemie.', effect: 'total_mastery' },
    },
  },
  // ─── PALADIN ──────────────────────────────────────────────────────────────
  paladin: {
    12: {
      a: { id: 'pal_choice_12a', name: 'Renvoi de Force',       emoji: '🛡️', unlockLevel: 12, cooldownTurns: 0, isPassive: true, desc: 'Absorption (pal_2) renvoie 50% des dégâts absorbés au monstre.', effect: 'shield_reflect' },
      b: { id: 'pal_choice_12b', name: 'Auto-Soin Critique',    emoji: '💊', unlockLevel: 12, cooldownTurns: 0, isPassive: true, desc: 'Quand ta vie passe sous 30%, tu te soignes de 30% HP max (1×/combat).', effect: 'auto_heal_30' },
    },
    15: {
      a: { id: 'pal_choice_15a', name: 'Frappe d\'Exécution',   emoji: '⚔️', unlockLevel: 15, cooldownTurns: 0, isPassive: true, desc: 'Si le monstre a moins de 40% HP, tes dégâts augmentent jusqu\'à +50% selon ses HP restants.', effect: 'execute_scaling' },
      b: { id: 'pal_choice_15b', name: 'Touche Divine',         emoji: '✨', unlockLevel: 15, cooldownTurns: 0, isPassive: true, desc: 'Tous tes soins sont multipliés par ×1.30.', effect: 'heal_boost' },
    },
    18: {
      a: { id: 'pal_choice_18a', name: 'Frappe Sacrée',         emoji: '🔱', unlockLevel: 18, cooldownTurns: 0, isPassive: true, desc: 'Attaque basique fait ×1.3 et ignore +10 DEF — jamais esquivée.', effect: 'basic_attack_replace' },
      b: { id: 'pal_choice_18b', name: 'Bastion',               emoji: '🏰', unlockLevel: 18, cooldownTurns: 0, isPassive: true, desc: '1×/combat, si un coup devait te tuer, tu restes à 1 HP.', effect: 'bastion' },
    },
    21: {
      a: { id: 'pal_choice_21a', name: 'Contre-Crit',           emoji: '⚡', unlockLevel: 21, cooldownTurns: 0, isPassive: true, desc: '25% de chance de contre-attaquer pour 80% ATK après chaque coup reçu.', effect: 'crit_counter' },
      b: { id: 'pal_choice_21b', name: 'Sanctuaire',            emoji: '🌟', unlockLevel: 21, cooldownTurns: 0, isPassive: true, desc: 'Réduit tous les dégâts reçus de 15% en permanence.', effect: 'sanctuary' },
    },
    24: {
      a: { id: 'pal_choice_24a', name: 'Avatar de Foi',         emoji: '👼', unlockLevel: 24, cooldownTurns: 0, isPassive: true, desc: 'Tous tes dégâts de skills sont multipliés par ×1.25.', effect: 'faith_avatar' },
      b: { id: 'pal_choice_24b', name: 'Double Résurrection',   emoji: '🕊️', unlockLevel: 24, cooldownTurns: 0, isPassive: true, desc: 'Tu peux ressusciter 2 fois par combat au lieu d\'une.', effect: 'double_resurrection' },
    },
  },
  // ─── BERSERKER ────────────────────────────────────────────────────────────
  berserker: {
    12: {
      a: { id: 'brs_choice_12a', name: 'Accumulation de Rage',  emoji: '😤', unlockLevel: 12, cooldownTurns: 0, isPassive: true, desc: 'Chaque coup reçu empile la Frénésie : ATK +5% par stack.', effect: 'rage_stack' },
      b: { id: 'brs_choice_12b', name: 'Peau Épaisse',          emoji: '🐗', unlockLevel: 12, cooldownTurns: 0, isPassive: true, desc: 'Dégâts reçus ×0.80 mais ATK ×0.90 en permanence.', effect: 'thick_skin' },
    },
    15: {
      a: { id: 'brs_choice_15a', name: 'Soif de Sang Améliorée',emoji: '🩸', unlockLevel: 15, cooldownTurns: 0, isPassive: true, desc: 'Quand tu castes Soif de Sang (brs_4), le lifesteal gagne +15%.', effect: 'lifesteal_boost' },
      b: { id: 'brs_choice_15b', name: 'Rage Prolongée',        emoji: '🔥', unlockLevel: 15, cooldownTurns: 0, isPassive: true, desc: 'Quand tu castes Cri de Guerre (brs_1), la durée de rage augmente de +2 tours.', effect: 'rage_duration' },
    },
    18: {
      a: { id: 'brs_choice_18a', name: 'Combat Désespéré',      emoji: '💢', unlockLevel: 18, cooldownTurns: 0, isPassive: true, desc: 'Sous 25% HP, tes dégâts sont doublés.', effect: 'desperate_combat' },
      b: { id: 'brs_choice_18b', name: 'Endurance Brutale',     emoji: '💪', unlockLevel: 18, cooldownTurns: 0, isPassive: true, desc: 'HP max +20% mais DEF -15%.', effect: 'brutal_endurance' },
    },
    21: {
      a: { id: 'brs_choice_21a', name: 'Décapitation',          emoji: '🗡️', unlockLevel: 21, cooldownTurns: 0, isPassive: true, desc: 'Sur critique quand le monstre est sous 20% HP, 20% de chance d\'instakill.', effect: 'decapitate' },
      b: { id: 'brs_choice_21b', name: 'Tourbillon',            emoji: '🌪️', unlockLevel: 21, cooldownTurns: 0, isPassive: true, desc: 'L\'attaque basique touche aussi tous les autres mobs à 60% des dégâts.', effect: 'whirlwind' },
    },
    24: {
      a: { id: 'brs_choice_24a', name: 'Avatar de Rage',        emoji: '🌋', unlockLevel: 24, cooldownTurns: 0, isPassive: true, desc: 'Sous 15% HP, ATK ×2 et ignore toute DEF.', effect: 'rage_avatar' },
      b: { id: 'brs_choice_24b', name: 'Indestructible',        emoji: '🛡️', unlockLevel: 24, cooldownTurns: 0, isPassive: true, desc: 'Immunité à la réduction d\'ATK ennemie.', effect: 'unbreakable' },
    },
  },
  // ─── CHEVALIER DE LA MORT ─────────────────────────────────────────────────
  dk: {
    12: {
      a: { id: 'dk_choice_12a', name: 'Lame Vampirique',        emoji: '🩸', unlockLevel: 12, cooldownTurns: 0, isPassive: true, desc: 'Chaque frappe drain 10% des dégâts infligés en HP.', effect: 'vamp_blade' },
      b: { id: 'dk_choice_12b', name: 'Griffes de la Mort',     emoji: '💀', unlockLevel: 12, cooldownTurns: 0, isPassive: true, desc: 'Chaque frappe réduit l\'ATK du monstre de 5% (cumulable).', effect: 'death_grip' },
    },
    15: {
      a: { id: 'dk_choice_15a', name: 'Aura Amplifiée',         emoji: '🌑', unlockLevel: 15, cooldownTurns: 0, isPassive: true, desc: 'Quand tu castes Aura de Mort (dk_2), réduit aussi la DEF ennemie de 10%.', effect: 'aura_enhanced' },
      b: { id: 'dk_choice_15b', name: 'Pacte Renouvelé',        emoji: '🖤', unlockLevel: 15, cooldownTurns: 0, isPassive: true, desc: 'Quand tu castes Pacte Obscur (dk_4), son cooldown est réduit de 2.', effect: 'pact_renewed' },
    },
    18: {
      a: { id: 'dk_choice_18a', name: 'Drain par le Poison',    emoji: '☠️', unlockLevel: 18, cooldownTurns: 0, isPassive: true, desc: 'Si le poison tue un monstre, tu te soignes de 30% HP max.', effect: 'poison_kill_heal' },
      b: { id: 'dk_choice_18b', name: 'Armure Spectrale',       emoji: '👻', unlockLevel: 18, cooldownTurns: 0, isPassive: true, desc: '20% de chance d\'éviter complètement un coup.', effect: 'spectral_armor' },
    },
    21: {
      a: { id: 'dk_choice_21a', name: 'Faux de la Mort',        emoji: '🌙', unlockLevel: 21, cooldownTurns: 0, isPassive: true, desc: 'Ignore +25 DEF en permanence.', effect: 'scythe' },
      b: { id: 'dk_choice_21b', name: 'Renaissance Sombre',     emoji: '🌀', unlockLevel: 21, cooldownTurns: 0, isPassive: true, desc: '1×/combat, si tu tombes à 0 HP, 40% chance de revenir à 20% HP.', effect: 'dark_rebirth' },
    },
    24: {
      a: { id: 'dk_choice_24a', name: 'Seigneur des Ténèbres',  emoji: '👑', unlockLevel: 24, cooldownTurns: 0, isPassive: true, desc: 'Tous tes soins sont amplifiés de ×1.40.', effect: 'dark_lord' },
      b: { id: 'dk_choice_24b', name: 'Moisson d\'Âmes',        emoji: '⚫', unlockLevel: 24, cooldownTurns: 0, isPassive: true, desc: 'Chaque kill t\'accorde 1 tour d\'immunité.', effect: 'soul_harvest' },
    },
  },
  // ─── ÉLÉMENTALISTE ────────────────────────────────────────────────────────
  elementalist: {
    12: {
      a: { id: 'ele_choice_12a', name: 'Surchauffe',             emoji: '🔥', unlockLevel: 12, cooldownTurns: 0, isPassive: true, desc: 'Brûlure (ele_3) inflige ×1.25 mais tu reçois +5% de dégâts.', effect: 'overheat' },
      b: { id: 'ele_choice_12b', name: 'Gel Prolongé',           emoji: '❄️', unlockLevel: 12, cooldownTurns: 0, isPassive: true, desc: 'Gel (ele_1) et Blizzard (ele_4) durent 1 tour supplémentaire.', effect: 'frost_extend' },
    },
    15: {
      a: { id: 'ele_choice_15a', name: 'Tempête Maîtrisée',      emoji: '⚡', unlockLevel: 15, cooldownTurns: 0, isPassive: true, desc: 'Tes attaques AoE touchent tous les ennemis (plus d\'aléatoire).', effect: 'storm_mastered' },
      b: { id: 'ele_choice_15b', name: 'Conduit Élémentaire',    emoji: '🌌', unlockLevel: 15, cooldownTurns: 0, isPassive: true, desc: 'Chaque tour, un cooldown de skill élémentaire aléatoire est réduit de 1.', effect: 'elemental_conduit' },
    },
    18: {
      a: { id: 'ele_choice_18a', name: 'Explosion en Chaîne',    emoji: '💥', unlockLevel: 18, cooldownTurns: 0, isPassive: true, desc: 'Quand un monstre brûlé/gelé meurt, explose pour 50% ATK sur un autre ennemi.', effect: 'chain_explosion' },
      b: { id: 'ele_choice_18b', name: 'Bouclier Runique',       emoji: '🛡️', unlockLevel: 18, cooldownTurns: 0, isPassive: true, desc: 'Absorbe 25% de tous les dégâts reçus en permanence.', effect: 'mana_shield' },
    },
    21: {
      a: { id: 'ele_choice_21a', name: 'Catalyseur',             emoji: '🌊', unlockLevel: 21, cooldownTurns: 0, isPassive: true, desc: 'Quand tu castes Blizzard (ele_4), ajoute 50% des dégâts en bonus.', effect: 'catalyst' },
      b: { id: 'ele_choice_21b', name: 'Immunité Élémentaire',   emoji: '🔰', unlockLevel: 21, cooldownTurns: 0, isPassive: true, desc: 'Immunité à la réduction d\'ATK ennemie.', effect: 'elemental_immunity' },
    },
    24: {
      a: { id: 'ele_choice_24a', name: 'Avatar Élémentaire',     emoji: '✨', unlockLevel: 24, cooldownTurns: 0, isPassive: true, desc: '30% de chance que tes skills élémentaires ne consomment pas leur cooldown.', effect: 'element_avatar' },
      b: { id: 'ele_choice_24b', name: 'Singularité Permanente', emoji: '♾️', unlockLevel: 24, cooldownTurns: 0, isPassive: true, desc: 'Tu peux utiliser ta Singularité Totale (ultime) 2 fois par combat.', effect: 'singularity_permanent' },
    },
  },
  // ─── BARDE ────────────────────────────────────────────────────────────────
  bard: {
    12: {
      a: { id: 'brd_choice_12a', name: 'Crescendo',              emoji: '🎵', unlockLevel: 12, cooldownTurns: 0, isPassive: true, desc: 'Chaque tour sous buff ATK, le buff augmente de ×1.10.', effect: 'crescendo' },
      b: { id: 'brd_choice_12b', name: 'Mélodie Apaisante',      emoji: '💚', unlockLevel: 12, cooldownTurns: 0, isPassive: true, desc: 'Quand ta vie passe sous 40%, tu te soignes de 30% HP max (1×/combat).', effect: 'soothing_melody' },
    },
    15: {
      a: { id: 'brd_choice_15a', name: 'Chant de Guerre',        emoji: '🎺', unlockLevel: 15, cooldownTurns: 0, isPassive: true, desc: 'L\'ATK de ton allié PNJ est boostée par ton buff barde.', effect: 'war_chant' },
      b: { id: 'brd_choice_15b', name: 'Dissonance Amplifiée',   emoji: '🎶', unlockLevel: 15, cooldownTurns: 0, isPassive: true, desc: 'Chant des Sirènes (brd_6) réduit l\'ATK de 10% supplémentaires.', effect: 'dissonance_boost' },
    },
    18: {
      a: { id: 'brd_choice_18a', name: 'Symphonie Maudite',      emoji: '😵', unlockLevel: 18, cooldownTurns: 0, isPassive: true, desc: 'Discorde inflige des dégâts directs supplémentaires (20% ATK mob).', effect: 'cursed_symphony' },
      b: { id: 'brd_choice_18b', name: 'Présence Scénique',      emoji: '🌟', unlockLevel: 18, cooldownTurns: 0, isPassive: true, desc: '25% chance que le monstre rate complètement son attaque.', effect: 'stage_presence' },
    },
    21: {
      a: { id: 'brd_choice_21a', name: 'Requiem Amplifiée',      emoji: '🎻', unlockLevel: 21, cooldownTurns: 0, isPassive: true, desc: 'Requiem (brd_7) : 50% chance d\'instakill si le monstre a moins de 40% HP.', effect: 'requiem_boost' },
      b: { id: 'brd_choice_21b', name: 'Harmonie',               emoji: '🎼', unlockLevel: 21, cooldownTurns: 0, isPassive: true, desc: 'Le buff ATK se réinitialise partiellement quand il expire (1×/combat).', effect: 'harmony' },
    },
    24: {
      a: { id: 'brd_choice_24a', name: 'Maître des Cérémonies',  emoji: '👑', unlockLevel: 24, cooldownTurns: 0, isPassive: true, desc: 'Les cooldowns de tes skills bardiques sont réduits de 1.', effect: 'ceremony_master' },
      b: { id: 'brd_choice_24b', name: 'Voix du Destin',         emoji: '🌌', unlockLevel: 24, cooldownTurns: 99, desc: 'Force le monstre à passer son prochain tour (1×/combat).', effect: 'voice_of_fate' },
    },
  },
  // ─── ASSASSIN ─────────────────────────────────────────────────────────────
  assassin: {
    12: {
      a: { id: 'ass_choice_12a', name: 'Lames Empoisonnées',     emoji: '☠️', unlockLevel: 12, cooldownTurns: 0, isPassive: true, desc: 'Chaque frappe basique applique un poison de 5% HP max/tour (2 tours).', effect: 'poisoned_blades' },
      b: { id: 'ass_choice_12b', name: 'Réflexes Aiguisés',      emoji: '👁️', unlockLevel: 12, cooldownTurns: 0, isPassive: true, desc: '15% de chance d\'esquiver passivement chaque attaque ennemie.', effect: 'sharp_reflexes' },
    },
    15: {
      a: { id: 'ass_choice_15a', name: 'Frappe Précise',         emoji: '🎯', unlockLevel: 15, cooldownTurns: 0, isPassive: true, desc: 'Les critiques ignorent +20 DEF supplémentaires.', effect: 'precise_strike' },
      b: { id: 'ass_choice_15b', name: 'Ombre Persistante',      emoji: '🌑', unlockLevel: 15, cooldownTurns: 0, isPassive: true, desc: 'Disparition (ass_2) donne 2 charges d\'esquive au lieu d\'une.', effect: 'lingering_shadow' },
    },
    18: {
      a: { id: 'ass_choice_18a', name: 'Bourreau',               emoji: '💀', unlockLevel: 18, cooldownTurns: 0, isPassive: true, desc: 'Tes dégâts sont doublés contre les ennemis sous 30% HP.', effect: 'executioner' },
      b: { id: 'ass_choice_18b', name: 'Double Frappe',          emoji: '⚔️', unlockLevel: 18, cooldownTurns: 0, isPassive: true, desc: '20% de chance que ton attaque basique frappe deux fois.', effect: 'double_strike' },
    },
    21: {
      a: { id: 'ass_choice_21a', name: 'Assassin Maître',        emoji: '🗡️', unlockLevel: 21, cooldownTurns: 0, isPassive: true, desc: '+25% chance de coup critique.', effect: 'master_assassin' },
      b: { id: 'ass_choice_21b', name: 'Évasion Totale',         emoji: '💨', unlockLevel: 21, cooldownTurns: 0, isPassive: true, desc: 'Disparition esquive TOUS les mobs (pas juste le premier).', effect: 'total_evasion' },
    },
    24: {
      a: { id: 'ass_choice_24a', name: 'Avatar de l\'Ombre',     emoji: '🌙', unlockLevel: 24, cooldownTurns: 0, isPassive: true, desc: 'Mort Subite (ultime) a 90% de chance d\'instakill.', effect: 'shadow_avatar' },
      b: { id: 'ass_choice_24b', name: 'Sang Froid',             emoji: '❄️', unlockLevel: 24, cooldownTurns: 0, isPassive: true, desc: 'Chaque kill garantit un critique sur ta prochaine attaque basique.', effect: 'cold_blood' },
    },
  },
  // ─── RÔDEUR ───────────────────────────────────────────────────────────────
  ranger: {
    12: {
      a: { id: 'rng_choice_12a', name: 'Lien du Loup',           emoji: '🐺', unlockLevel: 12, cooldownTurns: 0, isPassive: true, desc: 'L\'ATK de ton loup est multipliée par ×1.30.', effect: 'wolf_bond' },
      b: { id: 'rng_choice_12b', name: 'Grande Meute',           emoji: '🐾', unlockLevel: 12, cooldownTurns: 0, isPassive: true, desc: 'Meute (rng_4) invoque 3 loups au lieu de 2.', effect: 'larger_pack' },
    },
    15: {
      a: { id: 'rng_choice_15a', name: 'Interception du Loup',   emoji: '🛡️', unlockLevel: 15, cooldownTurns: 0, isPassive: true, desc: 'Si le loup est actif, 20% de chance qu\'il intercepte un coup à ta place.', effect: 'wolf_intercept' },
      b: { id: 'rng_choice_15b', name: 'Régénération Sauvage',   emoji: '💚', unlockLevel: 15, cooldownTurns: 0, isPassive: true, desc: 'Chaque tour où le loup attaque, tu regagnes 5% HP max.', effect: 'wild_regen' },
    },
    18: {
      a: { id: 'rng_choice_18a', name: 'Symbiose',               emoji: '🌿', unlockLevel: 18, cooldownTurns: 0, isPassive: true, desc: 'Quand ton loup est actif, tu reçois 15% de dégâts en moins.', effect: 'symbiosis' },
      b: { id: 'rng_choice_18b', name: 'Prédateur',              emoji: '🦁', unlockLevel: 18, cooldownTurns: 0, isPassive: true, desc: 'Les dégâts de ton loup sont multipliés par ×1.30.', effect: 'predator' },
    },
    21: {
      a: { id: 'rng_choice_21a', name: 'Alpha Précoce',          emoji: '👑', unlockLevel: 21, cooldownTurns: 99, desc: 'Activé 1×/combat — ton loup passe immédiatement en mode Alpha (ATK ×5).', effect: 'early_alpha' },
      b: { id: 'rng_choice_21b', name: 'Familier Indestructible',emoji: '💎', unlockLevel: 21, cooldownTurns: 0, isPassive: true, desc: 'Si tu tombes à 0 HP et que le loup est actif, tu survives à 1 HP (1×/combat).', effect: 'indestructible_familiar' },
    },
    24: {
      a: { id: 'rng_choice_24a', name: 'Esprit de la Forêt',     emoji: '🌲', unlockLevel: 24, cooldownTurns: 0, isPassive: true, desc: 'Tu commences le combat avec 10% HP bonus.', effect: 'forest_spirit' },
      b: { id: 'rng_choice_24b', name: 'Chasse Coordonnée',      emoji: '🎯', unlockLevel: 24, cooldownTurns: 0, isPassive: true, desc: 'Tes dégâts sont multipliés par ×1.15 quand le loup est actif.', effect: 'coordinated_hunt' },
    },
  },
  // ─── CHASSEUR DE PRIMES ───────────────────────────────────────────────────
  bounty: {
    12: {
      a: { id: 'bnt_choice_12a', name: 'Œil de Mercenaire',      emoji: '🎯', unlockLevel: 12, cooldownTurns: 0, isPassive: true, desc: '+10% chance de coup critique sur les attaques basiques.', effect: 'merc_eye' },
      b: { id: 'bnt_choice_12b', name: 'Sac à Butin',            emoji: '💰', unlockLevel: 12, cooldownTurns: 0, isPassive: true, desc: '+20% or et loot gagné en combat.', effect: 'loot_bag' },
    },
    15: {
      a: { id: 'bnt_choice_15a', name: 'Contrat Renforcé',       emoji: '📜', unlockLevel: 15, cooldownTurns: 0, isPassive: true, desc: 'Tuer un élite ajoute automatiquement +1 loot bonus.', effect: 'reinforced_contract' },
      b: { id: 'bnt_choice_15b', name: 'Négociant Habile',       emoji: '🤝', unlockLevel: 15, cooldownTurns: 0, isPassive: true, desc: '-20% sur tous les prix des marchands.', effect: 'haggler' },
    },
    18: {
      a: { id: 'bnt_choice_18a', name: 'Chasseur de Boss',       emoji: '🏹', unlockLevel: 18, cooldownTurns: 0, isPassive: true, desc: '+30% dégâts contre les monstres nommés/élites.', effect: 'boss_hunter' },
      b: { id: 'bnt_choice_18b', name: 'Instinct de Survie',     emoji: '💪', unlockLevel: 18, cooldownTurns: 0, isPassive: true, desc: '20% chance que le coup fatal te laisse à 1 HP à la place.', effect: 'survival_instinct' },
    },
    21: {
      a: { id: 'bnt_choice_21a', name: 'Prime Légendaire',       emoji: '🌟', unlockLevel: 21, cooldownTurns: 0, isPassive: true, desc: 'Tuer un monstre nommé te rapporte ×3 or.', effect: 'legendary_bounty' },
      b: { id: 'bnt_choice_21b', name: 'Double Expertise',       emoji: '📈', unlockLevel: 21, cooldownTurns: 0, isPassive: true, desc: 'Expertise (bnt_7) donne +20% dégâts par kill (au lieu de +10%).', effect: 'expertise_double' },
    },
    24: {
      a: { id: 'bnt_choice_24a', name: 'Loot Élite Garanti',     emoji: '💎', unlockLevel: 24, cooldownTurns: 0, isPassive: true, desc: 'Les ennemis élites droppent toujours leur loot.', effect: 'elite_guaranteed_loot' },
      b: { id: 'bnt_choice_24b', name: 'Roi des Mercenaires',    emoji: '👑', unlockLevel: 24, cooldownTurns: 0, isPassive: true, desc: 'Tu peux utiliser ton ultime 2 fois par combat.', effect: 'merc_king' },
    },
  },
};

// ─── ZONES ────────────────────────────────────────────────────────────────────
export const ZONES = {
  forest: { name: "Forêt des Débuts",   emoji: "🌲", minLevel: 1,  lootRarities: ["common", "common", "rare"] },
  ruins:  { name: "Ruines Maudites",    emoji: "🏚️", minLevel: 4,  lootRarities: ["common", "rare", "rare", "epic"] },
  mines:  { name: "Mines Profondes",    emoji: "⛏️", minLevel: 7,  lootRarities: ["rare", "rare", "epic"] },
  castle: { name: "Château Maudit",     emoji: "🏰", minLevel: 10, lootRarities: ["rare", "epic", "epic", "legendary"] },
  dragon: { name: "Antre du Dragon",    emoji: "🌋", minLevel: 15, lootRarities: ["epic", "legendary", "legendary"] },
  abyss:  { name: "Les Abysses",        emoji: "🌊", minLevel: 20, lootRarities: ["epic", "epic", "legendary"] },
  void:   { name: "Le Néant Éternel",   emoji: "🌑", minLevel: 30, lootRarities: ["legendary", "legendary"] },
  void_primordial: { name: "Le Vide Primordial", emoji: "🌑", minLevel: 35, description: "Niveau 35+ — Tes invocations sont en danger", lootTier: "legendary", lootRarities: ["epic", "legendary"] },
  midas_kingdom:   { name: "Royaume de Midas",   emoji: "👑", minLevel: 50, description: "Niveau 50+ — Attention à ton or", lootTier: "legendary", lootRarities: ["epic", "legendary"] },
  beyond:          { name: "L'Au-delà",          emoji: "✨", minLevel: 75, description: "Niveau 75+ — La zone finale", lootTier: "legendary", lootRarities: ["legendary", "legendary"] },
};

// ─── MULTI-MOBS ───────────────────────────────────────────────────────────────
export const MULTI_MOB_CHANCES = {
  forest: { 1: 0.75, 2: 0.20, 3: 0.05 },
  ruins:  { 1: 0.65, 2: 0.25, 3: 0.10 },
  mines:  { 1: 0.55, 2: 0.30, 3: 0.15 },
  castle: { 1: 0.45, 2: 0.35, 3: 0.20 },
  dragon: { 1: 0.40, 2: 0.35, 3: 0.25 },
  abyss:  { 1: 0.30, 2: 0.40, 3: 0.30 },
  void:   { 1: 0.20, 2: 0.40, 3: 0.40 },
  void_primordial: { 1: 0.60, 2: 0.30, 3: 0.10 },
  midas_kingdom:   { 1: 0.65, 2: 0.25, 3: 0.10 },
  beyond:          { 1: 0.70, 2: 0.20, 3: 0.10 },
};

export function rollMobCount(zone) {
  const chances = MULTI_MOB_CHANCES[zone] || { 1: 1.0 };
  const roll = Math.random();
  let cumulative = 0;
  for (const [count, chance] of Object.entries(chances)) {
    cumulative += chance;
    if (roll < cumulative) return parseInt(count);
  }
  return 1;
}

export const LEGENDARY_DROP_CHANCE = {
  forest: 0, ruins: 0, mines: 0.01, castle: 0.03, dragon: 0.06, abyss: 0.1, void: 0.2,
  void_primordial: 0.25, midas_kingdom: 0.30, beyond: 0.35,
};

// ─── ZONE DROP RATES ─────────────────────────────────────────────────────────
export const ZONE_DROP_RATES = {
  forest: { drop_chance: 0.40, weights: { common: 85, rare: 15, epic: 0,  legendary: 0  } },
  ruins:  { drop_chance: 0.38, weights: { common: 75, rare: 25, epic: 0,  legendary: 0  } },
  mines:  { drop_chance: 0.35, weights: { common: 65, rare: 28, epic: 7,  legendary: 0  } },
  castle: { drop_chance: 0.32, weights: { common: 55, rare: 38, epic: 7,  legendary: 0  } },
  dragon: { drop_chance: 0.30, weights: { common: 40, rare: 40, epic: 16, legendary: 4  } },
  abyss:  { drop_chance: 0.28, weights: { common: 25, rare: 40, epic: 28, legendary: 7  } },
  void:   { drop_chance: 0.25, weights: { common: 10, rare: 33, epic: 43, legendary: 14 } },
  void_primordial: { drop_chance: 0.22, weights: { common: 5, rare: 30, epic: 45, legendary: 20 } },
  midas_kingdom:   { drop_chance: 0.20, weights: { common: 2, rare: 18, epic: 40, legendary: 40 } },
  beyond:          { drop_chance: 0.18, weights: { common: 0, rare: 10, epic: 35, legendary: 55 } },
};

const _RARITY_ORDER     = ['common', 'rare', 'epic', 'legendary'];
const _ELITE_DROP_KEYS  = new Set(['corrupted', 'mystic', 'frantic', 'precious']);

export function rollItemRarity(zone, dropMult = 1.0) {
  const cfg = ZONE_DROP_RATES[zone];
  if (!cfg || Math.random() >= cfg.drop_chance * dropMult) return null;
  const w = cfg.weights;
  const total = w.common + w.rare + w.epic + w.legendary;
  let roll = Math.random() * total;
  for (const r of _RARITY_ORDER) { roll -= w[r]; if (roll <= 0) return r; }
  return 'common';
}

export function rollItemRarityWithVariant(zone, variantKey = null, dropMult = 1.0) {
  const rarity = rollItemRarity(zone, dropMult);
  if (!rarity) return null;
  if (variantKey && _ELITE_DROP_KEYS.has(variantKey)) {
    const idx = _RARITY_ORDER.indexOf(rarity);
    if (idx < _RARITY_ORDER.length - 1) return _RARITY_ORDER[idx + 1];
  }
  return rarity;
}

export function getNamedBossLoot(zone) {
  const cfg = ZONE_DROP_RATES[zone];
  if (!cfg) return 'rare';
  const eligible = _RARITY_ORDER.slice(1).filter(r => cfg.weights[r] > 0);
  if (!eligible.length) return 'rare';
  const total = eligible.reduce((s, r) => s + cfg.weights[r], 0);
  let roll = Math.random() * total;
  for (const r of eligible) { roll -= cfg.weights[r]; if (roll <= 0) return r; }
  return 'rare';
}

// ─── VARIANTES ────────────────────────────────────────────────────────────────
export const VARIANTS = [
  { key: "normal",   label: null,        hpMult: 1.00, atkMult: 1.00, defMult: 1.00, lootBonus: 0,    xpMult: 1.0, chance: 0.50 },
  { key: "enraged",  label: "Enragé",    hpMult: 1.00, atkMult: 1.40, defMult: 1.00, lootBonus: 0.05, xpMult: 1.2, chance: 0.20 },
  { key: "mystique", label: "Mystique",  hpMult: 1.00, atkMult: 1.00, defMult: 1.40, lootBonus: 0.08, xpMult: 1.3, chance: 0.08 },
  { key: "colossal", label: "Colossal",  hpMult: 1.80, atkMult: 1.15, defMult: 1.00, lootBonus: 0.15, xpMult: 1.5, chance: 0.10 },
  { key: "swift",    label: "Rapide",    hpMult: 1.00, atkMult: 1.30, defMult: 0.85, lootBonus: 0,    xpMult: 1.1, chance: 0.08 },
  { key: "ancient",  label: "Ancien",    hpMult: 1.40, atkMult: 1.25, defMult: 1.25, lootBonus: 0.25, xpMult: 2.0, chance: 0.04 },
];

export const ELITE_VARIANTS = [
  { key: "corrupted", label: "Corrompu",   emoji: "☠️", hpMult: 1.5, atkMult: 1.3, defMult: 1.3, lootBonus: 0.3, xpMult: 2.5, chance: 0.05, fragsBonus: 0,  isElite: true },
  { key: "mystic",    label: "Mystique",   emoji: "🔮", hpMult: 1.0, atkMult: 1.0, defMult: 1.0, lootBonus: 0.5, xpMult: 2.0, chance: 0.04, fragsBonus: 5,  isElite: true, effectResist: 0.5 },
  { key: "frantic",   label: "Frénétique", emoji: "⚡", hpMult: 0.8, atkMult: 2.0, defMult: 1.0, lootBonus: 0.2, xpMult: 1.8, chance: 0.03, fragsBonus: 0,  isElite: true, doubleAtk: true },
  { key: "precious",  label: "Précieux",   emoji: "💎", hpMult: 0.7, atkMult: 1.0, defMult: 1.0, lootBonus: 1.0, xpMult: 1.5, chance: 0.03, fragsBonus: 10, isElite: true, lootGuaranteed: true },
];

export function pickVariant() {
  const r = Math.random();
  let cumul = 0;
  for (const v of VARIANTS) {
    cumul += v.chance;
    if (r < cumul) return v;
  }
  return VARIANTS[0];
}

export function pickVariantForLevel(playerLevel) {
  if (playerLevel >= 20) {
    const totalEliteChance = ELITE_VARIANTS.reduce((s, v) => s + v.chance, 0);
    if (Math.random() < totalEliteChance) {
      const r = Math.random() * totalEliteChance;
      let cumul = 0;
      for (const v of ELITE_VARIANTS) {
        cumul += v.chance;
        if (r < cumul) return v;
      }
    }
  }
  return pickVariant();
}

// ─── SCALING MONSTRES NOMMÉS ──────────────────────────────────────────────────
// monster_level augmente de 1 à CHAQUE kill, pour toujours, sans plafond — sur
// la durée de vie du serveur ça finit par exploser (1.08^level). Cap par zone :
// le niveau effectif ET le multiplicateur de stats sont tous les deux plafonnés.
export const NAMED_BOSS_CAPS = {
  forest: { maxLevel: 5,  hpMult: 1.5 },
  ruins:  { maxLevel: 8,  hpMult: 1.5 },
  mines:  { maxLevel: 12, hpMult: 1.5 },
  castle: { maxLevel: 18, hpMult: 1.5 },
  dragon: { maxLevel: 25, hpMult: 1.5 },
  abyss:  { maxLevel: 35, hpMult: 1.5 },
  void:   { maxLevel: 50, hpMult: 1.5 },
  void_primordial: { maxLevel: 15, hpMult: 1.5 },
  midas_kingdom:   { maxLevel: 20, hpMult: 1.5 },
  beyond:          { maxLevel: 25, hpMult: 1.5 },
};

export function getNamedMonsterStats(base, monsterLevel) {
  const cap = NAMED_BOSS_CAPS[base.zone_key] || { maxLevel: 5, hpMult: 1.5 };
  const cappedLevel = Math.min(monsterLevel, cap.maxLevel);
  const s = Math.min(Math.pow(1.08, cappedLevel - 1), cap.hpMult);
  return {
    hp:         Math.floor(base.hp * s),
    atk:        Math.floor(base.atk * s),
    def:        Math.floor(base.def * s),
    xp_reward:  Math.floor(base.xp_reward * s),
    gold_min:   Math.floor(base.gold_min * (1 + cappedLevel * 0.15)),
    gold_max:   Math.floor(base.gold_max * (1 + cappedLevel * 0.15)),
    loot_chance: Math.min(base.loot_chance + cappedLevel * 0.01, 0.95),
  };
}

const NAMED_EXTRA_TRAITS = ["double_attack", "enrage", "lifesteal", "counter", "atk_growth", "def_growth", "resurrection"];
export function getExtraTraitsForLevel(monsterLevel) {
  return NAMED_EXTRA_TRAITS.slice(0, Math.min(Math.floor(monsterLevel / 10), NAMED_EXTRA_TRAITS.length));
}

const NAMED_EXTRA_SKILLS = [
  { name: "Frappe Brutale",       emoji: "💥", dmgMult: 1.8, cooldown: 3 },
  { name: "Cri de Rage",          emoji: "😡", dmgMult: 2.0, cooldown: 4 },
  { name: "Explosion d'Énergie",  emoji: "⚡", dmgMult: 2.5, cooldown: 4 },
  { name: "Châtiment Divin",      emoji: "✨", dmgMult: 3.0, cooldown: 5 },
  { name: "Jugement Suprême",     emoji: "👑", dmgMult: 3.5, cooldown: 5 },
];
export function getExtraSkillsForLevel(monsterLevel) {
  return NAMED_EXTRA_SKILLS.slice(0, Math.min(Math.floor(monsterLevel / 5), NAMED_EXTRA_SKILLS.length));
}

export const RARITY = {
  common:    { label: "Commun",     emoji: "⚪", color: 0x95a5a6 },
  rare:      { label: "Rare",       emoji: "🔵", color: 0x3498db },
  epic:      { label: "Épique",     emoji: "🟣", color: 0x9b59b6 },
  legendary: { label: "Légendaire", emoji: "🟡", color: 0xf39c12 },
};

export const EFFECTS = {
  lifesteal:      { label: "Vol de Vie",        desc: (v) => `Restaure ${v}% des dégâts infligés en HP` },
  ignore_def:     { label: "Perce-Armure",      desc: (v) => `Ignore ${v}% de la DEF du monstre` },
  crit_bonus:     { label: "Critique+",         desc: (v) => `+${v}% de chance de coup critique` },
  poison:         { label: "Poison",            desc: (v) => `Inflige ${v} dégâts/tour pendant 3 tours` },
  regen:          { label: "Régénération",      desc: (v) => `Récupère ${v} HP après chaque victoire` },
  thorns:         { label: "Épines",            desc: (v) => `Renvoie ${v}% des dégâts reçus` },
  absorb:         { label: "Absorption",        desc: (v) => `Réduit les dégâts reçus de ${v}% une fois/combat` },
  enrage_self:    { label: "Frénésie",          desc: (v) => `ATK +${v}% quand HP < 30%` },
  crit_reduction: { label: "Anti-Crit",         desc: (v) => `Réduit les coups critiques reçus de ${v}%` },
  // ── Effets spécialisations (Niv.10+) ───────────────────────────────────────
  poison_boost:     { label: "Venin Amplifié",           desc: (v) => `Dégâts de poison +${v}%` },
  summon_power:     { label: "Maîtrise des Invocations", desc: (v) => `ATK invocations +${v}%` },
  elemental_amp:    { label: "Amplification Élémentaire",desc: (v) => `Sorts élémentaires +${v}% dégâts` },
  adaptive_armor:   { label: "Armure Adaptative",        desc: (v) => `DEF +${v}% quand HP < 50%` },
  heal_power:       { label: "Touche Guérisseuse",       desc: (v) => `Tous les soins +${v}%` },
  crit_devastation: { label: "Dévastation Critique",     desc: (v) => `Multiplicateur de critique +${v}%` },
  turret_power:     { label: "Surcharge Mécanique",      desc: (v) => `ATK tourelles +${v}%` },
  rage_fuel:        { label: "Carburant de Rage",        desc: (v) => `Réduit CD aléatoire de ${v} tour(s) par frappe` },
  soul_harvest:     { label: "Moisson d'Âmes",           desc: (v) => `+${v} HP soignés par kill` },
  mana_shield:      { label: "Bouclier de Mana",         desc: (v) => `25% chance d'absorber ${v}% des dégâts reçus` },
};

// ─── ENCHANTEMENTS (Gareth — /forge) ──────────────────────────────────────────
// Coût en or selon le type d'item et le nombre d'effets déjà présents (index =
// enchantments.length AVANT l'ajout). Max 4 enchantements par item.
export const ENCHANT_COSTS = {
  weapon:    [100000, 200000, 400000, 800000],
  armor:     [50000,  100000, 200000, 400000],
  accessory: [50000,  100000, 200000, 400000],
};
export const ENCHANT_MAX = 4;

// Pool complet des effets enchantables — un effet est tiré au hasard à chaque
// enchantement (peut se répéter sur le même item). `value` est une fraction
// (0.10 = +10%), convertie en points de pourcentage à la consommation pour
// rester cohérent avec le reste du système d'effets (voir getStatBonus/computeStats).
export const ENCHANT_EFFECTS = [
  // Offensifs
  { id: 'atk_boost',        label: 'Puissance',              value: 0.10, description: '+10% ATK' },
  { id: 'crit_chance',      label: 'Précision Critique',     value: 0.10, description: '+10% chance crit' },
  { id: 'crit_devastation', label: 'Dévastation',            value: 0.20, description: 'Plafond crit +0.2×' },
  { id: 'ignore_def',       label: 'Pénétration',            value: 0.10, description: 'Ignore 10% DEF' },
  { id: 'lifesteal',        label: 'Vol de Vie',             value: 0.08, description: '+8% lifesteal' },
  // soul_harvest est un soin FIXE (pas un %) — "+5" ici veut dire +5 HP par kill,
  // pas +5%. Valeur volontairement basse : les meilleurs items natifs donnent 20-30.
  { id: 'soul_harvest',     label: 'Moisson d\'Âmes',        value: 0.05, description: '+5 HP soignés par kill' },
  // Défensifs
  { id: 'def_boost',        label: 'Robustesse',             value: 0.10, description: '+10% DEF' },
  { id: 'hp_boost',         label: 'Vitalité',               value: 0.10, description: '+10% HP max' },
  { id: 'adaptive_armor',   label: 'Armure Adaptative',      value: 0.10, description: 'DEF +X% selon HP manquants' },
  { id: 'mana_shield',      label: 'Bouclier Runique',       value: 0.15, description: '25% chance d\'absorber 15% des dégâts reçus' },
  { id: 'heal_power',       label: 'Guérison',               value: 0.15, description: '+15% efficacité soins' },
  // Invocations
  { id: 'summon_power',     label: 'Maîtrise des Pactes',    value: 0.20, description: '+20% dégâts invocations' },
  { id: 'turret_power',     label: 'Surpuissance Mécanique', value: 0.20, description: '+20% dégâts tourelles' },
  // Élémentaires
  { id: 'elemental_amp',    label: 'Amplification',          value: 0.20, description: '+20% dégâts élémentaires' },
  { id: 'poison_boost',     label: 'Toxine',                 value: 0.25, description: '+25% dégâts poison' },
  // rage_fuel est un nombre de TOURS de CD (pas un %) — les items natifs valent
  // tous 1 tour ; 0.01 → ×100 = 1 tour via enchantBonus, pour rester à la même échelle.
  { id: 'rage_fuel',        label: 'Furie',                  value: 0.01, description: 'Réduit un CD aléatoire de 1 tour par frappe' },
];

// ─── AMÉLIORATION D'ITEMS (Gareth — /forge) ───────────────────────────────────
// Coût en or de la prochaine amélioration, selon le nombre d'améliorations déjà
// effectuées sur cette instance d'item — double à chaque palier (1000, 2000,
// 4000, 8000...).
export function getUpgradeCost(upgradeCount) {
  return 1000 * Math.pow(2, upgradeCount);
}

// Bonus aléatoire (en points de pourcentage) appliqué aux stats de base de
// l'item à chaque amélioration — entre 3 et 15 inclus.
export function rollUpgradeBonus() {
  return Math.floor(Math.random() * 13) + 3;
}

// Coût fixe pour remplacer un enchantement existant par un autre aléatoire.
export const EFFECT_CHANGE_COST = 2000;

// effect enchant → clé d'effet équivalente lue par getStatBonus/effectSum
// (crit_chance est l'alias enchantement de l'effet d'item 'crit_bonus').
const ENCHANT_EFFECT_ALIAS = { crit_chance: 'crit_bonus' };

// Somme, en points de pourcentage (× 100, cohérent avec effect_1_val/rolled_effect_val),
// des enchantements d'un item correspondant à effectKey.
function enchantBonus(item, effectKey) {
  if (!item?.enchantments?.length) return 0;
  let sum = 0;
  for (const e of item.enchantments) {
    const key = ENCHANT_EFFECT_ALIAS[e.effect] || e.effect;
    if (key === effectKey) sum += (e.value || 0) * 100;
  }
  return sum;
}

export const TRAITS = {
  none:          { label: null,                   desc: null },
  double_attack: { label: "Double Attaque",        desc: "Attaque deux fois si HP > 50%" },
  gold_steal:    { label: "Voleur",                desc: "Vole de l'or en vous touchant" },
  atk_growth:    { label: "Montée en Puissance",   desc: "ATK +10% à chaque tour" },
  high_def:      { label: "Osseux",                desc: "DEF très haute, vulnérable aux effets" },
  enrage:        { label: "Rage",                  desc: "ATK double quand HP < 50%" },
  atk_reduce:    { label: "Venin",                 desc: "Réduit votre ATK de 15% pendant 3 tours" },
  lifesteal:     { label: "Drain de Vie",          desc: "Récupère 25% des dégâts infligés" },
  counter:       { label: "Contre-Attaque",        desc: "Riposte si > 30 dégâts reçus" },
  resurrection:  { label: "Résurrection",          desc: "Revit à 30% HP une fois" },
  def_reduce:    { label: "Malédiction",           desc: "Réduit votre DEF de 20% dès le début" },
  def_growth:    { label: "Écailles",              desc: "DEF +10% à chaque tour" },
  fire_breath:   { label: "Souffle de Feu",        desc: "Attaque massive tous les 3 tours" },
  // ── Zones 30+ (Vide Primordial / Royaume de Midas / Au-delà) ───────────────
  // gold_steal_pct est DISTINCT de gold_steal (ci-dessus) : gold_steal vole un
  // montant fixe (~3-7 or), gold_steal_pct vole 5-15% de l'or ACTUEL du joueur —
  // même clé aurait changé le comportement des monstres gold_steal existants
  // dans toutes les autres zones.
  absorption_invoc:     { label: "Absorption",           desc: "Détruit une invocation active à chaque tour" },
  malediction_croissante:{ label: "Malédiction Croissante", desc: "ATK +10% cumulatif à chaque tour" },
  eradicator:            { label: "Éradicateur",          desc: "Détruit toutes les invocations au 1er tour" },
  gold_steal_pct:        { label: "Pillard",              desc: "Vole 5-15% de votre or à chaque attaque" },
  phase_shield:          { label: "Bouclier de Phase",    desc: "30% chance par tour d'annuler votre prochaine attaque" },
  regen_15:              { label: "Régénération",         desc: "Récupère 15% de ses HP max à chaque tour" },
  reflect_15:            { label: "Renvoi",               desc: "Renvoie 15% des dégâts reçus" },
  midas_king:            { label: "Toucher de Midas",     desc: "ATK +5% cumulatif à chaque tour" },
  transcendent_boss:     { label: "Transcendant",         desc: "Copie votre dernier sort utilisé contre vous" },
};

export function xpForNextLevel(level) {
  return Math.floor(100 * Math.pow(1.4, level - 1));
}

export function statGainOnLevelUp(cls) {
  return (
    { warrior: { atk: 3, def: 1, hp: 10 }, mage: { atk: 3, def: 1, hp: 8 }, archer: { atk: 2, def: 1, hp: 12 } }[cls] ||
    { atk: 2, def: 1, hp: 10 }
  );
}

// Alias — certains appelants (groupe/donjon/daily/quêtes) référencent ce nom.
// Retourne exactement les mêmes gains que statGainOnLevelUp pour rester cohérent
// avec la progression solo (attack.js).
export function getLevelUpStats(cls) {
  return statGainOnLevelUp(cls);
}

// Calcule XP/niveau/stats après un gain d'XP — fonction pure, ne touche PAS la DB.
// Utilisée pour harmoniser le level-up entre combat de groupe, donjon, daily et
// quêtes avec la logique déjà en place en solo (même xpForNextLevel/statGainOnLevelUp).
export function processLevelUp(player, xpGained) {
  // Garde-fou — un xpGained NaN (calcul de récompense cassé en amont) sinon
  // se propage dans currentXp et corrompt xp/atk/def/max_hp jusqu'à l'UPDATE DB.
  const safeXpGained = Number.isFinite(parseInt(xpGained))
    ? Math.max(0, parseInt(xpGained))
    : 0;
  let currentXp = parseInt(player.xp, 10) + safeXpGained;
  let currentLevel = parseInt(player.level, 10);
  let currentAtk = parseInt(player.atk, 10);
  let currentDef = parseInt(player.def, 10);
  let currentMaxHp = parseInt(player.max_hp, 10);
  const levelsGained = [];

  while (currentXp >= xpForNextLevel(currentLevel) && currentLevel < 100) {
    currentXp -= xpForNextLevel(currentLevel);
    currentLevel++;
    levelsGained.push(currentLevel);
    const gain = statGainOnLevelUp(player.class);
    currentAtk += gain.atk;
    currentDef += gain.def;
    currentMaxHp += gain.hp;
  }

  return {
    xp: Math.max(0, currentXp),
    level: currentLevel,
    atk: currentAtk,
    def: currentDef,
    max_hp: currentMaxHp,
    leveledUp: levelsGained.length > 0,
    levelsGained,
  };
}

// ─── PUISSANCE DES COMPÉTENCES ────────────────────────────────────────────────
export function skillPower(skillId, level) {
  const t = Math.min(level / 20, 1);
  const base = {
    // ── COMPÉTENCES DE BASE ───────────────────────────────────────────────
    w1: { mult: 2.5 + t * 0.5 },
    w2: { mult: 1.5, atkReduce: Math.floor(30 + t * 15) },
    w3: { mult: 1.8, absorb: Math.floor(50 + t * 20) },
    w4: { hits: 4, atkMult: 0.8 },
    w5: { mult: 3.0, threshold: 0.35 },
    w6: { mult: 5.0, immuneTurns: 2 },
    w_ult: { mult: 8.0, threshold: 0.5, immuneTurns: 3 },
    m1: { ignoreDef: Math.floor(25 + t * 30) },
    m2: { drain: Math.floor(15 + t * 15) },
    m3: { mult: 2.5, selfDmg: 10 },
    m4: { atkMult: 0.7 },
    m5: { familiarAtk: 0.5, turns: 3 },
    m6: { drainPct: 0.4 },
    m_ult: { mult: 8.0 },
    a1: { critMult: Math.min(1.8 + t * 0.2, 2.0) },
    a2: { poisonDmg: Math.floor(8 + t * 12) },
    a3: { hits: level >= 15 ? 3 : 2 },
    a4: { critMult: 3.0, ignoreDef: 60 },
    a5: { atkMult: 1.5 },
    a6: { hits: 10 },
    a_ult: { hits: 20, atkMult: 1.2 },
    // ── PALADIN ────────────────────────────────────────────────────────────
    pal_1: { mult: 1.0, healPct: 25 },
    pal_2: { absorbPct: 75, turns: 2 },
    pal_3: { healPct: 45 },
    pal_4: { mult: 2.0, threshold: 0.5 },
    pal_5: { reducePct: 40, turns: 3 },
    pal_6: { revivePct: 40 },
    pal_7: { baseMult: 0.5 },
    pal_ult: { mult: 7.0, immuneTurns: 3 },
    // ── BERSERKER ──────────────────────────────────────────────────────────
    brs_1: { atkBonus: 80, defMalus: 10, turns: 3 },
    brs_2: { mult: 2.5, selfDmgPct: 10 },
    brs_3: { hits: 4, atkMult: 0.9 },
    brs_4: { lifestealPct: 40, turns: 3 },
    brs_5: { factor: 1.5 },
    brs_6: { hits: 5 },
    brs_7: { turns: 2, atkMult: 3 },
    brs_ult: { pct: 0.9 },
    // ── CHEVALIER DE LA MORT ───────────────────────────────────────────────
    dk_1: { drainPct: 30 },
    dk_2: { poisonDmg: 15, turns: 3 },
    dk_3: { defReducePct: 45, turns: 4 },
    dk_4: { selfDmgPct: 15, atkMult: 3.0, turns: 2 },
    dk_5: { convertPct: 65, turns: 3 },
    dk_6: { drainPct: 35 },
    dk_7: { hits: 5, lifestealPct: 25 },
    dk_ult: { threshold: 0.45, drainPct: 0.75 },
    // ── NÉCROMANCIEN ───────────────────────────────────────────────────────
    nec_1:      { summonType: 'skeleton',     atkPct: 0.20 },
    nec_dmg1:   { invocMult: 0.40 },
    nec_2:      { summonType: 'dead_archer',  atkPct: 0.25 },
    nec_poison1:{ dmgPerInvoc: 2 },
    nec_3:      { summonType: 'black_knight', atkPct: 0.35 },
    nec_4:      { sacrificeMult: 1.5 },
    nec_poison2:{ curseDmgMult: 1.20, curseTurns: 4 },
    nec_dmg2:   { soulMult: 0.5 },
    nec_5:      { summonType: 'minor_lich',   atkPct: 0.30, debuffPct: 0.15 },
    nec_6:      { atkBuffPct: 0.30 },
    nec_7:      { mobAtkPct: 0.60, mobHpPct: 0.60 },
    nec_ult:    { ultMult: 1.5 },
    // ── FORGEUR DE COMBAT ──────────────────────────────────────────────────
    for_1:   { turretAtkPct: 0.25 },
    for_2:   { absorbPct: 40 },
    for_3:   { dmgMult: 2.0, turnsToExplode: 2 },
    for_4:   { healPct: 0.20 },
    for_5:   {},
    for_ult: { dmgPerTurret: 1.5 },
    // ── ÉLÉMENTALISTE ──────────────────────────────────────────────────────
    ele_1: { mult: 1.0 },
    ele_2: { minHits: 2, maxHits: 4, atkMult: 0.6 },
    ele_3: { mult: 1.2, burnDmg: 20, burnTurns: 4 },
    ele_4: { mult: 1.5, stunTurns: 2 },
    ele_5: { mult: 3.0 },
    ele_6: { mult: 4.0 },
    ele_7: { hits: 5, atkMult: 0.8 },
    ele_ult: { baseMult: 10.0 },
    // ── BARDE ─────────────────────────────────────────────────────────────
    brd_1: { atkBuff: 30, turns: 3 },
    brd_2: { missPct: 50, turns: 2 },
    brd_3: { healPct: 25 },
    brd_4: { atkBuff: 50, defBuff: 30, turns: 2 },
    brd_5: { selfDmgPct: 15, turns: 2 },
    brd_6: { atkReduce: 40, stunTurns: 2 },
    brd_7: { threshold: 0.4, instakillChance: 0.3, mult: 2.0 },
    brd_ult: {},
    // ── ASSASSIN ───────────────────────────────────────────────────────────
    ass_1: { critMult: 2.0, ignoreDef: 50 },
    ass_2: { counterMult: 1.5 },
    ass_3: { poisonDmg: 30, turns: 4 },
    ass_4: { instakillChance: 0.3, mult: 3.0 },
    ass_5: { hits: 4, atkMult: 0.7, critMult: 2.0 },
    ass_6: { threshold: 0.7, mult: 4.0 },
    ass_7: { turns: 3 },
    ass_ult: { mult: 6.0, instakillChance: 0.8 },
    // ── RÔDEUR ────────────────────────────────────────────────────────────
    rng_1: { wolfAtk: 0.25 },
    rng_2: { dmgBonus: 1.3 },
    rng_3: { wolfMult: 2 },
    rng_4: { extraWolves: 2, turns: 3 },
    rng_5: { critMult: 2.0 },
    rng_6: { defReduce: 0.5, wolfMult: 3 },
    rng_7: { wolfMult: 3, turns: 2 },
    rng_ult: { wolfAtk: 5 * 0.25, regenPct: 20, turns: 3 },
    // ── CHASSEUR DE PRIMES ─────────────────────────────────────────────────
    bnt_1: { goldBonus: 1.5, xpBonus: 1.5 },
    bnt_2: { defReduce: 25 },
    bnt_3: {},
    bnt_4: { mult: 2.0 },
    bnt_5: {},
    bnt_6: { goldMult: 3 },
    bnt_7: { dmgPerKill: 10 },
    bnt_ult: { mult: 5.0, instakillChance: 0.25 },
  };
  return base[skillId] || {};
}

const MAX_CRIT_MULT = 2.5;
const MAX_CRIT_MULT_DEVASTATION_CAP = 3.0; // plafond absolu, même avec crit_devastation

export function calcDamage(atk, def, options = {}) {
  const { ignoreDef = 0, isCrit = false, critMult = 1.5, targetCritReduction = 0, bypassCritCap = false, critDevastation = 0 } = options;
  // Garde-fou — un atk/def NaN ou undefined (valeur DB/état corrompue en amont)
  // se propage silencieusement en NaN dans tout le calcul sans jamais crasher,
  // affichant des "NaN dégâts" en combat au lieu d'échouer bruyamment.
  const safeAtk = Number.isFinite(parseInt(atk)) ? parseInt(atk) : 0;
  const safeDef = Number.isFinite(parseInt(def)) ? parseInt(def) : 0;
  const effectiveDef = Math.floor(safeDef * (1 - Math.min(ignoreDef, 100) / 100));
  const base = Math.max(1, safeAtk - Math.floor(effectiveDef / 2));
  const roll = base + Math.floor(Math.random() * Math.ceil(base * 0.3));
  if (isCrit) {
    // crit_devastation (item/enchant) relève le plafond de crit, sans jamais dépasser 3.0×.
    const cap = Math.min(MAX_CRIT_MULT + (critDevastation / 100), MAX_CRIT_MULT_DEVASTATION_CAP);
    const effectiveMult = bypassCritCap ? critMult : Math.min(critMult, cap);
    let dmg = Math.floor(roll * effectiveMult);
    if (targetCritReduction > 0) {
      dmg = Math.floor(dmg * (1 - Math.min(targetCritReduction / 100, 0.6)));
    }
    return Math.max(1, dmg);
  }
  return Math.max(1, roll);
}

// ─── DÉGÂTS MONSTRE → JOUEUR ───────────────────────────────────────────────────
// calcDamage() ci-dessus (def/2) reste utilisé pour joueur→monstre : inchangé.
// Pour monstre→joueur, un joueur en fin de partie peut stacker suffisamment de
// DEF (armure légendaire + enchantements def_boost + améliorations Forge —
// voir Partie 4 de l'audit) pour que atk - def/2 tombe à ≤0 sur TOUS les
// monstres, y compris les boss du Vide. calcDamage() plafonne alors chaque
// coup à 1 dégât en continu, rendant les monstres inoffensifs. calcMobDamage()
// garantit un plancher de 15% de l'ATK du monstre, quelle que soit la DEF —
// la DEF réduit toujours les dégâts (à 75% de son poids, un peu moins punitif
// que le def/2 de calcDamage) mais ne les annule jamais.
export function calcMobDamage(mobAtk, playerDef) {
  // Garde-fou — voir calcDamage() ci-dessus (même risque de NaN silencieux).
  const safeMobAtk = Number.isFinite(parseInt(mobAtk)) ? parseInt(mobAtk) : 0;
  const safePlayerDef = Number.isFinite(parseInt(playerDef)) ? parseInt(playerDef) : 0;
  const minDmg = Math.max(1, Math.floor(safeMobAtk * 0.15));
  const normalDmg = Math.max(minDmg, safeMobAtk - Math.floor(safePlayerDef * 0.75));
  const variance = 0.85 + Math.random() * 0.30;
  return Math.max(1, Math.floor(normalDmg * variance));
}

export function critChance(playerClass, critBonus = 0) {
  const cappedBonus = Math.min(critBonus, 50);
  return Math.min((playerClass === "archer" ? 0.2 : 0.1) + cappedBonus / 100, 0.65);
}

export function getStatBonus(weapon, armor, effectKey, accessory = null) {
  let val = 0;
  for (const item of [weapon, armor, accessory]) {
    if (!item) continue;
    if (item.effect_1 === effectKey && item.rolled_effect_val) val += item.rolled_effect_val;
    if (item.effect_2 === effectKey && item.effect_2_val)      val += item.effect_2_val;
    if (item.effect_3 === effectKey && item.effect_3_val)      val += item.effect_3_val;
    val += enchantBonus(item, effectKey);
  }
  return val;
}

export function computeStats(player, weapon, armor, accessory = null) {
  const n = (v) => parseInt(v, 10) || 0;
  const items = [weapon, armor, accessory];
  const effectSum = (key) => items.reduce((sum, item) => {
    if (!item) return sum;
    let v = 0;
    if (item.effect_1 === key) v += n(item.rolled_effect_val ?? item.effect_1_val);
    if (item.effect_2 === key) v += n(item.effect_2_val);
    if (item.effect_3 === key) v += n(item.effect_3_val);
    v += enchantBonus(item, key);
    return sum + v;
  }, 0);
  // Enchantements atk_boost/def_boost/hp_boost — bonus % multiplicatif global,
  // appliqué après tous les bonus plats (base + équipement).
  const enchantMult = (key) => 1 + items.reduce((sum, item) => sum + enchantBonus(item, key) / 100, 0);

  const flatAtk = n(player.atk)
    + n(weapon?.atk_bonus)    + n(weapon?.rolled_atk)
    + n(armor?.atk_bonus)     + n(armor?.rolled_atk)
    + n(accessory?.atk_bonus) + n(accessory?.rolled_atk);
  const flatDef = n(player.def)
    + n(weapon?.def_bonus)    + n(weapon?.rolled_def)
    + n(armor?.def_bonus)     + n(armor?.rolled_def)
    + n(accessory?.def_bonus) + n(accessory?.rolled_def);
  const flatMaxHp = n(player.max_hp)
    + n(weapon?.hp_bonus)    + n(weapon?.rolled_hp)
    + n(armor?.hp_bonus)     + n(armor?.rolled_hp)
    + n(accessory?.hp_bonus) + n(accessory?.rolled_hp);

  return {
    atk: Math.floor(flatAtk * enchantMult('atk_boost')),
    def: Math.floor(flatDef * enchantMult('def_boost')),
    maxHp: Math.floor(flatMaxHp * enchantMult('hp_boost')),
    critReduction:   Math.min(effectSum('crit_reduction'), 60),
    poisonBoost:     effectSum('poison_boost'),
    summonPower:     effectSum('summon_power'),
    elementalAmp:    effectSum('elemental_amp'),
    adaptiveArmor:   effectSum('adaptive_armor'),
    healPower:       effectSum('heal_power'),
    critDevastation: effectSum('crit_devastation'),
    turretPower:     effectSum('turret_power'),
    rageFuel:        effectSum('rage_fuel'),
    soulHarvest:     effectSum('soul_harvest'),
    manaShield:      effectSum('mana_shield'),
  };
}

// ─── SCALING DYNAMIQUE DES MONSTRES ────────────────────────────────────────────
// Ne touche jamais les stats de base en DB — calculé à la volée à chaque combat
// à partir de la puissance réelle du joueur (équipement inclus). Plus un joueur
// est fort dans une zone, plus les monstres de cette zone deviennent résistants
// et dangereux, pour éviter qu'un stuff haut niveau ne trivialise le contenu.
//
// playerStats doit être le retour de computeStats() — { atk, maxHp, ... }, PAS
// { atk, hp } comme le suggérerait une lecture naïve : computeStats() nomme son
// champ `maxHp`. Fallback sur `.hp` accepté pour tolérer un objet construit à
// la main (tests, futurs appelants).
export function computeMobScaling(playerStats, zoneKey) {
  const atk = playerStats.atk || 0;
  const hp = playerStats.maxHp ?? playerStats.hp ?? 0;

  // Score de puissance du joueur (combinaison ATK et HP) — actuellement non
  // utilisé pour la sélection de palier (voir plus bas, comparaison sur `atk`
  // brut uniquement, conforme aux seuils/tests définis), conservé pour un futur
  // raffinement qui pondérerait aussi les HP.
  const powerScore = atk + Math.floor(hp / 10);

  // Seuils et multiplicateurs par zone
  const ZONE_SCALING = {
    forest:         { thresholds: [], mults: [] }, // pas de scaling
    ruins:          { thresholds: [], mults: [] }, // pas de scaling
    mines:          { thresholds: [], mults: [] }, // pas de scaling
    castle:         { thresholds: [150], mults: [{ hp: 1.3, atk: 1.2 }] },
    dragon:         { thresholds: [200], mults: [{ hp: 1.4, atk: 1.3 }] },
    abyss: {
      thresholds: [150, 250, 400],
      mults: [
        { hp: 1.5, atk: 1.4 },
        { hp: 2.0, atk: 1.8 },
        { hp: 2.5, atk: 2.2 },
      ]
    },
    void: {
      thresholds: [200, 350, 550],
      mults: [
        { hp: 1.5, atk: 1.4 },
        { hp: 2.0, atk: 1.8 },
        { hp: 3.0, atk: 2.5 },
      ]
    },
    void_primordial: {
      thresholds: [300, 500, 750],
      mults: [
        { hp: 1.5, atk: 1.4 },
        { hp: 2.5, atk: 2.0 },
        { hp: 3.5, atk: 3.0 },
      ]
    },
    midas_kingdom: {
      thresholds: [400, 600, 900],
      mults: [
        { hp: 1.5, atk: 1.4 },
        { hp: 2.5, atk: 2.0 },
        { hp: 4.0, atk: 3.5 },
      ]
    },
    beyond: {
      thresholds: [500, 800, 1200],
      mults: [
        { hp: 1.5, atk: 1.4 },
        { hp: 3.0, atk: 2.5 },
        { hp: 5.0, atk: 4.0 },
      ]
    },
  };

  const zoneConfig = ZONE_SCALING[zoneKey];
  if (!zoneConfig || !zoneConfig.thresholds.length) {
    return { hp: 1.0, atk: 1.0, tier: 0 };
  }

  // Trouve le tier applicable
  let tier = 0;
  for (let i = 0; i < zoneConfig.thresholds.length; i++) {
    if (atk >= zoneConfig.thresholds[i]) {
      tier = i + 1;
    }
  }

  if (tier === 0) return { hp: 1.0, atk: 1.0, tier: 0 };

  const mult = zoneConfig.mults[tier - 1];
  return { hp: mult.hp, atk: mult.atk, tier };
}

export function getAvailableSkills(playerClass, level) {
  return (SKILLS[playerClass] || []).filter((s) => s.unlockLevel <= level);
}

// Pénalité XP si le monstre est > 5 niveaux en dessous du joueur
export function xpPenaltyMult(playerLevel, monsterMinLevel) {
  const diff = playerLevel - monsterMinLevel;
  return diff > 5 ? 0.5 : 1.0;
}

// Attaques illimitées — on garde attacks_used pour les stats mais sans limite
export const ATTACKS_PER_HOUR = 999;
export function nextResetMs(player) {
  return new Date(player.last_attack_reset).getTime() + 3600000 - Date.now();
}
export function formatMs(ms) {
  const m = Math.floor(ms / 60000), s = Math.floor((ms % 60000) / 1000);
  return `${m}m ${s}s`;
}
export function hpBar(current, max, length = 10) {
  // Garde-fou — max=0 donnait Infinity (current/0), et "█".repeat(Infinity)
  // lève RangeError: Invalid count value (crash), pas juste un affichage faux.
  const safeCurrent = Number.isFinite(current) ? current : 0;
  const safeMax = Math.max(1, Number.isFinite(max) ? max : 1);
  const pct = Math.max(0, Math.min(1, safeCurrent / safeMax));
  const filled = Math.floor(pct * length);
  return "█".repeat(filled) + "░".repeat(Math.max(0, length - filled));
}
export function xpBar(xp, xpNext, length = 10) {
  // Même garde-fou que hpBar() — xpNext=0 donnait Infinity et un crash repeat().
  const safeXp = Number.isFinite(xp) ? xp : 0;
  const safeXpNext = Math.max(1, Number.isFinite(xpNext) ? xpNext : 1);
  const pct = Math.max(0, Math.min(1, safeXp / safeXpNext));
  const filled = Math.floor(pct * length);
  return "▰".repeat(filled) + "▱".repeat(Math.max(0, length - filled));
}

export function formatItemEffects(item) {
  const lines = [];
  const val1 = item.rolled_effect_val ?? item.effect_1_val;
  if (item.effect_1 && val1 && EFFECTS[item.effect_1])
    lines.push(`✦ ${EFFECTS[item.effect_1].desc(val1)}`);
  if (item.effect_2 && item.effect_2_val && EFFECTS[item.effect_2])
    lines.push(`✦ ${EFFECTS[item.effect_2].desc(item.effect_2_val)}`);
  if (item.effect_3 && item.effect_3_val && EFFECTS[item.effect_3])
    lines.push(`✦ ${EFFECTS[item.effect_3].desc(item.effect_3_val)}`);
  return lines.join("\n") || null;
}

export const COUNTRIES = [
  { code: "FR",    label: "🇫🇷 France" },
  { code: "BE",    label: "🇧🇪 Belgique" },
  { code: "CH",    label: "🇨🇭 Suisse" },
  { code: "CA",    label: "🇨🇦 Canada" },
  { code: "US",    label: "🇺🇸 États-Unis" },
  { code: "GB",    label: "🇬🇧 Royaume-Uni" },
  { code: "DE",    label: "🇩🇪 Allemagne" },
  { code: "ES",    label: "🇪🇸 Espagne" },
  { code: "IT",    label: "🇮🇹 Italie" },
  { code: "OTHER", label: "🌍 Autre" },
];

// ─── SPRITES ─────────────────────────────────────────────────────────────────
export const SPRITES = {
  classes: {
    guerrier:       'assets/classes/warrior.png',
    mage:           'assets/classes/mage.png',
    archer:         'assets/classes/archer.png',
    paladin:        'assets/classes/paladin.png',
    // Sprites non encore disponibles — getSpriteAttachment retourne null silencieusement
    berserker:      'assets/classes/berserker.png',
    chevalier_mort: 'assets/classes/death_knight.png',
    necromancien:   'assets/classes/necromancer.png',
    elementaliste:  'assets/classes/elementalist.png',
    barde:          'assets/classes/bard_final.png',
    assassin:       'assets/classes/assassin.png',
    rodeur:         'assets/classes/ranger.png',
    chasseur:       'assets/classes/bounty_hunter.png',
    forgeur:        'assets/classes/engineer.png',
    invocateur:     'assets/classes/summoner.png',
  },
  npcs: {
    // Fichiers réels dans assets/PNJ/
    gareth:    'assets/PNJ/gareth.png',
    mira:      'assets/PNJ/mira.png',
    seraphina: 'assets/PNJ/seraphina.png',
    eldric:    'assets/PNJ/eldric.png',
    zoltan:    'assets/PNJ/zoltan.png',
    // Aventuriers NPC — sprites à venir
    aldric:    null,
    seila:     null,
    morvyn:    null,
  },
  monsters: {
    'Gobelin':            'assets/monsters/goblin.png',
    'Araignée Géante':    'assets/monsters/giant_spider.png',
    'Fantôme':            'assets/monsters/ghost.png',
    'Squelette':          'assets/monsters/skeleton_warrior.png',
    'Troll des Cavernes': 'assets/monsters/forest_troll.png',
    'Chevalier Noir':     'assets/monsters/dark_knight.png',
    'Dragon Rouge':       'assets/monsters/dragon_whelp.png',
    'Démon des Abysses':  'assets/monsters/demon.png',
    'Liche Ancienne':     'assets/monsters/ancient_lich.png',
    'Spectre du Néant':   'assets/monsters/void_beast.png',
  },
  bosses: {
    'Seigneur Dragon': 'assets/bosses/dragon_lord.png',
    'Roi Démon':       'assets/bosses/demon_king.png',
    'Roi Liche':       'assets/bosses/lich_king.png',
  },
};

// ─── CONFIG DONJONS ──────────────────────────────────────────────────────────
export const DUNGEON_CONFIG = {
  forest: {
    name: 'Caverne Oubliée',
    zone_key: 'forest',
    rooms: 5,
    boss: { name: 'Roi Gobelin',          hp: 500,   atk: 25,  def: 10,  skill: 'Cri de Guerre — ATK joueur -20% pendant 2 tours' },
    exclusive_item: 'Couronne du Roi Gobelin',
    xp_mult: 2.0,
    min_level: 1,
  },
  ruins: {
    name: 'Crypte Maudite',
    zone_key: 'ruins',
    rooms: 5,
    boss: { name: 'Archimage Déchu',      hp: 800,   atk: 40,  def: 15,  skill: 'Nova Arcanique — 3× dégâts' },
    exclusive_item: 'Grimoire de l\'Archimage',
    xp_mult: 2.5,
    min_level: 4,
  },
  mines: {
    name: 'Profondeurs Infernales',
    zone_key: 'mines',
    rooms: 5,
    boss: { name: 'Golem de Pierre',      hp: 1200,  atk: 55,  def: 30,  skill: 'Séisme — skip tour joueur' },
    exclusive_item: 'Peau de Golem',
    xp_mult: 3.0,
    min_level: 7,
  },
  castle: {
    name: 'Trône des Condamnés',
    zone_key: 'castle',
    rooms: 5,
    boss: { name: 'Seigneur des Cendres', hp: 2000,  atk: 80,  def: 40,  skill: 'Flammes — brûlure 5 tours' },
    exclusive_item: 'Cendres du Seigneur',
    xp_mult: 3.5,
    min_level: 10,
  },
  dragon: {
    name: 'Antre du Dragon Ancien',
    zone_key: 'dragon',
    rooms: 5,
    boss: { name: 'Dragon Ancien',        hp: 4000,  atk: 120, def: 60,  skill: 'Souffle — 50% HP actuels' },
    exclusive_item: 'Écaille du Dragon Ancien',
    xp_mult: 4.0,
    min_level: 15,
  },
  abyss: {
    name: 'Abîme Sans Fond',
    zone_key: 'abyss',
    rooms: 5,
    boss: { name: 'Seigneur Démon',       hp: 8000,  atk: 180, def: 80,  skill: 'Apocalypse — 70% HP actuels' },
    exclusive_item: 'Trident Démoniaque',
    xp_mult: 5.0,
    min_level: 20,
  },
  void: {
    name: 'Cœur du Néant',
    zone_key: 'void',
    rooms: 5,
    boss: { name: 'Entité du Vide',       hp: 15000, atk: 300, def: 150, skill: 'Annihilation — 20% chance instakill' },
    exclusive_item: 'Fragment d\'Éternité',
    xp_mult: 6.0,
    min_level: 30,
  },
  void_primordial: {
    name: 'Abîsse du Vide',
    zone_key: 'void_primordial',
    rooms: 5,
    boss: { name: "L'Éradicateur du Vide", hp: 8000,  atk: 380, def: 150, skill: 'Éradication — détruit toutes les invocations actives' },
    exclusive_item: 'Noyau du Vide Primordial',
    xp_mult: 7.0,
    min_level: 35,
  },
  midas_kingdom: {
    name: 'Palais de Midas',
    zone_key: 'midas_kingdom',
    rooms: 5,
    boss: { name: 'Roi de Midas',          hp: 12000, atk: 480, def: 200, skill: 'Toucher Doré — vole un item équipé en cas de victoire' },
    exclusive_item: 'Couronne du Roi de Midas',
    xp_mult: 8.0,
    min_level: 50,
  },
  beyond: {
    name: 'Le Sanctuaire Final',
    zone_key: 'beyond',
    rooms: 5,
    boss: { name: 'Le Transcendant',       hp: 18000, atk: 600, def: 250, skill: 'Transcendance — régénère 15% HP et renvoie 15% des dégâts chaque tour' },
    exclusive_item: 'Éclat de Transcendance',
    xp_mult: 9.0,
    min_level: 75,
  },
};

export const SPECIAL_DUNGEONS = [
  {
    name: 'Tour de l\'Éternité',
    zone_key: 'special',
    rooms: 10,
    boss: { name: 'Gardien Éternel',  hp: 20000, atk: 250, def: 120, skill: 'Temps Figé — skip 2 tours' },
    exclusive_item: 'Anneau du Temps',
    xp_mult: 8.0,
    available_days: [1, 4], // lundi, jeudi
    min_level: 1,
  },
  {
    name: 'Abîme des Légendes',
    zone_key: 'special',
    rooms: 10,
    boss: { name: 'Légende Oubliée', hp: 25000, atk: 300, def: 150, skill: 'Jugement Final — 80% HP actuels' },
    exclusive_item: 'Lame des Légendes',
    xp_mult: 10.0,
    available_days: [2, 5], // mardi, vendredi
    min_level: 1,
  },
];

// Retourne { files, thumbnailUrl } — jamais de crash si fichier manquant.
// filename = nom propre utilisé dans Discord (ex: 'gareth.png')
export function getSpriteAttachment(relativePath, filename) {
  if (!relativePath) return { files: [], thumbnailUrl: null };
  const fullPath = path.join(process.cwd(), relativePath);
  if (!fs.existsSync(fullPath)) return { files: [], thumbnailUrl: null };
  return {
    files: [new AttachmentBuilder(fullPath, { name: filename })],
    thumbnailUrl: `attachment://${filename}`,
  };
}

// ─── MÉTIERS ──────────────────────────────────────────────────────────────────
export const PROFESSIONS = {
  warrior:     { name: 'Forgeron de Guerre',       emoji: '⚒️', color: 0xe74c3c },
  paladin:     { name: 'Forgeron Sacré',            emoji: '✨', color: 0xf1c40f },
  berserker:   { name: 'Forgeron de Sang',          emoji: '🩸', color: 0xc0392b },
  dk:          { name: 'Forgeron des Ténèbres',     emoji: '💀', color: 0x2c3e50 },
  mage:        { name: 'Enchanteur',                emoji: '🔮', color: 0x9b59b6 },
  necro:       { name: 'Nécro-Enchanteur',          emoji: '☠️', color: 0x6c3483 },
  elementalist:{ name: 'Enchanteur Élémentaire',    emoji: '🌪️', color: 0x2980b9 },
  bard:        { name: 'Enchanteur Harmonique',     emoji: '🎵', color: 0x1abc9c },
  archer:      { name: 'Artificier',                emoji: '⚙️', color: 0x27ae60 },
  assassin:    { name: 'Artificier des Ombres',     emoji: '🗡️', color: 0x1a252f },
  ranger:      { name: 'Artificier Naturel',        emoji: '🌿', color: 0x229954 },
  bounty:      { name: 'Artificier de Chasse',      emoji: '💰', color: 0xd4ac0d },
  forgeur:     { name: 'Ingénieur de Combat',       emoji: '🔧', color: 0xe67e22 },
};

export const MONSTER_MATERIALS = {
  'Gobelin':           'Croc de Gobelin',
  'Araignée Géante':   'Toile Venimeuse',
  'Fantôme':           'Essence Spectrale',
  'Squelette':         'Os Maudit',
  'Troll des Cavernes':'Peau de Troll',
  'Chevalier Noir':    'Acier Maudit',
  'Dragon Rouge':      'Écaille de Dragon',
  'Archidémon':        'Corne de Démon',
  'Liche Ancienne':    'Cristal d\'Âme',
  'Seigneur du Néant': 'Fragment du Vide',
};

export function getProfessionXpRequired(level) {
  return Math.floor(100 * Math.pow(1.3, level - 1));
}

export function getProfessionFromClass(playerClass, specialization) {
  return PROFESSIONS[specialization || playerClass]?.name || null;
}

export const RECIPES = {
  'Forgeron de Guerre': [
    { level: 1,  name: 'Épée de Fer',              materials: { 'Croc de Gobelin': 3, 'Os Maudit': 2 } },
    { level: 5,  name: 'Hache de Guerre',           materials: { 'Peau de Troll': 2, 'Acier Maudit': 1 } },
    { level: 10, name: 'Lame du Berserker',         materials: { 'Acier Maudit': 3, 'Corne de Démon': 1 } },
    { level: 20, name: 'Épée du Dragon',            materials: { 'Écaille de Dragon': 3, 'Cristal d\'Âme': 1 } },
  ],
  'Forgeron Sacré': [
    { level: 1,  name: 'Bouclier de Foi',           materials: { 'Os Maudit': 2, 'Essence Spectrale': 1 } },
    { level: 5,  name: 'Armure Sacrée',             materials: { 'Peau de Troll': 3, 'Essence Spectrale': 2 } },
    { level: 10, name: 'Casque du Paladin',         materials: { 'Acier Maudit': 2, 'Cristal d\'Âme': 1 } },
    { level: 20, name: 'Armure Divine',             materials: { 'Corne de Démon': 2, 'Fragment du Vide': 1 } },
  ],
  'Forgeron de Sang': [
    { level: 1,  name: 'Lame Sanglante',            materials: { 'Croc de Gobelin': 4, 'Toile Venimeuse': 2 } },
    { level: 5,  name: 'Hache Brutale',             materials: { 'Peau de Troll': 2, 'Os Maudit': 3 } },
    { level: 10, name: 'Épaulières du Berserker',   materials: { 'Acier Maudit': 3, 'Corne de Démon': 2 } },
    { level: 20, name: 'Armure du Chaos',           materials: { 'Fragment du Vide': 2, 'Corne de Démon': 3 } },
  ],
  'Forgeron des Ténèbres': [
    { level: 1,  name: 'Lame Maudite',              materials: { 'Os Maudit': 3, 'Essence Spectrale': 2 } },
    { level: 5,  name: 'Armure des Morts',          materials: { 'Os Maudit': 5, 'Acier Maudit': 2 } },
    { level: 10, name: 'Faux du Chevalier',         materials: { 'Cristal d\'Âme': 2, 'Acier Maudit': 3 } },
    { level: 20, name: 'Armure du Néant',           materials: { 'Fragment du Vide': 3, 'Cristal d\'Âme': 2 } },
  ],
  'Enchanteur': [
    { level: 1,  name: 'Bâton de Bois',             materials: { 'Essence Spectrale': 2, 'Croc de Gobelin': 2 } },
    { level: 5,  name: 'Orbe Magique',              materials: { 'Essence Spectrale': 3, 'Toile Venimeuse': 2 } },
    { level: 10, name: 'Grimoire Ancien',            materials: { 'Cristal d\'Âme': 1, 'Acier Maudit': 2 } },
    { level: 20, name: 'Bâton de l\'Apocalypse',    materials: { 'Fragment du Vide': 2, 'Cristal d\'Âme': 3 } },
  ],
  'Nécro-Enchanteur': [
    { level: 1,  name: 'Sceptre des Morts',         materials: { 'Os Maudit': 4, 'Essence Spectrale': 2 } },
    { level: 5,  name: 'Couronne Funèbre',           materials: { 'Os Maudit': 3, 'Cristal d\'Âme': 1 } },
    { level: 10, name: 'Tome des Âmes',              materials: { 'Cristal d\'Âme': 3, 'Fragment du Vide': 1 } },
    { level: 20, name: 'Bâton de la Liche',          materials: { 'Fragment du Vide': 3, 'Cristal d\'Âme': 3 } },
  ],
  'Enchanteur Élémentaire': [
    { level: 1,  name: 'Baguette de Givre',         materials: { 'Toile Venimeuse': 2, 'Essence Spectrale': 2 } },
    { level: 5,  name: 'Orbe de Foudre',            materials: { 'Écaille de Dragon': 1, 'Essence Spectrale': 3 } },
    { level: 10, name: 'Bâton des Tempêtes',         materials: { 'Écaille de Dragon': 2, 'Corne de Démon': 2 } },
    { level: 20, name: 'Sceptre du Chaos Élémentaire', materials: { 'Fragment du Vide': 2, 'Écaille de Dragon': 3 } },
  ],
  'Enchanteur Harmonique': [
    { level: 1,  name: 'Luth Enchanté',             materials: { 'Toile Venimeuse': 3, 'Croc de Gobelin': 3 } },
    { level: 5,  name: 'Harpe des Songes',           materials: { 'Essence Spectrale': 3, 'Peau de Troll': 2 } },
    { level: 10, name: 'Flûte de l\'Âme',           materials: { 'Cristal d\'Âme': 2, 'Essence Spectrale': 3 } },
    { level: 20, name: 'Instrument du Destin',       materials: { 'Fragment du Vide': 2, 'Cristal d\'Âme': 2 } },
  ],
  'Artificier': [
    { level: 1,  name: 'Arc Simple',                materials: { 'Croc de Gobelin': 3, 'Peau de Troll': 1 } },
    { level: 5,  name: 'Arc Long',                  materials: { 'Peau de Troll': 3, 'Toile Venimeuse': 2 } },
    { level: 10, name: 'Arc du Dragon',             materials: { 'Écaille de Dragon': 2, 'Acier Maudit': 2 } },
    { level: 20, name: 'Arc du Néant',              materials: { 'Fragment du Vide': 2, 'Écaille de Dragon': 3 } },
  ],
  'Artificier des Ombres': [
    { level: 1,  name: 'Dague Empoisonnée',         materials: { 'Toile Venimeuse': 4, 'Croc de Gobelin': 2 } },
    { level: 5,  name: 'Lame de l\'Ombre',          materials: { 'Toile Venimeuse': 3, 'Acier Maudit': 2 } },
    { level: 10, name: 'Double Dague du Néant',     materials: { 'Acier Maudit': 3, 'Corne de Démon': 2 } },
    { level: 20, name: 'Lames Spectrales',          materials: { 'Fragment du Vide': 3, 'Cristal d\'Âme': 2 } },
  ],
  'Artificier Naturel': [
    { level: 1,  name: 'Piège de Bois',             materials: { 'Croc de Gobelin': 2, 'Peau de Troll': 2 } },
    { level: 5,  name: 'Arc du Rôdeur',             materials: { 'Peau de Troll': 2, 'Écaille de Dragon': 1 } },
    { level: 10, name: 'Carquois Enchanté',         materials: { 'Écaille de Dragon': 2, 'Essence Spectrale': 3 } },
    { level: 20, name: 'Arc de la Forêt Éternelle', materials: { 'Fragment du Vide': 1, 'Écaille de Dragon': 4 } },
  ],
  'Artificier de Chasse': [
    { level: 1,  name: 'Arbalète Basique',          materials: { 'Croc de Gobelin': 4, 'Os Maudit': 2 } },
    { level: 5,  name: 'Filet de Chasseur',         materials: { 'Toile Venimeuse': 4, 'Peau de Troll': 2 } },
    { level: 10, name: 'Arbalète du Bounty',        materials: { 'Acier Maudit': 2, 'Corne de Démon': 2 } },
    { level: 20, name: 'Canon du Chasseur',         materials: { 'Fragment du Vide': 2, 'Corne de Démon': 3 } },
  ],
  'Ingénieur de Combat': [
    { level: 1,  name: 'Pistolet à Vapeur',         materials: { 'Acier Maudit': 2, 'Croc de Gobelin': 3 } },
    { level: 5,  name: 'Bouclier Motorisé',         materials: { 'Acier Maudit': 3, 'Peau de Troll': 2 } },
    { level: 10, name: 'Canon de Tourelle',         materials: { 'Corne de Démon': 2, 'Cristal d\'Âme': 1 } },
    { level: 20, name: 'Exoarmure de Combat',       materials: { 'Fragment du Vide': 2, 'Corne de Démon': 3 } },
  ],
};

// ─── PNJ ALLIÉ ────────────────────────────────────────────────────────────────
export function pickNpcAlly(playerClass) {
  const allies = {
    warrior: {
      name: 'Aldric',
      emoji: '⚔️',
      atk: 25,
      dialogue_enter: [
        "Tiens bon, je suis là.",
        "Un monstre nommé ? Intéressant. Je m'en occupe.",
        "Recule. Laisse-moi faire.",
      ],
      dialogue_attack: [
        "Aldric frappe avec brutalité.",
        "Aldric encaisse un coup et riposte.",
        "Aldric rugit et attaque.",
      ],
      dialogue_end_victory: [
        "Bien. Tu t'en sortiras.",
        "La prochaine fois, tu n'auras plus besoin de moi.",
        "Monte encore en niveau. Alors tu n'auras besoin de personne.",
      ],
    },
    archer: {
      name: 'Seïla',
      emoji: '🏹',
      atk: 22,
      dialogue_enter: [
        "Je t'observais. Tu allais mourir.",
        "Je ne t'aide pas par bonté. C'est une dette.",
        "Une flèche suffira peut-être.",
      ],
      dialogue_attack: [
        "Seïla tire depuis l'ombre.",
        "Une flèche siffle — précise.",
        "Seïla vise un point faible.",
      ],
      dialogue_end_victory: [
        "Tu dois t'entraîner davantage.",
        "La dette est remboursée.",
        "*(elle disparaît sans un mot)*",
      ],
    },
    mage: {
      name: 'Morvyn',
      emoji: '🔮',
      atk: 28,
      dialogue_enter: [
        "Les morts m'ont prévenu que tu aurais besoin d'aide.",
        "Tu aurais dû fuir. Mais puisque tu es là...",
        "Intéressant adversaire. Je vais l'étudier. En l'attaquant.",
      ],
      dialogue_attack: [
        "Morvyn invoque une ombre qui frappe.",
        "Un sort sombre jaillit du bâton de Morvyn.",
        "Morvyn murmure et le monstre chancelle.",
      ],
      dialogue_end_victory: [
        "Retiens bien cette leçon.",
        "La prochaine fois, les morts ne me préviendront peut-être pas à temps.",
        "*(il note quelque chose dans son grimoire et s'éloigne)*",
      ],
    },
  };
  return allies[playerClass] || allies.warrior;
}

// ─── MAÎTRISE DES SORTS ───────────────────────────────────────────────────────
export const MASTERY_THRESHOLDS  = [0, 50, 150, 300, 500];
export const MASTERY_MULTIPLIERS = [1.0, 1.10, 1.20, 1.35, 1.50];
export const MASTERY_NAMES       = ['Débutant', 'Apprenti', 'Adepte', 'Expert', 'Maître'];

export function getMasteryLevel(uses) {
  for (let i = MASTERY_THRESHOLDS.length - 1; i >= 0; i--) {
    if (uses >= MASTERY_THRESHOLDS[i]) return i;
  }
  return 0;
}

export function getMasteryMultiplier(uses) {
  return MASTERY_MULTIPLIERS[getMasteryLevel(uses)];
}

export function getMasteryProgress(uses) {
  const level = getMasteryLevel(uses);
  if (level >= 4) return { level: 4, uses, next: null, progress: 100 };
  const current = MASTERY_THRESHOLDS[level];
  const next    = MASTERY_THRESHOLDS[level + 1];
  const progress = Math.floor(((uses - current) / (next - current)) * 100);
  return { level, uses, next, progress };
}

// ─── INVOCATEUR — collection de créatures ────────────────────────────────────
export const SUMMONER_STARTER_CREATURES = [
  {
    name: 'Loup des Ombres',
    source: 'starter',
    base_atk: 30, base_hp: 200, base_def: 8,
    ability: 'double_attack',
    description: 'Attaque 2× par tour',
  },
  {
    name: 'Golem de Pierre',
    source: 'starter',
    base_atk: 15, base_hp: 400, base_def: 25,
    ability: 'tank',
    description: 'Absorbe TOUS les coups à la place du joueur tant qu\'il est actif',
  },
  {
    name: 'Totem de Soin',
    source: 'starter',
    base_atk: 0, base_hp: 300, base_def: 10,
    ability: 'heal_totem',
    description: 'Soigne l\'invocateur de 8% HP max à chaque tour',
  },
];

// Garantit que les 3 créatures de départ existent pour un Invocateur —
// filet de sécurité si la collection est vide (spécialisation antérieure au
// try/catch du bouton Kael, ou tout autre échec silencieux passé).
// Idempotent (ON CONFLICT DO NOTHING), partagé par attack.js et group_combat.js.
export async function ensureSummonerStarters(userId) {
  for (const creature of SUMMONER_STARTER_CREATURES) {
    // $4/$5/$6 réutilisés pour base_atk/base_hp/base_def (INTEGER) ET
    // atk/hp/def (atk est DOUBLE PRECISION) — cast explicite requis sinon
    // Postgres lève "inconsistent types deduced for parameter" (42P08) et
    // l'INSERT échoue silencieusement (voir même bug dans processInvocateurPostCombat).
    await pool.query(
      `INSERT INTO summoner_collection
        (user_id, creature_name, creature_source, base_atk, base_hp, base_def, atk, hp, max_hp, def, ability)
       VALUES ($1, $2, $3, $4::integer, $5::integer, $6::integer, $4::float, $5::integer, $5::integer, $6::integer, $7)
       ON CONFLICT (user_id, creature_name) DO NOTHING`,
      [userId, creature.name, creature.source, creature.base_atk, creature.base_hp, creature.base_def, creature.ability],
    );
  }
}

// Monstres capturables et leurs stats de base (avant l'application du malus
// de capture ×0.5 — voir processVictory). Les clés doivent correspondre EXACTEMENT
// aux noms de la table `monsters` (vérifié en DB — voir CAPTURABLE_ZONES/CAPTURE_GUIDE_ZONES
// pour la zone réelle de chacun), sans quoi le monstre ne peut jamais être capturé.
export const CAPTURABLE_MONSTERS = {
  'Gobelin':            { atk: 20, hp: 120, def: 5,  ability: 'double_attack' },
  'Araignée Géante':     { atk: 25, hp: 150, def: 8,  ability: 'poison' },
  'Fantôme':             { atk: 30, hp: 180, def: 3,  ability: 'ignore_def_20' },
  'Squelette':           { atk: 28, hp: 160, def: 12, ability: 'tank' },
  'Troll des Cavernes':  { atk: 35, hp: 300, def: 15, ability: 'regen' },
  'Chevalier Noir':      { atk: 45, hp: 250, def: 20, ability: 'lifesteal' },
  'Dragon Rouge':        { atk: 50, hp: 280, def: 12, ability: 'burn' },
  'Démon des Abysses':   { atk: 60, hp: 320, def: 18, ability: 'double_attack' },
  'Liche Ancienne':      { atk: 70, hp: 350, def: 22, ability: 'ignore_def_30' },
  'Spectre du Néant':    { atk: 80, hp: 400, def: 25, ability: 'drain' },
};

export const CREATURE_ABILITIES = {
  double_attack:  'Attaque 2× par tour',
  poison:         'Applique poison 8 dmg/tour 3 tours',
  ignore_def_20:  'Ignore 20% DEF ennemie',
  ignore_def_30:  'Ignore 30% DEF ennemie',
  ignore_def_40:  'Ignore 40% DEF ennemie',
  tank:           'Absorbe TOUS les coups du joueur tant qu\'il est actif',
  regen:          'Se régénère 5% HP max par tour',
  lifesteal:      'Draine 15% des dégâts infligés en HP',
  burn:           'Applique brûlure 10 dmg/tour 2 tours',
  drain:          'Vole 10% HP du monstre ciblé',
  heal_totem:     'Soigne l\'invocateur de 8% HP max à chaque tour',
};

// Libellé court de zone — utilisé pour l'origine des créatures capturées
// (creature_source stocke le zone_key du monstre au moment de la capture).
export const ZONE_SHORT_LABEL = {
  forest: 'Forêt', ruins: 'Ruines', mines: 'Mines', castle: 'Château',
  dragon: 'Dragon', abyss: 'Abîme', void: 'Vide', inconnue: 'Inconnue',
};

// Regroupement par zone des monstres capturables — présentation uniquement
// (/collection, /bibliotheque), indépendant de la table `monsters`. Zones
// vérifiées contre la table `monsters` (SELECT DISTINCT name, zone_key ...).
export const CAPTURABLE_ZONES = [
  { label: '🌲 Forêt/Ruines',        monsters: ['Gobelin', 'Squelette', 'Araignée Géante', 'Fantôme'] },
  { label: '⛏️ Mines/Château',       monsters: ['Troll des Cavernes', 'Chevalier Noir', 'Liche Ancienne'] },
  { label: '🐉 Dragon/Abîme/Vide',   monsters: ['Dragon Rouge', 'Démon des Abysses', 'Spectre du Néant'] },
];

// Guide de capture détaillé (/bibliotheque) — une zone par entrée avec conseil
// d'usage par créature.
export const CAPTURE_GUIDE_ZONES = [
  { label: '🌲 Forêt (niv. 1+)', monsters: [
    { name: 'Gobelin', tip: 'ATK faible, rapide → Efficace pour les combats rapides' },
    { name: 'Squelette', tip: 'Absorbe TOUS les coups → Un second Golem de Pierre' },
  ]},
  { label: '🏚️ Ruines (niv. 4+)', monsters: [
    { name: 'Araignée Géante', tip: "Empoisonne 8dmg/tour → Parfait pour l'usure progressive" },
    { name: 'Fantôme', tip: "Attaque en ignorant l'armure → Utile contre les monstres très défensifs" },
  ]},
  { label: '⛏️ Mines (niv. 7+)', monsters: [
    { name: 'Troll des Cavernes', tip: 'Récupère 5% HP/tour → Très résistant sur la durée' },
  ]},
  { label: '🏰 Château (niv. 10+)', monsters: [
    { name: 'Chevalier Noir', tip: 'Draine 15% dégâts en HP → Sustain maximal' },
    { name: 'Liche Ancienne', tip: 'Pénètre les défenses → Contre les boss très défensifs' },
  ]},
  { label: '🐉 Dragon (niv. 15+)', monsters: [
    { name: 'Dragon Rouge', tip: 'Applique brûlure 10dmg/tour → Combinaison parfaite avec le poison' },
  ]},
  { label: '🌑 Abîme (niv. 20+)', monsters: [
    { name: 'Démon des Abysses', tip: 'Frappe 2× par tour → Dégâts bruts massifs' },
  ]},
  { label: '⬛ Vide (niv. 30+)', monsters: [
    { name: 'Spectre du Néant', tip: 'Vole 10% HP par attaque → La créature ultime, difficile à capturer' },
  ]},
];

// Multiplicateur de maîtrise des créatures (identique aux sorts)
export const CREATURE_MASTERY_MULTIPLIERS = [1.0, 1.10, 1.20, 1.35, 1.50];

// Stats des 3 créatures de départ — recalculées à chaque invocation depuis
// l'ATK/HP max du joueur au moment du combat (au lieu des valeurs figées en DB),
// pour que les créatures restent pertinentes à tout niveau de progression.
export const CREATURE_SCALING = {
  'Loup des Ombres': { atkPct: 0.45, hpPct: 0.25 },
  'Golem de Pierre':  { atkPct: 0.20, hpPct: 0.60 },
  'Totem de Soin':    { atkPct: 0,    hpPct: 0.40 },
};

// ─── TUTORIEL NOUVEAUX JOUEURS ────────────────────────────────────────────────
export async function sendTutorialTip(userId, flag, channel, message) {
  try {
    const { rows } = await pool.query(
      'SELECT level, tutorial_flags FROM players WHERE user_id=$1', [userId]
    );
    if (!rows[0]) return;
    if (parseInt(rows[0].level) >= 10) return;
    const flags = rows[0].tutorial_flags || {};
    if (flags[flag]) return;
    await pool.query(
      "UPDATE players SET tutorial_flags = tutorial_flags || $1::jsonb WHERE user_id=$2",
      [JSON.stringify({ [flag]: true }), userId]
    );
    await channel.send(`💡 **Astuce** | ${message}`).catch(() => {});
  } catch {}
}

// ─── AVERTISSEMENTS ZONES ENDGAME (30+) ───────────────────────────────────────
// sendTutorialTip() ci-dessus est verrouillé aux joueurs < niveau 10 (onboarding
// uniquement) — les zones 30+ (Vide Primordial, Royaume de Midas, Au-delà) ne
// peuvent être atteintes qu'à bien plus haut niveau, donc sendTutorialTip()
// s'y tairait toujours silencieusement. Même mécanique de flag (réutilise la
// colonne tutorial_flags, sans le verrou de niveau) mais fonction séparée pour
// ne pas changer le comportement de l'onboarding existant.
export async function sendZoneWarning(userId, flag, channel, message) {
  try {
    const { rows } = await pool.query(
      'SELECT tutorial_flags FROM players WHERE user_id=$1', [userId]
    );
    if (!rows[0]) return;
    const flags = rows[0].tutorial_flags || {};
    if (flags[flag]) return;
    await pool.query(
      "UPDATE players SET tutorial_flags = tutorial_flags || $1::jsonb WHERE user_id=$2",
      [JSON.stringify({ [flag]: true }), userId]
    );
    await channel.send(`⚠️ ${message}`).catch(() => {});
  } catch {}
}

// ─── ROYAUME DE MIDAS — vol d'équipement à la défaite ─────────────────────────
// Choisit un slot équipé au hasard, supprime l'item de l'inventaire et
// déséquipe le joueur. Retourne { itemName, slot } ou null si rien d'équipé.
// Partagé par attack.js/group_combat.js/donjon.js pour un comportement identique.
export async function stealRandomEquippedItem(player) {
  const SLOT_LABEL = { equipped_weapon: 'arme', equipped_armor: 'armure', equipped_accessory: 'accessoire' };
  const slots = Object.keys(SLOT_LABEL).filter(s => player[s]);
  if (!slots.length) return null;
  const slot = slots[Math.floor(Math.random() * slots.length)];
  const invId = player[slot];
  const { rows } = await pool.query(
    `SELECT i.name FROM inventory inv JOIN items i ON inv.item_id = i.id WHERE inv.id = $1`,
    [invId]
  );
  const itemName = rows[0]?.name || 'un objet';
  await pool.query('DELETE FROM inventory WHERE id = $1', [invId]);
  await pool.query(`UPDATE players SET ${slot} = NULL WHERE user_id = $1`, [player.user_id]);
  return { itemName, slot, slotLabel: SLOT_LABEL[slot] };
}

// ─── ROYAUME DE MIDAS — butin de victoire (item légendaire, 2 effets aléatoires) ──
// Pas de colonne de nom par-exemplaire sur `inventory` — on crée une entrée
// catalogue dédiée "Trésor de Midas — X" (même modèle que tout item du jeu)
// plutôt qu'une migration de schéma pour ce seul cas d'usage.
export async function generateMidasLegendaryItem(userId) {
  const { rows: legendaryItems } = await pool.query(
    "SELECT * FROM items WHERE rarity = 'legendary' AND type != 'consumable' ORDER BY RANDOM() LIMIT 1"
  );
  const baseItem = legendaryItems[0];
  if (!baseItem) return null;

  // 2 effets aléatoires DIFFÉRENTS parmi ENCHANT_EFFECTS
  const shuffled = [...ENCHANT_EFFECTS].sort(() => Math.random() - 0.5);
  const [eff1, eff2] = shuffled;
  const enchantments = [
    { effect: eff1.id, value: eff1.value },
    { effect: eff2.id, value: eff2.value },
  ];
  const midasName = `Trésor de Midas — ${baseItem.name}`;

  const { rows: newItemRows } = await pool.query(
    `INSERT INTO items (name, type, rarity, atk_bonus, def_bonus, hp_bonus, effect_1, effect_1_val, zone_key, description)
     VALUES ($1, $2, 'legendary', $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [
      midasName, baseItem.type,
      baseItem.atk_bonus, baseItem.def_bonus, baseItem.hp_bonus,
      baseItem.effect_1, baseItem.effect_1_val,
      'midas_kingdom', `Butin du Roi de Midas.`,
    ]
  );
  const newItem = newItemRows[0];
  const rolled = rollItemStats(baseItem);
  const { rows: invRows } = await pool.query(
    `INSERT INTO inventory (user_id, item_id, rolled_atk, rolled_def, rolled_hp, rolled_effect_val, enchantments)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb) RETURNING id`,
    [userId, newItem.id, rolled.rolled_atk, rolled.rolled_def, rolled.rolled_hp, rolled.rolled_effect_val, JSON.stringify(enchantments)]
  );
  return { name: midasName, invId: invRows[0].id, effLabels: [eff1.label, eff2.label] };
}
