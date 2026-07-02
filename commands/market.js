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

const TAX_RATE = 0.15;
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
      .setDescription("Mettre un item en vente — sélection visuelle."),
  )
  .addSubcommand((s) =>
    s.setName("listings").setDescription("Voir et gérer vos annonces actives."),
  );

export async function execute(interaction) {
  await interaction.deferReply({ flags: 64 });
  const sub = interaction.options.getSubcommand();
  const userId = interaction.user.id;

  const player = await getPlayer(userId);
  if (!player || !player.class)
    return interaction.editReply("⚔️ Tu n'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !");

  if (sub === "browse") return handleBrowse(interaction, player);
  if (sub === "sell") return handleSell(interaction, player);
  if (sub === "listings") return handleListings(interaction, player);
}

// ─── BROWSE ───────────────────────────────────────────────────────────────────
async function handleBrowse(interaction, player) {
  await pool.query("DELETE FROM market_listings WHERE expires_at < NOW()");

  const { rows: listings } = await pool.query(
    `
    SELECT ml.*, i.name, i.rarity, i.type,
           inv.rolled_atk, inv.rolled_def, inv.rolled_hp, inv.rolled_effect_val,
           i.effect_1, i.effect_1_val, p.username as seller_name
    FROM market_listings ml
    JOIN inventory inv ON inv.id = ml.inv_id
    JOIN items i ON inv.item_id = i.id
    JOIN players p ON p.user_id = ml.seller_id
    WHERE ml.expires_at > NOW() AND ml.seller_id != $1
    ORDER BY ml.created_at DESC LIMIT 20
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
            "Aucune annonce disponible.\nSoyez le premier à vendre avec `/market sell` !",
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
      return `**${p * perPage + i + 1}.** ${r.emoji} **${l.name}** — ${stats || "—"}\n${price} | 🕒 ${expires}h | 👤 ${l.seller_name}`;
    });
    return new EmbedBuilder()
      .setTitle("🏪 Marché des Joueurs")
      .setColor(0x2dd4bf)
      .setDescription(lines.join("\n\n"))
      .setFooter({
        text: `Page ${p + 1}/${pages} — ${listings.length} annonce(s)`,
      });
  }

  function buildRows(p) {
    const slice = listings.slice(p * perPage, (p + 1) * perPage);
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

  const msg = await interaction.editReply({
    embeds: [buildEmbed(0)],
    components: buildRows(0),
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

      if (listing.price_gold && freshPlayer.gold < listing.price_gold)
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
      if (listing.price_frags && freshFrags < listing.price_frags)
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

      await pool.query("UPDATE inventory SET user_id=$1 WHERE id=$2", [
        player.user_id,
        listing.inv_id,
      ]);
      await pool.query("DELETE FROM market_listings WHERE id=$1", [listingId]);

      if (listing.price_gold) {
        const tax = Math.floor(listing.price_gold * TAX_RATE);
        await pool.query("UPDATE players SET gold=gold-$1 WHERE user_id=$2", [
          listing.price_gold,
          player.user_id,
        ]);
        await pool.query("UPDATE players SET gold=gold+$1 WHERE user_id=$2", [
          listing.price_gold - tax,
          listing.seller_id,
        ]);
      }
      if (listing.price_frags) {
        await pool.query(
          "UPDATE fragments SET amount=amount-$1 WHERE user_id=$2",
          [listing.price_frags, player.user_id],
        );
        await pool.query(
          "INSERT INTO fragments (user_id,amount) VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET amount=fragments.amount+$2",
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
                value: "Disponible dans `/inventory`",
                inline: true,
              },
            ),
        ],
        components: [],
      });
    }
    await interaction.editReply({
      embeds: [buildEmbed(page)],
      components: buildRows(page),
    });
  });

  collector.on("end", (_, r) => {
    if (r === "time") interaction.editReply({ components: [] }).catch(() => {});
  });
}

// ─── SELL — SÉLECTION VISUELLE 3 ÉTAPES ──────────────────────────────────────
async function handleSell(interaction, player) {
  const userId = player.user_id;

  const { rows: active } = await pool.query(
    "SELECT COUNT(*) FROM market_listings WHERE seller_id=$1 AND expires_at > NOW()",
    [userId],
  );
  if (parseInt(active[0].count) >= MAX_LISTINGS)
    return interaction.editReply(
      `❌ Vous avez déjà **${MAX_LISTINGS}** annonces actives. Gérez-les avec \`/market listings\`.`,
    );

  // Inventaire disponible
  const equippedIds = [
    player.equipped_weapon,
    player.equipped_armor,
    player.equipped_accessory,
  ]
    .filter(Boolean)
    .map(Number);
  let items;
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
    items = rows;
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
    items = rows;
  }

  if (!items.length)
    return interaction.editReply("🎒 Aucun item disponible à la vente.");

  let selectedItem = null;
  let priceType = null; // "gold" | "frags"
  let priceGold = null;
  let priceFrags = null;

  // ── ÉTAPE 1 : Choisir l'item ──────────────────────────────────────────────
  function buildItemEmbed() {
    const lines = items.map((item) => {
      const r = RARITY[item.rarity];
      const stats = [
        item.rolled_atk > 0 ? `⚔️+${item.rolled_atk}` : null,
        item.rolled_def > 0 ? `🛡️+${item.rolled_def}` : null,
        item.rolled_hp > 0 ? `❤️+${item.rolled_hp}` : null,
      ]
        .filter(Boolean)
        .join(" ");
      const sel = selectedItem?.inv_id === item.inv_id ? "✅ " : "";
      return `${sel}${r.emoji} **${item.name}** — ${stats || "—"}`;
    });
    return new EmbedBuilder()
      .setTitle("🏪 Mettre en vente — Étape 1/3")
      .setColor(0xf39c12)
      .setDescription(`Choisissez l'item à vendre.\n\n${lines.join("\n")}`)
      .addFields({
        name: "📦 Sélection",
        value: selectedItem
          ? `${RARITY[selectedItem.rarity].emoji} **${selectedItem.name}**`
          : "*Aucun*",
        inline: true,
      })
      .setFooter({ text: "Items équipés et déjà en vente exclus" });
  }

  function buildItemRows() {
    const rows = [];
    for (let i = 0; i < Math.min(items.length, 8); i += 4) {
      rows.push(
        new ActionRowBuilder().addComponents(
          items.slice(i, i + 4).map((item) => {
            const r = RARITY[item.rarity];
            return new ButtonBuilder()
              .setCustomId(`item_${item.inv_id}`)
              .setLabel(`${r.emoji} ${item.name.slice(0, 45)}`)
              .setStyle(
                selectedItem?.inv_id === item.inv_id
                  ? ButtonStyle.Success
                  : ButtonStyle.Secondary,
              );
          }),
        ),
      );
    }
    rows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("next_step")
          .setLabel("Choisir le type de prix →")
          .setStyle(ButtonStyle.Primary)
          .setDisabled(!selectedItem),
        new ButtonBuilder()
          .setCustomId("cancel")
          .setLabel("❌ Annuler")
          .setStyle(ButtonStyle.Danger),
      ),
    );
    return rows;
  }

  // ── ÉTAPE 2 : Choisir type de prix ────────────────────────────────────────
  function buildPriceTypeEmbed() {
    const r = RARITY[selectedItem.rarity];
    return new EmbedBuilder()
      .setTitle("🏪 Mettre en vente — Étape 2/3")
      .setColor(0xf39c12)
      .setDescription(
        `Item : ${r.emoji} **${selectedItem.name}**\n\nComment voulez-vous vendre cet item ?`,
      )
      .setFooter({ text: "Taxe 15% prélevée sur l'or au moment de la vente" });
  }

  function buildPriceTypeRows() {
    return [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("type_gold")
          .setLabel("💰 Vendre contre de l'or")
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId("type_frags")
          .setLabel("💎 Vendre contre des fragments")
          .setStyle(ButtonStyle.Secondary),
      ),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("back_item")
          .setLabel("← Retour")
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId("cancel")
          .setLabel("❌ Annuler")
          .setStyle(ButtonStyle.Danger),
      ),
    ];
  }

  // ── ÉTAPE 3 : Choisir le montant ──────────────────────────────────────────
  function getSuggestedPrices(rarity) {
    return (
      {
        common: { gold: [20, 50, 100, 200], frags: [1, 2, 3, 5] },
        rare: { gold: [80, 200, 400, 800], frags: [2, 5, 10, 20] },
        epic: { gold: [300, 800, 1500, 3000], frags: [5, 10, 20, 40] },
        legendary: {
          gold: [1200, 3000, 6000, 12000],
          frags: [15, 30, 60, 100],
        },
      }[rarity] || { gold: [50, 100, 200, 500], frags: [1, 3, 5, 10] }
    );
  }

  function buildPriceAmountEmbed() {
    const r = RARITY[selectedItem.rarity];
    const currency = priceType === "gold" ? "or 💰" : "fragments 💎";
    return new EmbedBuilder()
      .setTitle("🏪 Mettre en vente — Étape 3/3")
      .setColor(0xf39c12)
      .setDescription(
        `Item : ${r.emoji} **${selectedItem.name}**\n\nChoisissez le prix en **${currency}** :`,
      )
      .setFooter({
        text:
          priceType === "gold"
            ? "Taxe 15% prélevée sur l'or au moment de la vente"
            : "Pas de taxe sur les fragments",
      });
  }

  function buildPriceAmountRows() {
    const suggested = getSuggestedPrices(selectedItem.rarity);
    const prices = priceType === "gold" ? suggested.gold : suggested.frags;
    const label = priceType === "gold" ? "💰" : "💎";
    const suffix = priceType === "gold" ? " or" : " frags";
    const priceBtns = prices.map((p) =>
      new ButtonBuilder()
        .setCustomId(`price_${p}`)
        .setLabel(`${label} ${p.toLocaleString()}${suffix}`)
        .setStyle(
          priceType === "gold" ? ButtonStyle.Primary : ButtonStyle.Secondary,
        ),
    );
    return [
      new ActionRowBuilder().addComponents(...priceBtns),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("back_type")
          .setLabel("← Retour")
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId("cancel")
          .setLabel("❌ Annuler")
          .setStyle(ButtonStyle.Danger),
      ),
    ];
  }

  // ─────────────────────────────────────────────────────────────────────────
  const msg = await interaction.editReply({
    embeds: [buildItemEmbed()],
    components: buildItemRows(),
  });

  const collector = msg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: 120000,
    filter: (b) => b.user.id === userId,
  });

  collector.on("collect", async (btn) => {
    await btn.deferUpdate();

    if (btn.customId === "cancel") {
      collector.stop();
      return interaction.editReply({
        embeds: [new EmbedBuilder().setTitle("❌ Annulé").setColor(0x95a5a6)],
        components: [],
      });
    }

    // Étape 1 — sélection item
    if (btn.customId.startsWith("item_")) {
      const invId = parseInt(btn.customId.replace("item_", ""));
      selectedItem = items.find((i) => i.inv_id === invId) || null;
      return interaction.editReply({
        embeds: [buildItemEmbed()],
        components: buildItemRows(),
      });
    }

    if (btn.customId === "next_step" && selectedItem) {
      return interaction.editReply({
        embeds: [buildPriceTypeEmbed()],
        components: buildPriceTypeRows(),
      });
    }

    // Étape 2 — type de prix
    if (btn.customId === "type_gold") {
      priceType = "gold";
      return interaction.editReply({
        embeds: [buildPriceAmountEmbed()],
        components: buildPriceAmountRows(),
      });
    }
    if (btn.customId === "type_frags") {
      priceType = "frags";
      return interaction.editReply({
        embeds: [buildPriceAmountEmbed()],
        components: buildPriceAmountRows(),
      });
    }

    // Retour étape 1
    if (btn.customId === "back_item") {
      selectedItem = null;
      priceType = null;
      return interaction.editReply({
        embeds: [buildItemEmbed()],
        components: buildItemRows(),
      });
    }

    // Retour étape 2
    if (btn.customId === "back_type") {
      priceType = null;
      return interaction.editReply({
        embeds: [buildPriceTypeEmbed()],
        components: buildPriceTypeRows(),
      });
    }

    // Étape 3 — montant sélectionné → confirmer
    if (btn.customId.startsWith("price_")) {
      const amount = parseInt(btn.customId.replace("price_", ""));
      if (priceType === "gold") {
        priceGold = amount;
        priceFrags = null;
      } else {
        priceFrags = amount;
        priceGold = null;
      }
      collector.stop("confirmed");
    }
  });

  collector.on("end", async (_, reason) => {
    if (
      reason !== "confirmed" ||
      !selectedItem ||
      (!priceGold && !priceFrags)
    ) {
      if (reason === "time")
        interaction
          .editReply({
            embeds: [
              new EmbedBuilder().setTitle("❌ Délai expiré").setColor(0x95a5a6),
            ],
            components: [],
          })
          .catch(() => {});
      return;
    }

    await pool.query(
      "INSERT INTO market_listings (seller_id, inv_id, price_gold, price_frags) VALUES ($1,$2,$3,$4)",
      [userId, selectedItem.inv_id, priceGold || null, priceFrags || null],
    );

    const r = RARITY[selectedItem.rarity];
    const priceStr = priceGold
      ? `💰 ${priceGold.toLocaleString()} or`
      : `💎 ${priceFrags} fragments`;

    await interaction.editReply({
      embeds: [
        new EmbedBuilder()
          .setTitle("✅ Annonce créée !")
          .setColor(0x2ecc71)
          .setDescription(
            `${r.emoji} **${selectedItem.name}** mis en vente pour **${priceStr}**.\n⏰ Expire dans **48 heures**.`,
          )
          .setFooter({ text: "Gérez vos annonces avec /market listings" }),
      ],
      components: [],
    });
  });
}

// ─── LISTINGS ─────────────────────────────────────────────────────────────────
async function handleListings(interaction, player) {
  const userId = player.user_id;

  const { rows: listings } = await pool.query(
    `
    SELECT ml.*, i.name, i.rarity, inv.rolled_atk, inv.rolled_def, inv.rolled_hp
    FROM market_listings ml
    JOIN inventory inv ON inv.id = ml.inv_id
    JOIN items i ON inv.item_id = i.id
    WHERE ml.seller_id=$1 AND ml.expires_at > NOW()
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

  collector.on("end", (_, r) => {
    if (r === "time") interaction.editReply({ components: [] }).catch(() => {});
  });
}
