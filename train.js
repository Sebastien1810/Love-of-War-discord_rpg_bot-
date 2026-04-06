import { SlashCommandBuilder, EmbedBuilder } from "discord.js";
import { pool } from "../utils/database.js";
import { xpForNextLevel, statGainOnLevelUp } from "../utils/game.js";

export const data = new SlashCommandBuilder()
  .setName("train")
  .setDescription(
    "S'entraîner pour gagner de l'XP contre de l'or. Plus vous vous entraînez, plus c'est cher.",
  );

export async function execute(interaction) {
  await interaction.deferReply();
  const userId = interaction.user.id;

  const { rows } = await pool.query("SELECT * FROM players WHERE user_id=$1", [
    userId,
  ]);
  if (!rows.length)
    return interaction.editReply("❌ Pas de personnage. Utilisez `/start` !");

  const player = rows[0];

  // Compter les entraînements du jour
  const { rows: trainRows } = await pool.query(
    `
    SELECT COUNT(*) as count FROM train_log
    WHERE user_id=$1 AND trained_at::date = CURRENT_DATE
  `,
    [userId],
  );
  const trainsToday = parseInt(trainRows[0].count);

  // Calcul coût et XP
  // Coût = (trainsToday + 1) × level × 20
  // XP   = level × 50 (fixe par session)
  const cost = (trainsToday + 1) * player.level * 20;
  const xpGain = player.level * 50;

  if (player.gold < cost) {
    return interaction.editReply({
      embeds: [
        new EmbedBuilder()
          .setTitle("🏋️ Entraînement")
          .setColor(0xe74c3c)
          .setDescription(`Vous n'avez pas assez d'or pour vous entraîner !`)
          .addFields(
            { name: "💰 Coût", value: `**${cost}** or`, inline: true },
            {
              name: "💰 Votre or",
              value: `**${player.gold}** or`,
              inline: true,
            },
            {
              name: "📈 Entraînements aujourd'hui",
              value: `${trainsToday}`,
              inline: true,
            },
          )
          .setFooter({
            text: "Le coût augmente à chaque entraînement. Revenez demain !",
          }),
      ],
    });
  }

  // Déduire l'or
  await pool.query("UPDATE players SET gold=gold-$1 WHERE user_id=$2", [
    cost,
    userId,
  ]);

  // Enregistrer l'entraînement
  await pool.query("INSERT INTO train_log (user_id) VALUES ($1)", [userId]);

  // Appliquer l'XP + level up si nécessaire
  let { level, xp, xp_next, atk, def, max_hp } = player;
  xp += xpGain;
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

  await pool.query(
    `UPDATE players SET xp=$1, xp_next=$2, level=$3, atk=$4, def=$5, max_hp=$6 WHERE user_id=$7`,
    [xp, xp_next, level, atk, def, max_hp, userId],
  );

  // Prochain coût
  const nextCost = (trainsToday + 2) * player.level * 20;

  const embed = new EmbedBuilder()
    .setTitle("🏋️ Entraînement terminé !")
    .setColor(0x2dd4bf)
    .setDescription(
      leveledUp
        ? `Votre acharnement paie — **Niveau ${newLevel}** atteint !`
        : `Vous transpirez mais progressez.`,
    )
    .addFields(
      { name: "✨ XP gagnée", value: `+**${xpGain}** XP`, inline: true },
      { name: "💰 Or dépensé", value: `-**${cost}** or`, inline: true },
      { name: "📊 XP actuelle", value: `${xp}/${xp_next}`, inline: true },
      { name: "💰 Or restant", value: `${player.gold - cost}`, inline: true },
      {
        name: "📈 Séances aujourd'hui",
        value: `${trainsToday + 1}`,
        inline: true,
      },
      { name: "💸 Prochain coût", value: `${nextCost} or`, inline: true },
    );

  if (leveledUp) {
    embed.addFields({
      name: "⬆️ Level Up !",
      value: `**${newLevel}** — ATK +${gains.atk} | DEF +${gains.def} | HP +${gains.hp}`,
    });
  }

  return interaction.editReply({ embeds: [embed] });
}
