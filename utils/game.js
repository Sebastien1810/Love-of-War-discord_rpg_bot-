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

export const SKILLS = {
  warrior: [
    {
      id: 1,
      name: "Frappe Puissante",
      emoji: "💥",
      desc: "Inflige 1.6× les dégâts normaux. Puissance augmente avec le niveau.",
      unlockLevel: 1,
      cooldownTurns: 3,
    },
    {
      id: 2,
      name: "Cri de Guerre",
      emoji: "📣",
      desc: "Attaque et réduit l'ATK du monstre de 20-35% pour le reste du combat.",
      unlockLevel: 8,
      cooldownTurns: 4,
    },
    {
      id: 3,
      name: "Bouclier Divin",
      emoji: "🛡️",
      desc: "Attaque et absorbe 40-60% des dégâts reçus au prochain tour.",
      unlockLevel: 15,
      cooldownTurns: 5,
    },
  ],
  mage: [
    {
      id: 1,
      name: "Boule de Feu",
      emoji: "🔥",
      desc: "Ignore 25-55% de la DEF ennemie. Parfait contre les blindés.",
      unlockLevel: 1,
      cooldownTurns: 3,
    },
    {
      id: 2,
      name: "Drain de Mana",
      emoji: "💜",
      desc: "Draine 15-30% des HP actuels du monstre directement.",
      unlockLevel: 8,
      cooldownTurns: 4,
    },
    {
      id: 3,
      name: "Tempête Arcanique",
      emoji: "⚡",
      desc: "Frappe à 2.5× les dégâts mais coûte 10% de vos propres HP.",
      unlockLevel: 15,
      cooldownTurns: 5,
    },
  ],
  archer: [
    {
      id: 1,
      name: "Tir Précis",
      emoji: "🎯",
      desc: "Coup critique garanti à 1.8-2.5× les dégâts selon le niveau.",
      unlockLevel: 1,
      cooldownTurns: 3,
    },
    {
      id: 2,
      name: "Flèche Empoisonnée",
      emoji: "🕸️",
      desc: "Empoisonne le monstre pour 8-20 dégâts/tour pendant 3 tours.",
      unlockLevel: 8,
      cooldownTurns: 4,
    },
    {
      id: 3,
      name: "Pluie de Flèches",
      emoji: "🌧️",
      desc: "Tire 2-3 flèches à 60% ATK chacune. Total souvent supérieur à une attaque normale.",
      unlockLevel: 15,
      cooldownTurns: 5,
    },
  ],
};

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

export function skillPower(skillKey, level) {
  const t = Math.min(level / 20, 1);
  return (
    {
      warrior_1: { mult: 1.6 + t * 0.4 },
      warrior_2: { atkReduce: Math.floor(20 + t * 15) },
      warrior_3: { absorb: Math.floor(40 + t * 20) },
      mage_1: { ignoreDef: Math.floor(25 + t * 30) },
      mage_2: { drain: Math.floor(15 + t * 15) },
      mage_3: { mult: 2.5, selfDmg: 10 },
      archer_1: { critMult: 1.8 + t * 0.7 },
      archer_2: { poisonDmg: Math.floor(8 + t * 12) },
      archer_3: { hits: level >= 15 ? 3 : 2 },
    }[skillKey] || {}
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
