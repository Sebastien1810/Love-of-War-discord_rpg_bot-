// ─── CLASSES ─────────────────────────────────────────────────────────────────
export const CLASSES = {
  warrior: {
    name: "Guerrier",
    emoji: "⚔️",
    description: "Robuste et puissant. Excelle au corps à corps.",
    base: { hp: 130, atk: 18, def: 8 },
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
    base: { hp: 110, atk: 20, def: 6 },
    color: 0x2ecc71,
  },
};

// ─── PALIERS DE SPÉCIALISATION ────────────────────────────────────────────────
// Tous les 5 niveaux à partir de Niv.20, choix définitif A ou B
export const SPEC_TIERS = [
  20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100,
];

// ─── SKILLS DE BASE (Niv.1-15) ───────────────────────────────────────────────
export const SKILLS = {
  warrior: [
    {
      id: "w1",
      name: "Frappe Puissante",
      emoji: "💥",
      desc: "Inflige 1.6× les dégâts normaux. Puissance augmente avec le niveau.",
      unlockLevel: 1,
      cooldownTurns: 3,
      baseSkill: true,
    },
    {
      id: "w2",
      name: "Cri de Guerre",
      emoji: "📣",
      desc: "Attaque et réduit l'ATK du monstre de 20-35% pour le reste du combat.",
      unlockLevel: 8,
      cooldownTurns: 4,
      baseSkill: true,
    },
    {
      id: "w3",
      name: "Bouclier Divin",
      emoji: "🛡️",
      desc: "Attaque et absorbe 40-60% des dégâts reçus au prochain tour.",
      unlockLevel: 15,
      cooldownTurns: 5,
      baseSkill: true,
    },
  ],
  mage: [
    {
      id: "m1",
      name: "Boule de Feu",
      emoji: "🔥",
      desc: "Ignore 25-55% de la DEF ennemie. Parfait contre les blindés.",
      unlockLevel: 1,
      cooldownTurns: 3,
      baseSkill: true,
    },
    {
      id: "m2",
      name: "Drain de Mana",
      emoji: "💜",
      desc: "Draine 15-30% des HP actuels du monstre et vous soigne du même montant.",
      unlockLevel: 8,
      cooldownTurns: 4,
      baseSkill: true,
    },
    {
      id: "m3",
      name: "Tempête Arcanique",
      emoji: "⚡",
      desc: "Frappe à 2.5× les dégâts mais coûte 10% de vos propres HP.",
      unlockLevel: 15,
      cooldownTurns: 5,
      baseSkill: true,
    },
  ],
  archer: [
    {
      id: "a1",
      name: "Tir Précis",
      emoji: "🎯",
      desc: "Coup critique garanti à 1.8-2.5× les dégâts selon le niveau.",
      unlockLevel: 1,
      cooldownTurns: 3,
      baseSkill: true,
    },
    {
      id: "a2",
      name: "Flèche Empoisonnée",
      emoji: "🕸️",
      desc: "Empoisonne le monstre pour 8-20 dégâts/tour pendant 3 tours.",
      unlockLevel: 8,
      cooldownTurns: 4,
      baseSkill: true,
    },
    {
      id: "a3",
      name: "Pluie de Flèches",
      emoji: "🌧️",
      desc: "Tire 2-3 flèches à 60% ATK chacune.",
      unlockLevel: 15,
      cooldownTurns: 5,
      baseSkill: true,
    },
  ],
};

