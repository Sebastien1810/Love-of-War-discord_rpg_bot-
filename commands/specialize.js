import {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
} from "discord.js";
import { pool } from "../utils/database.js";
import {
  CLASSES,
  SPEC_TREE,
  SPEC_TIERS,
  getPendingSpecs,
} from "../utils/game.js";

export const data = new SlashCommandBuilder()
  .setName("specialize")
  .setDescription(
    "Consultez et choisissez vos spécialisations de compétences.",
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
  const skillSpecs = player.skill_specs || {};
  const cls = CLASSES[player.class];
  const pending = getPendingSpecs(player.class, player.level, skillSpecs);

  // Pas de choix en attente
  if (pending.length === 0) {
    const nextTier = SPEC_TIERS.find((t) => t > player.level);
    const embed = new EmbedBuilder()
      .setTitle(`${cls.emoji} Spécialisations — ${player.username}`)
      .setColor(cls.color)
      .setDescription(
        nextTier
          ? `✅ Toutes vos spécialisations sont à jour !\n\n📈 Prochain palier : **Niveau ${nextTier}**`
          : `✅ Vous avez atteint la maîtrise complète !`,
      );

    // Afficher les choix déjà effectués
    const made = Object.entries(skillSpecs);
    if (made.length > 0) {
      const lines = made
        .map(([specId, choice]) => `**${specId}** → ${choice}`)
        .join("\n");
      embed.addFields({ name: "📋 Vos choix actuels", value: lines });
    }

    return interaction.editReply({ embeds: [embed] });
  }

  // Afficher le premier choix en attente
  await showSpecChoice(
    interaction,
    player,
    pending[0],
    skillSpecs,
    pending.length,
  );
}

async function showSpecChoice(
  interaction,
  player,
  { tier, node },
  skillSpecs,
  totalPending,
) {
  const cls = CLASSES[player.class];

  const embed = new EmbedBuilder()
    .setTitle(`⚡ Niveau ${tier} — ${node.title}`)
    .setColor(0xf39c12)
    .setDescription(
      [
        `${cls.emoji} **${player.username}** — ${cls.name} Niv.**${player.level}**`,
        "",
        `> ${node.desc || "Choisissez votre variante. Ce choix est **définitif**."}`,
        "",
        `🅰️ **${node.A.label}**\n*${node.A.desc}*`,
        "",
        `🅱️ **${node.B.label}**\n*${node.B.desc}*`,
        "",
        totalPending > 1
          ? `⚠️ Vous avez **${totalPending}** choix en attente.`
          : "",
      ]
        .filter(Boolean)
        .join("\n"),
    )
    .setFooter({
      text: "⚠️ Ce choix est permanent et ne peut pas être annulé.",
    });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("spec_A")
      .setLabel(`🅰️ ${node.A.label}`)
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId("spec_B")
      .setLabel(`🅱️ ${node.B.label}`)
      .setStyle(ButtonStyle.Danger),
  );

  const msg = await interaction.editReply({
    embeds: [embed],
    components: [row],
  });

  const collector = msg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: 60000,
    filter: (b) => b.user.id === player.user_id,
    max: 1,
  });

  collector.on("collect", async (btn) => {
    await btn.deferUpdate();
    const choice = btn.customId === "spec_A" ? "A" : "B";
    const chosenOption = choice === "A" ? node.A : node.B;

    // Sauvegarder le choix en DB
    const newSpecs = { ...skillSpecs, [node.specId]: choice };
    await pool.query("UPDATE players SET skill_specs=$1 WHERE user_id=$2", [
      JSON.stringify(newSpecs),
      player.user_id,
    ]);

    const confirmEmbed = new EmbedBuilder()
      .setTitle(`✅ Spécialisation choisie !`)
      .setColor(0x2ecc71)
      .setDescription(
        [
          `Niveau **${tier}** — ${node.title}`,
          "",
          `Vous avez choisi : **${chosenOption.label}**`,
          `*${chosenOption.desc}*`,
          "",
          totalPending > 1
            ? `📋 Il vous reste **${totalPending - 1}** choix en attente. Relancez \`/specialize\` !`
            : "✨ Tous vos choix sont à jour !",
        ].join("\n"),
      );

    await msg.edit({ embeds: [confirmEmbed], components: [] });
  });

  collector.on("end", (_, reason) => {
    if (reason === "time") msg.edit({ components: [] }).catch(() => {});
  });
}
