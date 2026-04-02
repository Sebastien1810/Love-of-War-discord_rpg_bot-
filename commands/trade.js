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

export const data = new SlashCommandBuilder()
  .setName("trade")
  .setDescription("Échanger ou donner un item à un autre joueur.")
  .addUserOption((o) =>
    o.setName("joueur").setDescription("Le joueur cible").setRequired(true),
  );

export async function execute(interaction) {
  await interaction.deferReply({ flags: 64 });
  const senderId = interaction.user.id;
  const target = interaction.options.getUser("joueur");

  if (target.id === senderId)
    return interaction.editReply(
      "❌ Vous ne pouvez pas trader avec vous-même.",
    );
  if (target.bot)
    return interaction.editReply("❌ Vous ne pouvez pas trader avec un bot.");

  // Vérifier les deux joueurs
  const { rows: sRows } = await pool.query(
    "SELECT * FROM players WHERE user_id=$1",
    [senderId],
  );
  const { rows: tRows } = await pool.query(
    "SELECT * FROM players WHERE user_id=$1",
    [target.id],
  );
  if (!sRows.length)
    return interaction.editReply("❌ Vous n'avez pas de personnage.");
  if (!tRows.length)
    return interaction.editReply("❌ Ce joueur n'a pas de personnage.");

  const sender = sRows[0];
  const receiver = tRows[0];

  // Vérifier trade actif
  const { rows: existing } = await pool.query(
    `
    SELECT id FROM trade_offers
    WHERE (sender_id=$1 OR receiver_id=$1) AND status='pending' AND expires_at > NOW()
  `,
    [senderId],
  );
  if (existing.length)
    return interaction.editReply("⚠️ Vous avez déjà un échange en attente.");

  // Récupérer inventaire sender (hors équipés + hors marché)
  const equippedIds = [
    sender.equipped_weapon,
    sender.equipped_armor,
    sender.equipped_accessory,
  ]
    .filter(Boolean)
    .map(Number);

  let senderItems;
  if (equippedIds.length > 0) {
    const ph = equippedIds.map((_, i) => `$${i + 2}`).join(",");
    const { rows } = await pool.query(
      `
      SELECT inv.id as inv_id, inv.rolled_atk, inv.rolled_def, inv.rolled_hp, i.*
      FROM inventory inv JOIN items i ON inv.item_id = i.id
      WHERE inv.user_id=$1 AND inv.id NOT IN (${ph})
      AND inv.id NOT IN (SELECT inv_id FROM market_listings WHERE expires_at > NOW())
      ORDER BY CASE i.rarity WHEN 'legendary' THEN 1 WHEN 'epic' THEN 2 WHEN 'rare' THEN 3 ELSE 4 END, i.name
    `,
      [senderId, ...equippedIds],
    );
    senderItems = rows;
  } else {
    const { rows } = await pool.query(
      `
      SELECT inv.id as inv_id, inv.rolled_atk, inv.rolled_def, inv.rolled_hp, i.*
      FROM inventory inv JOIN items i ON inv.item_id = i.id
      WHERE inv.user_id=$1
      AND inv.id NOT IN (SELECT inv_id FROM market_listings WHERE expires_at > NOW())
      ORDER BY CASE i.rarity WHEN 'legendary' THEN 1 WHEN 'epic' THEN 2 WHEN 'rare' THEN 3 ELSE 4 END, i.name
    `,
      [senderId],
    );
    senderItems = rows;
  }

  if (!senderItems.length)
    return interaction.editReply(
      "🎒 Vous n'avez aucun item disponible à échanger.",
    );

  // ── ÉTAPE 1 : Sender choisit son item + type (échange ou don) ──────────────
  let senderPage = 0;
  const perPage = 8;
  const senderPages = Math.ceil(senderItems.length / perPage);
  let selectedSenderItem = null;
  let tradeType = null; // "exchange" ou "gift"

  function getSenderPageItems() {
    return senderItems.slice(senderPage * perPage, (senderPage + 1) * perPage);
  }

  function buildStep1Embed() {
    const pageItems = getSenderPageItems();
    const lines = pageItems.map((item) => {
      const r = RARITY[item.rarity];
      const stats = [
        item.rolled_atk > 0 ? `⚔️+${item.rolled_atk}` : null,
        item.rolled_def > 0 ? `🛡️+${item.rolled_def}` : null,
        item.rolled_hp > 0 ? `❤️+${item.rolled_hp}` : null,
      ]
        .filter(Boolean)
        .join(" ");
      const sel = selectedSenderItem?.inv_id === item.inv_id ? "✅ " : "";
      return `${sel}${r.emoji} **${item.name}** — ${stats || "—"}`;
    });

    return new EmbedBuilder()
      .setTitle(`🔄 Trade avec ${receiver.username}`)
      .setColor(0x2dd4bf)
      .setDescription(
        `**Étape 1/2** — Choisissez l'item à proposer.\n\n${lines.join("\n")}`,
      )
      .addFields(
        {
          name: "📦 Item sélectionné",
          value: selectedSenderItem
            ? `${RARITY[selectedSenderItem.rarity].emoji} **${selectedSenderItem.name}**`
            : "*Aucun*",
          inline: true,
        },
        {
          name: "🔄 Type",
          value:
            tradeType === "exchange"
              ? "Échange mutuel"
              : tradeType === "gift"
                ? "Don"
                : "*Non choisi*",
          inline: true,
        },
      )
      .setFooter({
        text: `Page ${senderPage + 1}/${senderPages} — Items équipés et en vente exclus`,
      });
  }

  function buildStep1Rows() {
    const pageItems = getSenderPageItems();
    const rows = [];

    for (let i = 0; i < pageItems.length; i += 4) {
      rows.push(
        new ActionRowBuilder().addComponents(
          pageItems.slice(i, i + 4).map((item) => {
            const r = RARITY[item.rarity];
            const isSelected = selectedSenderItem?.inv_id === item.inv_id;
            return new ButtonBuilder()
              .setCustomId(`sitem_${item.inv_id}`)
              .setLabel(`${r.emoji} ${item.name.slice(0, 45)}`)
              .setStyle(
                isSelected ? ButtonStyle.Success : ButtonStyle.Secondary,
              );
          }),
        ),
      );
    }

    rows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("sprev")
          .setLabel("◀")
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(senderPage === 0),
        new ButtonBuilder()
          .setCustomId("snext")
          .setLabel("▶")
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(senderPage === senderPages - 1),
        new ButtonBuilder()
          .setCustomId("type_exchange")
          .setLabel("🔄 Échange")
          .setStyle(
            tradeType === "exchange"
              ? ButtonStyle.Success
              : ButtonStyle.Secondary,
          )
          .setDisabled(!selectedSenderItem),
        new ButtonBuilder()
          .setCustomId("type_gift")
          .setLabel("🎁 Don")
          .setStyle(
            tradeType === "gift" ? ButtonStyle.Success : ButtonStyle.Secondary,
          )
          .setDisabled(!selectedSenderItem),
        new ButtonBuilder()
          .setCustomId("step1_confirm")
          .setLabel("Confirmer →")
          .setStyle(ButtonStyle.Primary)
          .setDisabled(!selectedSenderItem || !tradeType),
      ),
    );

    return rows;
  }

  const msg = await interaction.editReply({
    embeds: [buildStep1Embed()],
    components: buildStep1Rows(),
  });

  const step1Collector = msg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: 120000,
    filter: (b) => b.user.id === senderId,
  });

  step1Collector.on("collect", async (btn) => {
    await btn.deferUpdate();

    if (btn.customId === "sprev") {
      senderPage = Math.max(0, senderPage - 1);
    } else if (btn.customId === "snext") {
      senderPage = Math.min(senderPages - 1, senderPage + 1);
    } else if (btn.customId.startsWith("sitem_")) {
      const invId = parseInt(btn.customId.replace("sitem_", ""));
      selectedSenderItem = senderItems.find((i) => i.inv_id === invId) || null;
    } else if (btn.customId === "type_exchange") {
      tradeType = "exchange";
    } else if (btn.customId === "type_gift") {
      tradeType = "gift";
    } else if (btn.customId === "step1_confirm") {
      step1Collector.stop("confirmed");
      return;
    }

    await interaction.editReply({
      embeds: [buildStep1Embed()],
      components: buildStep1Rows(),
    });
  });

  step1Collector.on("end", async (_, reason) => {
    if (reason !== "confirmed" || !selectedSenderItem || !tradeType) {
      return interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setTitle("❌ Trade annulé")
            .setColor(0x95a5a6)
            .setDescription("Délai expiré ou annulé."),
        ],
        components: [],
      });
    }

    // ── CAS DON : envoyer directement la proposition au receveur ──────────────
    if (tradeType === "gift") {
      await sendGiftProposal(
        interaction,
        sender,
        receiver,
        target,
        selectedSenderItem,
      );
      return;
    }

    // ── CAS ÉCHANGE : le receveur choisit son item ─────────────────────────────
    await sendExchangeProposal(
      interaction,
      sender,
      receiver,
      target,
      selectedSenderItem,
    );
  });
}

