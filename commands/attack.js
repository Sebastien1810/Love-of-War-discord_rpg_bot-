import {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
} from "discord.js";
import { pool, rollItemStats } from "../utils/database.js";
import {
  CLASSES,
  ZONES,
  RARITY,
  TRAITS,
  SPEC_TREE,
  pickVariant,
  pickVariantForLevel,
  getNamedMonsterStats,
  getExtraTraitsForLevel,
  getExtraSkillsForLevel,
  calcDamage,
  critChance,
  computeStats,
  getAvailableSkills,
  getPlayerSkills,
  skillPower,
  getStatBonus,
  nextResetMs,
  formatMs,
  xpForNextLevel,
  statGainOnLevelUp,
  hpBar,
  formatItemEffects,
} from "../utils/game.js";

export const data = new SlashCommandBuilder()
  .setName("attack")
  .setDescription("Partir à l'aventure dans une zone !");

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
      `SELECT i.*, inv.rolled_atk, inv.rolled_def, inv.rolled_hp, inv.rolled_effect_val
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

async function rollLoot(zoneKey, userId) {
  const zone = ZONES[zoneKey];
  const legendaryChance = {
    forest: 0,
    ruins: 0,
    mines: 0.01,
    castle: 0.03,
    dragon: 0.06,
    abyss: 0.1,
    void: 0.2,
  };
  let rarity;
  if (Math.random() < (legendaryChance[zoneKey] || 0)) {
    rarity = "legendary";
  } else {
    const pool_rarities = zone.lootRarities.filter((r) => r !== "legendary");
    rarity = pool_rarities[Math.floor(Math.random() * pool_rarities.length)];
  }
  const { rows } = await pool.query(
    "SELECT * FROM items WHERE rarity=$1 ORDER BY RANDOM() LIMIT 1",
    [rarity],
  );
  if (!rows.length) return null;
  const item = rows[0];
  const rolled = rollItemStats(item);
  const { rows: invRows } = await pool.query(
    `INSERT INTO inventory (user_id, item_id, rolled_atk, rolled_def, rolled_hp, rolled_effect_val)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [
      userId,
      item.id,
      rolled.rolled_atk,
      rolled.rolled_def,
      rolled.rolled_hp,
      rolled.rolled_effect_val,
    ],
  );
  return { ...item, ...rolled, inv_id: invRows[0].id };
}

async function processVictory(
  player,
  monster,
  variant,
  zoneKey,
  userId,
  realMaxHp,
  isNamed,
) {
  const goldEarned =
    Math.floor(Math.random() * (monster.gold_max - monster.gold_min + 1)) +
    monster.gold_min;
  const xpEarned = Math.floor(monster.xp_reward * variant.xpMult);
  let lootItem = null;
  const lootRoll = variant.lootGuaranteed ? 1 : Math.random();
  if (lootRoll < monster.loot_chance + variant.lootBonus)
    lootItem = await rollLoot(zoneKey, userId);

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
  const effectiveMaxHp = realMaxHp || max_hp;
  const hpAfter = Math.min(
    player.hp + Math.floor(effectiveMaxHp * 0.25),
    effectiveMaxHp,
  );
  await pool.query(
    `UPDATE players SET xp=$1,xp_next=$2,level=$3,atk=$4,def=$5,max_hp=$6,hp=$7,gold=gold+$8,monsters_killed=monsters_killed+1,attacks_used=attacks_used+1 WHERE user_id=$9`,
    [xp, xp_next, level, atk, def, max_hp, hpAfter, goldEarned, userId],
  );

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
  return {
    xpEarned,
    goldEarned,
    lootItem,
    leveledUp,
    newLevel,
    specUnlocked,
    fragsBonus,
  };
}

