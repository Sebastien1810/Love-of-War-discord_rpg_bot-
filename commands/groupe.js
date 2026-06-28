import {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
} from 'discord.js';
import { pool } from '../utils/database.js';
import { hpBar } from '../utils/game.js';
import { launchGroupCombat } from '../utils/group_combat.js';
import crypto from 'crypto';

function generateInviteCode() {
  return crypto.randomBytes(4).toString('hex').toUpperCase();
}

export const data = new SlashCommandBuilder()
  .setName('groupe')
  .setDescription('Gérer ton groupe de combat')
  .addSubcommand(sub => sub
    .setName('creer')
    .setDescription('Créer un nouveau groupe'))
  .addSubcommand(sub => sub
    .setName('rejoindre')
    .setDescription('Rejoindre un groupe existant')
    .addStringOption(opt => opt
      .setName('code')
      .setDescription('Code d\'invitation (8 caractères)')
      .setRequired(true)))
  .addSubcommand(sub => sub
    .setName('quitter')
    .setDescription('Quitter ton groupe actuel'))
  .addSubcommand(sub => sub
    .setName('info')
    .setDescription('Voir les informations de ton groupe'))
  .addSubcommand(sub => sub
    .setName('expulser')
    .setDescription('Expulser un membre (leader seulement)')
    .addUserOption(opt => opt
      .setName('membre')
      .setDescription('Membre à expulser')
      .setRequired(true)));

