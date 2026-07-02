import {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
} from "discord.js";
import { pool, getPlayer } from "../utils/database.js";
import { CLASSES, COUNTRIES } from "../utils/game.js";

export const data = new SlashCommandBuilder()
  .setName("top")
  .setDescription("Classements — serveur, pays ou monde.");

export async function execute(interaction) {
  await interaction.deferReply();
  const guildId = interaction.guildId;
  const userId = interaction.user.id;
  const player = await getPlayer(userId);
  if (!player || !player.class)
    return interaction.editReply("⚔️ Tu n'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !");
  const playerCountry = player.country || null;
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

const NPC_EMOJIS = { aldric: '⚔️', seila: '🏹', morvyn: '🔮' };
const NPC_SPEC_LABELS = { berserker: 'Berserker', assassin: 'Assassin', necro: 'Nécromancien' };

async function buildEmbed(scope, guildId, playerCountry, client) {
  let title, color, rows;

  // Récupérer les NPC (mêlés au classement sauf scope=country)
  const { rows: npcRows } = await pool.query(
    `SELECT npc_id, name, class, specialization, level, kills FROM npc_adventurers ORDER BY level DESC`,
  ).catch(() => ({ rows: [] }));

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

  // Construire les entrées joueurs
  const playerEntries = (rows || []).map(p => ({
    username: p.username,
    class: p.class,
    level: p.level,
    kills: p.monsters_killed,
    country: p.country,
    isNpc: false,
  }));

  // Ajouter les NPC (pas dans classement pays)
  const npcEntries = scope !== 'country' ? npcRows.map(n => ({
    username: n.name,
    class: n.class,
    level: n.level,
    kills: n.kills,
    country: null,
    isNpc: true,
    npcId: n.npc_id,
    spec: n.specialization,
  })) : [];

  // Mélanger et trier par niveau décroissant
  const combined = [...playerEntries, ...npcEntries]
    .sort((a, b) => b.level - a.level || b.kills - a.kills)
    .slice(0, 10);

  if (combined.length === 0) {
    return new EmbedBuilder()
      .setTitle(title)
      .setColor(color)
      .setDescription("Aucun joueur pour l'instant. Soyez le premier avec `/start` !");
  }

  const medals = ["🥇", "🥈", "🥉"];
  const lines = combined.map((p, i) => {
    const cls   = CLASSES[p.class] || { emoji: "❓" };
    const medal = medals[i] || `**${i + 1}.**`;
    if (p.isNpc) {
      const npcEmoji = NPC_EMOJIS[p.npcId] || cls.emoji;
      const specLabel = p.spec ? NPC_SPEC_LABELS[p.spec] || p.spec : cls.name;
      return `${medal} ${npcEmoji} *${p.username}* — Niv.**${p.level}** — ${specLabel} | 💀 ${p.kills} kills *(PNJ)*`;
    }
    const countryObj = COUNTRIES.find((c) => c.code === p.country);
    const flag = countryObj ? countryObj.label.split(" ")[0] : "";
    return `${medal} ${cls.emoji} **${p.username}** ${flag} — Niv.**${p.level}** | 💀 ${p.kills} kills`;
  });

  return new EmbedBuilder()
    .setTitle(title)
    .setColor(color)
    .setDescription(lines.join("\n"));
}