function zoneMenuEmbed(fp) {
  const availableZones = Object.entries(ZONES).filter(
    ([, z]) => z.minLevel <= fp.level,
  );
  const embed = new EmbedBuilder()
    .setTitle("🗺️ Choisissez votre zone")
    .setColor(0x2dd4bf)
    .setDescription(`**${5 - fp.attacks_used}/5** attaques restantes.`)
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

function initCooldowns(skills) {
  const cd = {};
  for (const s of skills) cd[s.id] = 0;
  return cd;
}

// ─── CALCUL DÉGÂTS SKILL ─────────────────────────────────────────────────────
function computeSkillDamage(
  skillId,
  pow,
  atk,
  mDef,
  ignoreDef,
  mHp,
  monsterMaxHp,
) {
  if (skillId === "w1")
    return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * pow.mult);
  if (skillId === "w2") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "w3") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "w4") {
    let d = 0;
    for (let h = 0; h < pow.hits; h++)
      d += calcDamage(Math.floor(atk * pow.atkMult), mDef, { ignoreDef });
    return d;
  }
  if (skillId === "w5")
    return mHp / monsterMaxHp < pow.threshold
      ? Math.floor(calcDamage(atk, mDef, { ignoreDef }) * pow.mult)
      : calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "w6")
    return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * pow.mult);
  if (skillId === "w_ult")
    return mHp / monsterMaxHp < pow.threshold
      ? mHp
      : Math.floor(calcDamage(atk, mDef, { ignoreDef }) * pow.mult);
  if (skillId === "m1")
    return calcDamage(atk, mDef, { ignoreDef: ignoreDef + pow.ignoreDef });
  if (skillId === "m2") return Math.floor((mHp * pow.drain) / 100);
  if (skillId === "m3")
    return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * pow.mult);
  if (skillId === "m4") return calcDamage(atk, mDef, { ignoreDef });
  if (skillId === "m5") return Math.floor(atk * pow.familiarAtk) * pow.turns;
  if (skillId === "m6") return Math.floor(mHp * pow.drainPct);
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
      ignoreDef: 100,
      isCrit: true,
      critMult: pow.critMult,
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
  return calcDamage(atk, mDef, { ignoreDef });
}

