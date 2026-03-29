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
  pickVariant,
  calcDamage,
  critChance,
  computeStats,
  getAvailableSkills,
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
) {
  const goldEarned =
    Math.floor(Math.random() * (monster.gold_max - monster.gold_min + 1)) +
    monster.gold_min;
  const xpEarned = Math.floor(monster.xp_reward * variant.xpMult);
  let lootItem = null;
  if (Math.random() < monster.loot_chance + variant.lootBonus)
    lootItem = await rollLoot(zoneKey, userId);
  let { level, xp, xp_next, atk, def, max_hp } = player;
  xp += xpEarned;
  let leveledUp = false;
  const gains = statGainOnLevelUp(player.class);
  while (xp >= xp_next) {
    xp -= xp_next;
    level++;
    xp_next = xpForNextLevel(level);
    atk += gains.atk;
    def += gains.def;
    max_hp += gains.hp;
    leveledUp = true;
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
  return { xpEarned, goldEarned, lootItem, leveledUp, newLevel: level };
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
        value: `Niv.${z.minLevel}+ | Loot max : ${z.lootRarities[z.lootRarities.length - 1]}`,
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
  const embed = new EmbedBuilder()
    .setTitle(`${zone.emoji} ${zone.name}`)
    .setColor(0x2dd4bf)
    .setDescription(
      "**⚡ Automatique** — Résultat immédiat.\n**🎮 Interactif** — Tour par tour avec vos compétences.",
    );
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("mode_auto")
      .setLabel("⚡ Automatique")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("mode_interactive")
      .setLabel("🎮 Interactif")
      .setStyle(ButtonStyle.Primary),
  );
  return { embed, row };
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
    skillCooldowns: { 1: 0, 2: 0, 3: 0 },
    monsterSkillCd: 0,
    poisonTurns: 0,
    poisonDmg: 0,
    absorbUsed: false,
    resurrected: false,
    atkReduceApplied: false,
    combatLog: [],
    turn: 0,
    monsterMaxHp: 0,
    variantLabel: "",
    traitInfo: null,
    cls: null,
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
            "UPDATE players SET attacks_used=0, last_attack_reset=NOW() WHERE user_id=$1",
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

  const base = monsters[0];
  const variant = pickVariant();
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
  if (base.trait === "def_reduce") pDef = Math.floor(pDef * 0.8);

  const variantLabel = variant.label ? ` [${variant.label}]` : "";
  const traitInfo = TRAITS[base.trait];
  const cls = CLASSES[player.class];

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
      variantLabel,
      traitInfo,
      cls,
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
      availSkills: getAvailableSkills(player.class, player.level),
      skillCooldowns: { 1: 0, 2: 0, 3: 0 },
      monsterSkillCd: 0,
      poisonTurns: 0,
      poisonDmg: 0,
      absorbUsed: false,
      resurrected: false,
      atkReduceApplied: false,
      combatLog: [],
      turn: 0,
      variantLabel,
      traitInfo,
      cls,
    });
    await msg.edit({
      embeds: [buildCombatEmbed(state)],
      components: [buildCombatRow(state)],
    });
  }
}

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
  const availSkills = getAvailableSkills(player.class, player.level);
  let skillCd = 0,
    monsterSkillCd = 0,
    poisonTurns = 0,
    poisonDmg = 0;
  let resurrected = false,
    absorbNext = false,
    mAtkReduced = false;
  const log = [];
  let won = false;
  const monsterMaxHp = mStats.hp;

  for (let t = 1; t <= 25 && mHp > 0 && pHp > 0; t++) {
    if (base.trait === "atk_growth")
      mAtk = Math.floor(base.atk * variant.atkMult * Math.pow(1.1, t - 1));
    if (base.trait === "def_growth")
      mDef = Math.floor(base.def * variant.defMult * Math.pow(1.1, t - 1));

    const enrageBonus = getStatBonus(weapon, armor, "enrage_self", accessory);
    const enrageMult =
      enrageBonus > 0 && pHp / maxHp < 0.3 ? 1 + enrageBonus / 100 : 1;
    const atk = Math.floor(baseAtk * enrageMult);
    let pdmg = 0,
      skillUsed = null;

    if (skillCd === 0 && availSkills.length > 0 && mHp / monsterMaxHp < 0.55) {
      const sk = availSkills[availSkills.length - 1];
      const pow = skillPower(`${player.class}_${sk.id}`, player.level);
      skillCd = sk.cooldownTurns;
      skillUsed = sk;
      pdmg = computeSkillDamage(
        player.class,
        sk.id,
        pow,
        atk,
        mDef,
        ignoreDef,
        mHp,
        monsterMaxHp,
      );

      // ✅ FIX: Drain de Mana — heal le joueur
      if (player.class === "mage" && sk.id === 2) {
        pHp = Math.min(pHp + pdmg, maxHp);
      }
      // ✅ FIX: Tempête Arcanique — selfDmg correct
      if (player.class === "mage" && sk.id === 3) {
        pHp -= Math.floor(pdmg * (pow.selfDmg / 100));
      }
      // ✅ FIX: Cri de Guerre — réduire mAtk en auto
      if (player.class === "warrior" && sk.id === 2 && !mAtkReduced) {
        mAtk = Math.floor(mAtk * (1 - pow.atkReduce / 100));
        mAtkReduced = true;
      }
      // ✅ FIX: Bouclier Divin — absorb au prochain tour en auto
      if (player.class === "warrior" && sk.id === 3) {
        absorbNext = true;
      }
      if (player.class === "archer" && sk.id === 2) {
        poisonTurns = 3;
        poisonDmg = pow.poisonDmg;
      }
    } else {
      pdmg = calcDamage(atk, mDef, {
        ignoreDef,
        isCrit: Math.random() < critChance(player.class, critBonus),
        critMult: 1.8,
      });
    }

    // Lifesteal items
    if (lifesteal > 0)
      pHp = Math.min(pHp + Math.floor((pdmg * lifesteal) / 100), maxHp);
    // Poison
    if (poisonTurns > 0) {
      mHp -= poisonDmg;
      poisonTurns--;
    }

    mHp -= pdmg;
    if (mHp <= 0 && base.trait === "resurrection" && !resurrected) {
      mHp = Math.floor(monsterMaxHp * 0.3);
      resurrected = true;
    }
    if (mHp <= 0) {
      won = true;
      break;
    }

    // Attaque monstre
    const effMAtk =
      base.trait === "enrage" && mHp / monsterMaxHp < 0.5
        ? Math.floor(mAtk * 2)
        : mAtk;
    let mdmg = 0,
      mAtkLabel = "";
    if (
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

    // ✅ FIX: Bouclier Divin auto — absorption
    if (absorbNext) {
      const absorbVal = getStatBonus(weapon, armor, "absorb", accessory);
      const absorb = Math.floor(40 + Math.min(player.level / 20, 1) * 20);
      mdmg = Math.floor(
        mdmg * (1 - (absorbVal > 0 ? absorbVal : absorb) / 100),
      );
      absorbNext = false;
    }

    if (thorns > 0) mHp = Math.max(0, mHp - Math.floor((mdmg * thorns) / 100));
    if (base.trait === "lifesteal")
      mHp = Math.min(mHp + Math.floor(mdmg * 0.25), monsterMaxHp);
    if (base.trait === "double_attack" && mHp / monsterMaxHp > 0.5) {
      const d2 = Math.max(1, calcDamage(mAtk, pDef));
      pHp -= d2;
      mdmg += d2;
    }
    pHp -= mdmg;

    log.push(
      `Tour ${t}${skillUsed ? " " + skillUsed.emoji : ""} — Vous **${pdmg}** | Monstre${mAtkLabel} **${mdmg}**`,
    );
    if (skillCd > 0) skillCd--;
    if (monsterSkillCd > 0) monsterSkillCd--;
  }

  state.phase = "replay";
  if (won) {
    const outcome = await processVictory(
      player,
      base,
      variant,
      state.zoneKey,
      userId,
      maxHp,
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
    if (outcome.leveledUp)
      embed.addFields({
        name: "⬆️ Niveau !",
        value: `Niveau **${outcome.newLevel}** atteint !`,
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
              value: `Vous vous réveillez avec **${respawnHp}** HP.`,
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
  } = state;
  const traitStr = traitInfo?.label
    ? `⚠️ **${traitInfo.label}** — *${traitInfo.desc}*`
    : "";
  const skillStr = monster.skill_name
    ? `⚡ Skill ennemi: **${monster.skill_name}** (CD:${monster.skill_cooldown} tours)`
    : "";
  return new EmbedBuilder()
    .setTitle(
      `⚔️ ${ZONES[zoneKey].emoji} ${ZONES[zoneKey].name} — Tour ${turn + 1}`,
    )
    .setColor(cls.color)
    .setDescription(
      [
        `${cls.emoji} **Vous** ❤️ ${hpBar(pHp, maxHp)} ${pHp}/${maxHp}`,
        `${monster.emoji}${variantLabel} **${monster.name}** ❤️ ${hpBar(mHp, monsterMaxHp)} ${mHp}/${monsterMaxHp}`,
        traitStr,
        skillStr,
        "━━━━━━━━━━━━━━━━━━━━━━",
        combatLog.slice(-3).join("\n") || "…",
      ]
        .filter(Boolean)
        .join("\n"),
    );
}

function buildCombatRow(state) {
  const { availSkills, skillCooldowns } = state;
  const skBtns = availSkills.map((s) =>
    new ButtonBuilder()
      .setCustomId(`sk_${s.id}`)
      .setLabel(
        `${s.emoji} ${s.name}${skillCooldowns[s.id] > 0 ? ` (${skillCooldowns[s.id]})` : ""}`,
      )
      .setStyle(ButtonStyle.Primary)
      .setDisabled(skillCooldowns[s.id] > 0),
  );
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("atk")
      .setLabel("⚔️ Attaquer")
      .setStyle(ButtonStyle.Danger),
    ...skBtns,
    new ButtonBuilder()
      .setCustomId("flee")
      .setLabel("🏃 Fuir")
      .setStyle(ButtonStyle.Secondary),
  );
}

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
    absorbUsed,
    resurrected,
    combatLog,
  } = state;

  if (base.trait === "atk_growth") {
    mAtk = Math.floor(
      base.atk * variant.atkMult * Math.pow(1.1, state.turn - 1),
    );
    state.mAtk = mAtk;
  }
  if (base.trait === "def_growth") {
    mDef = Math.floor(
      base.def * variant.defMult * Math.pow(1.1, state.turn - 1),
    );
    state.mDef = mDef;
  }

  const enrageBonus = getStatBonus(weapon, armor, "enrage_self", accessory);
  const enrageMult =
    enrageBonus > 0 && pHp / maxHp < 0.3 ? 1 + enrageBonus / 100 : 1;
  const atk = Math.floor(baseAtk * enrageMult);
  const ignoreDef = getStatBonus(weapon, armor, "ignore_def", accessory);
  const lifesteal = getStatBonus(weapon, armor, "lifesteal", accessory);
  const thorns = getStatBonus(weapon, armor, "thorns", accessory);
  let pdmg = 0,
    turnDesc = "";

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
            .setDescription(
              `Vous fuyez. Attaque consommée.\n⚡ ${5 - player.attacks_used - 1}/5`,
            ),
        ],
        components: [replayRow(zoneKey)],
      });
    }
    combatLog.push(`Tour ${state.turn} — 🏃 Fuite échouée !`);
    state.combatLog = combatLog;
    return msg.edit({
      embeds: [buildCombatEmbed(state)],
      components: [buildCombatRow(state)],
    });
  } else if (btn.customId === "atk") {
    const isCrit =
      Math.random() <
      critChance(
        player.class,
        getStatBonus(weapon, armor, "crit_bonus", accessory),
      );
    pdmg = calcDamage(atk, mDef, { ignoreDef, isCrit, critMult: 1.8 });
    turnDesc = isCrit ? "💥 CRITIQUE — " : "";
  } else if (btn.customId.startsWith("sk_")) {
    const skId = parseInt(btn.customId.replace("sk_", ""));
    const sk = availSkills.find((s) => s.id === skId);
    if (!sk || skillCooldowns[skId] > 0) return;
    const pow = skillPower(`${player.class}_${skId}`, player.level);
    skillCooldowns[skId] = sk.cooldownTurns;
    turnDesc = `${sk.emoji} **${sk.name}** — `;
    pdmg = computeSkillDamage(
      player.class,
      skId,
      pow,
      atk,
      mDef,
      ignoreDef,
      mHp,
      monsterMaxHp,
    );

    if (player.class === "warrior" && skId === 2) {
      state.mAtk = Math.floor(mAtk * (1 - pow.atkReduce / 100));
      mAtk = state.mAtk;
      turnDesc += `ATK -${pow.atkReduce}% ! `;
    }
    if (player.class === "warrior" && skId === 3) {
      state.absorbUsed = true;
      absorbUsed = true;
      turnDesc += `Absorption ${pow.absorb}% ! `;
    }
    // ✅ FIX: Drain de Mana interactif — heal le joueur
    if (player.class === "mage" && skId === 2) {
      pHp = Math.min(pHp + pdmg, maxHp);
      turnDesc += `Drain ${pow.drain}% — soigne **${pdmg}** HP ! `;
    }
    if (player.class === "mage" && skId === 3) {
      const sd = Math.floor((pdmg * pow.selfDmg) / 100);
      pHp -= sd;
      turnDesc += `x${pow.mult} (-${sd} HP) ! `;
    }
    if (player.class === "archer" && skId === 1)
      turnDesc += `Critique x${pow.critMult.toFixed(1)} ! `;
    if (player.class === "archer" && skId === 2) {
      state.poisonTurns = 3;
      state.poisonDmg = pow.poisonDmg;
      poisonTurns = 3;
      poisonDmg = pow.poisonDmg;
      turnDesc += `Poison ${pow.poisonDmg}/tour ! `;
    }
    if (player.class === "archer" && skId === 3) {
      const hs = [];
      pdmg = 0;
      for (let h = 0; h < pow.hits; h++) {
        const d = calcDamage(Math.floor(atk * 0.6), mDef, { ignoreDef });
        pdmg += d;
        hs.push(d);
      }
      turnDesc += `${pow.hits} tirs (${hs.join("+")}=${pdmg}) ! `;
    }
    state.skillCooldowns = skillCooldowns;
  }

  // Lifesteal items (pas sur drain mage car déjà healé)
  if (
    lifesteal > 0 &&
    pdmg > 0 &&
    !(btn.customId === "sk_2" && player.class === "mage")
  )
    pHp = Math.min(pHp + Math.floor((pdmg * lifesteal) / 100), maxHp);

  // Poison
  if (poisonTurns > 0) {
    mHp -= poisonDmg;
    state.poisonTurns--;
  }

  mHp -= pdmg;

  if (mHp <= 0 && base.trait === "resurrection" && !resurrected) {
    mHp = Math.floor(monsterMaxHp * 0.3);
    state.resurrected = true;
    combatLog.push(
      `Tour ${state.turn} — ☠️ **Résurrection !** ${base.name} revit à 30% HP !`,
    );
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
    );
    const r = outcome.lootItem ? RARITY[outcome.lootItem.rarity] : null;
    const fx = outcome.lootItem ? formatItemEffects(outcome.lootItem) : null;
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
    if (outcome.leveledUp)
      e.addFields({
        name: "⬆️",
        value: `Niveau **${outcome.newLevel}** atteint !`,
      });
    return msg.edit({ embeds: [e], components: [replayRow(zoneKey)] });
  }

  // Attaque monstre
  const effMAtk =
    base.trait === "enrage" && mHp / monsterMaxHp < 0.5
      ? Math.floor(mAtk * 2)
      : mAtk;
  let mdmg = 0,
    mAtkLabel = "";
  if (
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

  if (absorbUsed) {
    mdmg = Math.floor(
      mdmg * (1 - getStatBonus(weapon, armor, "absorb", accessory) / 100),
    );
    state.absorbUsed = false;
  }
  if (thorns > 0) mHp = Math.max(0, mHp - Math.floor((mdmg * thorns) / 100));
  if (base.trait === "lifesteal")
    mHp = Math.min(mHp + Math.floor(mdmg * 0.25), monsterMaxHp);
  if (base.trait === "double_attack" && mHp / monsterMaxHp > 0.5) {
    const d2 = Math.max(1, calcDamage(mAtk, pDef));
    pHp -= d2;
    mdmg += d2;
  }
  pHp -= mdmg;

  combatLog.push(
    `Tour ${state.turn} — ${turnDesc}Vous **${pdmg}** dmg | ${base.emoji}${mAtkLabel} **${mdmg}** dmg`,
  );
  for (const id of [1, 2, 3]) if (skillCooldowns[id] > 0) skillCooldowns[id]--;
  if (monsterSkillCd > 0) state.monsterSkillCd--;
  state.mHp = mHp;
  state.pHp = pHp;
  state.combatLog = combatLog;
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
    components: [buildCombatRow(state)],
  });
}

