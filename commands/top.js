import { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType } from 'discord.js';
import { pool } from '../utils/database.js';
import { CLASSES, COUNTRIES } from '../utils/game.js';

export const data = new SlashCommandBuilder()
  .setName('top')
  .setDescription('Classements — serveur, pays ou monde.');

export async function execute(interaction) {
  await interaction.deferReply();

  const guildId = interaction.guildId;
  const userId = interaction.user.id;

  // Get current player's country
  const { rows: pRows } = await pool.query('SELECT country FROM players WHERE user_id=$1', [userId]);
  const playerCountry = pRows[0]?.country || 'FR';

  await showLeaderboard(interaction, 'server', guildId, playerCountry);
}

async function showLeaderboard(interaction, scope, guildId, playerCountry) {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('scope_server').setLabel('🏠 Serveur').setStyle(scope === 'server' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('scope_country').setLabel('🌍 Pays').setStyle(scope === 'country' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('scope_world').setLabel('🌐 Monde').setStyle(scope === 'world' ? ButtonStyle.Primary : ButtonStyle.Secondary),
  );

  const embed = await buildEmbed(scope, guildId, playerCountry, interaction.client);
  const msg = await interaction.editReply({ embeds: [embed], components: [row] });

  const collector = msg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: 60000,
    filter: (b) => b.user.id === interaction.user.id,
  });

  collector.on('collect', async (btn) => {
    await btn.deferUpdate();
    const newScope = btn.customId.replace('scope_', '');
    const newEmbed = await buildEmbed(newScope, guildId, playerCountry, interaction.client);
    const newRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('scope_server').setLabel('🏠 Serveur').setStyle(newScope === 'server' ? ButtonStyle.Primary : ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('scope_country').setLabel('🌍 Pays').setStyle(newScope === 'country' ? ButtonStyle.Primary : ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('scope_world').setLabel('🌐 Monde').setStyle(newScope === 'world' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    );
    await msg.edit({ embeds: [newEmbed], components: [newRow] });
  });

  collector.on('end', () => msg.edit({ components: [] }).catch(() => {}));
}

async function buildEmbed(scope, guildId, playerCountry, client) {
  let title, color, rows;

  if (scope === 'server') {
    // Get all members of the guild
    const guild = client.guilds.cache.get(guildId);
    let memberIds = [];
    if (guild) {
      try {
        const members = await guild.members.fetch();
        memberIds = members.map(m => m.user.id);
      } catch { memberIds = []; }
    }
    if (memberIds.length === 0) {
      return new EmbedBuilder().setTitle('🏠 Classement Serveur').setColor(0xc9a84c).setDescription('Aucun joueur trouvé sur ce serveur.');
    }
    const placeholders = memberIds.map((_, i) => `$${i + 1}`).join(',');
    ({ rows } = await pool.query(`SELECT username, class, level, xp, monsters_killed FROM players WHERE user_id IN (${placeholders}) ORDER BY level DESC, xp DESC LIMIT 10`, memberIds));
    title = '🏠 Classement Serveur';
    color = 0x3498db;

  } else if (scope === 'country') {
    const country = COUNTRIES.find(c => c.code === playerCountry);
    ({ rows } = await pool.query(`SELECT username, class, level, xp, monsters_killed FROM players WHERE country=$1 ORDER BY level DESC, xp DESC LIMIT 10`, [playerCountry]));
    title = `${country?.label || '🌍 Pays'} — Classement`;
    color = 0x2ecc71;

  } else {
    ({ rows } = await pool.query(`SELECT username, class, level, xp, monsters_killed FROM players ORDER BY level DESC, xp DESC LIMIT 10`));
    title = '🌐 Classement Mondial';
    color = 0xf39c12;
  }

  const medals = ['🥇', '🥈', '🥉'];
  const lines = rows.map((p, i) => {
    const cls = CLASSES[p.class];
    const medal = medals[i] || `**${i + 1}.**`;
    return `${medal} ${cls.emoji} **${p.username}** — Niv.**${p.level}** | 💀 ${p.monsters_killed} kills`;
  });

  return new EmbedBuilder()
    .setTitle(title)
    .setColor(color)
    .setDescription(lines.length ? lines.join('\n') : 'Aucun joueur pour l\'instant.');
}
