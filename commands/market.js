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

const TAX_RATE = 0.15; // 15% taxe sur or
const MAX_LISTINGS = 3;

export const data = new SlashCommandBuilder()
  .setName("market")
  .setDescription("Marché des joueurs — achetez et vendez des items.")
  .addSubcommand((s) =>
    s.setName("browse").setDescription("Voir les annonces du marché."),
  )
  .addSubcommand((s) =>
    s
      .setName("sell")
      .setDescription("Mettre un item en vente.")
      .addIntegerOption((o) =>
        o
          .setName("prix_or")
          .setDescription("Prix en or (optionnel)")
          .setMinValue(1),
      )
      .addIntegerOption((o) =>
        o
          .setName("prix_fragments")
          .setDescription("Prix en fragments (optionnel)")
          .setMinValue(1),
      ),
  )
  .addSubcommand((s) =>
    s.setName("listings").setDescription("Voir et gérer vos annonces actives."),
  );

export async function execute(interaction) {
  await interaction.deferReply({ ephemeral: true });
  const sub = interaction.options.getSubcommand();
  const userId = interaction.user.id;

  const { rows: pRows } = await pool.query(
    "SELECT * FROM players WHERE user_id=$1",
    [userId],
  );
  if (!pRows.length)
    return interaction.editReply("❌ Pas de personnage. Utilisez `/start` !");
  const player = pRows[0];

  if (sub === "browse") return handleBrowse(interaction, player);
  if (sub === "sell") return handleSell(interaction, player);
  if (sub === "listings") return handleListings(interaction, player);
}

