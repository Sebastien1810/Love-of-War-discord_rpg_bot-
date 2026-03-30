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

// Prix selon rareté et niveau
function getShopPrice(rarity, level) {
  const tier = level <= 10 ? 0 : level <= 20 ? 1 : 2;
  const prices = {
    common: [100, 200, 400],
    rare: [400, 800, 1500],
    epic: [1500, 3000, 6000],
    legendary: [8000, 15000, 30000],
  };
  return prices[rarity]?.[tier] || 500;
}

// Raretés selon niveau
function getShopRarities(level) {
  if (level <= 5) return ["common", "common", "rare"];
  if (level <= 10) return ["common", "rare", "epic"];
  if (level <= 20) return ["rare", "rare", "epic", "epic"];
  return ["epic", "epic", "legendary", "legendary"];
}

// Générer stock journalier pour un joueur
async function generateDailyStock(userId, level) {
  const today = new Date().toISOString().split("T")[0];
  const rarities = getShopRarities(level);

  // Supprimer ancien stock de ce joueur si date différente
  await pool.query("DELETE FROM shop_daily WHERE shop_date != $1", [today]);

  // Vérifier si stock existe déjà aujourd'hui pour ce joueur
  const { rows: existing } = await pool.query(
    "SELECT sd.*, i.name, i.rarity, i.type FROM shop_daily sd JOIN items i ON sd.item_id = i.id WHERE sd.shop_date = $1 ORDER BY sd.slot",
    [today],
  );

  // Si stock du jour existe ET contient assez de slots pour ce niveau, le réutiliser (stock partagé par date)
  // Mais chaque joueur a son propre stock (on génère 1 stock par joueur par jour)
  const { rows: playerStock } = await pool.query(
    "SELECT sd.*, i.name, i.rarity, i.type FROM shop_daily sd JOIN items i ON sd.item_id = i.id WHERE sd.shop_date = $1 AND sd.slot <= $2 ORDER BY sd.slot",
    [today, rarities.length],
  );

  if (playerStock.length === rarities.length) return playerStock;

  // Générer nouveau stock
  await pool.query("DELETE FROM shop_daily WHERE shop_date = $1", [today]);
  const stock = [];
  for (let i = 0; i < rarities.length; i++) {
    const rarity = rarities[i];
    const { rows: itemPool } = await pool.query(
      "SELECT * FROM items WHERE rarity=$1 ORDER BY RANDOM() LIMIT 1",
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
  .setDescription("🏪 Le SixSeven Shop — boutique journalière.");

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

  const stock = await generateDailyStock(userId, player.level);
  if (!stock.length)
    return interaction.editReply("❌ La boutique est vide pour le moment.");

  // Récupérer achats du jour
  const { rows: bought } = await pool.query(
    `
    SELECT sp.shop_id FROM shop_purchases sp
    WHERE sp.user_id = $1 AND sp.bought_at::date = CURRENT_DATE
  `,
    [userId],
  );
  const boughtIds = new Set(bought.map((b) => b.shop_id));

  // Fragments du joueur
  const { rows: fragRows } = await pool.query(
    "SELECT amount FROM fragments WHERE user_id=$1",
    [userId],
  );
  const frags = fragRows[0]?.amount || 0;

  // Reset minuit — calcul
  const now = new Date();
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  const hoursLeft = Math.floor((midnight - now) / 3600000);
  const minsLeft = Math.floor(((midnight - now) % 3600000) / 60000);

  function buildEmbed() {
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
      .setTitle("🏪 Le SixSeven Shop")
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
          name: "🔄 Prochain refresh",
          value: `${hoursLeft}h ${minsLeft}m`,
          inline: true,
        },
      )
      .setFooter({
        text: "Stock personnalisé selon votre niveau • Refresh à minuit",
      });
  }

  function buildRows() {
    const btns = stock.map((item, i) => {
      const alreadyBought = boughtIds.has(item.shop_id || item.id);
      const canAfford = player.gold >= item.price_gold;
      return new ButtonBuilder()
        .setCustomId(
          `shopbuy_${item.shop_id || item.id}_${item.item_id || item.id}`,
        )
        .setLabel(
          `${i + 1}. ${item.name.slice(0, 40)} — ${item.price_gold.toLocaleString()}💰`,
        )
        .setStyle(alreadyBought ? ButtonStyle.Success : ButtonStyle.Primary)
        .setDisabled(alreadyBought || !canAfford);
    });
    const rows = [];
    for (let i = 0; i < btns.length; i += 4)
      rows.push(new ActionRowBuilder().addComponents(btns.slice(i, i + 4)));
    return rows;
  }

  const msg = await interaction.editReply({
    embeds: [buildEmbed()],
    components: buildRows(),
  });

  const collector = msg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: 120000,
    filter: (b) => b.user.id === userId,
  });

  collector.on("collect", async (btn) => {
    await btn.deferUpdate();
    if (!btn.customId.startsWith("shopbuy_")) return;

    const parts = btn.customId.split("_");
    const shopId = parseInt(parts[1]);
    const itemDbId = parseInt(parts[2]);

    // Vérif déjà acheté
    if (boughtIds.has(shopId)) return;

    const item = stock.find((s) => (s.shop_id || s.id) === shopId);
    if (!item) return;

    // Vérif or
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

    // Déduire or + roll stats + ajouter inventaire
    await pool.query("UPDATE players SET gold = gold - $1 WHERE user_id=$2", [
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

    // Enregistrer achat
    await pool.query(
      "INSERT INTO shop_purchases (user_id, shop_id) VALUES ($1,$2) ON CONFLICT DO NOTHING",
      [userId, shopId],
    );
    boughtIds.add(shopId);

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
              value: `${(freshPlayer.gold - item.price_gold).toLocaleString()}`,
              inline: true,
            },
          )
          .setFooter({ text: "Item disponible dans /inventory" }),
        buildEmbed(),
      ],
      components: buildRows(),
    });
  });

  collector.on("end", (_, reason) => {
    if (reason === "time")
      interaction.editReply({ components: [] }).catch(() => {});
  });
}
