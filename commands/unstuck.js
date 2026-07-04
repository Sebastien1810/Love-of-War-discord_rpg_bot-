import { SlashCommandBuilder } from 'discord.js';
import { pool } from '../utils/database.js';
import { activeCombatUsers } from './attack.js';
import { activeDungeonStates } from './donjon.js';
import { activePvpUsers } from '../utils/pvp.js';
import { activeGroupCombats } from '../utils/group_combat.js';

export const data = new SlashCommandBuilder()
  .setName('unstuck')
  .setDescription("[ADMIN] Débloque un joueur (toi par défaut) de tous les combats actifs (combat fantôme).")
  .addUserOption(o =>
    o.setName('joueur').setDescription('Le joueur à débloquer (toi par défaut)').setRequired(false),
  );

export async function execute(interaction) {
  if (interaction.user.id !== process.env.ADMIN_ID) {
    return interaction.reply({ content: '❌ Cette commande est réservée à l\'administrateur.', ephemeral: true });
  }

  const target = interaction.options.getUser('joueur') || interaction.user;
  const userId = target.id;

  activeCombatUsers.delete(userId);
  activePvpUsers.delete(userId);
  activeDungeonStates.delete(userId);

  // Combat de groupe — pas indexé par user_id (Map<groupId, state>) : il faut
  // chercher le groupe dont ce joueur est membre pour purger l'entrée entière.
  for (const [groupId, state] of activeGroupCombats.entries()) {
    if (state.members?.some(m => m.user_id === userId)) {
      activeGroupCombats.delete(groupId);
    }
  }

  // Statut du groupe en DB — peut rester bloqué sur 'in_combat'/'in_dungeon'
  // même après un redémarrage du bot (les Maps en mémoire sont reset, pas la DB).
  const { rows: memberRows } = await pool.query(
    'SELECT group_id FROM group_members WHERE user_id = $1',
    [userId],
  );
  if (memberRows.length) {
    await pool.query('UPDATE groups SET status = $1 WHERE id = $2', ['idle', memberRows[0].group_id]);
  }

  await interaction.reply({
    content: `✅ **${target.username}** débloqué de tous les combats actifs.`,
    ephemeral: true,
  });
}
