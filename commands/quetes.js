import {
  SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder,
  ButtonStyle, ComponentType,
} from 'discord.js';
import { pool, getPlayer } from '../utils/database.js';
import { ensurePlayerQuests, getActiveQuests, claimQuest } from '../utils/quests.js';

export const data = new SlashCommandBuilder()
  .setName('quetes')
  .setDescription('Voir vos quêtes journalières et hebdomadaires.');

function formatRemaining(expiresAt) {
  const ms = new Date(expiresAt).getTime() - Date.now();
  if (ms <= 0) return 'bientôt';
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return `${h}h ${m}m`;
}

function questBlock(emoji, label, pq) {
  if (!pq) return `${emoji} **${label}** — aucune quête active.`;
  const status = pq.claimed
    ? '✅ Réclamée'
    : pq.completed
      ? '✅ Complétée — Réclame ta récompense ci-dessous !'
      : '🔄 En cours';
  return [
    `${emoji} **${label}** — ${pq.name}`,
    `${pq.description} — Progression : **${Math.min(pq.progress, pq.objective_count)}/${pq.objective_count}**`,
    `Récompense : **${pq.reward_gold}** or, **${pq.reward_xp}** XP, **${pq.reward_fragments}** fragments`,
    `Statut : ${status}`,
  ].join('\n');
}

function buildEmbed(daily, weekly) {
  const description = [
    '📋 **Tes quêtes**',
    '',
    questBlock('📅', 'Journalière', daily),
    '',
    questBlock('📆', 'Hebdomadaire', weekly),
    '',
    daily ? `⏰ Reset journalier dans : **${formatRemaining(daily.expires_at)}**` : '',
    weekly ? `⏰ Reset hebdomadaire dans : **${formatRemaining(weekly.expires_at)}**` : '',
  ].filter(Boolean).join('\n');

  return new EmbedBuilder()
    .setTitle('📋 Quêtes')
    .setColor(0xc9a84c)
    .setDescription(description);
}

function buildButtons(daily, weekly, userId) {
  const buttons = [];
  if (daily?.completed && !daily.claimed) {
    buttons.push(new ButtonBuilder().setCustomId(`quest_claim_daily_${userId}`).setLabel('🎁 Réclamer — Journalière').setStyle(ButtonStyle.Success));
  }
  if (weekly?.completed && !weekly.claimed) {
    buttons.push(new ButtonBuilder().setCustomId(`quest_claim_weekly_${userId}`).setLabel('🎁 Réclamer — Hebdomadaire').setStyle(ButtonStyle.Success));
  }
  return buttons.length ? [new ActionRowBuilder().addComponents(buttons)] : [];
}

export async function execute(interaction) {
  await interaction.deferReply();
  const userId = interaction.user.id;

  const player = await getPlayer(userId);
  if (!player || !player.class) return interaction.editReply('⚔️ Tu n\'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !');

  // Assigne automatiquement les quêtes manquantes avant affichage.
  await ensurePlayerQuests(userId);
  let { daily, weekly } = await getActiveQuests(userId);

  const claimButtons = buildButtons(daily, weekly, userId);
  const msg = await interaction.editReply({
    embeds: [buildEmbed(daily, weekly)],
    components: claimButtons,
  });

  if (!claimButtons.length) return;

  const collector = msg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    filter: b => b.user.id === userId,
    time: 60000,
  });

  collector.on('collect', async btn => {
    await btn.deferUpdate();
    const isDaily = btn.customId.startsWith('quest_claim_daily_');
    const pq = isDaily ? daily : weekly;
    if (!pq) return;

    const result = await claimQuest(userId, pq.id);
    if (!result) {
      ({ daily, weekly } = await getActiveQuests(userId));
      await interaction.editReply({ embeds: [buildEmbed(daily, weekly)], components: buildButtons(daily, weekly, userId) });
      return;
    }

    ({ daily, weekly } = await getActiveQuests(userId));
    const embed = buildEmbed(daily, weekly);
    const rewardLine = `🎁 Récompenses reçues : +${result.gold} or, +${result.xp} XP, +${result.fragments} fragments` +
      (result.leveledUp ? ` — **Niveau ${result.newLevel} atteint !**` : '');
    embed.setDescription(`${embed.data.description}\n\n${rewardLine}`);
    await interaction.editReply({ embeds: [embed], components: buildButtons(daily, weekly, userId) });
  });

  collector.on('end', () => {
    interaction.editReply({ components: [] }).catch(() => {});
  });
}