// ─── ARBRE DE SPÉCIALISATION ──────────────────────────────────────────────────
// Chaque palier propose un choix A ou B, définitif.
// specId = identifiant unique du choix stocké dans skill_specs du joueur
export const SPEC_TREE = {
  warrior: {
    20: {
      title: "🌪️ Tourbillon débloqué !",
      desc: "Nouveau skill actif — frappe 3× à 70% ATK.",
      type: "unlock",
      skill: {
        id: "w4",
        name: "Tourbillon",
        emoji: "🌪️",
        desc: "Frappe 3× à 70% ATK. Peut déclencher poison et crit.",
        cooldownTurns: 4,
      },
    },
    25: {
      title: "Tourbillon évolue",
      desc: "Choisissez une variante définitive.",
      type: "choice",
      specId: "w4_var",
      A: {
        label: "🔥 Tourbillon Enflammé",
        desc: "Inflige une brûlure de 3 tours après chaque Tourbillon (+15 dmg/tour).",
      },
      B: {
        label: "🩸 Tourbillon Vampirique",
        desc: "Vole 40% des dégâts du Tourbillon en HP.",
      },
    },
    30: {
      title: "Tourbillon — Évolution II",
      desc: "Votre variante s'améliore encore.",
      type: "choice",
      specId: "w4_var2",
      A: {
        label: "🔥+ Inferno",
        desc: "Brûlure passe à 5 tours et dégâts accrus (+25 dmg/tour).",
      },
      B: {
        label: "🩸+ Grand Drain",
        desc: "Vol de vie passe à 70% du Tourbillon.",
      },
    },
    35: {
      title: "💀 Exécution débloquée !",
      desc: "Nouveau skill actif — 200% dégâts si monstre < 30% HP.",
      type: "unlock",
      skill: {
        id: "w5",
        name: "Exécution",
        emoji: "💀",
        desc: "Inflige 200% dégâts si le monstre a moins de 30% HP. Sinon dégâts normaux.",
        cooldownTurns: 5,
      },
    },
    40: {
      title: "Exécution évolue",
      desc: "Choisissez une variante définitive.",
      type: "choice",
      specId: "w5_var",
      A: {
        label: "☠️ Décapitation",
        desc: "Tue instantanément si le monstre est sous 15% HP.",
      },
      B: {
        label: "🔱 Exécution Brutale",
        desc: "300% dégâts sans condition de HP.",
      },
    },
    45: {
      title: "Exécution — Évolution II",
      type: "choice",
      specId: "w5_var2",
      A: { label: "☠️+ Tranchant Absolu", desc: "Instakill sous 25% HP." },
      B: { label: "🔱+ Colère Pure", desc: "400% dégâts garantis." },
    },
    50: {
      title: "Frappe Puissante évolue",
      type: "choice",
      specId: "w1_var",
      A: {
        label: "💢 Sismique",
        desc: "Frappe à 2× dégâts + stun 1 tour (monstre ne riposte pas).",
      },
      B: { label: "⚡ Foudre", desc: "2.5× dégâts + réduit DEF monstre 20%." },
    },
    55: {
      title: "Cri de Guerre évolue",
      type: "choice",
      specId: "w2_var",
      A: {
        label: "📯 Dévastateur",
        desc: "ATK monstre réduite de 60% (au lieu de 35%).",
      },
      B: {
        label: "🔰 Défensif",
        desc: "DEF personnage +50% pendant 4 tours après utilisation.",
      },
    },
    60: {
      title: "Bouclier Divin évolue",
      type: "choice",
      specId: "w3_var",
      A: {
        label: "✨ Bouclier Sacré",
        desc: "Absorption 90% des dégâts au prochain tour.",
      },
      B: {
        label: "⚡ Riposte Divine",
        desc: "Renvoie 80% des dégâts absorbés.",
      },
    },
    65: {
      title: "Frappe — Évolution II",
      type: "choice",
      specId: "w1_var2",
      A: { label: "💢+ Méga Séisme", desc: "3× dégâts + stun 2 tours." },
      B: { label: "⚡+ Éclair Divin", desc: "3.5× dégâts + DEF -40%." },
    },
    70: {
      title: "Cri — Évolution II",
      type: "choice",
      specId: "w2_var2",
      A: { label: "📯+ Rugissement", desc: "ATK -80% + DEF monstre -30%." },
      B: { label: "🔰+ Forteresse", desc: "DEF +100% pendant 3 tours." },
    },
    75: {
      title: "Bouclier — Évolution II",
      type: "choice",
      specId: "w3_var2",
      A: {
        label: "✨+ Égide",
        desc: "Absorb 100% + régénère 50 HP/tour pendant 3 tours.",
      },
      B: {
        label: "⚡+ Contre Divine",
        desc: "Renvoie 120% des dégâts absorbés.",
      },
    },
    80: {
      title: "🔱 Rage des Titans débloquée !",
      desc: "Nouveau skill ultime — puissance colossale.",
      type: "unlock",
      skill: {
        id: "w6",
        name: "Rage des Titans",
        emoji: "🔱",
        desc: "x4 dégâts + immunité aux dégâts pendant 1 tour. CD: 6 tours.",
        cooldownTurns: 6,
      },
    },
    85: {
      title: "Rage évolue",
      type: "choice",
      specId: "w6_var",
      A: { label: "🔱A Colère", desc: "x4 dégâts + immunité 1 tour." },
      B: {
        label: "🔱B Berserk",
        desc: "x3 dégâts pendant 3 tours consécutifs.",
      },
    },
    90: {
      title: "Rage — Évolution II",
      type: "choice",
      specId: "w6_var2",
      A: { label: "🔱A+ Titan", desc: "x5 dégâts + immunité 2 tours." },
      B: { label: "🔱B+ Frénésie", desc: "x3.5 dégâts pendant 5 tours." },
    },
    95: {
      title: "Combo ultime",
      type: "choice",
      specId: "w_combo",
      A: {
        label: "🌀 Combo Tourbillon",
        desc: "Tourbillon + Exécution dans le même tour (1× par combat).",
      },
      B: {
        label: "💀 Combo Exécution",
        desc: "Exécution garantie à 300% dégâts après Tourbillon.",
      },
    },
    100: {
      title: "💫 Jugement Divin — Skill ULTIME !",
      desc: "Le skill le plus puissant du Guerrier. 1× par combat.",
      type: "unlock",
      skill: {
        id: "w_ult",
        name: "Jugement Divin",
        emoji: "💫",
        desc: "x6 dégâts + instakill si monstre < 50% HP + immunité 2 tours. 1× par combat.",
        cooldownTurns: 99,
      },
    },
  },

  mage: {
    20: {
      title: "🌀 Distorsion Temporelle débloquée !",
      desc: "Nouveau skill actif — annule l'attaque du monstre ce tour.",
      type: "unlock",
      skill: {
        id: "m4",
        name: "Distorsion Temporelle",
        emoji: "🌀",
        desc: "Annule l'attaque ennemie ce tour. Contre-attaque à 100% ATK.",
        cooldownTurns: 4,
      },
    },
    25: {
      title: "Distorsion évolue",
      type: "choice",
      specId: "m4_var",
      A: {
        label: "⏳ Gel du Temps",
        desc: "Le monstre saute 1 tour complet (attaque ET défense).",
      },
      B: {
        label: "🔄 Inversion",
        desc: "Renvoie l'attaque annulée en dégâts (x1.5).",
      },
    },
    30: {
      title: "Distorsion — Évolution II",
      type: "choice",
      specId: "m4_var2",
      A: { label: "⏳+ Gel Total", desc: "Monstre skip 2 tours consécutifs." },
      B: {
        label: "🔄+ Inversion Totale",
        desc: "Renvoie x2.0 les dégâts annulés.",
      },
    },
    35: {
      title: "🔯 Invocation débloquée !",
      desc: "Nouveau skill actif — invoque un familier.",
      type: "unlock",
      skill: {
        id: "m5",
        name: "Invocation",
        emoji: "🔯",
        desc: "Invoque un familier qui attaque pendant 3 tours à 50% ATK.",
        cooldownTurns: 5,
      },
    },
    40: {
      title: "Invocation évolue",
      type: "choice",
      specId: "m5_var",
      A: {
        label: "🐉 Grand Familier",
        desc: "Familier à 80% ATK pendant 5 tours.",
      },
      B: {
        label: "👥 Double Invocation",
        desc: "2 familiers à 40% ATK chacun pendant 4 tours.",
      },
    },
    45: {
      title: "Invocation — Évolution II",
      type: "choice",
      specId: "m5_var2",
      A: {
        label: "🐉+ Familier Légendaire",
        desc: "Familier à 120% ATK pendant 5 tours.",
      },
      B: {
        label: "👥+ Triple Invocation",
        desc: "3 familiers à 40% ATK pendant 4 tours.",
      },
    },
    50: {
      title: "Boule de Feu évolue",
      type: "choice",
      specId: "m1_var",
      A: {
        label: "☄️ Météore",
        desc: "Ignore 100% de la DEF + brûlure 3 tours.",
      },
      B: {
        label: "🧊 Blizzard",
        desc: "Dégâts normaux + ATK monstre -40% pendant 3 tours.",
      },
    },
    55: {
      title: "Drain de Mana évolue",
      type: "choice",
      specId: "m2_var",
      A: {
        label: "🌑 Drain Total",
        desc: "Vole 60% des HP actuels du monstre.",
      },
      B: {
        label: "💚 Drain Vital",
        desc: "Vole 30% HP et vous soigne du double du montant drainé.",
      },
    },
    60: {
      title: "Tempête Arcanique évolue",
      type: "choice",
      specId: "m3_var",
      A: {
        label: "🌩️ Nova Arcanique",
        desc: "x3.5 dégâts, CD doublé, sans coût en HP.",
      },
      B: { label: "🎯 Éclair Pur", desc: "x2.5 dégâts sans coût en HP." },
    },
    65: {
      title: "Boule de Feu — Évolution II",
      type: "choice",
      specId: "m1_var2",
      A: { label: "☄️+ Supernova", desc: "Ignore DEF + brûlure 5 tours." },
      B: {
        label: "🧊+ Tempête de Glace",
        desc: "ATK -70% + ralentit (skip 1 tour sur 3).",
      },
    },
    70: {
      title: "Drain — Évolution II",
      type: "choice",
      specId: "m2_var2",
      A: { label: "🌑+ Absorption Totale", desc: "Vole 80% des HP actuels." },
      B: {
        label: "💚+ Régénération",
        desc: "Vole 50% HP + régénère 30 HP/tour pendant 3 tours.",
      },
    },
    75: {
      title: "Tempête — Évolution II",
      type: "choice",
      specId: "m3_var2",
      A: { label: "🌩️+ Armageddon", desc: "x5 dégâts, CD x3." },
      B: { label: "🎯+ Foudre Pure", desc: "x3.5 dégâts sans coût." },
    },
    80: {
      title: "🌌 Singularité débloquée !",
      desc: "Nouveau skill — puissance cosmique.",
      type: "unlock",
      skill: {
        id: "m6",
        name: "Singularité",
        emoji: "🌌",
        desc: "Aspire 50% des HP du monstre. Dégâts directs, ignorent la DEF. CD: 6 tours.",
        cooldownTurns: 6,
      },
    },
    85: {
      title: "Singularité évolue",
      type: "choice",
      specId: "m6_var",
      A: {
        label: "🌌A Trou Noir",
        desc: "Aspire 50% HP monstre + attire les dégâts futurs (-20% dmg reçus).",
      },
      B: { label: "🌌B Explosion", desc: "x4 dégâts zone + ignore toute DEF." },
    },
    90: {
      title: "Singularité — Évolution II",
      type: "choice",
      specId: "m6_var2",
      A: { label: "🌌A+ Néant", desc: "Aspire 80% HP monstre." },
      B: { label: "🌌B+ Big Bang", desc: "x6 dégâts + ignore DEF." },
    },
    95: {
      title: "Combo ultime",
      type: "choice",
      specId: "m_combo",
      A: {
        label: "🔮 Combo Gel",
        desc: "Familier attaque pendant que le monstre est gelé (dégâts doublés).",
      },
      B: {
        label: "✨ Combo Double",
        desc: "Double Invocation + Distorsion dans le même tour.",
      },
    },
    100: {
      title: "💫 Apocalypse Arcanique — Skill ULTIME !",
      desc: "Le skill le plus puissant du Mage. 1× par combat.",
      type: "unlock",
      skill: {
        id: "m_ult",
        name: "Apocalypse Arcanique",
        emoji: "💫",
        desc: "x8 dégâts, ignore toute DEF. 1× par combat.",
        cooldownTurns: 99,
      },
    },
  },

  archer: {
    20: {
      title: "🦅 Œil de Lynx débloqué !",
      desc: "Nouveau skill actif — prochain tir crit x3 garanti + ignore DEF.",
      type: "unlock",
      skill: {
        id: "a4",
        name: "Œil de Lynx",
        emoji: "🦅",
        desc: "Crit garanti x3 + ignore 100% DEF ce tour.",
        cooldownTurns: 4,
      },
    },
    25: {
      title: "Œil de Lynx évolue",
      type: "choice",
      specId: "a4_var",
      A: {
        label: "👁️ Vision Mortelle",
        desc: "Crit x5 + 30% de chance d'instakill si monstre < 20% HP.",
      },
      B: {
        label: "🎯 Œil Perçant",
        desc: "Ignore 100% DEF pendant 3 tours après utilisation.",
      },
    },
    30: {
      title: "Œil de Lynx — Évolution II",
      type: "choice",
      specId: "a4_var2",
      A: {
        label: "👁️+ Regard de la Mort",
        desc: "Crit x7 + instakill < 15% HP.",
      },
      B: {
        label: "🎯+ Pénétration Totale",
        desc: "Ignore DEF pendant 5 tours.",
      },
    },
    35: {
      title: "🌑 Tir de l'Ombre débloqué !",
      desc: "Nouveau skill actif — le monstre ne riposte pas ce tour.",
      type: "unlock",
      skill: {
        id: "a5",
        name: "Tir de l'Ombre",
        emoji: "🌑",
        desc: "Attaque à 150% ATK. Le monstre ne riposte pas ce tour.",
        cooldownTurns: 4,
      },
    },
    40: {
      title: "Tir de l'Ombre évolue",
      type: "choice",
      specId: "a5_var",
      A: {
        label: "👤 Double Ombre",
        desc: "2 tours consécutifs sans riposte ennemie.",
      },
      B: {
        label: "🗡️ Frappe Fantôme",
        desc: "+150% dégâts bonus + poison 2 tours.",
      },
    },
    45: {
      title: "Tir de l'Ombre — Évolution II",
      type: "choice",
      specId: "a5_var2",
      A: { label: "👤+ Triple Ombre", desc: "3 tours sans riposte." },
      B: { label: "🗡️+ Spectre", desc: "+250% dégâts + poison 3 tours." },
    },
    50: {
      title: "Tir Précis évolue",
      type: "choice",
      specId: "a1_var",
      A: {
        label: "☠️ Tir Mortel",
        desc: "Crit x4 + 30% d'instakill si monstre < 20% HP.",
      },
      B: {
        label: "🏹 Tir Perforant",
        desc: "Ignore toute DEF + crit garanti x2.5.",
      },
    },
    55: {
      title: "Flèche Empoisonnée évolue",
      type: "choice",
      specId: "a2_var",
      A: {
        label: "🐍 Venin Mortel",
        desc: "Poison 5 tours + DEF monstre -30%.",
      },
      B: {
        label: "💨 Nuage Toxique",
        desc: "Poison pendant toute la durée du combat (dégâts moindres).",
      },
    },
    60: {
      title: "Pluie de Flèches évolue",
      type: "choice",
      specId: "a3_var",
      A: { label: "🌊 Déluge", desc: "5 flèches à 80% ATK chacune." },
      B: {
        label: "🔥 Flèches Enflammées",
        desc: "3 flèches + brûlure 3 tours après chaque tir.",
      },
    },
    65: {
      title: "Tir Précis — Évolution II",
      type: "choice",
      specId: "a1_var2",
      A: { label: "☠️+ Tir Ultime", desc: "Crit x6 + instakill < 30% HP." },
      B: { label: "🏹+ Sniper", desc: "Ignore DEF + crit garanti x3.5." },
    },
    70: {
      title: "Poison — Évolution II",
      type: "choice",
      specId: "a2_var2",
      A: { label: "🐍+ Venin Nécrotique", desc: "Poison 8 tours + DEF -50%." },
      B: {
        label: "💨+ Miasme",
        desc: "Poison zone + monstre skip 1 tour sur 3.",
      },
    },
    75: {
      title: "Pluie de Flèches — Évolution II",
      type: "choice",
      specId: "a3_var2",
      A: { label: "🌊+ Torrent", desc: "8 flèches à 90% ATK chacune." },
      B: { label: "🔥+ Pluie de Feu", desc: "5 flèches + brûlure 5 tours." },
    },
    80: {
      title: "💥 Barrage Final débloqué !",
      desc: "Nouveau skill — frappe dévastatrice.",
      type: "unlock",
      skill: {
        id: "a6",
        name: "Barrage Final",
        emoji: "💥",
        desc: "10 flèches à 100% ATK chacune. CD: 6 tours.",
        cooldownTurns: 6,
      },
    },
    85: {
      title: "Barrage évolue",
      type: "choice",
      specId: "a6_var",
      A: { label: "💥A Déluge Final", desc: "10 flèches à 100% ATK." },
      B: {
        label: "💥B Barrage Enflammé",
        desc: "7 flèches + brûlure totale 5 tours.",
      },
    },
    90: {
      title: "Barrage — Évolution II",
      type: "choice",
      specId: "a6_var2",
      A: { label: "💥A+ Tempête", desc: "15 flèches à 100% ATK." },
      B: { label: "💥B+ Apocalypse de Feu", desc: "10 flèches + brûlure x2." },
    },
    95: {
      title: "Combo ultime",
      type: "choice",
      specId: "a_combo",
      A: {
        label: "🦅 Combo Ombre",
        desc: "Œil de Lynx + Ombre dans le même tour (crit x8 invisible).",
      },
      B: {
        label: "🌑 Combo Barrage",
        desc: "Barrage Final après Ombre (monstre ne riposte pas).",
      },
    },
    100: {
      title: "💫 Tempête Mortelle — Skill ULTIME !",
      desc: "Le skill le plus puissant de l'Archer. 1× par combat.",
      type: "unlock",
      skill: {
        id: "a_ult",
        name: "Tempête Mortelle",
        emoji: "💫",
        desc: "20 flèches à 120% ATK chacune. 1× par combat.",
        cooldownTurns: 99,
      },
    },
  },
};

