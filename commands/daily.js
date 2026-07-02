import { SlashCommandBuilder, EmbedBuilder } from "discord.js";
import { pool, getPlayer } from "../utils/database.js";
import {
  RARITY,
  xpForNextLevel,
  statGainOnLevelUp,
  formatItemEffects,
} from "../utils/game.js";

export const data = new SlashCommandBuilder()
  .setName("daily")
  .setDescription("Recuperer votre recompense quotidienne (toutes les 24h).");

function formatMs(ms) {
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return h + "h " + m + "m";
}

export async function execute(interaction) {
  await interaction.deferReply();
  const userId = interaction.user.id;

  const player = await getPlayer(userId);
  if (!player || !player.class)
    return interaction.editReply("⚔️ Tu n'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !");

  const lastDaily = player.last_daily
    ? new Date(player.last_daily).getTime()
    : 0;
  const elapsed = Date.now() - lastDaily;
  if (elapsed < 86400000) {
    const remaining = 86400000 - elapsed;
    return interaction.editReply(
      "Recompense deja recuperee ! Prochain daily dans **" +
        formatMs(remaining) +
        "**.",
    );
  }

  const level = player.level;
  const goldReward = Math.floor((Math.random() * 30 + 20) * (1 + level * 0.15));
  const xpReward = Math.floor((Math.random() * 20 + 15) * (1 + level * 0.1));

  const zoneMinLevels = {
    forest: 1,
    ruins: 4,
    mines: 7,
    castle: 10,
    dragon: 15,
  };
  const unlockedZones = Object.entries(zoneMinLevels)
    .filter(([, min]) => level >= min)
    .map(([k]) => k);
  const bestZone = unlockedZones[unlockedZones.length - 1];
  const itemChance = 0.15 + unlockedZones.length * 0.03;

  const ZONE_RARITIES = {
    forest: ["common", "common", "rare"],
    ruins: ["common", "rare", "rare"],
    mines: ["rare", "rare", "epic"],
    castle: ["rare", "epic", "epic"],
    dragon: ["epic", "epic", "legendary"],
  };

  let itemGiven = null;
  if (Math.random() < itemChance) {
    const rarities = ZONE_RARITIES[bestZone];
    const rarity = rarities[Math.floor(Math.random() * rarities.length)];
    const { rows: lootItems } = await pool.query(
      "SELECT * FROM items WHERE rarity=$1 AND type != 'consumable' ORDER BY RANDOM() LIMIT 1",
      [rarity],
    );
    if (lootItems.length) {
      itemGiven = lootItems[0];
      await pool.query(
        "INSERT INTO inventory (user_id, item_id) VALUES ($1,$2)",
        [userId, itemGiven.id],
      );
    }
  }

  let { xp, xp_next, atk, def, max_hp, level: lvl } = player;
  xp += xpReward;
  let leveledUp = false;
  const gains = statGainOnLevelUp(player.class);
  while (xp >= xp_next) {
    xp -= xp_next;
    lvl++;
    xp_next = xpForNextLevel(lvl);
    atk += gains.atk;
    def += gains.def;
    max_hp += gains.hp;
    leveledUp = true;
  }

  await pool.query(
    "UPDATE players SET gold=gold+$1, xp=$2, xp_next=$3, level=$4, atk=$5, def=$6, max_hp=$7, last_daily=NOW() WHERE user_id=$8",
    [goldReward, xp, xp_next, lvl, atk, def, max_hp, userId],
  );

  const lines = [
    "Bienvenue de retour, **" + interaction.user.username + "** !",
    "",
    "+**" + goldReward + "** or",
    "+**" + xpReward + "** XP",
  ];

  if (itemGiven) {
    const r = RARITY[itemGiven.rarity];
    const fx = formatItemEffects(itemGiven);
    lines.push("");
    lines.push(
      "**Bonus item :** " +
        r.emoji +
        " **" +
        itemGiven.name +
        "** (" +
        r.label +
        ")" +
        (fx ? "\n" + fx : ""),
    );
  }

  if (leveledUp) {
    lines.push("");
    lines.push("**Niveau " + lvl + " atteint !**");
  }

  const embed = new EmbedBuilder()
    .setTitle("Recompense Quotidienne !")
    .setColor(0xc9a84c)
    .setDescription(lines.join("\n"))
    .setFooter({ text: "Revenez demain pour votre prochain daily !" });

  return interaction.editReply({ embeds: [embed] });
}
