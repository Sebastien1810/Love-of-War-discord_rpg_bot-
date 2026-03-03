import {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
} from "discord.js";
import { pool } from "../utils/database.js";
import { COUNTRIES } from "../utils/game.js";

export const data = new SlashCommandBuilder()
  .setName("setcountry")
  .setDescription("Changer votre pays pour le classement regional.");

export async function execute(interaction) {
  const userId = interaction.user.id;

  const { rows } = await pool.query(
    "SELECT country FROM players WHERE user_id=$1",
    [userId],
  );
  if (!rows.length)
    return interaction.reply({
      content: "Pas de personnage. Utilisez /start !",
      ephemeral: true,
    });

  const current = COUNTRIES.find((c) => c.code === rows[0].country);

  const countryButtons = COUNTRIES.map((c) =>
    new ButtonBuilder()
      .setCustomId("sc_" + c.code)
      .setLabel(c.label)
      .setStyle(
        c.code === rows[0].country
          ? ButtonStyle.Primary
          : ButtonStyle.Secondary,
      ),
  );
  const countryRows = [];
  for (let i = 0; i < countryButtons.length; i += 4)
    countryRows.push(
      new ActionRowBuilder().addComponents(countryButtons.slice(i, i + 4)),
    );

  const embed = new EmbedBuilder()
    .setTitle("Changer de pays")
    .setColor(0xc9a84c)
    .setDescription(
      "Pays actuel : **" +
        (current ? current.label : "Inconnu") +
        "**\n\nChoisissez votre nouveau pays.",
    );

  const reply = await interaction.reply({
    embeds: [embed],
    components: countryRows,
    ephemeral: true,
  });

  const collector = reply.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: 30000,
    filter: (b) => b.user.id === userId,
    max: 1,
  });

  collector.on("collect", async (btn) => {
    await btn.deferUpdate();
    const code = btn.customId.replace("sc_", "");
    const country = COUNTRIES.find((c) => c.code === code);
    await pool.query("UPDATE players SET country=$1 WHERE user_id=$2", [
      code,
      userId,
    ]);
    return interaction.editReply({
      embeds: [
        new EmbedBuilder()
          .setTitle("Pays mis a jour !")
          .setColor(0x2ecc71)
          .setDescription(
            "Votre nouveau pays : **" +
              country.label +
              "**\n\nVous apparaissez maintenant dans le classement de cette region.",
          ),
      ],
      components: [],
    });
  });

  collector.on("end", (_, reason) => {
    if (reason === "time")
      interaction
        .editReply({ content: "Temps ecoule.", embeds: [], components: [] })
        .catch(() => {});
  });
}