// ─── EFFETS SECONDAIRES SKILL ─────────────────────────────────────────────────
function applySkillSideEffects(skillId, pow, state, pdmg, specs = {}) {
  let desc = "";
  if (skillId === "w2") {
    state.mAtk = Math.floor(state.mAtk * (1 - pow.atkReduce / 100));
    desc += `ATK -${pow.atkReduce}% ! `;
  }
  if (skillId === "w3") {
    state.absorbUsed = true;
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
    state.immuneTurns = specs.w6_var2 === "A" ? 2 : 1;
    desc += `🔱 Immunité ${state.immuneTurns} tour(s) ! `;
  }
  if (skillId === "w_ult") {
    state.immuneTurns = 2;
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
    state.poisonTurns = t;
    state.poisonDmg = pow.poisonDmg;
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
  return desc;
}

// ─── EXECUTE ──────────────────────────────────────────────────────────────────
export async function execute(interaction) {
  await interaction.deferReply();
  const userId = interaction.user.id;
  let player = await getPlayer(userId);
  if (!player)
    return interaction.editReply("❌ Pas de personnage. Utilisez `/start` !");

  if ((Date.now() - new Date(player.last_attack_reset)) / 3600000 >= 1) {
    await pool.query(
      "UPDATE players SET attacks_used=0, last_attack_reset=NOW() WHERE user_id=$1",
      [userId],
    );
    player = await getPlayer(userId);
  }
  if (player.attacks_used >= 5) {
    return interaction.editReply(
      `⏳ Plus d'attaques ! Recharge dans **${formatMs(Math.max(0, nextResetMs(player)))}**.\nUtilisez \`/rest\` pour récupérer.`,
    );
  }

  const { embed, rows } = zoneMenuEmbed(player);
  const mainMsg = await interaction.editReply({
    embeds: [embed],
    components: rows,
  });

  let state = {
    phase: "zone",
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
  };

  const collector = mainMsg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: 300000,
    filter: (b) => b.user.id === userId,
  });

  collector.on("collect", async (btn) => {
    await btn.deferUpdate();
    const { phase } = state;

    if (phase === "zone" && btn.customId.startsWith("zone_")) {
      state.zoneKey = btn.customId.replace("zone_", "");
      state.phase = "mode";
      const { embed: mEmbed, row } = modeMenuEmbed(state.zoneKey);
      await mainMsg.edit({ embeds: [mEmbed], components: [row] });
    } else if (
      phase === "mode" &&
      (btn.customId === "mode_auto" || btn.customId === "mode_interactive")
    ) {
      await startCombat(
        state,
        mainMsg,
        player,
        btn.customId === "mode_auto" ? "auto" : "interactive",
      );
    } else if (phase === "combat_interactive") {
      await handleCombatTurn(btn, state, mainMsg, player);
    } else if (phase === "replay") {
      const reloadPlayer = async () => {
        player = await getPlayer(userId);
        if ((Date.now() - new Date(player.last_attack_reset)) / 3600000 >= 1) {
          await pool.query(
            "UPDATE players SET attacks_used=0,last_attack_reset=NOW() WHERE user_id=$1",
            [userId],
          );
          player = await getPlayer(userId);
        }
        return player.attacks_used >= 5;
      };
      if (btn.customId === "replay_change") {
        if (await reloadPlayer())
          return mainMsg.edit({
            content: `⏳ Plus d'attaques ! Recharge dans **${formatMs(Math.max(0, nextResetMs(player)))}**.`,
            embeds: [],
            components: [],
          });
        state.phase = "zone";
        const { embed: zEmbed, rows: zRows } = zoneMenuEmbed(player);
        await mainMsg.edit({ embeds: [zEmbed], components: zRows });
      } else if (btn.customId.startsWith("replay_")) {
        state.zoneKey = btn.customId.replace("replay_", "");
        if (await reloadPlayer())
          return mainMsg.edit({
            content: `⏳ Plus d'attaques ! Recharge dans **${formatMs(Math.max(0, nextResetMs(player)))}**.`,
            embeds: [],
            components: [],
          });
        state.phase = "mode";
        const { embed: mEmbed, row } = modeMenuEmbed(state.zoneKey);
        await mainMsg.edit({ embeds: [mEmbed], components: [row] });
      }
    }
  });

  collector.on("end", async (_, reason) => {
    if (reason === "time") await mainMsg.delete().catch(() => {});
  });
}

