import { pool } from './database.js';
import {
  CLASSES, SPEC_BRANCHES,
  calcDamage, computeStats, getPlayerSkills,
  statGainOnLevelUp, xpForNextLevel, getStatBonus,
} from './game.js';

// ─── CONFIG ───────────────────────────────────────────────────────────────────
export const NPC_CONFIG = {
  aldric: {
    name: 'Aldric le Vagabond',
    class: 'warrior',
    baseSpec: 'berserker',
    deathChance: 0.20,
    combatsPerCycle: 3,
    zoneStrategy: 'aggressive',
    color: 0xc0392b,
    emoji: '⚔️',
    signature: "Je combats parce que c'est tout ce que je sais faire.",
    dialogues: {
      low: [
        "Je débute à peine. Ne me regarde pas comme ça.",
        "Chaque combat m'endurcit un peu plus.",
        "Je n'ai pas encore trouvé mes marques ici.",
      ],
      mid: [
        "J'ai survécu à {kills} combats. Certains auraient abandonné bien avant.",
        "Le Château commence à me connaître.",
        "Mes blessures me rappellent que je suis encore vivant.",
      ],
      high: [
        "Le Château... ces salles ne me font plus peur. Mais le Dragon, c'est autre chose.",
        "J'ai vu des guerriers bien meilleurs que moi tomber ici.",
        "{kills} ennemis vaincus. Je compte plus les cicatrices.",
      ],
      legend: [
        "J'ai vu des choses dans l'Abîme que tu ne voudrais pas imaginer.",
        "Le Vide... il te change. Pas toujours en bien.",
        "Je cherche quelque chose dans ces profondeurs. Je le trouverai.",
      ],
      afterDeath: [
        "Je me suis fait avoir. Ça n'arrivera plus.",
        "Une erreur stupide. Je n'aurais pas dû sous-estimer cette créature.",
        "... Parlons d'autre chose.",
      ],
      streak: [
        "{streak} victoires consécutives. Je suis en feu.",
        "Ils n'arrivent plus à m'arrêter.",
        "Chaque victoire affûte mes instincts.",
      ],
      duelloss: [
        "Trop lent. Reviens quand tu seras prêt.",
        "Bien. Mais tu as encore du chemin.",
        "Ne te réjouis pas trop vite.",
      ],
      duelwin: [
        "...Bien joué. Tu mérites ce point.",
        "Je ne t'avais pas vu venir. Respect.",
        "Tu m'as surpris. C'est rare.",
      ],
    },
  },

  seila: {
    name: 'Seïla la Rôdeuse',
    class: 'archer',
    baseSpec: 'assassin',
    deathChance: 0.05,
    combatsPerCycle: 4,
    zoneStrategy: 'safe',
    color: 0x27ae60,
    emoji: '🏹',
    signature: "Je ne rate jamais ma cible.",
    dialogues: {
      low: [
        "Je t'observe depuis un moment. Tu fais beaucoup d'erreurs.",
        "La patience est la première arme d'un chasseur.",
        "Apprends à écouter le silence avant d'agir.",
      ],
      mid: [
        "J'ai farmé {farm_count} fois. La patience paie toujours.",
        "Chaque élite que j'abats m'apprend quelque chose.",
        "Mon loot parle pour moi.",
      ],
      high: [
        "Les élites me craignent maintenant. C'est mérité.",
        "Je n'ai pas besoin de parler fort pour être respectée.",
        "J'ai looté des choses que tu n'as probablement jamais vues.",
      ],
      legend: [
        "...",
        "*(elle tourne le dos et repart)*",
        "Tu n'as pas besoin de savoir ce que j'ai vu.",
      ],
      afterDeath: [
        "Une erreur de calcul. Ça n'arrivera plus.",
        "Je sous-estimais cette créature. Faute corrigée.",
        "*(silence)*",
      ],
      streak: [
        "Efficacité maximale.",
        "{streak} cibles éliminées sans faillir.",
        "Je n'ai pas encore trouvé mon égal ici.",
      ],
      duelloss: [
        "Impressionnant. Je ne l'avais pas vu venir.",
        "Tu m'as surprise. C'est... inhabituel.",
        "*(un léger sourire)* Bien joué.",
      ],
      duelwin: [
        "*(silence — elle repart sans un mot)*",
        "Trop prévisible.",
        "Entraîne-toi encore.",
      ],
    },
  },

  morvyn: {
    name: 'Morvyn le Proscrit',
    class: 'mage',
    baseSpec: 'necro',
    deathChance: 0.15,
    combatsPerCycle: null,
    activationChance: 0.40,
    zoneStrategy: 'random',
    color: 0x8e44ad,
    emoji: '🔮',
    signature: "Les morts m'obéissent mieux que les vivants.",
    dialogues: {
      inactive: [
        "Je me repose. Les morts peuvent attendre.",
        "Pas aujourd'hui. J'ai des rituels à terminer.",
        "Reviens plus tard. Ou pas.",
      ],
      low: [
        "Tu veux quelque chose ? Parle vite, j'ai des rituels à terminer.",
        "Je commence à peine à comprendre ce monde.",
        "Nécromancien... ils m'ont banni pour ça. Leur perte.",
      ],
      mid: [
        "J'ai invoqué {kills} âmes aujourd'hui. Mon armée grandit.",
        "Chaque mort que je croise renforce mon pouvoir.",
        "Les vivants me fuient. Les morts, eux, m'écoutent.",
      ],
      high: [
        "Tu sais ce que j'ai trouvé dans le Château ? Des âmes perdues. Utiles.",
        "Mon bâton a absorbé l'essence de {kills} créatures. Il devient... conscient.",
        "Je cherche quelque chose d'ancien dans ces ruines. Je le sens.",
      ],
      legend: [
        "Tu sais ce que j'ai découvert dans le Vide ? Non. Et tu ne veux pas savoir.",
        "L'Abîme m'a révélé des vérités que les vivants ne peuvent pas comprendre.",
        "Je suis au-delà de la mort maintenant. Littéralement.",
      ],
      afterDeath: [
        "Une contrariété temporaire.",
        "La mort ne m'effraie pas. Je la pratique.",
        "Intéressant... je n'avais pas prévu ça.",
      ],
      streak: [
        "Mes squelettes deviennent plus efficaces à chaque victoire.",
        "{streak} victoires. L'armée des morts est imparable.",
        "Ils essaient de me tuer. C'est touchant.",
      ],
      duelloss: [
        "Tu as de la chance que mes squelettes soient fatigués.",
        "Je me suis retenu. Souviens-toi-en.",
        "*(il note quelque chose dans un grimoire)* Intéressant.",
      ],
      duelwin: [
        "Prévisible. Comme tous les vivants.",
        "Mes morts t'ont eu. Pas moi. Nuance.",
        "Tu aurais dû fuir quand tu en avais l'occasion.",
      ],
    },
  },
};

