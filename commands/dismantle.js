import {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
} from "discord.js";
import { pool, getPlayer } from "../utils/database.js";
import { RARITY } from "../utils/game.js";

const FRAG_YIELD = { common: 1, rare: 3, epic: 8, legendary: 20 };

export const data = new SlashCommandBuilder()
  .setName("dismantle")
  .setDescription(
    "Démanteler un item de votre inventaire pour obtenir des fragments.",
  );

export async function execute(interaction) {
  await interaction.deferReply({ flags: 64 });
  const userId = interaction.user.id;

  const player = await getPlayer(userId);
  if (!player || !player.class)
    return interaction.editReply("⚔️ Tu n'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !");

  // ✅ FIX: Cast explicite en INTEGER pour éviter l'erreur operator does not exist
  const equippedIds = [
    player.equipped_weapon,
    player.equipped_armor,
    player.equipped_accessory,
  ]
    .filter(Boolean)
    .map(Number);

  let itemsQuery, itemsParams;
  if (equippedIds.length > 0) {
    const placeholders = equippedIds.map((_, i) => `$${i + 2}`).join(",");
    itemsQuery = `
      SELECT inv.id as inv_id, inv.rolled_atk, inv.rolled_def, inv.rolled_hp, inv.rolled_effect_val, i.*
      FROM inventory inv JOIN items i ON inv.item_id = i.id
      WHERE inv.user_id = $1 AND inv.id NOT IN (${placeholders})
      AND inv.id NOT IN (SELECT inv_id FROM market_listings WHERE expires_at > NOW())
      ORDER BY CASE i.rarity WHEN 'legendary' THEN 1 WHEN 'epic' THEN 2 WHEN 'rare' THEN 3 ELSE 4 END, i.name
    `;
    itemsParams = [userId, ...equippedIds];
  } else {
    itemsQuery = `
      SELECT inv.id as inv_id, inv.rolled_atk, inv.rolled_def, inv.rolled_hp, inv.rolled_effect_val, i.*
      FROM inventory inv JOIN items i ON inv.item_id = i.id
      WHERE inv.user_id = $1
      AND inv.id NOT IN (SELECT inv_id FROM market_listings WHERE expires_at > NOW())
      ORDER BY CASE i.rarity WHEN 'legendary' THEN 1 WHEN 'epic' THEN 2 WHEN 'rare' THEN 3 ELSE 4 END, i.name
    `;
    itemsParams = [userId];
  }

  const { rows: items } = await pool.query(itemsQuery, itemsParams);
  if (!items.length)
    return interaction.editReply("🎒 Aucun item non-équipé à démanteler.");

  const { rows: fragRows } = await pool.query(
    "SELECT amount FROM fragments WHERE user_id=$1",
    [userId],
  );
  const currentFrags = fragRows[0]?.amount || 0;

  // Pagination — 10 items par page
  let page = 0;
  const perPage = 10;
  const pages = Math.ceil(items.length / perPage);
  const selected = new Set();

  function getPageItems() {
    return items.slice(page * perPage, (page + 1) * perPage);
  }

  function buildEmbed() {
    const pageItems = getPageItems();
    const lines = pageItems.map((item) => {
      const r = RARITY[item.rarity];
      const frags = FRAG_YIELD[item.rarity];
      const isSelected = selected.has(item.inv_id);
      return `${isSelected ? "✅" : "⬜"} ${r.emoji} **${item.name}** — ${frags} frag${frags > 1 ? "s" : ""}`;
    });

    const totalFrags = [...selected].reduce((acc, invId) => {
      const item = items.find((i) => i.inv_id === invId);
      return acc + (item ? FRAG_YIELD[item.rarity] : 0);
    }, 0);

    return new EmbedBuilder()
      .setTitle("🔨 Démantèlement")
      .setColor(0xe67e22)
      .setDescription(lines.join("\n") || "Aucun item disponible.")
      .addFields(
        {
          name: "💎 Fragments actuels",
          value: `${currentFrags}`,
          inline: true,
        },
        {
          name: "📦 Sélectionnés",
          value: `${selected.size} item(s) sur ${items.length}`,
          inline: true,
        },
        {
          name: "💎 À gagner",
          value: `+${totalFrags} fragments`,
          inline: true,
        },
      )
      .setFooter({
        text: `Page ${page + 1}/${pages} — Les items équipés ne peuvent pas être démantélés.`,
      });
  }

  function buildRows() {
    const pageItems = getPageItems();
    const rows = [];

    // Boutons items (max 8 par page, 4 par row)
    for (let i = 0; i < pageItems.length; i += 4) {
      rows.push(
        new ActionRowBuilder().addComponents(
          pageItems.slice(i, i + 4).map((item) => {
            const r = RARITY[item.rarity];
            const isSelected = selected.has(item.inv_id);
            return new ButtonBuilder()
              .setCustomId(`sel_${item.inv_id}`)
              .setLabel(`${isSelected ? "✅ " : ""}${item.name.slice(0, 50)}`)
              .setStyle(
                isSelected ? ButtonStyle.Danger : ButtonStyle.Secondary,
              );
          }),
        ),
      );
    }

    // Boutons navigation + action
    const navRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("prev_page")
        .setLabel("◀")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page === 0),
      new ButtonBuilder()
        .setCustomId("next_page")
        .setLabel("▶")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page === pages - 1),
      new ButtonBuilder()
        .setCustomId("confirm_dismantle")
        .setLabel(`🔨 Démanteler (${selected.size})`)
        .setStyle(ButtonStyle.Primary)
        .setDisabled(selected.size === 0),
      new ButtonBuilder()
        .setCustomId("cancel_dismantle")
        .setLabel("❌ Annuler")
        .setStyle(ButtonStyle.Secondary),
    );
    rows.push(navRow);
    return rows;
  }

  const msg = await interaction.editReply({
    embeds: [buildEmbed()],
    components: buildRows(),
  });

  const collector = msg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: 180000,
    filter: (b) => b.user.id === userId,
  });

  collector.on("collect", async (btn) => {
    await btn.deferUpdate();

    if (btn.customId === "prev_page") {
      page = Math.max(0, page - 1);
      await interaction.editReply({
        embeds: [buildEmbed()],
        components: buildRows(),
      });
    } else if (btn.customId === "next_page") {
      page = Math.min(pages - 1, page + 1);
      await interaction.editReply({
        embeds: [buildEmbed()],
        components: buildRows(),
      });
    } else if (btn.customId.startsWith("sel_")) {
      const invId = parseInt(btn.customId.replace("sel_", ""));
      selected.has(invId) ? selected.delete(invId) : selected.add(invId);
      await interaction.editReply({
        embeds: [buildEmbed()],
        components: buildRows(),
      });
    } else if (btn.customId === "confirm_dismantle") {
      if (selected.size === 0) return;
      const selectedIds = [...selected];
      let totalFrags = 0;

      for (const invId of selectedIds) {
        const item = items.find((i) => i.inv_id === invId);
        if (!item) continue;
        totalFrags += FRAG_YIELD[item.rarity];
        await pool.query("DELETE FROM inventory WHERE id=$1 AND user_id=$2", [
          invId,
          userId,
        ]);
      }

      await pool.query(
        `
        INSERT INTO fragments (user_id, amount) VALUES ($1, $2)
        ON CONFLICT (user_id) DO UPDATE SET amount = fragments.amount + $2
      `,
        [userId, totalFrags],
      );

      collector.stop();
      await interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setTitle("✅ Démantèlement réussi !")
            .setColor(0x2ecc71)
            .setDescription(`**${selectedIds.length}** item(s) démantélé(s).`)
            .addFields(
              {
                name: "💎 Fragments gagnés",
                value: `+**${totalFrags}**`,
                inline: true,
              },
              {
                name: "💎 Total fragments",
                value: `**${currentFrags + totalFrags}**`,
                inline: true,
              },
            ),
        ],
        components: [],
      });
    } else if (btn.customId === "cancel_dismantle") {
      collector.stop();
      await interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setTitle("❌ Annulé")
            .setColor(0x95a5a6)
            .setDescription("Démantèlement annulé."),
        ],
        components: [],
      });
    }
  });

  collector.on("end", (_, reason) => {
    if (reason === "time")
      interaction.editReply({ components: [] }).catch(() => {});
  });
}
