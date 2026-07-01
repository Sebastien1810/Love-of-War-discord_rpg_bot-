import { pool } from './database.js';

// ─── XP BONUS INTER-SERVEUR ───────────────────────────────────────────────────
const xpBonusServers = new Map(); // guildId → expiresAt timestamp

export function isXpBonusActive(guildId) {
  if (!guildId) return false;
  const exp = xpBonusServers.get(guildId);
  if (!exp) return false;
  if (Date.now() > exp) { xpBonusServers.delete(guildId); return false; }
  return true;
}

export function setXpBonus(guildId, durationMs = 24 * 3600 * 1000) {
  xpBonusServers.set(guildId, Date.now() + durationMs);
}

// ─── SUCCÈS PERSONNELS ────────────────────────────────────────────────────────

// objectiveType + value :
//   - reach_level, reach_pvp_rank, complete_all_dungeons → value = valeur absolue
//   - tous les autres → value = incrément
export async function checkAndUnlockAchievement(userId, objectiveType, value, guildId, channel) {
  try {
    if (guildId) {
      await pool.query(
        'UPDATE players SET guild_id=$2 WHERE user_id=$1 AND (guild_id IS NULL OR guild_id <> $2)',
        [userId, guildId]
      ).catch(() => {});
    }

    const { rows: achs } = await pool.query(
      "SELECT * FROM achievements WHERE objective_type=$1 AND type='personal'",
      [objectiveType]
    );

    for (const ach of achs) {
      await pool.query(
        `INSERT INTO player_achievements (user_id, achievement_key, progress, unlocked)
         VALUES ($1, $2, 0, false)
         ON CONFLICT (user_id, achievement_key) DO NOTHING`,
        [userId, ach.key]
      );

      const { rows: [pa] } = await pool.query(
        'SELECT * FROM player_achievements WHERE user_id=$1 AND achievement_key=$2',
        [userId, ach.key]
      );
      if (!pa || pa.unlocked) continue;

      const isAbsolute = ['reach_level', 'reach_pvp_rank', 'complete_all_dungeons'].includes(objectiveType);
      const newProgress = isAbsolute ? Math.max(pa.progress, value) : pa.progress + value;

      await pool.query(
        'UPDATE player_achievements SET progress=$1 WHERE user_id=$2 AND achievement_key=$3',
        [newProgress, userId, ach.key]
      );

      if (newProgress >= ach.objective_count) {
        await pool.query(
          "UPDATE player_achievements SET unlocked=true, unlocked_at=NOW() WHERE user_id=$1 AND achievement_key=$2",
          [userId, ach.key]
        );

        if (ach.title_reward) {
          await pool.query(
            `INSERT INTO player_titles (user_id, title, source)
             VALUES ($1, $2, $3)
             ON CONFLICT (user_id, title) DO NOTHING`,
            [userId, ach.title_reward, ach.key]
          );
        }

        if (channel) {
          const line = ach.title_reward
            ? `${ach.icon} **Succès débloqué : ${ach.name}** — ${ach.description}\n🏅 Titre obtenu : **${ach.title_reward}** !`
            : `${ach.icon} **Succès débloqué : ${ach.name}** — ${ach.description}`;
          await channel.send(line).catch(() => {});
        }
      }
    }
  } catch (err) {
    console.error('[ACHIEVEMENTS] checkAndUnlock:', err.message);
  }
}

// Réinitialise le compteur win_no_death si le joueur meurt
export async function resetAchievementProgress(userId, achievementKey) {
  try {
    await pool.query(
      'UPDATE player_achievements SET progress=0 WHERE user_id=$1 AND achievement_key=$2 AND unlocked=false',
      [userId, achievementKey]
    );
  } catch (err) {
    console.error('[ACHIEVEMENTS] resetProgress:', err.message);
  }
}

// ─── SCORES SERVEUR ──────────────────────────────────────────────────────────

export async function updateServerScore(guildId, objectiveType, amount) {
  if (!guildId || !amount) return;
  try {
    const { rows } = await pool.query(
      "SELECT key FROM achievements WHERE objective_type=$1 AND type='server'",
      [objectiveType]
    );
    if (!rows.length) return;
    const achKey = rows[0].key;
    await pool.query(
      `INSERT INTO server_achievements (guild_id, achievement_key, score, month)
       VALUES ($1, $2, $3, to_char(NOW(), 'YYYY-MM'))
       ON CONFLICT (guild_id, achievement_key, month) DO UPDATE SET score = server_achievements.score + $3`,
      [guildId, achKey, amount]
    );
  } catch (err) {
    console.error('[ACHIEVEMENTS] updateServerScore:', err.message);
  }
}