// ─── ZONES ────────────────────────────────────────────────────────────────────
const ZONE_ORDER = ['forest', 'ruins', 'mines', 'castle', 'dragon', 'abyss', 'void'];
const ZONE_MIN_LEVEL = { forest: 1, ruins: 4, mines: 7, castle: 10, dragon: 15, abyss: 20, void: 30 };

function getZoneForNpc(npc) {
  const available = ZONE_ORDER.filter(z => npc.level >= ZONE_MIN_LEVEL[z]);
  if (!available.length) return 'forest';
  if (npc.npc_id === 'aldric') return available[available.length - 1];
  if (npc.npc_id === 'seila') return available.length > 1 ? available[available.length - 2] : available[0];
  return available[Math.floor(Math.random() * available.length)];
}

// ─── DB HELPERS ───────────────────────────────────────────────────────────────
export async function getNpc(npcId) {
  const { rows } = await pool.query('SELECT * FROM npc_adventurers WHERE npc_id=$1', [npcId]);
  return rows[0] || null;
}

async function saveNpc(npc) {
  await pool.query(`
    UPDATE npc_adventurers SET
      level=$1, xp=$2, hp=$3, max_hp=$4, atk=$5, def=$6, gold=$7,
      equipped_weapon=$8, equipped_armor=$9, equipped_accessory=$10,
      last_farm=NOW(), farm_count=$11, kills=$12, deaths=$13,
      win_streak=$14, current_streak=$15, last_death=$16, specialization=$17
    WHERE npc_id=$18
  `, [
    npc.level, npc.xp, npc.hp, npc.max_hp, npc.atk, npc.def, npc.gold,
    npc.equipped_weapon, npc.equipped_armor, npc.equipped_accessory,
    npc.farm_count, npc.kills, npc.deaths,
    npc.win_streak, npc.current_streak, npc.last_death || null, npc.specialization || null,
    npc.npc_id,
  ]);
}

async function getRandomItemForZone(zoneKey, type = null) {
  const typeClause = type ? `AND type=$2` : '';
  const params = type ? [zoneKey, type] : [zoneKey];
  const { rows } = await pool.query(
    `SELECT * FROM items WHERE zone_key=$1 ${typeClause} ORDER BY RANDOM() LIMIT 1`,
    params,
  );
  return rows[0] || null;
}

async function getItemById(id) {
  if (!id) return null;
  const { rows } = await pool.query('SELECT * FROM items WHERE id=$1', [id]);
  return rows[0] || null;
}

function itemScore(item) {
  if (!item) return 0;
  return (item.atk_bonus || 0) + (item.def_bonus || 0) + Math.floor((item.hp_bonus || 0) / 5);
}