function computeSkillDamage(
  cls,
  skId,
  pow,
  atk,
  mDef,
  ignoreDef,
  mHp,
  monsterMaxHp,
) {
  if (cls === "warrior" && skId === 1)
    return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * pow.mult);
  if (cls === "warrior" && skId === 2)
    return calcDamage(atk, mDef, { ignoreDef });
  if (cls === "warrior" && skId === 3)
    return calcDamage(atk, mDef, { ignoreDef });
  if (cls === "mage" && skId === 1)
    return calcDamage(atk, mDef, { ignoreDef: ignoreDef + pow.ignoreDef });
  // ✅ FIX: Drain de Mana — retourne les HP drainés (appliqués comme heal ET comme dégâts)
  if (cls === "mage" && skId === 2) return Math.floor((mHp * pow.drain) / 100);
  if (cls === "mage" && skId === 3)
    return Math.floor(calcDamage(atk, mDef, { ignoreDef }) * pow.mult);
  if (cls === "archer" && skId === 1)
    return calcDamage(atk, mDef, {
      ignoreDef,
      isCrit: true,
      critMult: pow.critMult,
    });
  if (cls === "archer" && skId === 2)
    return calcDamage(atk, mDef, { ignoreDef });
  if (cls === "archer" && skId === 3) {
    let d = 0;
    for (let h = 0; h < pow.hits; h++)
      d += calcDamage(Math.floor(atk * 0.6), mDef, { ignoreDef });
    return d;
  }
  return calcDamage(atk, mDef, { ignoreDef });
}
