import {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
} from "discord.js";
import { pool } from "../utils/database.js";
import { CLASSES, COUNTRIES } from "../utils/game.js";

export const data = new SlashCommandBuilder()
  .setName("reset")
  .setDescription(
    "Reinitialiser completement votre personnage. Action irreversible.",
  );

export async function execute(interaction) {
  const userId = interaction.user.id;

  const { rows } = await pool.query("SELECT * FROM players WHERE user_id=$1", [
    userId,
  ]);
  if (!rows.length)
    return interaction.reply({
      content: "Vous n'avez pas encore de personnage.",
      ephemeral: true,
    });
  const player = rows[0];
  const cls = CLASSES[player.class];

  const warnEmbed = new EmbedBuilder()
    .setTitle("Reinitialisation du personnage")
    .setColor(0xe74c3c)
    .setDescription(
      "**Vous allez tout perdre.**\n\n" +
        cls.emoji +
        " **" +
        player.username +
        "** — " +
        cls.name +
        " Niv.**" +
        player.level +
        "**\n" +
        "Or : **" +
        player.gold +
        "** | Kills : **" +
        player.monsters_killed +
        "**\n\n" +
        "Sera supprime : niveau, XP, stats, or, inventaire complet\n\n" +
        "Cette action est irreversible.",
    )
    .setFooter({ text: "Une derniere confirmation vous sera demandee." });

  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("reset_confirm1")
      .setLabel("Je veux reinitialiser")
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId("reset_cancel")
      .setLabel("Annuler")
      .setStyle(ButtonStyle.Secondary),
  );

  const reply = await interaction.reply({
    embeds: [warnEmbed],
    components: [row1],
    ephemeral: true,
  });
  let phase = "warn";
  let newClass = null;

  const collector = reply.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: 120000,
    filter: (b) => b.user.id === userId,
  });

  collector.on("collect", async (btn) => {
    await btn.deferUpdate();

    if (btn.customId === "reset_cancel" || btn.customId === "reset_cancel2") {
      collector.stop();
      return interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setTitle("Annule")
            .setColor(0x2ecc71)
            .setDescription("Votre personnage est intact."),
        ],
        components: [],
      });
    }

    if (phase === "warn" && btn.customId === "reset_confirm1") {
      phase = "confirm";
      const embed = new EmbedBuilder()
        .setTitle("Derniere confirmation")
        .setColor(0xe74c3c)
        .setDescription(
          "**Etes-vous absolument certain ?**\n\nVotre personnage **" +
            player.username +
            "** Niv.**" +
            player.level +
            "** sera efface pour toujours.",
        );
      const row2 = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("reset_confirm2")
          .setLabel("OUI, tout supprimer")
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId("reset_cancel2")
          .setLabel("Non, annuler")
          .setStyle(ButtonStyle.Secondary),
      );
      return interaction.editReply({ embeds: [embed], components: [row2] });
    }

    if (phase === "confirm" && btn.customId === "reset_confirm2") {
      await pool.query("DELETE FROM inventory WHERE user_id=$1", [userId]);
      await pool.query("DELETE FROM spell_mastery WHERE user_id=$1", [userId]);
      await pool.query("DELETE FROM players WHERE user_id=$1", [userId]);
      phase = "class";

      const classEmbed = new EmbedBuilder()
        .setTitle("Nouveau depart — Choisissez votre classe")
        .setColor(0xc9a84c)
        .setDescription(
          "Personnage supprime. Choisissez votre nouvelle classe.",
        )
        .addFields(
          {
            name: CLASSES.warrior.emoji + " Guerrier",
            value:
              CLASSES.warrior.description +
              "\nHP " +
              CLASSES.warrior.base.hp +
              " | ATK " +
              CLASSES.warrior.base.atk +
              " | DEF " +
              CLASSES.warrior.base.def,
            inline: false,
          },
          {
            name: CLASSES.mage.emoji + " Mage",
            value:
              CLASSES.mage.description +
              "\nHP " +
              CLASSES.mage.base.hp +
              " | ATK " +
              CLASSES.mage.base.atk +
              " | DEF " +
              CLASSES.mage.base.def,
            inline: false,
          },
          {
            name: CLASSES.archer.emoji + " Archer",
            value:
              CLASSES.archer.description +
              "\nHP " +
              CLASSES.archer.base.hp +
              " | ATK " +
              CLASSES.archer.base.atk +
              " | DEF " +
              CLASSES.archer.base.def,
            inline: false,
          },
        );
      const classRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("new_warrior")
          .setLabel("Guerrier")
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId("new_mage")
          .setLabel("Mage")
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId("new_archer")
          .setLabel("Archer")
          .setStyle(ButtonStyle.Success),
      );
      return interaction.editReply({
        embeds: [classEmbed],
        components: [classRow],
      });
    }

    if (phase === "class" && btn.customId.startsWith("new_")) {
      newClass = btn.customId.replace("new_", "");
      phase = "country";
      const countryButtons = COUNTRIES.map((c) =>
        new ButtonBuilder()
          .setCustomId("country_" + c.code)
          .setLabel(c.label)
          .setStyle(ButtonStyle.Secondary),
      );
      const countryRows = [];
      for (let i = 0; i < countryButtons.length; i += 4)
        countryRows.push(
          new ActionRowBuilder().addComponents(countryButtons.slice(i, i + 4)),
        );
      const cls3 = CLASSES[newClass];
      const countryEmbed = new EmbedBuilder()
        .setTitle(cls3.emoji + " " + cls3.name + " selectionne !")
        .setColor(cls3.color)
        .setDescription("Choisissez votre pays pour le classement regional.");
      return interaction.editReply({
        embeds: [countryEmbed],
        components: countryRows,
      });
    }

    if (phase === "country" && btn.customId.startsWith("country_")) {
      const countryCode = btn.customId.replace("country_", "");
      const country = COUNTRIES.find((c) => c.code === countryCode);
      const cls3 = CLASSES[newClass];
      await pool.query(
        "INSERT INTO players (user_id, username, class, country, hp, max_hp, atk, def, xp_next) VALUES ($1, $2, $3, $4, $5, $5, $6, $7, 100)",
        [
          userId,
          player.username,
          newClass,
          countryCode,
          cls3.base.hp,
          cls3.base.atk,
          cls3.base.def,
        ],
      );
      collector.stop();
      const doneEmbed = new EmbedBuilder()
        .setTitle(
          cls3.emoji +
            " Nouveau depart — " +
            player.username +
            " le " +
            cls3.name +
            " !",
        )
        .setColor(cls3.color)
        .setDescription(
          country.label + " | Bonne chance dans votre nouvelle aventure !",
        )
        .addFields(
          { name: "HP", value: "" + cls3.base.hp, inline: true },
          { name: "ATK", value: "" + cls3.base.atk, inline: true },
          { name: "DEF", value: "" + cls3.base.def, inline: true },
        );
      return interaction.editReply({ embeds: [doneEmbed], components: [] });
    }
  });

  collector.on("end", (_, reason) => {
    if (reason === "time")
      interaction
        .editReply({
          content: "Temps ecoule. Reinitialisation annulee.",
          embeds: [],
          components: [],
        })
        .catch(() => {});
  });
}
