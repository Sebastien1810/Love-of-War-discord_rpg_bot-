import { SlashCommandBuilder, EmbedBuilder } from "discord.js";
import { pool, getPlayer } from "../utils/database.js";
import { hpBar, computeStats } from "../utils/game.js";

const HEAL_COOLDOWN_MS = 3600000; // 1 heure

function healCost(missingHp) {
  return Math.max(10, Math.floor(missingHp * 0.8));
}

async function fetchInvItem(invId) {
  if (!invId) return null;
  const { rows } = await pool.query(
    `SELECT i.*, inv.rolled_atk, inv.rolled_def, inv.rolled_hp, inv.rolled_effect_val
     FROM items i JOIN inventory inv ON inv.item_id=i.id WHERE inv.id=$1`,
    [invId],
  );
  return rows[0] || null;
}

function formatMs(ms) {
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return m + "m " + s + "s";
}

export const data = new SlashCommandBuilder()
  .setName("heal")
  .setDescription("Se soigner contre de l'or. Disponible une fois par heure.");

export async function execute(interaction) {
  await interaction.deferReply({ ephemeral: true });
  const userId = interaction.user.id;

  const player = await getPlayer(userId);
  if (!player || !player.class)
    return interaction.editReply("⚔️ Tu n'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !");

  const [weapon, armor, accessory] = await Promise.all([
    fetchInvItem(player.equipped_weapon),
    fetchInvItem(player.equipped_armor),
    fetchInvItem(player.equipped_accessory),
  ]);
  const { maxHp: realMaxHp } = computeStats(player, weapon, armor, accessory);

  // HP deja pleins
  if (player.hp >= realMaxHp) {
    return interaction.editReply(
      "Vos HP sont deja au maximum — **" +
        player.hp +
        "/" +
        realMaxHp +
        "**\nPas besoin de vous soigner !",
    );
  }

  // Cooldown
  const lastHeal = player.last_gold_heal
    ? new Date(player.last_gold_heal).getTime()
    : 0;
  const elapsed = Date.now() - lastHeal;
  if (elapsed < HEAL_COOLDOWN_MS) {
    const remaining = HEAL_COOLDOWN_MS - elapsed;
    return interaction.editReply(
      "Vous avez deja utilise /heal recemment.\nProchain soin disponible dans **" +
        formatMs(remaining) +
        "**.\n\nUtilisez `/rest` pour recuperer vos HP au prix d'une attaque.",
    );
  }

  const missingHp = realMaxHp - player.hp;
  const cost = healCost(missingHp);

  // Pas assez d'or
  if (player.gold < cost) {
    return interaction.editReply(
      "Vous n'avez pas assez d'or !\n\n" +
        "HP manquants : **" +
        missingHp +
        "**\n" +
        "Cout du soin : **" +
        cost +
        "** or\n" +
        "Votre or : **" +
        player.gold +
        "**\n\n" +
        "Battez des monstres pour gagner de l'or, ou utilisez `/rest`.",
    );
  }

  // Soin
  await pool.query(
    "UPDATE players SET hp=$1, gold=gold-$2, last_gold_heal=NOW() WHERE user_id=$3",
    [realMaxHp, cost, userId],
  );

  const embed = new EmbedBuilder()
    .setTitle("Soin complet !")
    .setColor(0x2ecc71)
    .setDescription(
      hpBar(realMaxHp, realMaxHp) +
        " **" +
        realMaxHp +
        "/" +
        realMaxHp +
        "** HP",
    )
    .addFields(
      {
        name: "HP restaures",
        value: "+**" + missingHp + "** HP",
        inline: true,
      },
      { name: "Cout", value: "-**" + cost + "** or", inline: true },
      {
        name: "Or restant",
        value: "**" + (player.gold - cost) + "**",
        inline: true,
      },
    )
    .setFooter({
      text: "Prochain soin gratuit dans 1 heure. Utilisez /rest pour soigner sans attendre.",
    });

  return interaction.editReply({ embeds: [embed] });
}
