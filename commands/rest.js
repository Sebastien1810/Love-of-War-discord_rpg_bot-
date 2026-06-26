import { SlashCommandBuilder, EmbedBuilder } from "discord.js";
import { pool } from "../utils/database.js";
import { computeStats } from "../utils/game.js";

export const data = new SlashCommandBuilder()
  .setName("rest")
  .setDescription("Se reposer pour récupérer tous vos HP.");

export async function execute(interaction) {
  await interaction.deferReply();
  const userId = interaction.user.id;

  const { rows } = await pool.query("SELECT * FROM players WHERE user_id=$1", [
    userId,
  ]);
  if (!rows.length)
    return interaction.editReply("❌ Pas de personnage. Utilisez `/start` !");

  let player = rows[0];

  // ✅ FIX : calculer le vrai maxHp avec les bonus d'équipement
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

  const { maxHp: realMaxHp } = computeStats(player, weapon, armor, accessory);

  if (player.hp >= realMaxHp) {
    return interaction.editReply(
      `❤️ Vos HP sont déjà au maximum (**${player.hp}/${realMaxHp}**) — pas besoin de vous reposer.`,
    );
  }

  const healed = realMaxHp - player.hp;
  await pool.query("UPDATE players SET hp=$2 WHERE user_id=$1", [userId, realMaxHp]);

  return interaction.editReply({
    embeds: [
      new EmbedBuilder()
        .setTitle("⛺ Repos")
        .setColor(0x2ecc71)
        .setDescription("Vous vous reposez et récupérez toutes vos forces.")
        .addFields({
          name: "❤️ HP restaurés",
          value: `+**${healed}** HP → **${realMaxHp}/${realMaxHp}**`,
          inline: true,
        }),
    ],
  });
}