// ─── START COMBAT ─────────────────────────────────────────────────────────────
async function startCombat(state, msg, player, mode) {
  const userId = player.user_id;
  const { weapon, armor, accessory } = await getEquipped(player);
  const { rows: monsters } = await pool.query(
    "SELECT * FROM monsters WHERE zone_key=$1 ORDER BY RANDOM() LIMIT 1",
    [state.zoneKey],
  );
  if (!monsters.length)
    return msg.edit({
      content: "❌ Aucun monstre trouvé.",
      embeds: [],
      components: [],
    });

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

  const {
    atk: baseAtk,
    def: baseDef,
    maxHp,
  } = computeStats(player, weapon, armor, accessory);
  let pDef = baseDef;
  if (base.trait === "def_reduce" || extraTraits.includes("def_reduce"))
    pDef = Math.floor(pDef * 0.8);

  const variantLabel = variant.label ? ` [${variant.label}]` : "";
  const namedLabel = isNamed ? ` ✦Niv.${monsterLevel}` : "";
  const traitInfo = TRAITS[base.trait];
  const cls = CLASSES[player.class];
  const skillSpecs = player.skill_specs || {};
  const availSkills = getPlayerSkills(player.class, player.level, skillSpecs);

  const fullVariantLabel = variantLabel + namedLabel;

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
    Object.assign(state, {
      phase: "combat_interactive",
      monster: { ...base, ...mStats },
      monsterBase: base,
      variant,
      mHp: mStats.hp,
      monsterMaxHp: mStats.hp,
      mAtk: mStats.atk,
      mDef: mStats.def,
      pHp: player.hp,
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
    });
    await msg.edit({
      embeds: [buildCombatEmbed(state)],
      components: buildCombatRow(state),
    });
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
  const userId = player.user_id;
  let mHp = mStats.hp,
    pHp = player.hp,
    mAtk = mStats.atk,
    mDef = mStats.def;
  const ignoreDef = getStatBonus(weapon, armor, "ignore_def", accessory);
  const lifesteal = getStatBonus(weapon, armor, "lifesteal", accessory);
  const thorns = getStatBonus(weapon, armor, "thorns", accessory);
  const critBonus = getStatBonus(weapon, armor, "crit_bonus", accessory);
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
  let extraSkillIdx = 0;
  const log = [],
    monsterMaxHp = mStats.hp;
  let won = false,
    ultUsed = false;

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
    const atk = Math.floor(baseAtk * enrageMult);
    let pdmg = 0,
      skillUsed = null;

    // Familier
    if (familiarTurns > 0) {
      const fDmg = Math.floor(atk * familiarAtk) * familiarCount;
      mHp -= fDmg;
      familiarTurns--;
      log.push(`Tour ${t} 🔯 Familier — **${fDmg}** dmg`);
      if (mHp <= 0) {
        won = true;
        break;
      }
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
        immuneTurns = sk.id === "w_ult" ? 2 : 1;
      if (sk.id === "m4") monsterSkipTurns = skillSpecs.m4_var === "A" ? 1 : 0;
      if (sk.id === "m5") {
        familiarTurns = 3;
        familiarAtk = 0.5;
        familiarCount = 1;
      }
      if (sk.id === "a2") {
        poisonTurns = skillSpecs.a2_var === "A" ? 5 : 3;
        poisonDmg = pow.poisonDmg;
      }
      if (sk.id === "a5") monsterSkipTurns = 1;

      pdmg = computeSkillDamage(
        sk.id,
        pow,
        atk,
        mDef,
        ignoreDef,
        mHp,
        monsterMaxHp,
      );
      if (sk.id === "m2") pHp = Math.min(pHp + pdmg, maxHp);
      if (sk.id === "m3") pHp -= Math.floor((pdmg * pow.selfDmg) / 100);
      if (sk.id === "w4" && skillSpecs.w4_var === "B")
        pHp = Math.min(pHp + Math.floor(pdmg * 0.4), maxHp);
    } else {
      pdmg = calcDamage(atk, mDef, {
        ignoreDef,
        isCrit: Math.random() < critChance(player.class, critBonus),
        critMult: 1.8,
      });
    }

    if (lifesteal > 0 && sk?.id !== "m2")
      pHp = Math.min(pHp + Math.floor((pdmg * lifesteal) / 100), maxHp);
    // Effets réduits si Mystique
    const pDmgEff = Math.floor(pdmg * (1 - effectResist));
    if (poisonTurns > 0) {
      mHp -= Math.floor(poisonDmg * (1 - effectResist));
      poisonTurns--;
    }
    if (burnTurns > 0) {
      mHp -= Math.floor(burnDmg * (1 - effectResist));
      burnTurns--;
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
        mdmg = Math.max(1, Math.floor(calcDamage(effMAtk, pDef) * esk.dmgMult));
        mAtkLabel = ` ${esk.emoji} **${esk.name}**`;
        if (t % ((extraSkills[extraSkillIdx].cooldown || 3) * 2) === 0)
          extraSkillIdx = (extraSkillIdx + 1) % extraSkills.length;
      } else if (
        monsterSkillCd === 0 &&
        base.skill_name &&
        base.skill_dmg_mult &&
        t % (base.skill_cooldown || 3) === 0
      ) {
        mdmg = Math.max(
          1,
          Math.floor(calcDamage(effMAtk, pDef) * base.skill_dmg_mult),
        );
        mAtkLabel = ` ${base.skill_emoji || "⚡"} **${base.skill_name}**`;
        monsterSkillCd = base.skill_cooldown || 3;
      } else {
        mdmg = Math.max(1, calcDamage(effMAtk, pDef));
      }

      // Double attaque Frénétique
      if (isDoublAtk) {
        const d2 = Math.max(1, calcDamage(mAtk, pDef));
        pHp -= d2;
        mdmg += d2;
      }

      if (absorbNext) {
        mdmg = Math.floor(mdmg * 0.5);
        absorbNext = false;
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
        const d2 = Math.max(1, calcDamage(mAtk, pDef));
        pHp -= d2;
        mdmg += d2;
      }
      pHp -= mdmg;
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
        { name: "⚡", value: `${5 - player.attacks_used - 1}/5`, inline: true },
      );
    if (outcome.lootItem)
      embed.addFields({
        name: "🎁 Butin",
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
    if (isNamed)
      embed.addFields({
        name: `👹 ${base.name} évolue !`,
        value: `Passé au niveau **${monsterLevel + 1}** — devient plus puissant pour tout le monde !`,
        inline: false,
      });
    return msg.edit({
      embeds: [embed],
      components: [replayRow(state.zoneKey)],
    });
  } else {
    const respawnHp = Math.max(1, Math.floor(player.max_hp * 0.15));
    await pool.query(
      "UPDATE players SET hp=$1,attacks_used=attacks_used+1 WHERE user_id=$2",
      [respawnHp, userId],
    );
    return msg.edit({
      embeds: [
        new EmbedBuilder()
          .setTitle(`💀 ${base.emoji}${variantLabel} ${base.name} — Défaite`)
          .setColor(0xe74c3c)
          .setDescription(log.slice(-5).join("\n") || "Combat terminé !")
          .addFields(
            {
              name: "😵",
              value: `Réveil à **${respawnHp}** HP.`,
              inline: true,
            },
            {
              name: "⚡",
              value: `${5 - player.attacks_used - 1}/5`,
              inline: true,
            },
          ),
      ],
      components: [replayRow(state.zoneKey)],
    });
  }
}

