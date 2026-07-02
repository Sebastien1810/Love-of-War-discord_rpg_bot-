import {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
} from 'discord.js';
import { pool, getPlayer } from '../utils/database.js';
import { getPlayerTitles, setActiveTitle } from '../utils/achievements.js';

export const data = new SlashCommandBuilder()
  .setName('succes')
  .setDescription('Succès, titres et classements inter-serveur')
  .addSubcommand(sub => sub
    .setName('voir')
    .setDescription('Afficher vos succès et leur progression'))
  .addSubcommand(sub => sub
    .setName('titres')
    .setDescription('Gérer vos titres disponibles'))
  .addSubcommand(sub => sub
    .setName('classement')
    .setDescription('Classement inter-serveur du mois en cours'));

// ─── HELPERS ──────────────────────────────────────────────────────────────────

function progressBar(current, max, length = 10) {
  const f = Math.round((Math.min(current, max) / Math.max(max, 1)) * length);
  return '█'.repeat(Math.max(0, f)) + '░'.repeat(Math.max(0, length - f));
}

function formatDate(d) {
  if (!d) return '?';
  return new Date(d).toLocaleDateString('fr-FR');
}

function daysUntil(expires_at) {
  if (!expires_at) return null;
  const diff = new Date(expires_at).getTime() - Date.now();
  return Math.max(0, Math.ceil(diff / 86400000));
}

const CATEGORY_LABELS = {
  combat:      '⚔️ Combat',
  progression: '⭐ Progression',
  pvp:         '🥊 PVP',
  craft:       '⚒️ Craft',
  exploration: '🗺️ Exploration',
};

// ─── /succes voir ─────────────────────────────────────────────────────────────

async function showSucces(interaction) {
  const userId = interaction.user.id;

  const { rows: achs } = await pool.query(
    "SELECT * FROM achievements WHERE type='personal' ORDER BY category, objective_count"
  );
  const { rows: playerAchs } = await pool.query(
    'SELECT * FROM player_achievements WHERE user_id=$1',
    [userId]
  );
  const { rows: pRows } = await pool.query('SELECT active_title FROM players WHERE user_id=$1', [userId]);
  if (!pRows.length) return interaction.editReply('❌ Pas de personnage. Utilisez `/start` !');

  const paMap = Object.fromEntries(playerAchs.map(p => [p.achievement_key, p]));

  const byCategory = {};
  for (const ach of achs) {
    if (!byCategory[ach.category]) byCategory[ach.category] = [];
    byCategory[ach.category].push(ach);
  }

  const lines = [];
  let totalUnlocked = 0;
  for (const [cat, list] of Object.entries(byCategory)) {
    lines.push(`\n**${CATEGORY_LABELS[cat] || cat}**`);
    for (const ach of list) {
      const pa = paMap[ach.key];
      const progress = pa?.progress || 0;
      const unlocked = pa?.unlocked || false;
      if (unlocked) {
        totalUnlocked++;
        lines.push(`${ach.icon} ~~${ach.name}~~ ✅ *(débloqué le ${formatDate(pa.unlocked_at)})*`);
      } else {
        const bar = progressBar(progress, ach.objective_count);
        lines.push(`${ach.icon} ${ach.name} — ${Math.min(progress, ach.objective_count)}/${ach.objective_count} \`${bar}\``);
      }
    }
  }

  const activeTitle = pRows[0]?.active_title;
  const embed = new EmbedBuilder()
    .setTitle('🏆 Tes Succès')
    .setColor(0xc9a84c)
    .setDescription(
      `🏅 **Titre actif** : ${activeTitle ? `*${activeTitle}*` : 'Aucun'}\n` +
      `**${totalUnlocked}/${achs.length}** succès personnels débloqués\n` +
      lines.join('\n')
    );

  return interaction.editReply({ embeds: [embed] });
}

// ─── /succes titres ───────────────────────────────────────────────────────────

