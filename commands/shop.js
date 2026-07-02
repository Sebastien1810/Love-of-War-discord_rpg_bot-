import {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
} from "discord.js";
import { pool, rollItemStats } from "../utils/database.js";
import { RARITY } from "../utils/game.js";

// ─── PRIX ACHAT (réduits) ─────────────────────────────────────────────────────
function getShopPrice(rarity, level) {
  const tier = level <= 10 ? 0 : level <= 20 ? 1 : 2;
  const prices = {
    common: [50, 100, 200],
    rare: [200, 400, 800],
    epic: [800, 1500, 3000],
    legendary: [4000, 8000, 15000],
  };
  return prices[rarity]?.[tier] || 200;
}

// ─── PRIX RACHAT (40% de la valeur d'achat) ──────────────────────────────────
function getSellPrice(rarity) {
  return { common: 20, rare: 80, epic: 300, legendary: 1200 }[rarity] || 20;
}

// ─── RARETÉS SELON NIVEAU ────────────────────────────────────────────────────
function getShopRarities(level) {
  if (level <= 5) return ["common", "common", "rare"];
  if (level <= 10) return ["common", "rare", "epic"];
  if (level <= 20) return ["rare", "rare", "epic", "epic"];
  return ["epic", "epic", "legendary", "legendary"];
}

// ─── STOCK JOURNALIER ────────────────────────────────────────────────────────
async function generateDailyStock(userId, level) {
  const today = new Date().toISOString().split("T")[0];
  const rarities = getShopRarities(level);

  await pool.query("DELETE FROM shop_daily WHERE shop_date != $1", [today]);

  const { rows: playerStock } = await pool.query(
    "SELECT sd.*, i.name, i.rarity, i.type FROM shop_daily sd JOIN items i ON sd.item_id = i.id WHERE sd.shop_date = $1 AND sd.slot <= $2 ORDER BY sd.slot",
    [today, rarities.length],
  );
  if (playerStock.length === rarities.length) return playerStock;

  await pool.query("DELETE FROM shop_daily WHERE shop_date = $1", [today]);
  const stock = [];
  for (let i = 0; i < rarities.length; i++) {
    const rarity = rarities[i];
    const { rows: itemPool } = await pool.query(
      "SELECT * FROM items WHERE rarity=$1 AND type != 'consumable' ORDER BY RANDOM() LIMIT 1",
      [rarity],
    );
    if (!itemPool.length) continue;
    const item = itemPool[0];
    const price = getShopPrice(rarity, level);
    const { rows: inserted } = await pool.query(
      "INSERT INTO shop_daily (item_id, slot, price_gold) VALUES ($1,$2,$3) RETURNING id",
      [item.id, i + 1, price],
    );
    stock.push({
      ...item,
      shop_id: inserted[0].id,
      price_gold: price,
      slot: i + 1,
    });
  }
  return stock;
}

export const data = new SlashCommandBuilder()
  .setName("shop")
  .setDescription("🏪 Le SixSeven Shop — achetez et vendez des items.");