// ─── COMBAT EMBED & ROW ───────────────────────────────────────────────────────
function buildCombatEmbed(state) {
  const {
    cls,
    variantLabel,
    traitInfo,
    zoneKey,
    monster,
    mHp,
    monsterMaxHp,
    pHp,
    maxHp,
    combatLog,
    turn,
    familiarTurns,
    immuneTurns,
    monsterSkipTurns,
    isNamedMonster,
    monsterLevel,
  } = state;
  const traitStr = traitInfo?.label
    ? `⚠️ **${traitInfo.label}** — *${traitInfo.desc}*`
    : "";
  const skillStr = monster.skill_name
    ? `⚡ **${monster.skill_name}** (CD:${monster.skill_cooldown})`
    : "";
  const namedStr = isNamedMonster
    ? `✦ Monstre Nommé Niv.**${monsterLevel}**`
    : "";
  const statusStr = [
    familiarTurns > 0 ? `🔯 Familier (${familiarTurns})` : "",
    immuneTurns > 0 ? `🛡️ Immunité (${immuneTurns})` : "",
    monsterSkipTurns > 0 ? `⏳ Gelé (${monsterSkipTurns})` : "",
    state.poisonTurns > 0 ? `🕸️ Poison (${state.poisonTurns})` : "",
    state.burnTurns > 0 ? `🔥 Brûlure (${state.burnTurns})` : "",
  ]
    .filter(Boolean)
    .join(" | ");

  return new EmbedBuilder()
    .setTitle(
      `⚔️ ${ZONES[zoneKey].emoji} ${ZONES[zoneKey].name} — Tour ${turn + 1}`,
    )
    .setColor(cls.color)
    .setDescription(
      [
        `${cls.emoji} **Vous** ❤️ ${hpBar(pHp, maxHp)} ${pHp}/${maxHp}`,
        `${monster.emoji}${variantLabel} **${monster.name}** ❤️ ${hpBar(mHp, monsterMaxHp)} ${mHp}/${monsterMaxHp}`,
        namedStr,
        traitStr,
        skillStr,
        statusStr,
        "━━━━━━━━━━━━━━━━━━━━━━",
        combatLog.slice(-3).join("\n") || "…",
      ]
        .filter(Boolean)
        .join("\n"),
    );
}

