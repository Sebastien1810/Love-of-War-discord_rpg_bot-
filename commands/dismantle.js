import {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
} from "discord.js";
import { pool } from "../utils/database.js";
import { RARITY } from "../utils/game.js";

const FRAG_YIELD = { common: 1, rare: 3, epic: 8, legendary: 20 };

export const data = new SlashCommandBuilder()
  .setName("dismantle")
  .setDescription(
    "Démanteler un item de votre inventaire pour obtenir des fragments.",
  );

export async function execute(interaction) {
  await interaction.deferReply({ ephemeral: true });
  const userId = interaction.user.id;

  const { rows: pRows } = await pool.query(
    "SELECT * FROM players WHERE user_id=$1",
    [userId],
  );
  if (!pRows.length)
    return interaction.editReply("❌ Pas de personnage. Utilisez `/start` !");
  const player = pRows[0];

  // Récupérer inventaire (hors items équipés)
  const { rows: items } = await pool.query(
    `
    SELECT inv.id as inv_id, inv.rolled_atk, inv.rolled_def, inv.rolled_hp, inv.rolled_effect_val, i.*
    FROM inventory inv JOIN items i ON inv.item_id = i.id
    WHERE inv.user_id = $1
    AND inv.id NOT IN (
      SELECT id FROM (VALUES ($2), ($3), ($4)) AS eq(id) WHERE id IS NOT NULL
    )
    ORDER BY CASE i.rarity WHEN 'legendary' THEN 1 WHEN 'epic' THEN 2 WHEN 'rare' THEN 3 ELSE 4 END, i.name
  `,
    [
      userId,
      player.equipped_weapon,
      player.equipped_armor,
      player.equipped_accessory,
    ],
  );

  if (!items.length)
    return interaction.editReply("🎒 Aucun item non-équipé à démanteler.");

  // Récupérer fragments actuels
  const { rows: fragRows } = await pool.query(
    "SELECT amount FROM fragments WHERE user_id=$1",
    [userId],
  );
  const currentFrags = fragRows[0]?.amount || 0;

  function buildEmbed(selected) {
    const lines = items.map((item, i) => {
      const r = RARITY[item.rarity];
      const frags = FRAG_YIELD[item.rarity];
      const isSelected = selected.has(item.inv_id);
      return `${isSelected ? "✅" : "⬜"} ${r.emoji} **${item.name}** — ${frags} fragment${frags > 1 ? "s" : ""}`;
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
          value: `${selected.size} item(s)`,
          inline: true,
        },
        {
          name: "💎 À gagner",
          value: `+${totalFrags} fragments`,
          inline: true,
        },
      )
      .setFooter({ text: "Les items équipés ne peuvent pas être démantélés." });
  }

  function buildRows(items, selected) {
    const rows = [];
    for (let i = 0; i < Math.min(items.length, 8); i += 4) {
      rows.push(
        new ActionRowBuilder().addComponents(
          items.slice(i, i + 4).map((item) => {
            const r = RARITY[item.rarity];
            const isSelected = selected.has(item.inv_id);
            return new ButtonBuilder()
              .setCustomId(`sel_${item.inv_id}`)
              .setLabel(`${r.emoji} ${item.name.slice(0, 50)}`)
              .setStyle(
                isSelected ? ButtonStyle.Danger : ButtonStyle.Secondary,
              );
          }),
        ),
      );
    }
    rows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("confirm_dismantle")
          .setLabel("🔨 Démanteler")
          .setStyle(ButtonStyle.Primary)
          .setDisabled(true),
        new ButtonBuilder()
          .setCustomId("cancel_dismantle")
          .setLabel("❌ Annuler")
          .setStyle(ButtonStyle.Secondary),
      ),
    );
    return rows;
  }

  const selected = new Set();
  const msg = await interaction.editReply({
    embeds: [buildEmbed(selected)],
    components: buildRows(items, selected),
  });

  const collector = msg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: 120000,
    filter: (b) => b.user.id === userId,
  });

  collector.on("collect", async (btn) => {
    await btn.deferUpdate();

    if (btn.customId.startsWith("sel_")) {
      const invId = parseInt(btn.customId.replace("sel_", ""));
      selected.has(invId) ? selected.delete(invId) : selected.add(invId);

      // Activer/désactiver bouton confirmer
      const rows = buildRows(items, selected);
      rows[rows.length - 1].components[0].setDisabled(selected.size === 0);
      await interaction.editReply({
        embeds: [buildEmbed(selected)],
        components: rows,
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

      // Ajouter fragments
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