// ─── Récupère le prochain palier de spécialisation pour un joueur ─────────────
export function getNextSpecTier(level) {
  return SPEC_TIERS.find((t) => t > level) || null;
}

// ─── Récupère les paliers débloqués non encore choisis ───────────────────────
export function getPendingSpecs(playerClass, level, skillSpecs) {
  const tree = SPEC_TREE[playerClass] || {};
  const pending = [];
  for (const tier of SPEC_TIERS) {
    if (tier > level) break;
    const node = tree[tier];
    if (!node) continue;
    if (node.type === "unlock") continue; // Auto-débloqué, pas de choix
    if (!skillSpecs[node.specId]) pending.push({ tier, node });
  }
  return pending;
}

// ─── Récupère tous les skills actifs d'un joueur (base + débloqués) ──────────
export function getPlayerSkills(playerClass, level, skillSpecs = {}) {
  const base = (SKILLS[playerClass] || []).filter(
    (s) => s.unlockLevel <= level,
  );
  const extra = [];
  const tree = SPEC_TREE[playerClass] || {};

  for (const tier of SPEC_TIERS) {
    if (tier > level) break;
    const node = tree[tier];
    if (!node || node.type !== "unlock") continue;
    extra.push(node.skill);
  }

  return [...base, ...extra];
}