function buildCombatRow(state) {
  const { availSkills, skillCooldowns, ultUsed } = state;
  const skBtns = availSkills.map((s) =>
    new ButtonBuilder()
      .setCustomId(`sk_${s.id}`)
      .setLabel(
        `${s.emoji} ${s.name}${skillCooldowns[s.id] > 0 ? ` (${skillCooldowns[s.id]})` : ""}`,
      )
      .setStyle(
        s.id.endsWith("_ult") ? ButtonStyle.Success : ButtonStyle.Primary,
      )
      .setDisabled(
        skillCooldowns[s.id] > 0 || (s.id.endsWith("_ult") && ultUsed),
      ),
  );
  const allBtns = [
    new ButtonBuilder()
      .setCustomId("atk")
      .setLabel("⚔️ Attaquer")
      .setStyle(ButtonStyle.Danger),
    ...skBtns,
    new ButtonBuilder()
      .setCustomId("flee")
      .setLabel("🏃 Fuir")
      .setStyle(ButtonStyle.Secondary),
  ];
  const rows = [];
  for (let i = 0; i < allBtns.length; i += 5)
    rows.push(new ActionRowBuilder().addComponents(allBtns.slice(i, i + 5)));
  return rows;
}

// ─── INTERACTIVE TURN ─────────────────────────────────────────────────────────
async function handleCombatTurn(btn, state, msg, player) {
  const userId = player.user_id;
  state.turn++;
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

  if (base.trait === "atk_growth" || extraTraits?.includes("atk_growth")) {
    mAtk = Math.floor(
      base.atk * variant.atkMult * Math.pow(1.1, state.turn - 1),
    );
    state.mAtk = mAtk;
  }
  if (base.trait === "def_growth" || extraTraits?.includes("def_growth")) {
    mDef = Math.floor(
      base.def * variant.defMult * Math.pow(1.1, state.turn - 1),
    );
    state.mDef = mDef;
  }

  const enrageBonus = getStatBonus(weapon, armor, "enrage_self", accessory);
  const enrageMult =
    enrageBonus > 0 && pHp / maxHp < 0.3 ? 1 + enrageBonus / 100 : 1;
  const atk = Math.floor(baseAtk * enrageMult);
  const effIgnoreDef =
    getStatBonus(weapon, armor, "ignore_def", accessory) +
    (ignoreDefTurns > 0 ? 100 : 0);
  const lifesteal = getStatBonus(weapon, armor, "lifesteal", accessory);
  const thorns = getStatBonus(weapon, armor, "thorns", accessory);
  const effectResist = variant.effectResist || 0;
  if (ignoreDefTurns > 0) {
    state.ignoreDefTurns--;
    ignoreDefTurns--;
  }
  let pdmg = 0,
    turnDesc = "";

  // Familier
  if (familiarTurns > 0) {
    const fDmg = Math.floor(atk * familiarAtk) * familiarCount;
    mHp -= fDmg;
    state.familiarTurns--;
    combatLog.push(
      `Tour ${state.turn} 🔯 Familier x${familiarCount} — **${fDmg}** dmg`,
    );
    if (mHp <= 0) {
      state.phase = "replay";
      state.mHp = 0;
      const outcome = await processVictory(
        player,
        base,
        variant,
        zoneKey,
        userId,
        maxHp,
        isNamedMonster,
      );
      return await showVictory(
        msg,
        state,
        outcome,
        player,
        base,
        pHp,
        maxHp,
        combatLog,
        zoneKey,
      );
    }
  }

  if (btn.customId === "flee") {
    const fc =
      variant.key === "normal" ? 0.7 : variant.key === "ancient" ? 0.1 : 0.3;
    if (Math.random() < fc) {
      await pool.query(
        "UPDATE players SET attacks_used=attacks_used+1 WHERE user_id=$1",
        [userId],
      );
      state.phase = "replay";
      return msg.edit({
        embeds: [
          new EmbedBuilder()
            .setTitle("🏃 Fuite réussie")
            .setColor(0x95a5a6)
            .setDescription(`Vous fuyez.\n⚡ ${5 - player.attacks_used - 1}/5`),
        ],
        components: [replayRow(zoneKey)],
      });
    }
    combatLog.push(`Tour ${state.turn} — 🏃 Fuite échouée !`);
    state.combatLog = combatLog;
    return msg.edit({
      embeds: [buildCombatEmbed(state)],
      components: buildCombatRow(state),
    });
  } else if (btn.customId === "atk") {
    const isCrit =
      Math.random() <
      critChance(
        player.class,
        getStatBonus(weapon, armor, "crit_bonus", accessory),
      );
    pdmg = calcDamage(atk, mDef, {
      ignoreDef: effIgnoreDef,
      isCrit,
      critMult: 1.8,
    });
    turnDesc = isCrit ? "💥 CRITIQUE — " : "";
  } else if (btn.customId.startsWith("sk_")) {
    const skId = btn.customId.replace("sk_", "");
    const sk = availSkills.find((s) => s.id === skId);
    if (
      !sk ||
      skillCooldowns[skId] > 0 ||
      (skId.endsWith("_ult") && state.ultUsed)
    )
      return;
    const pow = skillPower(skId, player.level);
    skillCooldowns[skId] = sk.cooldownTurns;
    if (skId.endsWith("_ult")) state.ultUsed = true;
    turnDesc = `${sk.emoji} **${sk.name}** — `;
    pdmg = computeSkillDamage(
      skId,
      pow,
      atk,
      mDef,
      effIgnoreDef,
      mHp,
      monsterMaxHp,
    );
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
  }

  if (lifesteal > 0 && pdmg > 0 && !btn.customId.includes("m2"))
    pHp = Math.min(pHp + Math.floor((pdmg * lifesteal) / 100), maxHp);
  if (poisonTurns > 0) {
    mHp -= Math.floor(poisonDmg * (1 - effectResist));
    state.poisonTurns--;
  }
  if (burnTurns > 0) {
    mHp -= Math.floor(burnDmg * (1 - effectResist));
    state.burnTurns--;
  }
  mHp -= Math.floor(pdmg * (1 - effectResist));

  if (
    mHp <= 0 &&
    (base.trait === "resurrection" || extraTraits?.includes("resurrection")) &&
    !resurrected
  ) {
    mHp = Math.floor(monsterMaxHp * 0.3);
    state.resurrected = true;
    combatLog.push(`Tour ${state.turn} — ☠️ **Résurrection !**`);
  }

  if (mHp <= 0) {
    state.phase = "replay";
    state.mHp = 0;
    const outcome = await processVictory(
      player,
      base,
      variant,
      zoneKey,
      userId,
      maxHp,
      isNamedMonster,
    );
    return await showVictory(
      msg,
      state,
      outcome,
      player,
      base,
      pHp,
      maxHp,
      combatLog,
      zoneKey,
    );
  }

  // Attaque monstre
  const effMAtk =
    (base.trait === "enrage" || extraTraits?.includes("enrage")) &&
    mHp / monsterMaxHp < 0.5
      ? Math.floor(mAtk * 2)
      : mAtk;
  let mdmg = 0,
    mAtkLabel = "";
  if (monsterSkipTurns > 0) {
    monsterSkipTurns--;
    state.monsterSkipTurns = monsterSkipTurns;
    mAtkLabel = " ⏳[Annulé]";
  } else {
    // Skills monstres nommés
    if (
      isNamedMonster &&
      extraSkills?.length > 0 &&
      state.turn % (extraSkills[0].cooldown || 3) === 0
    ) {
      const esk = extraSkills[Math.floor(state.turn / 3) % extraSkills.length];
      mdmg = Math.max(1, Math.floor(calcDamage(effMAtk, pDef) * esk.dmgMult));
      mAtkLabel = ` ${esk.emoji} **${esk.name}**`;
    } else if (
      monsterSkillCd === 0 &&
      base.skill_name &&
      base.skill_dmg_mult &&
      state.turn % (base.skill_cooldown || 3) === 0
    ) {
      mdmg = Math.max(
        1,
        Math.floor(calcDamage(effMAtk, pDef) * base.skill_dmg_mult),
      );
      mAtkLabel = ` ${base.skill_emoji || "⚡"} **${base.skill_name}**`;
      state.monsterSkillCd = base.skill_cooldown || 3;
      monsterSkillCd = state.monsterSkillCd;
    } else {
      mdmg = Math.max(1, calcDamage(effMAtk, pDef));
    }
    // Frénétique double attaque
    if (variant.doubleAtk) {
      const d2 = Math.max(1, calcDamage(mAtk, pDef));
      pHp -= d2;
      mdmg += d2;
    }
    if (absorbUsed) {
      mdmg = Math.floor(
        mdmg * (1 - getStatBonus(weapon, armor, "absorb", accessory) / 100),
      );
      state.absorbUsed = false;
    }
    if (immuneTurns > 0) {
      mdmg = 0;
      state.immuneTurns--;
      mAtkLabel += " [Immunité]";
    }
    if (thorns > 0) mHp = Math.max(0, mHp - Math.floor((mdmg * thorns) / 100));
    if (base.trait === "lifesteal" || extraTraits?.includes("lifesteal"))
      mHp = Math.min(mHp + Math.floor(mdmg * 0.25), monsterMaxHp);
    if (base.trait === "double_attack" && mHp / monsterMaxHp > 0.5) {
      const d2 = Math.max(1, calcDamage(mAtk, pDef));
      pHp -= d2;
      mdmg += d2;
    }
    pHp -= mdmg;
  }

  combatLog.push(
    `Tour ${state.turn} — ${turnDesc}Vous **${pdmg}** | ${base.emoji}${mAtkLabel} **${mdmg}**`,
  );
  for (const id of Object.keys(skillCooldowns))
    if (skillCooldowns[id] > 0) skillCooldowns[id]--;
  if (monsterSkillCd > 0) state.monsterSkillCd--;
  state.mHp = mHp;
  state.pHp = pHp;
  state.combatLog = combatLog;
  state.mAtk = mAtk;
  state.skillCooldowns = skillCooldowns;

  if (pHp <= 0) {
    state.phase = "replay";
    state.pHp = 0;
    const respHp = Math.max(1, Math.floor(player.max_hp * 0.15));
    await pool.query(
      "UPDATE players SET hp=$1,attacks_used=attacks_used+1 WHERE user_id=$2",
      [respHp, userId],
    );
    return msg.edit({
      embeds: [
        new EmbedBuilder()
          .setTitle(`💀 Défaite — ${base.emoji} ${base.name}`)
          .setColor(0xe74c3c)
          .setDescription(combatLog.slice(-3).join("\n") || "Combat terminé !")
          .addFields(
            { name: "😵", value: `Réveil à **${respHp}** HP.`, inline: true },
            {
              name: "⚡",
              value: `${5 - player.attacks_used - 1}/5`,
              inline: true,
            },
          ),
      ],
      components: [replayRow(zoneKey)],
    });
  }
  await msg.edit({
    embeds: [buildCombatEmbed(state)],
    components: buildCombatRow(state),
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
      { name: "⚡", value: `${5 - player.attacks_used - 1}/5`, inline: true },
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
  if (state.isNamedMonster)
    e.addFields({
      name: `👹 ${base.name} évolue !`,
      value: `Passé au niveau **${monsterLevel + 1}** !`,
    });
  return msg.edit({ embeds: [e], components: [replayRow(zoneKey)] });
}