async function tryEquipLoot(npc, item) {
  if (!item) return;
  const slotKey = `equipped_${item.type}`;
  const current = await getItemById(npc[slotKey]);
  if (itemScore(item) > itemScore(current)) {
    npc[slotKey] = item.id;
  }
}

// ─── DIALOGUE ─────────────────────────────────────────────────────────────────
export function getDialogue(npcId, context, npc) {
  const cfg = NPC_CONFIG[npcId];
  if (!cfg) return '...';
  const lines = cfg.dialogues[context];
  if (!lines?.length) return '...';
  const line = lines[Math.floor(Math.random() * lines.length)];
  return line
    .replace('{kills}', npc.kills)
    .replace('{streak}', npc.current_streak)
    .replace('{farm_count}', npc.farm_count);
}

export function pickDialogueContext(npc) {
  const cfg = NPC_CONFIG[npc.npc_id];
  // Morvyn inactif — stocké hors contexte, handled in command
  const hoursAfterDeath = npc.last_death
    ? (Date.now() - new Date(npc.last_death).getTime()) / 3600000
    : Infinity;
  if (hoursAfterDeath < 5) return 'afterDeath';
  if (npc.current_streak > 10) return 'streak';
  if (npc.level >= 50) return 'legend';
  if (npc.level >= 30) return 'high';
  if (npc.level >= 10) return 'mid';
  return 'low';
}

// ─── LEVEL UP ─────────────────────────────────────────────────────────────────
function onNpcLevelUp(npc) {
  const gain = statGainOnLevelUp(npc.class);
  npc.max_hp += gain.hp;
  npc.atk    += gain.atk;
  npc.def    += gain.def;
  npc.hp      = npc.max_hp;
}

// ─── COMBAT SIMULATION ────────────────────────────────────────────────────────
function simulateCombat(npc, monster, config) {
  const npcDmg     = Math.max(1, npc.atk - Math.floor(monster.def / 2));
  const monsterDmg = Math.max(1, monster.atk - Math.floor(npc.def / 2));
  const npcTTK     = Math.ceil(monster.hp / npcDmg);
  const monTTK     = Math.ceil(npc.max_hp / monsterDmg);

  const win  = npcTTK <= monTTK;
  const died = !win && Math.random() < config.deathChance;

  return {
    win,
    died,
    xpGained:   win ? monster.xp_reward : Math.floor(monster.xp_reward * 0.3),
    goldGained: win ? Math.floor(Math.random() * 50 + 10) : 0,
    loot:       win && Math.random() < 0.3,
  };
}

// ─── FARM CYCLE ───────────────────────────────────────────────────────────────
export async function farmCycle(npcId) {
  const npc = await getNpc(npcId);
  if (!npc) return;
  const config = NPC_CONFIG[npcId];

  // Morvyn : 40% chance d'être actif ce cycle
  if (npcId === 'morvyn' && Math.random() > (config.activationChance ?? 1)) {
    console.log(`[NPC] ${config.name} est inactif ce cycle.`);
    return;
  }

  const nbCombats = config.combatsPerCycle ?? (Math.floor(Math.random() * 5) + 1);
  console.log(`[NPC] ${config.name} commence ${nbCombats} combat(s) dans ${getZoneForNpc(npc)}.`);

  for (let i = 0; i < nbCombats; i++) {
    const zone = getZoneForNpc(npc);
    const { rows: monsters } = await pool.query(
      'SELECT * FROM monsters WHERE zone_key=$1 ORDER BY RANDOM() LIMIT 1',
      [zone],
    );
    if (!monsters.length) continue;
    const monster = monsters[0];

    const result = simulateCombat(npc, monster, config);

    npc.farm_count++;
    npc.gold += result.goldGained;
    npc.xp   += result.xpGained;
    if (result.win) {
      npc.kills++;
      npc.current_streak++;
      npc.win_streak = Math.max(npc.win_streak, npc.current_streak);
      npc.hp = npc.max_hp;
    } else if (result.died) {
      npc.deaths++;
      npc.current_streak = 0;
      npc.hp = Math.max(1, Math.floor(npc.max_hp * 0.15));
      npc.last_death = new Date();
    } else {
      npc.current_streak++;
      npc.hp = npc.max_hp;
    }

    // Level-up loop
    while (npc.xp >= xpForNextLevel(npc.level) && npc.level < 100) {
      npc.xp -= xpForNextLevel(npc.level);
      npc.level++;
      onNpcLevelUp(npc);
      console.log(`[NPC] ${config.name} monte au niveau ${npc.level} !`);
    }

    // Spécialisation auto à niveau 10
    if (npc.level >= 10 && !npc.specialization) {
      npc.specialization = config.baseSpec;
      console.log(`[NPC] ${config.name} se spécialise en ${config.baseSpec} !`);
    }

    // Loot
    if (result.loot) {
      const types = ['weapon', 'armor', 'accessory'];
      const type  = types[Math.floor(Math.random() * types.length)];
      const item  = await getRandomItemForZone(zone, type);
      if (item) await tryEquipLoot(npc, item);
    }
  }

  await saveNpc(npc);
  console.log(`[NPC] Cycle terminé pour ${config.name}. (Niv.${npc.level}, ${npc.kills} kills)`);
}