export async function execute(interaction) {
  await interaction.deferReply({ flags: 64 });
  const userId = interaction.user.id;

  const { rows: pRows } = await pool.query(
    "SELECT * FROM players WHERE user_id=$1",
    [userId],
  );
  if (!pRows.length || !pRows[0].class)
    return interaction.editReply("⚔️ Tu n'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !");
  let player = pRows[0];

  const stock = await generateDailyStock(userId, player.level);
  if (!stock.length)
    return interaction.editReply("❌ La boutique est vide pour le moment.");

  const { rows: bought } = await pool.query(
    "SELECT sp.shop_id FROM shop_purchases sp WHERE sp.user_id=$1 AND sp.bought_at::date=CURRENT_DATE",
    [userId],
  );
  const boughtIds = new Set(bought.map((b) => b.shop_id));
  // Négociant Habile (bounty choice_15b) : -20% sur tous les prix
  const hagglerActiveShop = (player.specialization === 'bounty') && (() => {
    try { const ch = JSON.parse(player.skill_choices || '{}'); return Object.values(ch).some(v => v === 'bnt_choice_15b'); } catch { return false; }
  })();
  if (hagglerActiveShop) { for (const item of stock) item.price_gold = Math.floor(item.price_gold * 0.80); }

  const { rows: fragRows } = await pool.query(
    "SELECT amount FROM fragments WHERE user_id=$1",
    [userId],
  );
  const frags = fragRows[0]?.amount || 0;

  const now = new Date();
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  const hoursLeft = Math.floor((midnight - now) / 3600000);
  const minsLeft = Math.floor(((midnight - now) % 3600000) / 60000);

  let mode = "buy"; // "buy" ou "sell"

  // ─── BUILD EMBED ACHAT ────────────────────────────────────────────────────
  function buildBuyEmbed() {
    const lines = stock.map((item, i) => {
      const r = RARITY[item.rarity];
      const alreadyBought = boughtIds.has(item.shop_id || item.id);
      const canAfford = player.gold >= item.price_gold;
      const status = alreadyBought
        ? "✅ Acheté"
        : canAfford
          ? "🛒 Disponible"
          : "❌ Trop cher";
      return `**${i + 1}.** ${r.emoji} **${item.name}** (${r.label})\n💰 ${item.price_gold.toLocaleString()} or — ${status}`;
    });
    return new EmbedBuilder()
      .setTitle("🏪 Le SixSeven Shop — Acheter")
      .setColor(0x9b59b6)
      .setDescription(
        `*"Les meilleurs items pour les meilleurs guerriers."*\n\n${lines.join("\n\n")}`,
      )
      .addFields(
        {
          name: "💰 Votre or",
          value: `${player.gold.toLocaleString()}`,
          inline: true,
        },
        { name: "💎 Fragments", value: `${frags}`, inline: true },
        {
          name: "🔄 Refresh dans",
          value: `${hoursLeft}h ${minsLeft}m`,
          inline: true,
        },
      )
      .setFooter({
        text: "Stock personnalisé selon votre niveau • Refresh à minuit",
      });
  }

  // ─── BUILD EMBED VENTE ────────────────────────────────────────────────────
  async function buildSellData() {
    const equippedIds = [
      player.equipped_weapon,
      player.equipped_armor,
      player.equipped_accessory,
    ]
      .filter(Boolean)
      .map(Number);

    let sellItems;
    if (equippedIds.length > 0) {
      const ph = equippedIds.map((_, i) => `$${i + 2}`).join(",");
      const { rows } = await pool.query(
        `
        SELECT inv.id as inv_id, inv.rolled_atk, inv.rolled_def, inv.rolled_hp, i.*
        FROM inventory inv JOIN items i ON inv.item_id=i.id
        WHERE inv.user_id=$1 AND inv.id NOT IN (${ph})
        AND inv.id NOT IN (SELECT inv_id FROM market_listings WHERE expires_at > NOW())
        ORDER BY CASE i.rarity WHEN 'legendary' THEN 1 WHEN 'epic' THEN 2 WHEN 'rare' THEN 3 ELSE 4 END, i.name
        LIMIT 16
      `,
        [userId, ...equippedIds],
      );
      sellItems = rows;
    } else {
      const { rows } = await pool.query(
        `
        SELECT inv.id as inv_id, inv.rolled_atk, inv.rolled_def, inv.rolled_hp, i.*
        FROM inventory inv JOIN items i ON inv.item_id=i.id
        WHERE inv.user_id=$1
        AND inv.id NOT IN (SELECT inv_id FROM market_listings WHERE expires_at > NOW())
        ORDER BY CASE i.rarity WHEN 'legendary' THEN 1 WHEN 'epic' THEN 2 WHEN 'rare' THEN 3 ELSE 4 END, i.name
        LIMIT 16
      `,
        [userId],
      );
      sellItems = rows;
    }
    return sellItems;
  }

  function buildSellEmbed(sellItems) {
    if (!sellItems.length) {
      return new EmbedBuilder()
        .setTitle("🏪 Le SixSeven Shop — Vendre")
        .setColor(0xe67e22)
        .setDescription(
          "Vous n'avez aucun item disponible à vendre.\n*(Items équipés et en vente sur le marché exclus)*",
        );
    }
    const lines = sellItems.map((item) => {
      const r = RARITY[item.rarity];
      const price = getSellPrice(item.rarity);
      const stats = [
        item.rolled_atk > 0 ? `⚔️+${item.rolled_atk}` : null,
        item.rolled_def > 0 ? `🛡️+${item.rolled_def}` : null,
        item.rolled_hp > 0 ? `❤️+${item.rolled_hp}` : null,
      ]
        .filter(Boolean)
        .join(" ");
      return `${r.emoji} **${item.name}** — ${stats || "—"} → 💰 **${price}** or`;
    });
    return new EmbedBuilder()
      .setTitle("🏪 Le SixSeven Shop — Vendre")
      .setColor(0xe67e22)
      .setDescription(
        `Choisissez un item à vendre au shop.\n\n${lines.join("\n")}`,
      )
      .addFields({
        name: "💰 Votre or",
        value: `${player.gold.toLocaleString()}`,
        inline: true,
      })
      .setFooter({ text: "Items équipés et en vente sur le marché exclus" });
  }

  // ─── BUILD ROWS ACHAT ─────────────────────────────────────────────────────
  function buildBuyRows() {
    const btns = stock.map((item, i) => {
      const alreadyBought = boughtIds.has(item.shop_id || item.id);
      const canAfford = player.gold >= item.price_gold;
      return new ButtonBuilder()
        .setCustomId(
          `shopbuy_${item.shop_id || item.id}_${item.item_id || item.id}`,
        )
        .setLabel(
          `${i + 1}. ${item.name.slice(0, 35)} — ${item.price_gold.toLocaleString()}💰`,
        )
        .setStyle(alreadyBought ? ButtonStyle.Success : ButtonStyle.Primary)
        .setDisabled(alreadyBought || !canAfford);
    });
    const rows = [];
    for (let i = 0; i < btns.length; i += 4)
      rows.push(new ActionRowBuilder().addComponents(btns.slice(i, i + 4)));
    rows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("switch_sell")
          .setLabel("💸 Vendre un item")
          .setStyle(ButtonStyle.Secondary),
      ),
    );
    return rows;
  }

  // ─── BUILD ROWS VENTE ─────────────────────────────────────────────────────
  function buildSellRows(sellItems) {
    const rows = [];
    if (sellItems.length > 0) {
      for (let i = 0; i < Math.min(sellItems.length, 8); i += 4) {
        rows.push(
          new ActionRowBuilder().addComponents(
            sellItems.slice(i, i + 4).map((item) => {
              const r = RARITY[item.rarity];
              const price = getSellPrice(item.rarity);
              return new ButtonBuilder()
                .setCustomId(`shopsell_${item.inv_id}`)
                .setLabel(`${r.emoji} ${item.name.slice(0, 40)} → ${price}💰`)
                .setStyle(ButtonStyle.Danger);
            }),
          ),
        );
      }
    }
    rows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("switch_buy")
          .setLabel("🛒 Acheter un item")
          .setStyle(ButtonStyle.Secondary),
      ),
    );
    return rows;
  }

  const msg = await interaction.editReply({
    embeds: [buildBuyEmbed()],
    components: buildBuyRows(),
  });

  const collector = msg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: 120000,
    filter: (b) => b.user.id === userId,
  });

  collector.on("collect", async (btn) => {
    await btn.deferUpdate();

    // ─── Switch modes ────────────────────────────────────────────────────────
    if (btn.customId === "switch_sell") {
      mode = "sell";
      const sellItems = await buildSellData();
      await interaction.editReply({
        embeds: [buildSellEmbed(sellItems)],
        components: buildSellRows(sellItems),
      });
      return;
    }
    if (btn.customId === "switch_buy") {
      mode = "buy";
      // Refresh player gold
      player = (
        await pool.query("SELECT * FROM players WHERE user_id=$1", [userId])
      ).rows[0];
      await interaction.editReply({
        embeds: [buildBuyEmbed()],
        components: buildBuyRows(),
      });
      return;
    }

    // ─── Achat ───────────────────────────────────────────────────────────────
    if (btn.customId.startsWith("shopbuy_")) {
      const parts = btn.customId.split("_");
      const shopId = parseInt(parts[1]);
      const itemDbId = parseInt(parts[2]);
      if (boughtIds.has(shopId)) return;

      const item = stock.find((s) => (s.shop_id || s.id) === shopId);
      if (!item) return;

      const freshPlayer = (
        await pool.query("SELECT gold FROM players WHERE user_id=$1", [userId])
      ).rows[0];
      if (freshPlayer.gold < item.price_gold) {
        return interaction.editReply({
          embeds: [
            new EmbedBuilder()
              .setTitle("❌ Or insuffisant")
              .setColor(0xe74c3c)
              .setDescription(
                `Il vous faut **${item.price_gold.toLocaleString()}** or.`,
              ),
          ],
          components: [],
        });
      }

      await pool.query("UPDATE players SET gold=gold-$1 WHERE user_id=$2", [
        item.price_gold,
        userId,
      ]);
      const { rows: fullItem } = await pool.query(
        "SELECT * FROM items WHERE id=$1",
        [itemDbId],
      );
      const rolled = rollItemStats(fullItem[0]);
      await pool.query(
        "INSERT INTO inventory (user_id, item_id, rolled_atk, rolled_def, rolled_hp, rolled_effect_val) VALUES ($1,$2,$3,$4,$5,$6)",
        [
          userId,
          itemDbId,
          rolled.rolled_atk,
          rolled.rolled_def,
          rolled.rolled_hp,
          rolled.rolled_effect_val,
        ],
      );
      await pool.query(
        "INSERT INTO shop_purchases (user_id, shop_id) VALUES ($1,$2) ON CONFLICT DO NOTHING",
        [userId, shopId],
      );
      boughtIds.add(shopId);

      // Refresh player
      player = (
        await pool.query("SELECT * FROM players WHERE user_id=$1", [userId])
      ).rows[0];

      const r = RARITY[item.rarity];
      const stats = [
        rolled.rolled_atk > 0 ? `⚔️ +${rolled.rolled_atk}` : null,
        rolled.rolled_def > 0 ? `🛡️ +${rolled.rolled_def}` : null,
        rolled.rolled_hp > 0 ? `❤️ +${rolled.rolled_hp}` : null,
      ]
        .filter(Boolean)
        .join(" | ");

      await interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setTitle("✅ Achat réussi !")
            .setColor(r.color)
            .setDescription(
              `Vous avez acheté ${r.emoji} **${item.name}** au SixSeven Shop !`,
            )
            .addFields(
              {
                name: "📊 Stats rollées",
                value: stats || "— aucun bonus —",
                inline: false,
              },
              {
                name: "💰 Or restant",
                value: `${player.gold.toLocaleString()}`,
                inline: true,
              },
            )
            .setFooter({ text: "Item disponible dans /inventory" }),
          buildBuyEmbed(),
        ],
        components: buildBuyRows(),
      });
      return;
    }

    // ─── Vente ───────────────────────────────────────────────────────────────
    if (btn.customId.startsWith("shopsell_")) {
      const invId = parseInt(btn.customId.replace("shopsell_", ""));

      // Vérifier que l'item appartient bien au joueur
      const { rows: invRows } = await pool.query(
        "SELECT inv.*, i.name, i.rarity FROM inventory inv JOIN items i ON inv.item_id=i.id WHERE inv.id=$1 AND inv.user_id=$2",
        [invId, userId],
      );
      if (!invRows.length) return;
      const item = invRows[0];

      const price = getSellPrice(item.rarity);
      const r = RARITY[item.rarity];

      // Supprimer l'item + créditer l'or
      await pool.query("DELETE FROM inventory WHERE id=$1 AND user_id=$2", [
        invId,
        userId,
      ]);
      await pool.query("UPDATE players SET gold=gold+$1 WHERE user_id=$2", [
        price,
        userId,
      ]);

      // Refresh player
      player = (
        await pool.query("SELECT * FROM players WHERE user_id=$1", [userId])
      ).rows[0];

      const sellItems = await buildSellData();
      await interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setTitle("✅ Item vendu !")
            .setColor(0x2ecc71)
            .setDescription(
              `${r.emoji} **${item.name}** vendu au SixSeven Shop.`,
            )
            .addFields(
              { name: "💰 Or gagné", value: `+**${price}** or`, inline: true },
              {
                name: "💰 Or total",
                value: `${player.gold.toLocaleString()}`,
                inline: true,
              },
            ),
          buildSellEmbed(sellItems),
        ],
        components: buildSellRows(sellItems),
      });
    }
  });

  collector.on("end", (_, reason) => {
    if (reason === "time")
      interaction.editReply({ components: [] }).catch(() => {});
  });
}