// ─── DON ─────────────────────────────────────────────────────────────────────
async function sendGiftProposal(
  interaction,
  sender,
  receiver,
  targetUser,
  sItem,
) {
  const r = RARITY[sItem.rarity];
  const stats = [
    sItem.rolled_atk > 0 ? `⚔️+${sItem.rolled_atk}` : null,
    sItem.rolled_def > 0 ? `🛡️+${sItem.rolled_def}` : null,
    sItem.rolled_hp > 0 ? `❤️+${sItem.rolled_hp}` : null,
  ]
    .filter(Boolean)
    .join(" ");

  const embed = new EmbedBuilder()
    .setTitle("🎁 Don reçu !")
    .setColor(0x2ecc71)
    .setDescription(
      `**${sender.username}** veut vous offrir un item, ${targetUser} !\n\nVous avez **10 minutes** pour accepter ou refuser.`,
    )
    .addFields({
      name: `${r.emoji} Item offert`,
      value: `**${sItem.name}** (${r.label})\n${stats || "—"}`,
    })
    .setFooter({ text: "Vous pouvez refuser ce don." });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("gift_accept")
      .setLabel("✅ Accepter")
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId("gift_decline")
      .setLabel("❌ Refuser")
      .setStyle(ButtonStyle.Danger),
  );

  // Message public pour que le receveur puisse interagir
  const publicMsg = await interaction.followUp({
    content: `${targetUser}`,
    embeds: [embed],
    components: [row],
    ephemeral: false,
  });

  const collector = publicMsg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: 600000,
    filter: (b) => b.user.id === targetUser.id,
    max: 1,
  });

  collector.on("collect", async (btn) => {
    await btn.deferUpdate();

    if (btn.customId === "gift_accept") {
      await pool.query(
        "UPDATE inventory SET user_id=$1 WHERE id=$2 AND user_id=$3",
        [targetUser.id, sItem.inv_id, sender.user_id],
      );

      await publicMsg.edit({
        embeds: [
          new EmbedBuilder()
            .setTitle("✅ Don accepté !")
            .setColor(0x2ecc71)
            .setDescription(
              `**${receiver.username}** a accepté le don de ${r.emoji} **${sItem.name}** !`,
            ),
        ],
        components: [],
      });
    } else {
      await publicMsg.edit({
        embeds: [
          new EmbedBuilder()
            .setTitle("❌ Don refusé")
            .setColor(0xe74c3c)
            .setDescription(`**${receiver.username}** a refusé le don.`),
        ],
        components: [],
      });
    }
  });

  collector.on("end", (_, reason) => {
    if (reason === "time") publicMsg.edit({ components: [] }).catch(() => {});
  });
}