// ─── FIGHTER STATE POUR DUEL NPC ─────────────────────────────────────────────
async function fetchNpcItem(itemId) {
  if (!itemId) return null;
  const { rows } = await pool.query(
    `SELECT *,
       atk_bonus    AS rolled_atk,
       def_bonus    AS rolled_def,
       hp_bonus     AS rolled_hp,
       effect_1_val AS rolled_effect_val
     FROM items WHERE id=$1`,
    [itemId],
  );
  return rows[0] || null;
}

export async function buildNpcFighterState(npc) {
  const [weapon, armor, accessory] = await Promise.all([
    fetchNpcItem(npc.equipped_weapon),
    fetchNpcItem(npc.equipped_armor),
    fetchNpcItem(npc.equipped_accessory),
  ]);

  // fake player-like object for computeStats / getPlayerSkills
  const playerObj = {
    user_id: npc.npc_id,
    username: npc.name,
    class: npc.class,
    level: npc.level,
    specialization: npc.specialization || null,
    skill_specs: {},
    atk: npc.atk,
    def: npc.def,
    max_hp: npc.max_hp,
    equipped_weapon: npc.equipped_weapon,
    equipped_armor: npc.equipped_armor,
    equipped_accessory: npc.equipped_accessory,
  };

  const { atk, def, maxHp } = computeStats(playerObj, weapon, armor, accessory);
  const skills = getPlayerSkills(npc.class, npc.level, {}, npc.specialization || null);
  const cooldowns = Object.fromEntries(skills.map(s => [s.id, 0]));

  return {
    player: playerObj,
    weapon, armor, accessory,
    hp: maxHp, maxHp,
    atk, def,
    skills, skillCooldowns: cooldowns,
    skillSpecs: {},
    ultUsed: false,
    // buff states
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
    stunned: 0,
    poisonTurns: 0, poisonDmg: 0,
    burnTurns: 0, burnDmg: 0,
    brdMissTurns: 0,
    brdSelfDmgTurns: 0,
    eleBurnTurns: 0, eleBurnDmg: 0,
  };
}

// ─── NPC AI ───────────────────────────────────────────────────────────────────
export function getNpcAiAction(npcId, npcFighter) {
  const skills = npcFighter.skills;
  const cd = npcFighter.skillCooldowns;

  function available(id) {
    const s = skills.find(sk => sk.id === id);
    if (!s) return false;
    if (id.endsWith('_ult') && npcFighter.ultUsed) return false;
    return (cd[id] ?? 1) === 0;
  }

  if (npcId === 'aldric') {
    // Berserker agressif : rage > cleave > strike > attaque
    if (available('brs_rage'))   return 'brs_rage';
    if (available('brs_cleave')) return 'brs_cleave';
    if (available('w2'))         return 'w2';
    return null;
  }

  if (npcId === 'seila') {
    // Assassin tactique : esquive si bas HP, sinon frappe critique
    const hpPct = npcFighter.hp / npcFighter.maxHp;
    if (hpPct < 0.5 && available('ass_evade')) return 'ass_evade';
    if (available('ass_strike'))               return 'ass_strike';
    if (available('a1'))                       return 'a1';
    return null;
  }

  if (npcId === 'morvyn') {
    // Nécro imprévisible : skill aléatoire ou attaque (50/50)
    if (Math.random() < 0.5) {
      const avail = skills.filter(s => available(s.id));
      if (avail.length > 0) return avail[Math.floor(Math.random() * avail.length)].id;
    }
    return null;
  }

  return null;
}

// ─── RÉSULTAT DUEL NPC ────────────────────────────────────────────────────────
export async function applyNpcDuelResult(userId, won) {
  const pts = won ? 15 : -10;
  if (pts > 0) {
    await pool.query(
      'UPDATE pvp_stats SET points=points+$2, wins=wins+1, streak=streak+1, updated_at=NOW() WHERE user_id=$1',
      [userId, pts],
    );
  } else {
    await pool.query(
      'UPDATE pvp_stats SET points=GREATEST(0,points+$2), losses=losses+1, streak=0, updated_at=NOW() WHERE user_id=$1',
      [userId, pts],
    );
  }
  // Créer entrée pvp_stats si absente
  await pool.query(
    'INSERT INTO pvp_stats (user_id) VALUES ($1) ON CONFLICT DO NOTHING',
    [userId],
  );
}
