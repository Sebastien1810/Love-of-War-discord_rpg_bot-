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

function getForgeCost(fromRarity, level) {
  const tier = level <= 10 ? 0 : level <= 20 ? 1 : 2;
  const costs = {
    common: { frags: 5, gold: [150, 300, 500] },
    rare: { frags: 15, gold: [600, 1200, 2000] },
    epic: { frags: 40, gold: [2000, 4000, 8000] },
  };
  const c = costs[fromRarity];
  if (!c) return null;
  return { frags: c.frags, gold: c.gold[tier] };
}

const FORGE_UP = { common: "rare", rare: "epic", epic: "legendary" };

// ✅ FIX: Emojis définis en dehors du heredoc pour éviter les problèmes d'encodage
const RARITY_EMOJIS = {
  common: "\u26AA", // ⚪
  rare: "\uD83D\uDD35", // 🔵
  epic: "\uD83D\uDFE3", // 🟣
  legendary: "\uD83D\uDFE1", // 🟡
};

export const data = new SlashCommandBuilder()
  .setName("forge")
  .setDescription(
    "Forger un item de rareté supérieure avec des fragments et de l'or.",
  );

export async function execute(interaction) {
  await interaction.deferReply({ flags: 64 });
  const userId = interaction.user.id;

  const { rows: pRows } = await pool.query(
    "SELECT * FROM players WHERE user_id=$1",
    [userId],
  );
  if (!pRows.length)
    return interaction.editReply("❌ Pas de personnage. Utilisez `/start` !");
  const player = pRows[0];

  const { rows: fragRows } = await pool.query(
    "SELECT amount FROM fragments WHERE user_id=$1",
    [userId],
  );
  const frags = fragRows[0]?.amount || 0;

  const options = ["common", "rare", "epic"].map((rarity) => {
    const cost = getForgeCost(rarity, player.level);
    const target = FORGE_UP[rarity];
    const canAfford = frags >= cost.frags && player.gold >= cost.gold;
    return { rarity, target, cost, canAfford };
  });

  function buildEmbed() {
    const lines = options.map((o) => {
      const fromEmoji = RARITY[o.rarity].emoji;
      const toEmoji = RARITY[o.target].emoji;
      const fromLabel = RARITY[o.rarity].label;
      const toLabel = RARITY[o.target].label;
      const affordable = o.canAfford ? "✅" : "❌";
      return `${affordable} ${fromEmoji} **${fromLabel}** → ${toEmoji} **${toLabel}**\n💎 ${o.cost.frags} fragments + 💰 ${o.cost.gold.toLocaleString()} or`;
    });

    return new EmbedBuilder()
      .setTitle("⚒️ La Forge")
      .setColor(0xe67e22)
      .setDescription(
        "Choisissez une rareté à forger. Le résultat est **entièrement aléatoire**.",
      )
      .addFields(
        { name: "💎 Vos fragments", value: `${frags}`, inline: true },
        {
          name: "💰 Votre or",
          value: `${player.gold.toLocaleString()}`,
          inline: true,
        },
      )
      .addFields({ name: "📋 Options disponibles", value: lines.join("\n\n") })
      .setFooter({
        text: "⚠️ Résultat aléatoire — type, effet et stats non garantis.",
      });
  }

  const row = new ActionRowBuilder().addComponents(
    ...options.map((o) => {
      const fromLabel = RARITY[o.rarity].label;
      const toLabel = RARITY[o.target].label;
      return new ButtonBuilder()
        .setCustomId(`forge_${o.rarity}`)
        .setLabel(`${fromLabel} → ${toLabel}`)
        .setStyle(ButtonStyle.Primary)
        .setDisabled(!o.canAfford);
    }),
  );

  const msg = await interaction.editReply({
    embeds: [buildEmbed()],
    components: [row],
  });

  const collector = msg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: 60000,
    filter: (b) => b.user.id === userId,
    max: 1,
  });

  collector.on("collect", async (btn) => {
    await btn.deferUpdate();
    const fromRarity = btn.customId.replace("forge_", "");
    const targetRarity = FORGE_UP[fromRarity];
    const cost = getForgeCost(fromRarity, player.level);

    // Vérif double
    const freshFrags =
      (
        await pool.query("SELECT amount FROM fragments WHERE user_id=$1", [
          userId,
        ])
      ).rows[0]?.amount || 0;
    const freshPlayer = (
      await pool.query("SELECT gold FROM players WHERE user_id=$1", [userId])
    ).rows[0];

    if (freshFrags < cost.frags || freshPlayer.gold < cost.gold) {
      return interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setTitle("❌ Ressources insuffisantes")
            .setColor(0xe74c3c)
            .setDescription(
              `Il vous faut **${cost.frags}** fragments et **${cost.gold.toLocaleString()}** or.`,
            ),
        ],
        components: [],
      });
    }

    await pool.query(
      "UPDATE fragments SET amount = amount - $1 WHERE user_id=$2",
      [cost.frags, userId],
    );
    await pool.query("UPDATE players SET gold = gold - $1 WHERE user_id=$2", [
      cost.gold,
      userId,
    ]);

    const { rows: itemPool } = await pool.query(
      "SELECT * FROM items WHERE rarity=$1 ORDER BY RANDOM() LIMIT 1",
      [targetRarity],
    );
    if (!itemPool.length)
      return interaction.editReply({
        content: "❌ Aucun item trouvé.",
        components: [],
      });

    const item = itemPool[0];
    const rolled = rollItemStats(item);

    await pool.query(
      `INSERT INTO inventory (user_id, item_id, rolled_atk, rolled_def, rolled_hp, rolled_effect_val)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [
        userId,
        item.id,
        rolled.rolled_atk,
        rolled.rolled_def,
        rolled.rolled_hp,
        rolled.rolled_effect_val,
      ],
    );

    const r = RARITY[targetRarity];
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
          .setTitle(`⚒️ Forge réussie ! ${r.emoji}`)
          .setColor(r.color)
          .setDescription(`Vous avez forgé un item **${r.label}** !`)
          .addFields(
            {
              name: "🎁 Item obtenu",
              value: `${r.emoji} **${item.name}**`,
              inline: false,
            },
            {
              name: "📊 Stats rollées",
              value: stats || "— aucun bonus —",
              inline: false,
            },
            {
              name: "💎 Fragments restants",
              value: `${freshFrags - cost.frags}`,
              inline: true,
            },
            {
              name: "💰 Or restant",
              value: `${(freshPlayer.gold - cost.gold).toLocaleString()}`,
              inline: true,
            },
          )
          .setFooter({ text: "Retrouvez votre item dans /inventory" }),
      ],
      components: [],
    });
  });

  collector.on("end", (_, reason) => {
    if (reason === "time")
      interaction.editReply({ components: [] }).catch(() => {});
  });
}
