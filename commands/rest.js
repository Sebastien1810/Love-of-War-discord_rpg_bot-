import {
  SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder,
  ButtonStyle, ComponentType,
} from "discord.js";
import { pool, getPlayer } from "../utils/database.js";
import { computeStats } from "../utils/game.js";

export const data = new SlashCommandBuilder()
  .setName("rest")
  .setDescription("Consommer une potion de soin pour récupérer des HP.");

async function fetchInvItem(invId) {
  if (!invId) return null;
  const { rows } = await pool.query(
    `SELECT i.*, inv.rolled_atk, inv.rolled_def, inv.rolled_hp, inv.rolled_effect_val
     FROM items i JOIN inventory inv ON inv.item_id=i.id WHERE inv.id=$1`,
    [invId],
  );
  return rows[0] || null;
}

async function consumePotionAndHeal(interaction, userId, currentHp, realMaxHp, potionRow) {
  const healPct = potionRow.name === 'Potion Majeure' ? 100 : 50;
  const healAmount = Math.floor(realMaxHp * healPct / 100);
  const newHp = Math.min(realMaxHp, currentHp + healAmount);
  const actualHealed = newHp - currentHp;

  if (potionRow.quantity > 1) {
    await pool.query('UPDATE inventory SET quantity=quantity-1 WHERE id=$1', [potionRow.inv_id]);
  } else {
    await pool.query('DELETE FROM inventory WHERE id=$1', [potionRow.inv_id]);
  }
  await pool.query('UPDATE players SET hp=$1 WHERE user_id=$2', [newHp, userId]);

  await interaction.editReply({
    embeds: [
      new EmbedBuilder()
        .setTitle('😴 Repos')
        .setColor(0x2ecc71)
        .setDescription(`😴 Tu te reposes et bois ta potion... Tu récupères **${actualHealed}** HP ! (**${newHp}/${realMaxHp}**)`),
    ],
    components: [],
  }).catch(() => {});
}

export async function execute(interaction) {
  await interaction.deferReply();
  const userId = interaction.user.id;

  const player = await getPlayer(userId);
  if (!player || !player.class)
    return interaction.editReply("⚔️ Tu n'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !");

  const [weapon, armor, accessory] = await Promise.all([
    fetchInvItem(player.equipped_weapon),
    fetchInvItem(player.equipped_armor),
    fetchInvItem(player.equipped_accessory),
  ]);

  const { maxHp: realMaxHp } = computeStats(player, weapon, armor, accessory);

  if (player.hp >= realMaxHp) {
    return interaction.editReply(
      `❤️ Vos HP sont déjà au maximum (**${player.hp}/${realMaxHp}**) — pas besoin de potion.`,
    );
  }

  const { rows: potionRows } = await pool.query(
    `SELECT inv.id AS inv_id, inv.quantity, i.name
     FROM inventory inv JOIN items i ON inv.item_id = i.id
     WHERE inv.user_id=$1 AND i.type='consumable' AND inv.quantity > 0`,
    [userId],
  );

  const majeure = potionRows.find(p => p.name === 'Potion Majeure');
  const mineure = potionRows.find(p => p.name === 'Potion Mineure');

  if (!majeure && !mineure) {
    return interaction.editReply({
      embeds: [
        new EmbedBuilder()
          .setTitle('😴 Repos')
          .setColor(0x95a5a6)
          .setDescription(
            "😴 Tu n'as aucune potion de soin sur toi...\n" +
            "Va en acheter une chez Seraphina au `/sanctuaire`,\n" +
            "ou soigne-toi gratuitement là-bas (disponible jusqu'à 20 fois par jour) !",
          ),
      ],
    });
  }

  // Une seule potion disponible → utilisation directe, sans choix.
  if (!majeure || !mineure) {
    return consumePotionAndHeal(interaction, userId, player.hp, realMaxHp, majeure || mineure);
  }

  // Les deux types sont disponibles → on propose un choix.
  const msg = await interaction.editReply({
    embeds: [
      new EmbedBuilder()
        .setTitle('😴 Repos')
        .setColor(0x2ecc71)
        .setDescription(
          `😴 Tu sors tes potions de soin...\nTu as :\n` +
          `🧪 **Potion Mineure** x${mineure.quantity} — Restaure 50% HP\n` +
          `✨ **Potion Majeure** x${majeure.quantity} — Restaure 100% HP`,
        ),
    ],
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('rest_use_mineure').setLabel('Utiliser Potion Mineure').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('rest_use_majeure').setLabel('Utiliser Potion Majeure').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('rest_cancel').setLabel('Annuler').setStyle(ButtonStyle.Secondary),
      ),
    ],
  });

  const collector = msg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    filter: b => b.user.id === userId,
    time: 60000,
    max: 1,
  });

  collector.on('collect', async btn => {
    await btn.deferUpdate().catch(() => {});
    if (btn.customId === 'rest_cancel') {
      await interaction.editReply({
        embeds: [new EmbedBuilder().setTitle('😴 Repos').setColor(0x95a5a6).setDescription('Tu ranges tes potions. Peut-être plus tard.')],
        components: [],
      }).catch(() => {});
      return;
    }
    const chosen = btn.customId === 'rest_use_majeure' ? majeure : mineure;
    await consumePotionAndHeal(interaction, userId, player.hp, realMaxHp, chosen);
  });

  collector.on('end', (_, reason) => {
    if (reason === 'time') {
      interaction.editReply({ components: [] }).catch(() => {});
    }
  });
}