async function showTitres(interaction) {
  const userId = interaction.user.id;

  const { rows: pRows } = await pool.query('SELECT active_title FROM players WHERE user_id=$1', [userId]);
  if (!pRows.length) return interaction.editReply('❌ Pas de personnage. Utilisez `/start` !');

  const titles = await getPlayerTitles(userId);
  const activeTitle = pRows[0]?.active_title;

  if (!titles.length) {
    return interaction.editReply('🎖️ Vous n\'avez encore aucun titre. Débloquez des succès pour en obtenir !');
  }

  const lines = titles.map((t, i) => {
    const isActive = t.title === activeTitle;
    const expInfo = t.expires_at ? ` *(expire dans ${daysUntil(t.expires_at)} jours)*` : '';
    return `${isActive ? '✅' : '○'} **${t.title}**${expInfo}`;
  });

  const embed = new EmbedBuilder()
    .setTitle('🎖️ Tes Titres')
    .setColor(0x9b59b6)
    .setDescription(
      `**Titre actif** : ${activeTitle ? `*${activeTitle}*` : 'Aucun'}\n\n` +
      lines.join('\n')
    );

  // Boutons pour activer chaque titre (max 5 par ligne × 4 lignes = 20)
  const rows = [];
  for (let i = 0; i < Math.min(titles.length, 20); i += 5) {
    const chunk = titles.slice(i, i + 5);
    const btnRow = new ActionRowBuilder().addComponents(
      chunk.map(t =>
        new ButtonBuilder()
          .setCustomId(`title_activate_${userId}_${Buffer.from(t.title).toString('base64').slice(0, 40)}`)
          .setLabel(t.title === activeTitle ? `✅ ${t.title}`.slice(0, 80) : t.title.slice(0, 80))
          .setStyle(t.title === activeTitle ? ButtonStyle.Success : ButtonStyle.Primary)
          .setDisabled(t.title === activeTitle)
      )
    );
    rows.push(btnRow);
  }

  // Bouton désactiver si un titre est actif
  if (activeTitle) {
    rows.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`title_clear_${userId}`)
        .setLabel('❌ Retirer le titre')
        .setStyle(ButtonStyle.Danger)
    ));
  }

  const msg = await interaction.editReply({ embeds: [embed], components: rows });

  const collector = msg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    filter: b => b.user.id === userId,
    time: 60000,
  });

  collector.on('collect', async btn => {
    await btn.deferUpdate();
    if (btn.customId === `title_clear_${userId}`) {
      await setActiveTitle(userId, null);
      await interaction.editReply({ content: '✅ Titre retiré.', embeds: [], components: [] });
      collector.stop();
      return;
    }
    if (btn.customId.startsWith(`title_activate_${userId}_`)) {
      const b64 = btn.customId.replace(`title_activate_${userId}_`, '');
      const title = Buffer.from(b64, 'base64').toString('utf8');
      // Retrouver le titre complet
      const match = titles.find(t => Buffer.from(t.title).toString('base64').slice(0, 40) === b64);
      if (!match) return;
      await setActiveTitle(userId, match.title);
      await interaction.editReply({
        content: `✅ Titre **${match.title}** activé ! Il s'affiche maintenant dans ton profil.`,
        embeds: [],
        components: [],
      });
      collector.stop();
    }
  });

  collector.on('end', () => {
    interaction.editReply({ components: [] }).catch(() => {});
  });
}

// ─── /succes classement ───────────────────────────────────────────────────────

async function showClassement(interaction) {
  const now = new Date();
  const monthStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const monthLabel = now.toLocaleString('fr-FR', { month: 'long', year: 'numeric' });

  const { rows: serverAchs } = await pool.query(
    "SELECT * FROM achievements WHERE type='server' ORDER BY id"
  );

  const client = interaction.client;
  const lines = [];

  for (const ach of serverAchs) {
    const { rows: scores } = await pool.query(
      `SELECT guild_id, score FROM server_achievements
       WHERE achievement_key=$1 AND month=$2
       ORDER BY score DESC LIMIT 5`,
      [ach.key, monthStr]
    );

    if (!scores.length) {
      lines.push(`\n${ach.icon} **${ach.name}**\n*Aucun score encore ce mois.*`);
      continue;
    }

    const scoreLines = await Promise.all(scores.map(async (s, i) => {
      let guildName = s.guild_id;
      try {
        const guild = client.guilds.cache.get(s.guild_id) || await client.guilds.fetch(s.guild_id).catch(() => null);
        if (guild) guildName = guild.name;
      } catch {}
      const medal = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣'][i] || `${i + 1}.`;
      return `${medal} **${guildName}** — ${s.score}`;
    }));

    lines.push(`\n${ach.icon} **${ach.name}**\n${scoreLines.join('\n')}`);
  }

  const embed = new EmbedBuilder()
    .setTitle(`🌍 Classement Inter-Serveur — ${monthLabel}`)
    .setColor(0x2ecc71)
    .setDescription(
      lines.join('\n') + '\n\n⏰ *Résultats annoncés le 1er du mois prochain à 20h.*'
    );

  return interaction.editReply({ embeds: [embed] });
}

// ─── EXECUTE ──────────────────────────────────────────────────────────────────

export async function execute(interaction) {
  await interaction.deferReply();
  const player = await getPlayer(interaction.user.id);
  if (!player || !player.class) {
    return interaction.editReply('⚔️ Tu n\'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !');
  }
  const sub = interaction.options.getSubcommand();
  if (sub === 'voir')        return showSucces(interaction);
  if (sub === 'titres')      return showTitres(interaction);
  if (sub === 'classement')  return showClassement(interaction);
}
