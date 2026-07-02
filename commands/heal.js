import { SlashCommandBuilder, EmbedBuilder } from "discord.js";
import { pool, getPlayer } from "../utils/database.js";
import { hpBar } from "../utils/game.js";

const HEAL_COOLDOWN_MS = 3600000; // 1 heure

function healCost(missingHp) {
  return Math.max(10, Math.floor(missingHp * 0.8));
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

  // HP deja pleins
  if (player.hp >= player.max_hp) {
    return interaction.editReply(
      "Vos HP sont deja au maximum — **" +
        player.hp +
        "/" +
        player.max_hp +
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

  const missingHp = player.max_hp - player.hp;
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
    "UPDATE players SET hp=max_hp, gold=gold-$1, last_gold_heal=NOW() WHERE user_id=$2",
    [cost, userId],
  );

  const embed = new EmbedBuilder()
    .setTitle("Soin complet !")
    .setColor(0x2ecc71)
    .setDescription(
      hpBar(player.max_hp, player.max_hp) +
        " **" +
        player.max_hp +
        "/" +
        player.max_hp +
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
