import { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType } from 'discord.js';
import { pool } from '../utils/database.js';
import { RARITY } from '../utils/game.js';

export const data = new SlashCommandBuilder()
  .setName('trade')
  .setDescription('Proposer un échange d\'équipement à un autre joueur.')
  .addUserOption(opt => opt.setName('joueur').setDescription('Le joueur avec qui échanger').setRequired(true))
  .addIntegerOption(opt => opt.setName('votre_objet').setDescription('ID de votre objet à échanger (voir /inventory)').setRequired(true))
  .addIntegerOption(opt => opt.setName('objet_voulu').setDescription('ID de l\'objet du joueur cible que vous voulez').setRequired(true));

export async function execute(interaction) {
  const senderId = interaction.user.id;
  const receiver = interaction.options.getUser('joueur');
  const senderInvId = interaction.options.getInteger('votre_objet');
  const receiverInvId = interaction.options.getInteger('objet_voulu');

  if (receiver.id === senderId) {
    return interaction.reply({ content: '❌ Vous ne pouvez pas vous échanger des objets avec vous-même.', ephemeral: true });
  }
  if (receiver.bot) {
    return interaction.reply({ content: '❌ Vous ne pouvez pas échanger avec un bot.', ephemeral: true });
  }

  // Verify both players exist
  const { rows: senderRows } = await pool.query('SELECT * FROM players WHERE user_id = $1', [senderId]);
  const { rows: receiverRows } = await pool.query('SELECT * FROM players WHERE user_id = $1', [receiver.id]);
  if (!senderRows.length) return interaction.reply({ content: '❌ Vous n\'avez pas de personnage.', ephemeral: true });
  if (!receiverRows.length) return interaction.reply({ content: '❌ Ce joueur n\'a pas de personnage.', ephemeral: true });

  // Verify items belong to right players
  const { rows: senderItemRows } = await pool.query(`
    SELECT inv.id as inv_id, i.* FROM inventory inv JOIN items i ON inv.item_id = i.id
    WHERE inv.id = $1 AND inv.user_id = $2
  `, [senderInvId, senderId]);
  const { rows: receiverItemRows } = await pool.query(`
    SELECT inv.id as inv_id, i.* FROM inventory inv JOIN items i ON inv.item_id = i.id
    WHERE inv.id = $1 AND inv.user_id = $2
  `, [receiverInvId, receiver.id]);

  if (!senderItemRows.length) return interaction.reply({ content: '❌ Objet introuvable dans votre inventaire (ID: ' + senderInvId + ').', ephemeral: true });
  if (!receiverItemRows.length) return interaction.reply({ content: '❌ L\'objet cible (ID: ' + receiverInvId + ') n\'appartient pas à ce joueur.', ephemeral: true });

  const sItem = senderItemRows[0];
  const rItem = receiverItemRows[0];

  // Check no pending trade already
  const { rows: existing } = await pool.query(`
    SELECT id FROM trade_offers
    WHERE (sender_id = $1 OR receiver_id = $1) AND status = 'pending' AND expires_at > NOW()
  `, [senderId]);
  if (existing.length) return interaction.reply({ content: '⚠️ Vous avez déjà un échange en attente. Attendez qu\'il expire ou soit résolu.', ephemeral: true });

  // Create trade offer
  const { rows: tradeRows } = await pool.query(`
    INSERT INTO trade_offers (sender_id, receiver_id, sender_inv_id, receiver_inv_id)
    VALUES ($1, $2, $3, $4) RETURNING id
  `, [senderId, receiver.id, senderInvId, receiverInvId]);
  const tradeId = tradeRows[0].id;

  const sRarity = RARITY[sItem.rarity];
  const rRarity = RARITY[rItem.rarity];

  const embed = new EmbedBuilder()
    .setTitle('🔄 Proposition d\'échange !')
    .setColor(0xc9a84c)
    .setDescription(`${interaction.user} propose un échange à ${receiver} !\n\nVous avez **10 minutes** pour accepter ou décliner.`)
    .addFields(
      { name: `📤 ${interaction.user.username} offre`, value: `${sRarity.emoji} **${sItem.name}** (${sRarity.label})\nATK+${sItem.atk_bonus} DEF+${sItem.def_bonus} HP+${sItem.hp_bonus}`, inline: true },
      { name: '⟷', value: '\u200b', inline: true },
      { name: `📥 ${receiver.username} donne`, value: `${rRarity.emoji} **${rItem.name}** (${rRarity.label})\nATK+${rItem.atk_bonus} DEF+${rItem.def_bonus} HP+${rItem.hp_bonus}`, inline: true },
    )
    .setFooter({ text: `Échange #${tradeId} — Expire dans 10 minutes` });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`trade_accept_${tradeId}`).setLabel('✅ Accepter').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`trade_decline_${tradeId}`).setLabel('❌ Refuser').setStyle(ButtonStyle.Danger),
  );

  const reply = await interaction.reply({ content: `${receiver}`, embeds: [embed], components: [row] });

  const collector = reply.createMessageComponentCollector({ componentType: ComponentType.Button, time: 600000 });

  collector.on('collect', async (btn) => {
    // Only the receiver can accept/decline
    if (btn.user.id !== receiver.id) {
      return btn.reply({ content: '❌ Seul le destinataire peut répondre à cet échange.', ephemeral: true });
    }

    // Re-verify trade is still pending
    const { rows: tradeCheck } = await pool.query('SELECT * FROM trade_offers WHERE id = $1', [tradeId]);
    if (!tradeCheck.length || tradeCheck[0].status !== 'pending') {
      return btn.reply({ content: '⚠️ Cet échange n\'est plus valide.', ephemeral: true });
    }

    if (btn.customId === `trade_accept_${tradeId}`) {
      // Execute the swap in a transaction
      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        // Swap owner of inventory entries
        await client.query('UPDATE inventory SET user_id = $1 WHERE id = $2', [receiver.id, senderInvId]);
        await client.query('UPDATE inventory SET user_id = $1 WHERE id = $2', [senderId, receiverInvId]);

        // Unequip if the swapped item was equipped
        await client.query(`
          UPDATE players SET equipped_weapon = NULL WHERE user_id = $1 AND equipped_weapon = $2
        `, [senderId, senderInvId]);
        await client.query(`
          UPDATE players SET equipped_armor = NULL WHERE user_id = $1 AND equipped_armor = $2
        `, [senderId, senderInvId]);
        await client.query(`
          UPDATE players SET equipped_weapon = NULL WHERE user_id = $1 AND equipped_weapon = $2
        `, [receiver.id, receiverInvId]);
        await client.query(`
          UPDATE players SET equipped_armor = NULL WHERE user_id = $1 AND equipped_armor = $2
        `, [receiver.id, receiverInvId]);

        await client.query(`UPDATE trade_offers SET status = 'accepted' WHERE id = $1`, [tradeId]);
        await client.query('COMMIT');

        const successEmbed = new EmbedBuilder()
          .setTitle('✅ Échange réussi !')
          .setColor(0x2ecc71)
          .setDescription(
            `**${interaction.user.username}** reçoit : ${rRarity.emoji} **${rItem.name}**\n` +
            `**${receiver.username}** reçoit : ${sRarity.emoji} **${sItem.name}**`
          );

        await btn.update({ embeds: [successEmbed], components: [] });

      } catch (err) {
        await client.query('ROLLBACK');
        console.error('Trade error:', err);
        await btn.reply({ content: '❌ Une erreur s\'est produite lors de l\'échange.', ephemeral: true });
      } finally {
        client.release();
      }

    } else {
      await pool.query(`UPDATE trade_offers SET status = 'declined' WHERE id = $1`, [tradeId]);
      const declineEmbed = new EmbedBuilder()
        .setTitle('❌ Échange refusé')
        .setColor(0xe74c3c)
        .setDescription(`${receiver.username} a refusé l'échange.`);
      await btn.update({ embeds: [declineEmbed], components: [] });
    }

    collector.stop();
  });

  collector.on('end', async (_, reason) => {
    if (reason === 'time') {
      await pool.query(`UPDATE trade_offers SET status = 'expired' WHERE id = $1`, [tradeId]);
      reply.edit({ components: [] }).catch(() => {});
    }
  });
}