// ─── BROWSE ──────────────────────────────────────────────────────────────────
async function handleBrowse(interaction, player) {
  const userId = player.user_id;

  // Nettoyer annonces expirées et retourner items
  const { rows: expired } = await pool.query(
    "SELECT * FROM market_listings WHERE expires_at < NOW()",
  );
  for (const l of expired) {
    // Retourner l'item au vendeur (déjà dans inventory, juste supprimer listing)
    await pool.query("DELETE FROM market_listings WHERE id=$1", [l.id]);
  }

  const { rows: listings } = await pool.query(
    `
    SELECT ml.*, i.name, i.rarity, i.type,
           inv.rolled_atk, inv.rolled_def, inv.rolled_hp, inv.rolled_effect_val,
           i.effect_1, i.effect_1_val,
           p.username as seller_name
    FROM market_listings ml
    JOIN inventory inv ON inv.id = ml.inv_id
    JOIN items i ON inv.item_id = i.id
    JOIN players p ON p.user_id = ml.seller_id
    WHERE ml.expires_at > NOW() AND ml.seller_id != $1
    ORDER BY ml.created_at DESC
    LIMIT 20
  `,
    [player.user_id],
  );

  if (!listings.length) {
    return interaction.editReply({
      embeds: [
        new EmbedBuilder()
          .setTitle("🏪 Marché des Joueurs")
          .setColor(0x2dd4bf)
          .setDescription(
            "Aucune annonce disponible pour le moment.\nSoyez le premier à vendre avec `/market sell` !",
          ),
      ],
    });
  }

  let page = 0;
  const perPage = 5;
  const pages = Math.ceil(listings.length / perPage);

  function buildEmbed(p) {
    const slice = listings.slice(p * perPage, (p + 1) * perPage);
    const lines = slice.map((l, i) => {
      const r = RARITY[l.rarity];
      const stats = [
        l.rolled_atk > 0 ? `⚔️+${l.rolled_atk}` : null,
        l.rolled_def > 0 ? `🛡️+${l.rolled_def}` : null,
        l.rolled_hp > 0 ? `❤️+${l.rolled_hp}` : null,
      ]
        .filter(Boolean)
        .join(" ");
      const price = l.price_gold
        ? `💰 ${l.price_gold.toLocaleString()} or`
        : `💎 ${l.price_frags} fragments`;
      const expires = Math.floor(
        (new Date(l.expires_at) - Date.now()) / 3600000,
      );
      return `**${p * perPage + i + 1}.** ${r.emoji} **${l.name}** — ${stats || "—"}\n💰 ${price} | 🕒 ${expires}h | 👤 ${l.seller_name}`;
    });
    return new EmbedBuilder()
      .setTitle("🏪 Marché des Joueurs")
      .setColor(0x2dd4bf)
      .setDescription(lines.join("\n\n"))
      .setFooter({
        text: `Page ${p + 1}/${pages} — ${listings.length} annonce(s) disponible(s)`,
      });
  }

  function buildRows(p, slice) {
    const buyBtns = slice.map((l, i) =>
      new ButtonBuilder()
        .setCustomId(`buy_${l.id}`)
        .setLabel(`Acheter #${p * perPage + i + 1}`)
        .setStyle(ButtonStyle.Success),
    );
    const rows = [];
    for (let i = 0; i < buyBtns.length; i += 4)
      rows.push(new ActionRowBuilder().addComponents(buyBtns.slice(i, i + 4)));

    if (pages > 1) {
      rows.push(
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId("prev")
            .setLabel("◀")
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(p === 0),
          new ButtonBuilder()
            .setCustomId("next")
            .setLabel("▶")
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(p === pages - 1),
        ),
      );
    }
    return rows;
  }

  const slice = listings.slice(0, perPage);
  const msg = await interaction.editReply({
    embeds: [buildEmbed(0)],
    components: buildRows(0, slice),
  });

  const collector = msg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: 120000,
    filter: (b) => b.user.id === player.user_id,
  });

  collector.on("collect", async (btn) => {
    await btn.deferUpdate();

    if (btn.customId === "prev") {
      page = Math.max(0, page - 1);
    } else if (btn.customId === "next") {
      page = Math.min(pages - 1, page + 1);
    } else if (btn.customId.startsWith("buy_")) {
      const listingId = parseInt(btn.customId.replace("buy_", ""));
      const listing = listings.find((l) => l.id === listingId);
      if (!listing) return;

      // Vérif ressources
      const freshPlayer = (
        await pool.query("SELECT * FROM players WHERE user_id=$1", [
          player.user_id,
        ])
      ).rows[0];
      const freshFrags =
        (
          await pool.query("SELECT amount FROM fragments WHERE user_id=$1", [
            player.user_id,
          ])
        ).rows[0]?.amount || 0;

      if (listing.price_gold && freshPlayer.gold < listing.price_gold) {
        return interaction.editReply({
          embeds: [
            new EmbedBuilder()
              .setTitle("❌ Or insuffisant")
              .setColor(0xe74c3c)
              .setDescription(
                `Il vous faut **${listing.price_gold.toLocaleString()}** or.`,
              ),
          ],
          components: [],
        });
      }
      if (listing.price_frags && freshFrags < listing.price_frags) {
        return interaction.editReply({
          embeds: [
            new EmbedBuilder()
              .setTitle("❌ Fragments insuffisants")
              .setColor(0xe74c3c)
              .setDescription(
                `Il vous faut **${listing.price_frags}** fragments.`,
              ),
          ],
          components: [],
        });
      }

      // Transférer item
      await pool.query("UPDATE inventory SET user_id=$1 WHERE id=$2", [
        player.user_id,
        listing.inv_id,
      ]);
      await pool.query("DELETE FROM market_listings WHERE id=$1", [listingId]);

      // Paiement
      if (listing.price_gold) {
        const tax = Math.floor(listing.price_gold * TAX_RATE);
        const sellerReceives = listing.price_gold - tax;
        await pool.query(
          "UPDATE players SET gold = gold - $1 WHERE user_id=$2",
          [listing.price_gold, player.user_id],
        );
        await pool.query(
          "UPDATE players SET gold = gold + $1 WHERE user_id=$2",
          [sellerReceives, listing.seller_id],
        );
      }
      if (listing.price_frags) {
        await pool.query(
          "UPDATE fragments SET amount = amount - $1 WHERE user_id=$2",
          [listing.price_frags, player.user_id],
        );
        await pool.query(
          `
          INSERT INTO fragments (user_id, amount) VALUES ($1, $2)
          ON CONFLICT (user_id) DO UPDATE SET amount = fragments.amount + $2
        `,
          [listing.seller_id, listing.price_frags],
        );
      }

      const r = RARITY[listing.rarity];
      const tax = listing.price_gold
        ? Math.floor(listing.price_gold * TAX_RATE)
        : 0;
      collector.stop();
      return interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setTitle("✅ Achat réussi !")
            .setColor(0x2ecc71)
            .setDescription(`Vous avez acheté ${r.emoji} **${listing.name}** !`)
            .addFields(
              listing.price_gold
                ? {
                    name: "💰 Prix payé",
                    value: `${listing.price_gold.toLocaleString()} or (taxe: ${tax} or)`,
                    inline: true,
                  }
                : {
                    name: "💎 Prix payé",
                    value: `${listing.price_frags} fragments`,
                    inline: true,
                  },
              {
                name: "📦 Item",
                value: "Disponible dans votre `/inventory`",
                inline: true,
              },
            ),
        ],
        components: [],
      });
    }

    const newSlice = listings.slice(page * perPage, (page + 1) * perPage);
    await interaction.editReply({
      embeds: [buildEmbed(page)],
      components: buildRows(page, newSlice),
    });
  });

  collector.on("end", (_, reason) => {
    if (reason === "time")
      interaction.editReply({ components: [] }).catch(() => {});
  });
}

