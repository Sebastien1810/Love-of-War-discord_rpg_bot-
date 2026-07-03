import {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
} from "discord.js";
import { pool, getPlayer } from "../utils/database.js";
import { RARITY, EFFECTS, ENCHANT_EFFECTS, ENCHANT_MAX, PROFESSIONS, getProfessionXpRequired, sendTutorialTip } from "../utils/game.js";
import { pendingEnchantPreselect } from "./forge.js";

export const data = new SlashCommandBuilder()
  .setName("inventory")
  .setDescription("Voir votre inventaire et équiper vos items.");

function getRolledEffectLabel(item, rolledVal) {
  if (!item.effect_1 || !rolledVal) return null;
  const eff = EFFECTS[item.effect_1];
  return eff ? `✦ ${eff.desc(rolledVal)}` : null;
}

function formatEnchantmentsBlock(item) {
  const enchants = item.enchantments || [];
  if (!enchants.length) return "";
  const lines = enchants.map((e) => {
    const def = ENCHANT_EFFECTS.find((x) => x.id === e.effect);
    return `• ${def?.label || e.effect} — ${def?.description || ""}`;
  });
  return `\n✨ Enchantements (${enchants.length}/${ENCHANT_MAX}) :\n${lines.join("\n")}`;
}

function formatUpgradeBlock(item) {
  if (!(item.upgrade_count > 0)) return "";
  return `\n⬆️ Amélioré ${item.upgrade_count}× (+${item.upgrade_bonus}% stats cumulatif)`;
}

function formatRolledItem(item, player) {
  const r = RARITY[item.rarity];
  const equipped =
    item.inv_id === player.equipped_weapon ||
    item.inv_id === player.equipped_armor ||
    item.inv_id === player.equipped_accessory;
  const upgradeTag = item.upgrade_count > 0 ? ` ⬆️x${item.upgrade_count}` : "";

  const stats = [
    item.rolled_atk > 0 ? `⚔️ +${item.rolled_atk}` : null,
    item.rolled_def > 0 ? `🛡️ +${item.rolled_def}` : null,
    item.rolled_hp > 0 ? `❤️ +${item.rolled_hp}` : null,
  ]
    .filter(Boolean)
    .join(" | ");

  const effLine = getRolledEffectLabel(item, item.rolled_effect_val);
  return `${r.emoji} **${item.name}**${upgradeTag}${equipped ? " **[ÉQUIPÉ]**" : ""}\n${stats || "— aucun bonus —"}${effLine ? "\n" + effLine : ""}${formatEnchantmentsBlock(item)}${formatUpgradeBlock(item)}`;
}

const POTION_EFFECT_LABEL = { heal_50: "Restaure 50% des HP max", heal_100: "Restaure 100% des HP max" };
function formatConsumableItem(item) {
  const r = RARITY[item.rarity];
  const effect = POTION_EFFECT_LABEL[item.effect_1] || "Effet inconnu";
  return `${r.emoji} **${item.name}** ×${item.quantity}\n${effect} — utilisable via \`/rest\``;
}

