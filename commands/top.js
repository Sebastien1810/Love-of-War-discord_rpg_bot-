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
  .setName("top")
  .setDescription("Classements — serveur, pays ou monde.");

export async function execute(interaction) {
  await interaction.deferReply();
  const guildId = interaction.guildId;
  const userId = interaction.user.id;
  const { rows: pRows } = await pool.query(
    "SELECT country FROM players WHERE user_id=$1",
    [userId],
  );
  const playerCountry = pRows[0]?.country || null;
  await showLeaderboard(interaction, "server", guildId, playerCountry);
}

async function showLeaderboard(interaction, scope, guildId, playerCountry) {
  function buildRow(s) {
    return new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("scope_server")
        .setLabel("🏠 Serveur")
        .setStyle(s === "server" ? ButtonStyle.Primary : ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId("scope_country")
        .setLabel("🌍 Pays")
        .setStyle(
          s === "country" ? ButtonStyle.Primary : ButtonStyle.Secondary,
        ),
      new ButtonBuilder()
        .setCustomId("scope_world")
        .setLabel("🌐 Monde")
        .setStyle(s === "world" ? ButtonStyle.Primary : ButtonStyle.Secondary),
    );
  }

  const embed = await buildEmbed(
    scope,
    guildId,
    playerCountry,
    interaction.client,
  );
  const msg = await interaction.editReply({
    embeds: [embed],
    components: [buildRow(scope)],
  });

  const collector = msg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: 60000,
    filter: (b) => b.user.id === interaction.user.id,
  });

  collector.on("collect", async (btn) => {
    await btn.deferUpdate();
    const newScope = btn.customId.replace("scope_", "");
    const newEmbed = await buildEmbed(
      newScope,
      guildId,
      playerCountry,
      interaction.client,
    );
    await msg.edit({ embeds: [newEmbed], components: [buildRow(newScope)] });
  });

  collector.on("end", () => msg.edit({ components: [] }).catch(() => {}));
}

async function buildEmbed(scope, guildId, playerCountry, client) {
  let title, color, rows;

  if (scope === "server") {
    let memberIds = [];
    try {
      const guild = client.guilds.cache.get(guildId);
      if (guild) {
        const members = await guild.members.fetch();
        memberIds = [...members.keys()];
      }
    } catch {
      memberIds = [];
    }

    if (memberIds.length > 0) {
      const placeholders = memberIds.map((_, i) => `$${i + 1}`).join(",");
      ({ rows } = await pool.query(
        `SELECT username, class, level, xp, monsters_killed, country FROM players WHERE user_id IN (${placeholders}) ORDER BY level DESC, xp DESC LIMIT 10`,
        memberIds,
      ));
    } else {
      ({ rows } = await pool.query(
        `SELECT username, class, level, xp, monsters_killed, country FROM players ORDER BY level DESC, xp DESC LIMIT 10`,
      ));
    }
    title = "🏠 Classement Serveur";
    color = 0x3498db;
  } else if (scope === "country") {
    if (!playerCountry) {
      return new EmbedBuilder()
        .setTitle("🌍 Classement par Pays")
        .setColor(0x2ecc71)
        .setDescription(
          "Définissez votre pays avec `/setcountry` pour voir ce classement.",
        );
    }
    const country = COUNTRIES.find((c) => c.code === playerCountry);
    ({ rows } = await pool.query(
      `SELECT username, class, level, xp, monsters_killed, country FROM players WHERE country=$1 ORDER BY level DESC, xp DESC LIMIT 10`,
      [playerCountry],
    ));
    title = `${country?.label || "🌍"} — Classement`;
    color = 0x2ecc71;
  } else {
    ({ rows } = await pool.query(
      `SELECT username, class, level, xp, monsters_killed, country FROM players ORDER BY level DESC, xp DESC LIMIT 10`,
    ));
    title = "🌐 Classement Mondial";
    color = 0xf39c12;
  }

  if (!rows || rows.length === 0) {
    return new EmbedBuilder()
      .setTitle(title)
      .setColor(color)
      .setDescription(
        "Aucun joueur pour l'instant. Soyez le premier avec `/start` !",
      );
  }

  const medals = ["🥇", "🥈", "🥉"];
  const lines = rows.map((p, i) => {
    const cls = CLASSES[p.class] || { emoji: "❓" };
    const medal = medals[i] || `**${i + 1}.**`;
    const countryObj = COUNTRIES.find((c) => c.code === p.country);
    const flag = countryObj ? countryObj.label.split(" ")[0] : "";
    return `${medal} ${cls.emoji} **${p.username}** ${flag} — Niv.**${p.level}** | 💀 ${p.monsters_killed} kills`;
  });

  return new EmbedBuilder()
    .setTitle(title)
    .setColor(color)
    .setDescription(lines.join("\n"));
}
