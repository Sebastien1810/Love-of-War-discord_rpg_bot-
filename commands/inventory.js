import {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
} from "discord.js";
import { pool } from "../utils/database.js";
import { RARITY, formatItemEffects } from "../utils/game.js";

export const data = new SlashCommandBuilder()
  .setName("inventory")
  .setDescription("Voir votre inventaire et equiper vos items.");

export async function execute(interaction) {
  await interaction.deferReply({ ephemeral: true });
  const userId = interaction.user.id;

  const { rows: pRows } = await pool.query(
    "SELECT * FROM players WHERE user_id=$1",
    [userId],
  );
  if (!pRows.length)
    return interaction.editReply("Pas de personnage. Utilisez /start !");
  const player = pRows[0];

  const { rows: items } = await pool.query(
    `
    SELECT inv.id as inv_id, i.*
    FROM inventory inv
    JOIN items i ON inv.item_id = i.id
    WHERE inv.user_id = $1
    ORDER BY i.rarity DESC, i.type, i.name
  `,
    [userId],
  );

  if (!items.length)
    return interaction.editReply(
      "Votre inventaire est vide. Partez a l'aventure !",
    );

  const weapons = items.filter((i) => i.type === "weapon");
  const armors = items.filter((i) => i.type === "armor");
  let page = "weapons";

  function isEquipped(item) {
    return (
      item.inv_id === player.equipped_weapon ||
      item.inv_id === player.equipped_armor
    );
  }

  function buildEmbed(currentPage) {
    const list = currentPage === "weapons" ? weapons : armors;
    const title = currentPage === "weapons" ? "Armes" : "Armures";
    const lines = list.map((item) => {
      const r = RARITY[item.rarity];
      const statsStr = [
        item.atk_bonus > 0 ? "ATK +" + item.atk_bonus : null,
        item.def_bonus > 0 ? "DEF +" + item.def_bonus : null,
        item.hp_bonus > 0 ? "HP +" + item.hp_bonus : null,
      ]
        .filter(Boolean)
        .join(" | ");
      const fx = formatItemEffects(item);
      return (
        r.emoji +
        " **" +
        item.name +
        "**" +
        (isEquipped(item) ? " ✅" : "") +
        " — " +
        statsStr +
        (fx ? "\n" + fx : "")
      );
    });
    return new EmbedBuilder()
      .setTitle("🎒 Inventaire — " + title)
      .setColor(0xc9a84c)
      .setDescription(
        lines.length ? lines.join("\n\n") : "Aucun item dans cette categorie.",
      )
      .setFooter({ text: items.length + " items au total" });
  }

  function buildRows(currentPage) {
    const list = currentPage === "weapons" ? weapons : armors;
    const rows = [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("tab_weapons")
          .setLabel("🗡️ Armes")
          .setStyle(
            currentPage === "weapons"
              ? ButtonStyle.Primary
              : ButtonStyle.Secondary,
          ),
        new ButtonBuilder()
          .setCustomId("tab_armors")
          .setLabel("🛡️ Armures")
          .setStyle(
            currentPage === "armors"
              ? ButtonStyle.Primary
              : ButtonStyle.Secondary,
          ),
      ),
    ];
    if (list.length) {
      rows.push(
        new ActionRowBuilder().addComponents(
          list.slice(0, 4).map((item) =>
            new ButtonBuilder()
              .setCustomId("equip_" + item.inv_id)
              .setLabel(
                (isEquipped(item) ? "✅ " : "") + item.name.slice(0, 60),
              )
              .setStyle(
                isEquipped(item) ? ButtonStyle.Success : ButtonStyle.Secondary,
              ),
          ),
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
    time: 60000,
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

      // Recuperer bonus HP de l'ancien item dans le meme slot
      const oldInvId =
        item.type === "weapon" ? player.equipped_weapon : player.equipped_armor;
      let oldHpBonus = 0;
      if (oldInvId) {
        const { rows: oldRows } = await pool.query(
          "SELECT i.hp_bonus FROM items i JOIN inventory inv ON inv.item_id=i.id WHERE inv.id=$1",
          [oldInvId],
        );
        oldHpBonus = oldRows[0]?.hp_bonus || 0;
      }

      // Equiper
      if (item.type === "weapon") {
        await pool.query(
          "UPDATE players SET equipped_weapon=$1 WHERE user_id=$2",
          [invId, userId],
        );
        player.equipped_weapon = invId;
      } else {
        await pool.query(
          "UPDATE players SET equipped_armor=$1 WHERE user_id=$2",
          [invId, userId],
        );
        player.equipped_armor = invId;
      }

      // Mettre a jour max_hp et hp
      const hpDiff = (item.hp_bonus || 0) - oldHpBonus;
      if (hpDiff !== 0) {
        await pool.query(
          "UPDATE players SET max_hp=max_hp+$1, hp=LEAST(hp+$1, max_hp+$1) WHERE user_id=$2",
          [hpDiff, userId],
        );
        player.max_hp += hpDiff;
        player.hp = Math.min(player.hp + hpDiff, player.max_hp);
      }

      const r = RARITY[item.rarity];
      const fx = formatItemEffects(item);
      const hpStr =
        hpDiff > 0
          ? "\n❤️ Max HP +" + hpDiff
          : hpDiff < 0
            ? "\n❤️ Max HP " + hpDiff
            : "";
      const confirmEmbed = new EmbedBuilder()
        .setTitle("✅ Equipe !")
        .setColor(r.color)
        .setDescription(
          r.emoji +
            " **" +
            item.name +
            "** (" +
            r.label +
            ") est maintenant equipe." +
            hpStr +
            (fx ? "\n\n" + fx : ""),
        )
        .addFields(
          { name: "⚔️ ATK", value: "+" + item.atk_bonus, inline: true },
          { name: "🛡️ DEF", value: "+" + item.def_bonus, inline: true },
          { name: "❤️ HP", value: "+" + item.hp_bonus, inline: true },
        );
      await interaction.editReply({
        embeds: [confirmEmbed, buildEmbed(page)],
        components: buildRows(page),
      });
    }
  });

  collector.on("end", () =>
    interaction.editReply({ components: [] }).catch(() => {}),
  );
}