// ─── SELL ─────────────────────────────────────────────────────────────────────
async function handleSell(interaction, player) {
  const userId = player.user_id;
  const priceGold = interaction.options.getInteger("prix_or");
  const priceFrags = interaction.options.getInteger("prix_fragments");

  if (!priceGold && !priceFrags)
    return interaction.editReply(
      "❌ Spécifiez un prix en or et/ou en fragments.",
    );

  // Vérifier nombre d'annonces actives
  const { rows: active } = await pool.query(
    "SELECT COUNT(*) FROM market_listings WHERE seller_id=$1 AND expires_at > NOW()",
    [userId],
  );
  if (parseInt(active[0].count) >= MAX_LISTINGS)
    return interaction.editReply(
      `❌ Vous avez déjà **${MAX_LISTINGS}** annonces actives. Attendez qu'elles expirent ou retirez-les avec \`/market listings\`.`,
    );

  // Inventaire non équipé
  const { rows: items } = await pool.query(
    `
    SELECT inv.id as inv_id, inv.rolled_atk, inv.rolled_def, inv.rolled_hp, i.*
    FROM inventory inv JOIN items i ON inv.item_id = i.id
    WHERE inv.user_id = $1
    AND inv.id NOT IN (
      SELECT id FROM (VALUES ($2), ($3), ($4)) AS eq(id) WHERE id IS NOT NULL
    )
    AND inv.id NOT IN (SELECT inv_id FROM market_listings WHERE expires_at > NOW())
    ORDER BY CASE i.rarity WHEN 'legendary' THEN 1 WHEN 'epic' THEN 2 WHEN 'rare' THEN 3 ELSE 4 END
  `,
    [
      userId,
      player.equipped_weapon,
      player.equipped_armor,
      player.equipped_accessory,
    ],
  );

  if (!items.length)
    return interaction.editReply("🎒 Aucun item disponible à la vente.");

  function buildEmbed() {
    const priceStr = [
      priceGold ? `💰 ${priceGold.toLocaleString()} or` : null,
      priceFrags ? `💎 ${priceFrags} fragments` : null,
    ]
      .filter(Boolean)
      .join(" ou ");
    const lines = items.slice(0, 16).map((item) => {
      const r = RARITY[item.rarity];
      const stats = [
        item.rolled_atk > 0 ? `⚔️+${item.rolled_atk}` : null,
        item.rolled_def > 0 ? `🛡️+${item.rolled_def}` : null,
        item.rolled_hp > 0 ? `❤️+${item.rolled_hp}` : null,
      ]
        .filter(Boolean)
        .join(" ");
      return `${r.emoji} **${item.name}** — ${stats || "—"}`;
    });
    return new EmbedBuilder()
      .setTitle("🏪 Mettre en vente")
      .setColor(0xf39c12)
      .setDescription(
        `Choisissez l'item à vendre pour **${priceStr}**\n*(Taxe 15% sur l'or prélevée à la vente)*`,
      )
      .addFields({
        name: "📦 Votre inventaire",
        value: lines.join("\n") || "Aucun item",
      });
  }

  function buildRows() {
    const rows = [];
    for (let i = 0; i < Math.min(items.length, 8); i += 4) {
      rows.push(
        new ActionRowBuilder().addComponents(
          items.slice(i, i + 4).map((item) => {
            const r = RARITY[item.rarity];
            return new ButtonBuilder()
              .setCustomId(`list_${item.inv_id}`)
              .setLabel(`${r.emoji} ${item.name.slice(0, 50)}`)
              .setStyle(ButtonStyle.Secondary);
          }),
        ),
      );
    }
    rows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("cancel_sell")
          .setLabel("❌ Annuler")
          .setStyle(ButtonStyle.Danger),
      ),
    );
    return rows;
  }

  const msg = await interaction.editReply({
    embeds: [buildEmbed()],
    components: buildRows(),
  });

  const collector = msg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: 60000,
    filter: (b) => b.user.id === userId,
    max: 1,
  });

  collector.on("collect", async (btn) => {
    await btn.deferUpdate();
    if (btn.customId === "cancel_sell") {
      return interaction.editReply({
        embeds: [new EmbedBuilder().setTitle("❌ Annulé").setColor(0x95a5a6)],
        components: [],
      });
    }
    const invId = parseInt(btn.customId.replace("list_", ""));
    const item = items.find((i) => i.inv_id === invId);
    if (!item) return;

    await pool.query(
      "INSERT INTO market_listings (seller_id, inv_id, price_gold, price_frags) VALUES ($1,$2,$3,$4)",
      [userId, invId, priceGold || null, priceFrags || null],
    );

    const r = RARITY[item.rarity];
    const priceStr = [
      priceGold ? `💰 ${priceGold.toLocaleString()} or` : null,
      priceFrags ? `💎 ${priceFrags} fragments` : null,
    ]
      .filter(Boolean)
      .join(" ou ");
    await interaction.editReply({
      embeds: [
        new EmbedBuilder()
          .setTitle("✅ Annonce créée !")
          .setColor(0x2ecc71)
          .setDescription(
            `${r.emoji} **${item.name}** mis en vente pour **${priceStr}**.\n⏰ Expire dans **48 heures**.`,
          )
          .setFooter({ text: "Gérez vos annonces avec /market listings" }),
      ],
      components: [],
    });
  });

  collector.on("end", (_, reason) => {
    if (reason === "time")
      interaction.editReply({ components: [] }).catch(() => {});
  });
}