export async function execute(interaction) {
  await interaction.deferReply({ ephemeral: true });
  const userId = interaction.user.id;

  let player = await getPlayer(userId);
  if (!player || !player.class)
    return interaction.editReply("⚔️ Tu n'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !");

  // Récupérer fragments
  const { rows: fragRows } = await pool.query(
    "SELECT amount FROM fragments WHERE user_id=$1",
    [userId],
  ).catch(() => ({ rows: [] }));
  const fragments = fragRows[0]?.amount || 0;

  const { rows: items } = await pool.query(
    `
    SELECT inv.id as inv_id, inv.quantity, inv.rolled_atk, inv.rolled_def, inv.rolled_hp, inv.rolled_effect_val, inv.enchantments, inv.upgrade_count, inv.upgrade_bonus, i.*
    FROM inventory inv JOIN items i ON inv.item_id = i.id
    WHERE inv.user_id = $1
    ORDER BY CASE i.rarity WHEN 'legendary' THEN 1 WHEN 'epic' THEN 2 WHEN 'rare' THEN 3 ELSE 4 END, i.name
  `,
    [userId],
  );

  if (!items.length)
    return interaction.editReply("🎒 Inventaire vide. Partez à l'aventure !");

  // Tutorial tip — premier accès à l'inventaire avec items non équipés
  const hasUnequipped = items.some(it =>
    it.inv_id !== player.equipped_weapon &&
    it.inv_id !== player.equipped_armor &&
    it.inv_id !== player.equipped_accessory
  );
  if (hasUnequipped) await sendTutorialTip(userId, 'first_inventory_open', interaction.channel, "Clique sur un item dans ton inventaire pour l'équiper ! Les items équipés améliorent tes stats en combat.").catch(() => {});

  const weapons = items.filter((i) => i.type === "weapon");
  const armors = items.filter((i) => i.type === "armor");
  const accessories = items.filter((i) => i.type === "accessory");
  const materials = items.filter((i) => i.type === "material");
  const consumables = items.filter((i) => i.type === "consumable");
  let page = "weapons";

  function buildEmbed(p) {
    const list =
      p === "weapons" ? weapons
      : p === "armors" ? armors
      : p === "materials" ? materials
      : p === "consumables" ? consumables
      : accessories;
    const title =
      p === "weapons"
        ? "⚔️ Armes"
        : p === "armors"
          ? "🛡️ Armures"
          : p === "materials"
            ? "⚗️ Matériaux"
            : p === "consumables"
              ? "🧪 Consommables"
              : "💍 Accessoires";
    const lines = p === "consumables" ? list.map(formatConsumableItem) : list.map((item) => formatRolledItem(item, player));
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
      const profKey  = player.specialization || player.class;
      const profEmoji = PROFESSIONS[profKey]?.emoji || '⚗️';
      const cLvl  = parseInt(player.craft_level) || 1;
      const cXp   = parseInt(player.craft_xp)    || 0;
      const cNeed = getProfessionXpRequired(cLvl);
      const pct   = Math.min(100, Math.floor((cXp / cNeed) * 100));
      const filled = Math.floor(pct / 10);
      const xpBar  = '█'.repeat(filled) + '░'.repeat(10 - filled);
      headerLines.push(`${profEmoji} **${player.profession}** Niv.**${cLvl}** \`${xpBar}\` ${cXp}/${cNeed} XP`);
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
      : p === "consumables" ? consumables
      : accessories;
    const tabRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("tab_weapons")
        .setLabel(`⚔️ Armes (${weapons.length})`)
        .setStyle(p === "weapons" ? ButtonStyle.Primary : ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId("tab_armors")
        .setLabel(`🛡️ Armures (${armors.length})`)
        .setStyle(p === "armors" ? ButtonStyle.Primary : ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId("tab_accessories")
        .setLabel(`💍 Accessoires (${accessories.length})`)
        .setStyle(p === "accessories" ? ButtonStyle.Primary : ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId("tab_consumables")
        .setLabel(`🧪 Consommables (${consumables.length})`)
        .setStyle(p === "consumables" ? ButtonStyle.Primary : ButtonStyle.Secondary),
    );
    const utilRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("btn_materiaux")
        .setLabel("⚗️ Matériaux")
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId("btn_craft")
        .setLabel("🔨 Craft")
        .setStyle(ButtonStyle.Success),
    );
    const rows = [tabRow, utilRow];
    // Les consommables ne sont pas équipables — pas de boutons d'action pour cet onglet.
    if (p === "consumables") return rows;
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
    } else if (btn.customId === 'btn_materiaux') {
      const { rows: matRows } = await pool.query(
        `SELECT m.name, m.rarity, pm.quantity
         FROM player_materials pm
         JOIN materials m ON m.id = pm.material_id
         WHERE pm.user_id = $1 AND pm.quantity > 0
         ORDER BY CASE m.rarity WHEN 'legendary' THEN 1 WHEN 'epic' THEN 2 WHEN 'rare' THEN 3 ELSE 4 END, m.name`,
        [userId]
      );
      const RARITY_EMOJI = { common: '⚪', rare: '🔵', epic: '🟣', legendary: '🟡' };
      const matEmbed = new EmbedBuilder()
        .setTitle('🧪 Vos matériaux')
        .setColor(0x9b59b6)
        .setDescription(
          matRows.length
            ? matRows.map(r => `${RARITY_EMOJI[r.rarity] || '⚪'} **${r.name}** ×${r.quantity}`).join('\n')
            : 'Aucun matériau.\nBattez des monstres pour en obtenir !'
        )
        .setFooter({ text: '/craft recettes — /craft fabriquer <nom>' });
      await interaction.editReply({ embeds: [matEmbed, buildEmbed(page)], components: buildRows(page) });
    } else if (btn.customId === 'btn_craft') {
      const profKey = player.specialization || player.class;
      const prof = PROFESSIONS[profKey];
      if (!prof || !player.profession) {
        const noMetierEmbed = new EmbedBuilder()
          .setTitle('❌ Pas de métier')
          .setColor(0xe74c3c)
          .setDescription('Vous n\'avez pas encore de métier. Spécialisez-vous avec `/specialize` !')
        await interaction.editReply({ embeds: [noMetierEmbed, buildEmbed(page)], components: buildRows(page) });
        return;
      }
      const cLvl = parseInt(player.craft_level) || 1;
      const recipes = (await import('../utils/game.js')).RECIPES[player.profession] || [];
      const unlocked = recipes.filter(r => r.level <= cLvl);
      const craftEmbed = new EmbedBuilder()
        .setTitle(`${prof.emoji} ${player.profession} — Recettes`)
        .setColor(prof.color)
        .setDescription(
          unlocked.length
            ? unlocked.map(r => `✅ **${r.name}** — ${Object.entries(r.materials).map(([m,q]) => `${m} ×${q}`).join(', ')}`).join('\n')
            : `Aucune recette au niveau ${cLvl}. Progressez en craft !`
        )
        .setFooter({ text: '/craft fabriquer <nom>' });
      await interaction.editReply({ embeds: [craftEmbed, buildEmbed(page)], components: buildRows(page) });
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

      const enchantRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`inv_enchant_${item.inv_id}`)
          .setLabel(`⚗️ Enchanter ${item.name}`.slice(0, 80))
          .setStyle(ButtonStyle.Secondary),
      );

      await interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setTitle("✅ Équipé !")
            .setColor(r.color)
            .setDescription(
              `${r.emoji} **${item.name}** (${r.label}) équipé.${hpStr}${effLine ? "\n" + effLine : ""}${formatEnchantmentsBlock(item)}`,
            )
            .addFields(
              { name: "⚔️ ATK", value: `+${item.rolled_atk}`, inline: true },
              { name: "🛡️ DEF", value: `+${item.rolled_def}`, inline: true },
              { name: "❤️ HP", value: `+${item.rolled_hp}`, inline: true },
            ),
          buildEmbed(page),
        ],
        components: [...buildRows(page), enchantRow],
      });
    } else if (btn.customId.startsWith("inv_enchant_")) {
      const invId = parseInt(btn.customId.replace("inv_enchant_", ""), 10);
      const item = items.find((i) => i.inv_id === invId);
      if (!item) return;

      pendingEnchantPreselect.set(userId, invId);

      const redirectEmbed = new EmbedBuilder()
        .setTitle("⚗️ Item sélectionné pour enchantement")
        .setColor(0x9b59b6)
        .setDescription(
          `**${item.name}** est prêt à être enchanté !\nUtilise \`/forge\` puis clique sur **⚗️ Enchanter un item** — il sera automatiquement pré-sélectionné.`,
        );

      await interaction.editReply({ embeds: [redirectEmbed, buildEmbed(page)], components: buildRows(page) });
    }
  });

  collector.on("end", () =>
    interaction.editReply({ components: [] }).catch(() => {}),
  );
}