export async function execute(interaction) {
  await interaction.deferReply({ ephemeral: true });
  const userId = interaction.user.id;
  const sub = interaction.options.getSubcommand();

  const { rows: pRows } = await pool.query('SELECT * FROM players WHERE user_id = $1', [userId]);
  if (!pRows.length) {
    return interaction.editReply({ content: '❌ Tu n\'as pas encore de personnage. Utilise **/start** !' });
  }

  const { rows: currentGroupRows } = await pool.query(
    'SELECT g.* FROM groups g JOIN group_members gm ON g.id = gm.group_id WHERE gm.user_id = $1',
    [userId]
  );
  const currentGroup = currentGroupRows[0] || null;

  // ── CREER ─────────────────────────────────────────────────────────────────
  if (sub === 'creer') {
    if (currentGroup) {
      return interaction.editReply({ content: '❌ Tu es déjà dans un groupe ! Quitte-le d\'abord avec **/groupe quitter**.' });
    }

    const code = generateInviteCode();
    const { rows: newGroup } = await pool.query(
      'INSERT INTO groups (leader_id, invite_code) VALUES ($1, $2) RETURNING *',
      [userId, code]
    );
    const groupId = newGroup[0].id;

    await pool.query(
      'INSERT INTO group_members (group_id, user_id, username) VALUES ($1, $2, $3)',
      [groupId, userId, interaction.user.username]
    );

    const embed = new EmbedBuilder()
      .setTitle('⚔️ Groupe créé !')
      .setColor(0x3498db)
      .setDescription(
        `👑 **Leader :** ${interaction.user.username}\n` +
        `👥 **Membres :** 1/4\n` +
        `🔑 **Code d'invitation :** \`${code}\`\n\n` +
        `Partage ce code avec tes alliés !\n` +
        `Ils utilisent : **/groupe rejoindre ${code}**`
      );

    return interaction.editReply({ embeds: [embed] });
  }

  // ── REJOINDRE ──────────────────────────────────────────────────────────────
  if (sub === 'rejoindre') {
    if (currentGroup) {
      return interaction.editReply({ content: '❌ Tu es déjà dans un groupe !' });
    }

    const code = interaction.options.getString('code').toUpperCase().trim();
    const { rows: groupRows } = await pool.query(
      `SELECT g.*, COUNT(gm.id)::int as member_count
       FROM groups g
       LEFT JOIN group_members gm ON g.id = gm.group_id
       WHERE g.invite_code = $1
       GROUP BY g.id`,
      [code]
    );

    if (!groupRows.length) {
      return interaction.editReply({ content: '❌ Code invalide ! Vérifie le code et réessaie.' });
    }

    const grp = groupRows[0];
    if (grp.member_count >= 4) {
      return interaction.editReply({ content: '❌ Ce groupe est complet (4/4) !' });
    }
    if (grp.status === 'in_combat' || grp.status === 'in_dungeon') {
      return interaction.editReply({ content: '❌ Ce groupe est actuellement en combat. Attends qu\'ils terminent.' });
    }

    await pool.query(
      'INSERT INTO group_members (group_id, user_id, username) VALUES ($1, $2, $3)',
      [grp.id, userId, interaction.user.username]
    );

    // Notifie les autres membres
    const { rows: othersRows } = await pool.query(
      'SELECT user_id FROM group_members WHERE group_id = $1 AND user_id != $2',
      [grp.id, userId]
    );
    for (const row of othersRows) {
      try {
        const u = await interaction.client.users.fetch(row.user_id);
        await u.send(`👥 **${interaction.user.username}** a rejoint votre groupe !`);
      } catch (_) {}
    }

    return interaction.editReply({
      content: `✅ Tu as rejoint le groupe ! Code : \`${code}\`\nUtilise **/groupe info** pour voir les membres.`
    });
  }

  // ── QUITTER ────────────────────────────────────────────────────────────────
  if (sub === 'quitter') {
    if (!currentGroup) {
      return interaction.editReply({ content: '❌ Tu n\'es pas dans un groupe !' });
    }
    if (currentGroup.status === 'in_combat' || currentGroup.status === 'in_dungeon') {
      return interaction.editReply({ content: '❌ Impossible de quitter pendant un combat !' });
    }

    await pool.query('DELETE FROM group_members WHERE user_id = $1', [userId]);

    const { rows: remaining } = await pool.query(
      'SELECT user_id FROM group_members WHERE group_id = $1 ORDER BY joined_at',
      [currentGroup.id]
    );

    if (remaining.length === 0) {
      await pool.query('DELETE FROM groups WHERE id = $1', [currentGroup.id]);
    } else if (currentGroup.leader_id === userId) {
      await pool.query(
        'UPDATE groups SET leader_id = $1 WHERE id = $2',
        [remaining[0].user_id, currentGroup.id]
      );
    }

    return interaction.editReply({ content: '✅ Tu as quitté le groupe.' });
  }

  // ── EXPULSER ───────────────────────────────────────────────────────────────
  if (sub === 'expulser') {
    if (!currentGroup) {
      return interaction.editReply({ content: '❌ Tu n\'es pas dans un groupe !' });
    }
    if (currentGroup.leader_id !== userId) {
      return interaction.editReply({ content: '❌ Seul le leader peut expulser des membres.' });
    }

    const target = interaction.options.getUser('membre');
    if (target.id === userId) {
      return interaction.editReply({ content: '❌ Tu ne peux pas t\'expulser toi-même. Utilise **/groupe quitter**.' });
    }

    const { rows: memberCheck } = await pool.query(
      'SELECT * FROM group_members WHERE group_id = $1 AND user_id = $2',
      [currentGroup.id, target.id]
    );
    if (!memberCheck.length) {
      return interaction.editReply({ content: `❌ ${target.username} n'est pas dans ton groupe.` });
    }

    await pool.query('DELETE FROM group_members WHERE user_id = $1', [target.id]);

    try {
      await target.send(`⚠️ Tu as été expulsé du groupe par **${interaction.user.username}**.`);
    } catch (_) {}

    return interaction.editReply({ content: `✅ **${target.username}** a été expulsé du groupe.` });
  }

  // ── INFO ───────────────────────────────────────────────────────────────────
  if (sub === 'info') {
    if (!currentGroup) {
      return interaction.editReply({ content: '❌ Tu n\'es pas dans un groupe ! Crée-en un avec **/groupe creer**.' });
    }

    const { rows: members } = await pool.query(
      `SELECT gm.user_id, gm.username, p.level, p.class, p.specialization, p.hp, p.max_hp
       FROM group_members gm
       JOIN players p ON p.user_id = gm.user_id
       WHERE gm.group_id = $1
       ORDER BY gm.joined_at`,
      [currentGroup.id]
    );

    let memberDesc = '';
    for (const m of members) {
      const bar = hpBar(m.hp, m.max_hp, 8);
      const role = m.specialization || m.class;
      const isLeader = m.user_id === currentGroup.leader_id ? ' 👑' : '';
      memberDesc += `**${m.username}**${isLeader} — Niv.${m.level} ${role}\n`;
      memberDesc += `❤️ \`${bar}\` ${m.hp}/${m.max_hp}\n\n`;
    }

    const embed = new EmbedBuilder()
      .setTitle('⚔️ Groupe de Combat')
      .setColor(0x3498db)
      .setDescription(
        `🔑 Code : \`${currentGroup.invite_code}\`  |  👥 ${members.length}/4 membres\n` +
        `📊 Statut : **${currentGroup.status}**\n\n` +
        memberDesc
      )
      .setFooter({ text: 'Seul le leader peut lancer le combat ou dissoudre le groupe.' });

    const isLeader = currentGroup.leader_id === userId;
    const inBattle = currentGroup.status === 'in_combat' || currentGroup.status === 'in_dungeon';

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`grp_combat_${userId}`)
        .setLabel('⚔️ Combat de groupe')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(inBattle || members.length < 2),
      new ButtonBuilder()
        .setCustomId(`grp_disband_${userId}`)
        .setLabel('💀 Dissoudre')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(!isLeader || inBattle),
    );

    const msg = await interaction.editReply({ embeds: [embed], components: [row] });

    const collector = msg.createMessageComponentCollector({
      componentType: ComponentType.Button,
      filter: btn => btn.user.id === userId,
      time: 120_000,
    });

    collector.on('collect', async btn => {
      await btn.deferUpdate();

      if (btn.customId.startsWith('grp_combat_')) {
        if (currentGroup.leader_id !== userId) {
          return;
        }
        collector.stop('action');

        // Re-fetch members depuis DB avec les stats fraîches
        const { rows: freshMembers } = await pool.query(
          `SELECT gm.user_id, gm.username, p.level, p.class, p.specialization, p.hp, p.max_hp,
                  p.atk, p.def, p.equipped_weapon, p.equipped_armor, p.equipped_accessory,
                  p.skill_specs, p.specialization
           FROM group_members gm
           JOIN players p ON p.user_id = gm.user_id
           WHERE gm.group_id = $1
           ORDER BY gm.joined_at`,
          [currentGroup.id]
        );

        await interaction.editReply({
          content: '⚔️ **Combat de groupe lancé !** Regarde le canal principal.',
          embeds: [],
          components: [],
        });

        await launchGroupCombat(interaction, currentGroup, freshMembers);
      }

      if (btn.customId.startsWith('grp_disband_')) {
        if (currentGroup.leader_id !== userId) return;
        collector.stop('action');

        await pool.query('DELETE FROM group_members WHERE group_id = $1', [currentGroup.id]);
        await pool.query('DELETE FROM groups WHERE id = $1', [currentGroup.id]);

        await interaction.editReply({
          content: '💀 Groupe dissous.',
          embeds: [],
          components: [],
        });
      }
    });

    collector.on('end', (_, reason) => {
      if (reason !== 'action') {
        interaction.editReply({ components: [] }).catch(() => {});
      }
    });
  }
}