// ─── LISTINGS ────────────────────────────────────────────────────────────────
async function handleListings(interaction, player) {
  const userId = player.user_id;

  const { rows: listings } = await pool.query(
    `
    SELECT ml.*, i.name, i.rarity, inv.rolled_atk, inv.rolled_def, inv.rolled_hp
    FROM market_listings ml
    JOIN inventory inv ON inv.id = ml.inv_id
    JOIN items i ON inv.item_id = i.id
    WHERE ml.seller_id = $1 AND ml.expires_at > NOW()
    ORDER BY ml.created_at DESC
  `,
    [userId],
  );

  if (!listings.length) {
    return interaction.editReply({
      embeds: [
        new EmbedBuilder()
          .setTitle("📋 Mes annonces")
          .setColor(0x2dd4bf)
          .setDescription(
            "Vous n'avez aucune annonce active.\nUtilisez `/market sell` pour vendre un item !",
          ),
      ],
    });
  }

  const lines = listings.map((l, i) => {
    const r = RARITY[l.rarity];
    const price = l.price_gold
      ? `💰 ${l.price_gold.toLocaleString()} or`
      : `💎 ${l.price_frags} fragments`;
    const expires = Math.floor((new Date(l.expires_at) - Date.now()) / 3600000);
    return `**${i + 1}.** ${r.emoji} **${l.name}** — ${price} | ⏰ ${expires}h restantes`;
  });

  const embed = new EmbedBuilder()
    .setTitle("📋 Mes annonces")
    .setColor(0x2dd4bf)
    .setDescription(lines.join("\n"))
    .setFooter({ text: `${listings.length}/${MAX_LISTINGS} annonces actives` });

  const cancelBtns = listings.map((l, i) =>
    new ButtonBuilder()
      .setCustomId(`cancel_${l.id}`)
      .setLabel(`❌ Retirer #${i + 1}`)
      .setStyle(ButtonStyle.Danger),
  );
  const rows = [];
  for (let i = 0; i < cancelBtns.length; i += 4)
    rows.push(new ActionRowBuilder().addComponents(cancelBtns.slice(i, i + 4)));

  const msg = await interaction.editReply({
    embeds: [embed],
    components: rows,
  });

  const collector = msg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: 60000,
    filter: (b) => b.user.id === userId,
  });

  collector.on("collect", async (btn) => {
    await btn.deferUpdate();
    const listingId = parseInt(btn.customId.replace("cancel_", ""));
    await pool.query(
      "DELETE FROM market_listings WHERE id=$1 AND seller_id=$2",
      [listingId, userId],
    );
    await interaction.editReply({
      embeds: [
        new EmbedBuilder()
          .setTitle("✅ Annonce retirée")
          .setColor(0x2ecc71)
          .setDescription(
            "L'annonce a été retirée. L'item est de retour dans votre inventaire.",
          ),
      ],
      components: [],
    });
    collector.stop();
  });

  collector.on("end", (_, reason) => {
    if (reason === "time")
      interaction.editReply({ components: [] }).catch(() => {});
  });
}
