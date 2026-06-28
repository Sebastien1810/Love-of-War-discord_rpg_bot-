import {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
} from "discord.js";
import { pool } from "../utils/database.js";
import { RARITY, EFFECTS } from "../utils/game.js";

export const data = new SlashCommandBuilder()
  .setName("inventory")
  .setDescription("Voir votre inventaire et équiper vos items.");

function getRolledEffectLabel(item, rolledVal) {
  if (!item.effect_1 || !rolledVal) return null;
  const eff = EFFECTS[item.effect_1];
  return eff ? `✦ ${eff.desc(rolledVal)}` : null;
}

function formatRolledItem(item, player) {
  const r = RARITY[item.rarity];
  const equipped =
    item.inv_id === player.equipped_weapon ||
    item.inv_id === player.equipped_armor ||
    item.inv_id === player.equipped_accessory;

  const stats = [
    item.rolled_atk > 0 ? `⚔️ +${item.rolled_atk}` : null,
    item.rolled_def > 0 ? `🛡️ +${item.rolled_def}` : null,
    item.rolled_hp > 0 ? `❤️ +${item.rolled_hp}` : null,
  ]
    .filter(Boolean)
    .join(" | ");

  const effLine = getRolledEffectLabel(item, item.rolled_effect_val);
  return `${r.emoji} **${item.name}**${equipped ? " **[ÉQUIPÉ]**" : ""}\n${stats || "— aucun bonus —"}${effLine ? "\n" + effLine : ""}`;
}