export async function updateServerAvgLevel(guildId) {
  if (!guildId) return;
  try {
    const result = await pool.query(
      'SELECT COALESCE(AVG(level)::integer, 0) as avg FROM players WHERE guild_id=$1',
      [guildId]
    );
    const avg = result.rows[0]?.avg || 0;
    await pool.query(
      `INSERT INTO server_achievements (guild_id, achievement_key, score, month)
       VALUES ($1, 'guild_legends', $2, to_char(NOW(), 'YYYY-MM'))
       ON CONFLICT (guild_id, achievement_key, month) DO UPDATE SET score = $2`,
      [guildId, avg]
    );
  } catch (err) {
    console.error('[ACHIEVEMENTS] updateServerAvgLevel:', err.message);
  }
}

// ─── TITRES ───────────────────────────────────────────────────────────────────

export async function getPlayerTitles(userId) {
  const { rows } = await pool.query(
    `SELECT * FROM player_titles
     WHERE user_id=$1 AND (expires_at IS NULL OR expires_at > NOW())
     ORDER BY is_active DESC, earned_at DESC`,
    [userId]
  );
  return rows;
}

export async function setActiveTitle(userId, title) {
  await pool.query('UPDATE player_titles SET is_active=false WHERE user_id=$1', [userId]);
  await pool.query('UPDATE players SET active_title=$2 WHERE user_id=$1', [userId, title || null]);
  if (title) {
    await pool.query(
      'UPDATE player_titles SET is_active=true WHERE user_id=$1 AND title=$2',
      [userId, title]
    );
  }
}

// ─── CRON MENSUEL ────────────────────────────────────────────────────────────

export async function announceMonthlyWinners(client) {
  const prev = new Date();
  prev.setMonth(prev.getMonth() - 1);
  const monthStr = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;

  const { rows: serverAchs } = await pool.query("SELECT * FROM achievements WHERE type='server'");

  for (const ach of serverAchs) {
    try {
      const { rows: winners } = await pool.query(
        `SELECT guild_id, score FROM server_achievements
         WHERE achievement_key=$1 AND month=$2
         ORDER BY score DESC LIMIT 1`,
        [ach.key, monthStr]
      );
      if (!winners.length || winners[0].score <= 0) continue;
      const { guild_id: guildId, score } = winners[0];

      await pool.query(
        `INSERT INTO server_achievement_winners (guild_id, achievement_key, month, score, reward_title)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT DO NOTHING`,
        [guildId, ach.key, monthStr, score, ach.title_reward]
      ).catch(() => {});

      // Titre temporaire pour tous les joueurs du serveur (30 jours)
      const { rows: players } = await pool.query(
        'SELECT user_id FROM players WHERE guild_id=$1',
        [guildId]
      );
      for (const p of players) {
        await pool.query(
          `INSERT INTO player_titles (user_id, title, source, expires_at)
           VALUES ($1, $2, $3, NOW() + INTERVAL '30 days')
           ON CONFLICT (user_id, title) DO UPDATE SET expires_at = NOW() + INTERVAL '30 days'`,
          [p.user_id, ach.title_reward, ach.key]
        ).catch(() => {});
      }

      // Bonus XP 24h pour ce serveur
      setXpBonus(guildId);

      // Annonce dans le serveur
      try {
        const guild = await client.guilds.fetch(guildId).catch(() => null);
        if (!guild) continue;

        let channel = null;
        const announceId = process.env.ANNOUNCE_CHANNEL_ID;
        if (announceId) channel = await client.channels.fetch(announceId).catch(() => null);
        if (!channel) {
          channel = guild.channels.cache
            .filter(c => c.isTextBased() && guild.members.me?.permissionsIn(c).has('SendMessages'))
            .sort((a, b) => a.position - b.position)
            .first() || null;
        }
        if (channel) {
          const { EmbedBuilder } = await import('discord.js');
          const embed = new EmbedBuilder()
            .setTitle(`🏆 Résultats du mois — ${ach.icon} ${ach.name}`)
            .setColor(0xc9a84c)
            .setDescription([
              `**Votre serveur** remporte la compétition de **${monthStr}** !`,
              `Score : **${score}**`,
              '',
              `🏅 Tous les joueurs reçoivent le titre temporaire : **${ach.title_reward}** (30 jours)`,
              `⚡ Bonus XP **+20%** actif pendant **24 heures** !`,
            ].join('\n'));
          await channel.send({ embeds: [embed] }).catch(() => {});
        }
      } catch (err) {
        console.warn(`[MONTHLY_WINNERS] Annonce guild ${guildId}:`, err.message);
      }
    } catch (err) {
      console.error(`[MONTHLY_WINNERS] ${ach.key}:`, err.message);
    }
  }
  console.log('[MONTHLY_WINNERS] Annonce mensuelle terminée');
}
