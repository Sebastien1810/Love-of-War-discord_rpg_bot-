import { SlashCommandBuilder, EmbedBuilder } from 'discord.js';
import { pool, getPlayer } from '../utils/database.js';
import {
  CLASSES,
  SPEC_BRANCHES,
  SKILLS,
  SPEC_SKILLS,
  getPlayerSkillsWithChoices,
  MASTERY_THRESHOLDS,
  MASTERY_MULTIPLIERS,
  MASTERY_NAMES,
  getMasteryProgress,
} from '../utils/game.js';

export const data = new SlashCommandBuilder()
  .setName('sorts')
  .setDescription('Affiche la maîtrise de vos sorts.');

function masteryBar(progress) {
  const filled = Math.round(progress / 10);
  return '█'.repeat(filled) + '░'.repeat(10 - filled);
}

export async function execute(interaction) {
  await interaction.deferReply({ ephemeral: true });
  const userId = interaction.user.id;

  const player = await getPlayer(userId);
  if (!player || !player.class)
    return interaction.editReply('⚔️ Tu n\'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !');
  const cls = CLASSES[player.class];

  // Récupérer les maîtrises existantes
  const { rows: masteryRows } = await pool.query(
    'SELECT skill_id, uses, mastery_level FROM spell_mastery WHERE user_id=$1 ORDER BY uses DESC',
    [userId]
  );
  if (!masteryRows.length)
    return interaction.editReply('📚 Aucun sort encore utilisé. Lance-toi dans un combat !');

  const masteryMap = {};
  for (const row of masteryRows) {
    masteryMap[row.skill_id] = { uses: parseInt(row.uses), mastery_level: parseInt(row.mastery_level) };
  }

  // Récupérer tous les sorts du joueur
  const allSkills = getPlayerSkillsWithChoices(player);

  // Séparer sorts de base et sorts de spé
  const baseSkillIds = new Set((SKILLS[player.class] || []).map(s => s.id));
  const baseSkills = allSkills.filter(s => baseSkillIds.has(s.id));
  const specSkills = allSkills.filter(s => !baseSkillIds.has(s.id));

  function skillLine(sk) {
    const m = masteryMap[sk.id];
    if (!m) return null;
    const uses = m.uses;
    const info = getMasteryProgress(uses);
    const level = info.level;
    const name = MASTERY_NAMES[level];
    const star = `★${level + 1}`;
    const mult = Math.round(MASTERY_MULTIPLIERS[level] * 100 - 100);

    if (level >= 4) {
      return `${sk.emoji} **${sk.name}** — ${name} ${star} (${uses} utilisations) 🏆 **MAÎTRISE TOTALE** +${mult}%`;
    }
    const bar = masteryBar(info.progress);
    const nextUses = info.next - uses;
    return `${sk.emoji} **${sk.name}** — ${name} ${star} (${uses} util.) \`${bar}\` ${info.progress}% › ${nextUses} avant ${MASTERY_NAMES[level + 1]}`;
  }

  const lines = [];
  const branch = player.specialization && SPEC_BRANCHES[player.class]?.[player.specialization];
  const specLabel = branch ? `${branch.emoji} ${branch.name}` : '';

  const baseLines = baseSkills.map(skillLine).filter(Boolean);
  const specLines = specSkills.map(skillLine).filter(Boolean);

  if (baseLines.length) {
    lines.push(`**⚔️ Sorts de base**`);
    lines.push(...baseLines);
  }
  if (specLines.length) {
    if (baseLines.length) lines.push('');
    lines.push(`**☠️ Sorts — ${specLabel || 'Spécialisation'}**`);
    lines.push(...specLines);
  }

  if (!lines.length)
    return interaction.editReply('📚 Aucun sort encore utilisé. Lance-toi dans un combat !');

  const embed = new EmbedBuilder()
    .setTitle(`📚 Maîtrise des sorts — ${player.username}`)
    .setColor(cls.color)
    .setDescription(lines.join('\n'))
    .setFooter({ text: `Seuils : 50 → Apprenti | 150 → Adepte | 300 → Expert | 500 → Maître` });

  return interaction.editReply({ embeds: [embed] });
}