// ─── ÉCHANGE ─────────────────────────────────────────────────────────────────
async function sendExchangeProposal(
  interaction,
  sender,
  receiver,
  targetUser,
  sItem,
) {
  const sR = RARITY[sItem.rarity];
  const sStats = [
    sItem.rolled_atk > 0 ? `⚔️+${sItem.rolled_atk}` : null,
    sItem.rolled_def > 0 ? `🛡️+${sItem.rolled_def}` : null,
    sItem.rolled_hp > 0 ? `❤️+${sItem.rolled_hp}` : null,
  ]
    .filter(Boolean)
    .join(" ");

  // Récupérer inventaire receveur (hors équipés + hors marché)
  const equippedIds = [
    receiver.equipped_weapon,
    receiver.equipped_armor,
    receiver.equipped_accessory,
  ]
    .filter(Boolean)
    .map(Number);
  let receiverItems;
  if (equippedIds.length > 0) {
    const ph = equippedIds.map((_, i) => `$${i + 2}`).join(",");
    const { rows } = await pool.query(
      `
      SELECT inv.id as inv_id, inv.rolled_atk, inv.rolled_def, inv.rolled_hp, i.*
      FROM inventory inv JOIN items i ON inv.item_id = i.id
      WHERE inv.user_id=$1 AND inv.id NOT IN (${ph})
      AND inv.id NOT IN (SELECT inv_id FROM market_listings WHERE expires_at > NOW())
      ORDER BY CASE i.rarity WHEN 'legendary' THEN 1 WHEN 'epic' THEN 2 WHEN 'rare' THEN 3 ELSE 4 END, i.name
    `,
      [targetUser.id, ...equippedIds],
    );
    receiverItems = rows;
  } else {
    const { rows } = await pool.query(
      `
      SELECT inv.id as inv_id, inv.rolled_atk, inv.rolled_def, inv.rolled_hp, i.*
      FROM inventory inv JOIN items i ON inv.item_id = i.id
      WHERE inv.user_id=$1
      AND inv.id NOT IN (SELECT inv_id FROM market_listings WHERE expires_at > NOW())
      ORDER BY CASE i.rarity WHEN 'legendary' THEN 1 WHEN 'epic' THEN 2 WHEN 'rare' THEN 3 ELSE 4 END, i.name
    `,
      [targetUser.id],
    );
    receiverItems = rows;
  }

  // Message public avec proposition
  let receiverPage = 0;
  const perPage = 8;
  const receiverPages = Math.ceil(receiverItems.length / perPage);
  let selectedReceiverItem = null;

  function getReceiverPageItems() {
    return receiverItems.slice(
      receiverPage * perPage,
      (receiverPage + 1) * perPage,
    );
  }

  function buildStep2Embed() {
    const lines = getReceiverPageItems().map((item) => {
      const r = RARITY[item.rarity];
      const stats = [
        item.rolled_atk > 0 ? `⚔️+${item.rolled_atk}` : null,
        item.rolled_def > 0 ? `🛡️+${item.rolled_def}` : null,
        item.rolled_hp > 0 ? `❤️+${item.rolled_hp}` : null,
      ]
        .filter(Boolean)
        .join(" ");
      const sel = selectedReceiverItem?.inv_id === item.inv_id ? "✅ " : "";
      return `${sel}${r.emoji} **${item.name}** — ${stats || "—"}`;
    });

    return new EmbedBuilder()
      .setTitle(`🔄 Proposition d'échange — ${receiver.username}`)
      .setColor(0xf39c12)
      .setDescription(
        `**${sender.username}** propose un échange, ${targetUser} !\n\n` +
          `**Il offre :** ${sR.emoji} **${sItem.name}** — ${sStats || "—"}\n\n` +
          `**Étape 2/2** — Choisissez l'item à donner en retour :\n\n` +
          (receiverItems.length
            ? lines.join("\n")
            : "*Vous n'avez aucun item disponible.*"),
      )
      .addFields({
        name: "📦 Votre sélection",
        value: selectedReceiverItem
          ? `${RARITY[selectedReceiverItem.rarity].emoji} **${selectedReceiverItem.name}**`
          : "*Aucun*",
        inline: true,
      })
      .setFooter({
        text: `Page ${receiverPage + 1}/${Math.max(1, receiverPages)} — Vous avez 10 minutes`,
      });
  }

  function buildStep2Rows() {
    const rows = [];
    const pageItems = getReceiverPageItems();

    if (pageItems.length > 0) {
      for (let i = 0; i < pageItems.length; i += 4) {
        rows.push(
          new ActionRowBuilder().addComponents(
            pageItems.slice(i, i + 4).map((item) => {
              const r = RARITY[item.rarity];
              const isSelected = selectedReceiverItem?.inv_id === item.inv_id;
              return new ButtonBuilder()
                .setCustomId(`ritem_${item.inv_id}`)
                .setLabel(`${r.emoji} ${item.name.slice(0, 45)}`)
                .setStyle(
                  isSelected ? ButtonStyle.Success : ButtonStyle.Secondary,
                );
            }),
          ),
        );
      }
    }

    rows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("rprev")
          .setLabel("◀")
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(receiverPage === 0),
        new ButtonBuilder()
          .setCustomId("rnext")
          .setLabel("▶")
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(receiverPage === Math.max(0, receiverPages - 1)),
        new ButtonBuilder()
          .setCustomId("confirm_exchange")
          .setLabel("✅ Confirmer l'échange")
          .setStyle(ButtonStyle.Success)
          .setDisabled(!selectedReceiverItem),
        new ButtonBuilder()
          .setCustomId("decline_exchange")
          .setLabel("❌ Refuser")
          .setStyle(ButtonStyle.Danger),
      ),
    );

    return rows;
  }

  const publicMsg = await interaction.followUp({
    content: `${targetUser}`,
    embeds: [buildStep2Embed()],
    components: buildStep2Rows(),
    ephemeral: false,
  });

  const collector = publicMsg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: 600000,
    filter: (b) => b.user.id === targetUser.id,
  });

  collector.on("collect", async (btn) => {
    await btn.deferUpdate();

    if (btn.customId === "rprev") {
      receiverPage = Math.max(0, receiverPage - 1);
    } else if (btn.customId === "rnext") {
      receiverPage = Math.min(receiverPages - 1, receiverPage + 1);
    } else if (btn.customId.startsWith("ritem_")) {
      const invId = parseInt(btn.customId.replace("ritem_", ""));
      selectedReceiverItem =
        receiverItems.find((i) => i.inv_id === invId) || null;
    } else if (btn.customId === "decline_exchange") {
      collector.stop();
      return publicMsg.edit({
        embeds: [
          new EmbedBuilder()
            .setTitle("❌ Échange refusé")
            .setColor(0xe74c3c)
            .setDescription(`**${receiver.username}** a refusé l'échange.`),
        ],
        components: [],
      });
    } else if (btn.customId === "confirm_exchange") {
      if (!selectedReceiverItem) return;
      collector.stop();

      // Exécuter l'échange en transaction
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          "UPDATE inventory SET user_id=$1 WHERE id=$2 AND user_id=$3",
          [targetUser.id, sItem.inv_id, sender.user_id],
        );
        await client.query(
          "UPDATE inventory SET user_id=$1 WHERE id=$2 AND user_id=$3",
          [sender.user_id, selectedReceiverItem.inv_id, targetUser.id],
        );

        // Déséquiper si nécessaire
        for (const col of [
          "equipped_weapon",
          "equipped_armor",
          "equipped_accessory",
        ]) {
          await client.query(
            `UPDATE players SET ${col}=NULL WHERE user_id=$1 AND ${col}=$2`,
            [sender.user_id, sItem.inv_id],
          );
          await client.query(
            `UPDATE players SET ${col}=NULL WHERE user_id=$1 AND ${col}=$2`,
            [targetUser.id, selectedReceiverItem.inv_id],
          );
        }
        await client.query("COMMIT");

        const rR = RARITY[selectedReceiverItem.rarity];
        const rStats = [
          selectedReceiverItem.rolled_atk > 0
            ? `⚔️+${selectedReceiverItem.rolled_atk}`
            : null,
          selectedReceiverItem.rolled_def > 0
            ? `🛡️+${selectedReceiverItem.rolled_def}`
            : null,
          selectedReceiverItem.rolled_hp > 0
            ? `❤️+${selectedReceiverItem.rolled_hp}`
            : null,
        ]
          .filter(Boolean)
          .join(" ");

        await publicMsg.edit({
          embeds: [
            new EmbedBuilder()
              .setTitle("✅ Échange réussi !")
              .setColor(0x2ecc71)
              .setDescription("L'échange a été effectué avec succès !")
              .addFields(
                {
                  name: `📥 ${sender.username} reçoit`,
                  value: `${rR.emoji} **${selectedReceiverItem.name}**\n${rStats || "—"}`,
                  inline: true,
                },
                { name: "⟷", value: "\u200b", inline: true },
                {
                  name: `📥 ${receiver.username} reçoit`,
                  value: `${sR.emoji} **${sItem.name}**\n${sStats || "—"}`,
                  inline: true,
                },
              ),
          ],
          components: [],
        });
      } catch (err) {
        await client.query("ROLLBACK");
        console.error("Trade error:", err);
        await publicMsg.edit({
          embeds: [
            new EmbedBuilder()
              .setTitle("❌ Erreur")
              .setColor(0xe74c3c)
              .setDescription(
                "Une erreur est survenue. L'échange a été annulé.",
              ),
          ],
          components: [],
        });
      } finally {
        client.release();
      }
      return;
    }

    await publicMsg.edit({
      embeds: [buildStep2Embed()],
      components: buildStep2Rows(),
    });
  });

  collector.on("end", (_, reason) => {
    if (reason === "time") publicMsg.edit({ components: [] }).catch(() => {});
  });
}