export async function execute(interaction) {
  await interaction.deferReply({ ephemeral: true });
  const userId = interaction.user.id;

  const { rows: pRows } = await pool.query(
    "SELECT * FROM players WHERE user_id=$1",
    [userId],
  );
  if (!pRows.length)
    return interaction.editReply("❌ Pas de personnage. Utilisez `/start` !");
  let player = pRows[0];

  // Récupérer fragments
  const { rows: fragRows } = await pool.query(
    "SELECT amount FROM fragments WHERE user_id=$1",
    [userId],
  ).catch(() => ({ rows: [] }));
  const fragments = fragRows[0]?.amount || 0;

  const { rows: items } = await pool.query(
    `
    SELECT inv.id as inv_id, inv.rolled_atk, inv.rolled_def, inv.rolled_hp, inv.rolled_effect_val, i.*
    FROM inventory inv JOIN items i ON inv.item_id = i.id
    WHERE inv.user_id = $1
    ORDER BY CASE i.rarity WHEN 'legendary' THEN 1 WHEN 'epic' THEN 2 WHEN 'rare' THEN 3 ELSE 4 END, i.name
  `,
    [userId],
  );

  if (!items.length)
    return interaction.editReply("🎒 Inventaire vide. Partez à l'aventure !");

  const weapons = items.filter((i) => i.type === "weapon");
  const armors = items.filter((i) => i.type === "armor");
  const accessories = items.filter((i) => i.type === "accessory");
  const materials = items.filter((i) => i.type === "material");
  let page = "weapons";

  function buildEmbed(p) {
    const list =
      p === "weapons" ? weapons
      : p === "armors" ? armors
      : p === "materials" ? materials
      : accessories;
    const title =
      p === "weapons"
        ? "⚔️ Armes"
        : p === "armors"
          ? "🛡️ Armures"
          : p === "materials"
            ? "⚗️ Matériaux"
            : "💍 Accessoires";
    const lines = list.map((item) => formatRolledItem(item, player));
    const eqW = items.find((i) => i.inv_id === player.equipped_weapon);
    const eqA = items.find((i) => i.inv_id === player.equipped_armor);
    const eqX = items.find((i) => i.inv_id === player.equipped_accessory);
    const eqStr = [
      eqW
        ? `⚔️ ${RARITY[eqW.rarity].emoji} ${eqW.name} (+${eqW.rolled_atk} ATK)`
        : "⚔️ Aucune arme",
      eqA
        ? `🛡️ ${RARITY[eqA.rarity].emoji} ${eqA.name} (+${eqA.rolled_def} DEF)`
        : "🛡️ Aucune armure",
      eqX
        ? `💍 ${RARITY[eqX.rarity].emoji} ${eqX.name}`
        : "💍 Aucun accessoire",
    ].join("\n");

    const headerLines = [
      `💰 **${player.gold}** or  |  💎 **${fragments}** fragments`,
    ];
    if (player.profession) {
      headerLines.push(`⚗️ **${player.profession}** Niv.**${player.craft_level || 1}**`);
    }

    return new EmbedBuilder()
      .setTitle(`🎒 Inventaire — ${title}`)
      .setColor(0x2dd4bf)
      .setDescription(
        headerLines.join("\n") + "\n\n" +
        (lines.length ? lines.join("\n\n") : "Aucun item dans cette catégorie."),
      )
      .addFields({ name: "🧥 Équipement actuel", value: eqStr })
      .setFooter({ text: `${items.length} items au total` });
  }

  function buildRows(p) {
    const list =
      p === "weapons" ? weapons
      : p === "armors" ? armors
      : p === "materials" ? materials
      : accessories;
    const tabRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("tab_weapons")
        .setLabel(`⚔️ Armes (${weapons.length})`)
        .setStyle(
          p === "weapons" ? ButtonStyle.Primary : ButtonStyle.Secondary,
        ),
      new ButtonBuilder()
        .setCustomId("tab_armors")
        .setLabel(`🛡️ Armures (${armors.length})`)
        .setStyle(p === "armors" ? ButtonStyle.Primary : ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId("tab_accessories")
        .setLabel(`💍 Accessoires (${accessories.length})`)
        .setStyle(
          p === "accessories" ? ButtonStyle.Primary : ButtonStyle.Secondary,
        ),
      new ButtonBuilder()
        .setCustomId("tab_materials")
        .setLabel("⚗️ Matériaux")
        .setStyle(p === "materials" ? ButtonStyle.Primary : ButtonStyle.Secondary),
    );
    const rows = [tabRow];
    for (let i = 0; i < Math.min(list.length, 8); i += 4) {
      rows.push(
        new ActionRowBuilder().addComponents(
          list.slice(i, i + 4).map((item) => {
            const equipped =
              item.inv_id === player.equipped_weapon ||
              item.inv_id === player.equipped_armor ||
              item.inv_id === player.equipped_accessory;
            return new ButtonBuilder()
              .setCustomId(`equip_${item.inv_id}`)
              .setLabel((equipped ? "✅ " : "") + item.name.slice(0, 60))
              .setStyle(equipped ? ButtonStyle.Success : ButtonStyle.Secondary);
          }),
        ),
      );
    }
    return rows;
  }

  const msg = await interaction.editReply({
    embeds: [buildEmbed(page)],
    components: buildRows(page),
  });

  const collector = msg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: 120000,
    filter: (b) => b.user.id === userId,
  });

  collector.on("collect", async (btn) => {
    await btn.deferUpdate();

    if (btn.customId.startsWith("tab_")) {
      page = btn.customId.replace("tab_", "");
      await interaction.editReply({
        embeds: [buildEmbed(page)],
        components: buildRows(page),
      });
    } else if (btn.customId.startsWith("equip_")) {
      const invId = parseInt(btn.customId.replace("equip_", ""));
      const item = items.find((i) => i.inv_id === invId);
      if (!item) return;

      const slotCol =
        item.type === "weapon"
          ? "equipped_weapon"
          : item.type === "armor"
            ? "equipped_armor"
            : "equipped_accessory";
      const oldInvId = player[slotCol];
      let oldHpBonus = 0;
      if (oldInvId) {
        const { rows: oldRows } = await pool.query(
          "SELECT rolled_hp FROM inventory WHERE id=$1",
          [oldInvId],
        );
        oldHpBonus = oldRows[0]?.rolled_hp || 0;
      }

      await pool.query(`UPDATE players SET ${slotCol}=$1 WHERE user_id=$2`, [
        invId,
        userId,
      ]);
      player[slotCol] = invId;

      const hpDiff = (item.rolled_hp || 0) - oldHpBonus;
      if (hpDiff !== 0) {
        await pool.query(
          "UPDATE players SET max_hp=max_hp+$1, hp=LEAST(hp+$1, max_hp+$1) WHERE user_id=$2",
          [hpDiff, userId],
        );
        player.max_hp += hpDiff;
        player.hp = Math.min(player.hp + hpDiff, player.max_hp);
      }

      const r = RARITY[item.rarity];
      const effLine = getRolledEffectLabel(item, item.rolled_effect_val);
      const hpStr =
        hpDiff > 0
          ? `\n❤️ Max HP +${hpDiff}`
          : hpDiff < 0
            ? `\n❤️ Max HP ${hpDiff}`
            : "";

      await interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setTitle("✅ Équipé !")
            .setColor(r.color)
            .setDescription(
              `${r.emoji} **${item.name}** (${r.label}) équipé.${hpStr}${effLine ? "\n" + effLine : ""}`,
            )
            .addFields(
              { name: "⚔️ ATK", value: `+${item.rolled_atk}`, inline: true },
              { name: "🛡️ DEF", value: `+${item.rolled_def}`, inline: true },
              { name: "❤️ HP", value: `+${item.rolled_hp}`, inline: true },
            ),
          buildEmbed(page),
        ],
        components: buildRows(page),
      });
    }
  });

  collector.on("end", () =>
    interaction.editReply({ components: [] }).catch(() => {}),
  );
}