// ─── Zones ───────────────────────────────────────────────────────────────────
export const ZONES = {
  forest: {
    name: "Forêt des Débuts",
    emoji: "🌲",
    minLevel: 1,
    lootRarities: ["common", "common", "rare"],
  },
  ruins: {
    name: "Ruines Maudites",
    emoji: "🏚️",
    minLevel: 4,
    lootRarities: ["common", "rare", "rare", "epic"],
  },
  mines: {
    name: "Mines Profondes",
    emoji: "⛏️",
    minLevel: 7,
    lootRarities: ["rare", "rare", "epic"],
  },
  castle: {
    name: "Château Maudit",
    emoji: "🏰",
    minLevel: 10,
    lootRarities: ["rare", "epic", "epic", "legendary"],
  },
  dragon: {
    name: "Antre du Dragon",
    emoji: "🌋",
    minLevel: 15,
    lootRarities: ["epic", "legendary", "legendary"],
  },
};

export const LEGENDARY_DROP_CHANCE = {
  forest: 0,
  ruins: 0,
  mines: 0.01,
  castle: 0.03,
  dragon: 0.06,
};

export const VARIANTS = [
  {
    key: "normal",
    label: null,
    hpMult: 1.0,
    atkMult: 1.0,
    defMult: 1.0,
    lootBonus: 0,
    xpMult: 1.0,
    chance: 0.55,
  },
  {
    key: "enraged",
    label: "Enragé",
    hpMult: 0.8,
    atkMult: 1.4,
    defMult: 0.8,
    lootBonus: 0.05,
    xpMult: 1.2,
    chance: 0.2,
  },
  {
    key: "colossal",
    label: "Colossal",
    hpMult: 1.8,
    atkMult: 0.8,
    defMult: 1.2,
    lootBonus: 0.15,
    xpMult: 1.5,
    chance: 0.15,
  },
  {
    key: "swift",
    label: "Rapide",
    hpMult: 0.6,
    atkMult: 1.2,
    defMult: 0.7,
    lootBonus: 0,
    xpMult: 1.1,
    chance: 0.07,
  },
  {
    key: "ancient",
    label: "Ancien",
    hpMult: 1.3,
    atkMult: 1.3,
    defMult: 1.3,
    lootBonus: 0.25,
    xpMult: 2.0,
    chance: 0.03,
  },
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

export const RARITY = {
  common: { label: "Commun", emoji: "⚪", color: 0x95a5a6 },
  rare: { label: "Rare", emoji: "🔵", color: 0x3498db },
  epic: { label: "Épique", emoji: "🟣", color: 0x9b59b6 },
  legendary: { label: "Légendaire", emoji: "🟡", color: 0xf39c12 },
};

export const EFFECTS = {
  lifesteal: {
    label: "Vol de Vie",
    desc: (v) => `Restaure ${v}% des dégâts infligés en HP`,
  },
  ignore_def: {
    label: "Perce-Armure",
    desc: (v) => `Ignore ${v}% de la DEF du monstre`,
  },
  crit_bonus: {
    label: "Critique+",
    desc: (v) => `+${v}% de chance de coup critique`,
  },
  poison: {
    label: "Poison",
    desc: (v) => `Inflige ${v} dégâts/tour pendant 3 tours`,
  },
  regen: {
    label: "Régénération",
    desc: (v) => `Récupère ${v} HP après chaque victoire`,
  },
  thorns: { label: "Épines", desc: (v) => `Renvoie ${v}% des dégâts reçus` },
  absorb: {
    label: "Absorption",
    desc: (v) => `Réduit les dégâts reçus de ${v}% une fois/combat`,
  },
  enrage_self: { label: "Frénésie", desc: (v) => `ATK +${v}% quand HP < 30%` },
};

export const TRAITS = {
  none: { label: null, desc: null },
  double_attack: {
    label: "Double Attaque",
    desc: "Attaque deux fois si HP > 50%",
  },
  gold_steal: { label: "Voleur", desc: "Vole de l'or en vous touchant" },
  atk_growth: { label: "Montée en Puissance", desc: "ATK +10% à chaque tour" },
  high_def: { label: "Osseux", desc: "DEF très haute, vulnérable aux effets" },
  enrage: { label: "Rage", desc: "ATK double quand HP < 50%" },
  atk_reduce: {
    label: "Venin",
    desc: "Réduit votre ATK de 15% pendant 3 tours",
  },
  lifesteal: {
    label: "Drain de Vie",
    desc: "Récupère 25% des dégâts infligés",
  },
  counter: { label: "Contre-Attaque", desc: "Riposte si > 30 dégâts reçus" },
  resurrection: { label: "Résurrection", desc: "Revit à 30% HP une fois" },
  def_reduce: {
    label: "Malédiction",
    desc: "Réduit votre DEF de 20% dès le début",
  },
  def_growth: { label: "Écailles", desc: "DEF +10% à chaque tour" },
  fire_breath: {
    label: "Souffle de Feu",
    desc: "Attaque massive tous les 3 tours",
  },
};

export function xpForNextLevel(level) {
  return Math.floor(100 * Math.pow(1.4, level - 1));
}

export function statGainOnLevelUp(cls) {
  return (
    {
      warrior: { atk: 2, def: 2, hp: 15 },
      mage: { atk: 3, def: 1, hp: 8 },
      archer: { atk: 2, def: 1, hp: 12 },
    }[cls] || { atk: 2, def: 1, hp: 10 }
  );
}

export function skillPower(skillId, level) {
  const t = Math.min(level / 20, 1);
  const t2 = Math.min(level / 100, 1);
  return (
    {
      // ─ GUERRIER BASE ─
      w1: { mult: 1.6 + t * 0.4 },
      w2: { atkReduce: Math.floor(20 + t * 15) },
      w3: { absorb: Math.floor(40 + t * 20) },
      // ─ GUERRIER NOUVEAUX ─
      w4: { hits: 3, atkMult: 0.7 },
      w5: { mult: 2.0, threshold: 0.3 },
      w6: { mult: 4.0 },
      w_ult: { mult: 6.0, threshold: 0.5 },
      // ─ MAGE BASE ─
      m1: { ignoreDef: Math.floor(25 + t * 30) },
      m2: { drain: Math.floor(15 + t * 15) },
      m3: { mult: 2.5, selfDmg: 10 },
      // ─ MAGE NOUVEAUX ─
      m4: { atkMult: 1.0 },
      m5: { familiarAtk: 0.5, turns: 3 },
      m6: { drainPct: 0.5 },
      m_ult: { mult: 8.0 },
      // ─ ARCHER BASE ─
      a1: { critMult: 1.8 + t * 0.7 },
      a2: { poisonDmg: Math.floor(8 + t * 12) },
      a3: { hits: level >= 15 ? 3 : 2 },
      // ─ ARCHER NOUVEAUX ─
      a4: { critMult: 3.0 },
      a5: { atkMult: 1.5 },
      a6: { hits: 10 },
      a_ult: { hits: 20, atkMult: 1.2 },
    }[skillId] || {}
  );
}

export function calcDamage(atk, def, options = {}) {
  const { ignoreDef = 0, isCrit = false, critMult = 1.8 } = options;
  const effectiveDef = Math.floor(def * (1 - Math.min(ignoreDef, 65) / 100));
  const base = Math.max(1, atk - Math.floor(effectiveDef / 2));
  const roll = base + Math.floor(Math.random() * Math.ceil(base * 0.3));
  return isCrit ? Math.floor(roll * critMult) : roll;
}

export function critChance(playerClass, critBonus = 0) {
  return Math.min(
    (playerClass === "archer" ? 0.2 : 0.1) + critBonus / 100,
    0.65,
  );
}

export function getStatBonus(weapon, armor, effectKey, accessory = null) {
  let val = 0;
  for (const item of [weapon, armor, accessory]) {
    if (!item) continue;
    if (item.effect_1 === effectKey && item.rolled_effect_val)
      val += item.rolled_effect_val;
    if (item.effect_2 === effectKey && item.effect_2_val)
      val += item.effect_2_val;
    if (item.effect_3 === effectKey && item.effect_3_val)
      val += item.effect_3_val;
  }
  return val;
}

export function computeStats(player, weapon, armor, accessory = null) {
  const enrageBonus = getStatBonus(weapon, armor, "enrage_self", accessory);
  const enrageMult =
    enrageBonus > 0 && player.hp / player.max_hp < 0.3
      ? 1 + enrageBonus / 100
      : 1;
  return {
    atk: Math.floor(
      (player.atk +
        (weapon?.rolled_atk || 0) +
        (armor?.rolled_atk || 0) +
        (accessory?.rolled_atk || 0)) *
        enrageMult,
    ),
    def:
      player.def +
      (weapon?.rolled_def || 0) +
      (armor?.rolled_def || 0) +
      (accessory?.rolled_def || 0),
    maxHp:
      player.max_hp +
      (weapon?.rolled_hp || 0) +
      (armor?.rolled_hp || 0) +
      (accessory?.rolled_hp || 0),
  };
}

// Compatibilité ancienne API (utilisée dans attack.js existant)
export function getAvailableSkills(playerClass, level) {
  return (SKILLS[playerClass] || []).filter((s) => s.unlockLevel <= level);
}

export const ATTACKS_PER_HOUR = parseInt(process.env.ATTACKS_PER_HOUR || "5");
export function nextResetMs(player) {
  return new Date(player.last_attack_reset).getTime() + 3600000 - Date.now();
}
export function formatMs(ms) {
  const m = Math.floor(ms / 60000),
    s = Math.floor((ms % 60000) / 1000);
  return `${m}m ${s}s`;
}

export function hpBar(current, max, length = 10) {
  const filled = Math.round((Math.max(0, current) / max) * length);
  return (
    "█".repeat(Math.max(0, filled)) + "░".repeat(Math.max(0, length - filled))
  );
}
export function xpBar(xp, xpNext, length = 10) {
  const filled = Math.round((xp / xpNext) * length);
  return (
    "▰".repeat(Math.max(0, filled)) + "▱".repeat(Math.max(0, length - filled))
  );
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
  { code: "FR", label: "🇫🇷 France" },
  { code: "BE", label: "🇧🇪 Belgique" },
  { code: "CH", label: "🇨🇭 Suisse" },
  { code: "CA", label: "🇨🇦 Canada" },
  { code: "US", label: "🇺🇸 États-Unis" },
  { code: "GB", label: "🇬🇧 Royaume-Uni" },
  { code: "DE", label: "🇩🇪 Allemagne" },
  { code: "ES", label: "🇪🇸 Espagne" },
  { code: "IT", label: "🇮🇹 Italie" },
  { code: "OTHER", label: "🌍 Autre" },
];
