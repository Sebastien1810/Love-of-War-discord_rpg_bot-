import { pool } from './database.js';
import { xpForNextLevel, statGainOnLevelUp } from './game.js';

// ─── DATES DE RESET ────────────────────────────────────────────────────────────
function nextMidnight() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + 1);
  return d;
}

function nextMondayMidnight() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  const day = d.getDay(); // 0=dim .. 6=sam, 1=lun
  let add = (8 - day) % 7;
  if (add === 0) add = 7;
  d.setDate(d.getDate() + add);
  return d;
}

// ─── ASSIGNATION — une seule quête active par type ────────────────────────────
async function assignQuest(userId, type, expiresAt) {
  const { rows: active } = await pool.query(
    `SELECT id FROM player_quests WHERE user_id=$1 AND quest_type=$2 AND expires_at > NOW() LIMIT 1`,
    [userId, type],
  );
  if (active.length) return null;

  const { rows: pickRows } = await pool.query(
    `SELECT id FROM quests WHERE type=$1 ORDER BY RANDOM() LIMIT 1`,
    [type],
  );
  if (!pickRows.length) return null;

  const { rows: inserted } = await pool.query(
    `INSERT INTO player_quests (user_id, quest_id, quest_type, expires_at) VALUES ($1,$2,$3,$4) RETURNING id`,
    [userId, pickRows[0].id, type, expiresAt],
  );
  return inserted[0].id;
}

export async function assignDailyQuest(userId) {
  return assignQuest(userId, 'daily', nextMidnight());
}

export async function assignWeeklyQuest(userId) {
  return assignQuest(userId, 'weekly', nextMondayMidnight());
}

// Appelé à la première action du joueur — assigne ce qui manque, ne fait rien si déjà à jour.
export async function ensurePlayerQuests(userId) {
  const { rows } = await pool.query('SELECT 1 FROM players WHERE user_id=$1', [userId]);
  if (!rows.length) return;
  await assignDailyQuest(userId);
  await assignWeeklyQuest(userId);
}

// ─── LECTURE ───────────────────────────────────────────────────────────────────
export async function getActiveQuests(userId) {
  const { rows } = await pool.query(
    `SELECT pq.id, pq.quest_type, pq.progress, pq.progress_data, pq.completed, pq.claimed, pq.expires_at,
            q.name, q.description, q.objective_type, q.objective_count, q.reward_gold, q.reward_xp, q.reward_fragments
     FROM player_quests pq JOIN quests q ON q.id = pq.quest_id
     WHERE pq.user_id=$1 AND pq.expires_at > NOW()
     ORDER BY pq.assigned_at DESC`,
    [userId],
  );
  return {
    daily: rows.find(r => r.quest_type === 'daily') || null,
    weekly: rows.find(r => r.quest_type === 'weekly') || null,
  };
}

// ─── PROGRESSION ────────────────────────────────────────────────────────────────
// Incrémente toutes les quêtes actives (daily ET weekly) dont l'objectif correspond.
// Retourne la liste de celles qui viennent de passer à "completed".
export async function incrementQuestProgress(userId, objectiveType, amount = 1) {
  const { rows } = await pool.query(
    `SELECT pq.id, pq.quest_type, pq.progress, q.objective_count, q.name
     FROM player_quests pq JOIN quests q ON q.id = pq.quest_id
     WHERE pq.user_id=$1 AND pq.expires_at > NOW() AND pq.completed = false AND q.objective_type = $2`,
    [userId, objectiveType],
  );
  const completions = [];
  for (const row of rows) {
    const newProgress = Math.min(row.objective_count, row.progress + amount);
    const justCompleted = newProgress >= row.objective_count;
    await pool.query('UPDATE player_quests SET progress=$1, completed=$2 WHERE id=$3', [newProgress, justCompleted, row.id]);
    if (justCompleted) completions.push({ type: row.quest_type, name: row.name });
  }
  return completions;
}

// Quêtes "X combats sans mourir" — la mort remet le compteur à 0 (sans toucher aux autres quêtes).
export async function resetNoDeathProgress(userId) {
  await pool.query(
    `UPDATE player_quests pq SET progress=0
     FROM quests q
     WHERE pq.quest_id = q.id AND pq.user_id=$1 AND pq.expires_at > NOW() AND pq.completed = false AND q.objective_type='win_no_death'`,
    [userId],
  );
}

// Quêtes "explorer N zones" — mémorise les zones distinctes déjà visitées dans progress_data.
export async function trackZoneExplored(userId, zoneKey) {
  if (!zoneKey) return [];
  const { rows } = await pool.query(
    `SELECT pq.id, pq.quest_type, pq.progress_data, q.objective_count, q.name
     FROM player_quests pq JOIN quests q ON q.id = pq.quest_id
     WHERE pq.user_id=$1 AND pq.expires_at > NOW() AND pq.completed = false AND q.objective_type='explore_zones'`,
    [userId],
  );
  const completions = [];
  for (const row of rows) {
    const visited = new Set(row.progress_data?.zones || []);
    visited.add(zoneKey);
    const zones = [...visited];
    const newProgress = zones.length;
    const justCompleted = newProgress >= row.objective_count;
    await pool.query(
      'UPDATE player_quests SET progress=$1, completed=$2, progress_data=$3 WHERE id=$4',
      [newProgress, justCompleted, JSON.stringify({ zones }), row.id],
    );
    if (justCompleted) completions.push({ type: row.quest_type, name: row.name });
  }
  return completions;
}

// Envoie le message de complétion dans le channel de combat — jamais bloquant.
export async function announceQuestCompletions(channel, completions) {
  if (!channel || !completions?.length) return;
  for (const c of completions) {
    await channel.send(`🎉 Quête complétée : **${c.name}** ! Utilise \`/quetes\` pour réclamer ta récompense.`).catch(() => {});
  }
}

// ─── RÉCLAMATION ────────────────────────────────────────────────────────────────
export async function claimQuest(userId, playerQuestId) {
  const { rows } = await pool.query(
    `SELECT pq.id, pq.completed, pq.claimed, q.name, q.reward_gold, q.reward_xp, q.reward_fragments
     FROM player_quests pq JOIN quests q ON q.id = pq.quest_id
     WHERE pq.id=$1 AND pq.user_id=$2`,
    [playerQuestId, userId],
  );
  const pq = rows[0];
  if (!pq || !pq.completed || pq.claimed) return null;

  await pool.query('UPDATE player_quests SET claimed=true WHERE id=$1', [pq.id]);

  if (pq.reward_gold > 0) {
    await pool.query('UPDATE players SET gold=gold+$1 WHERE user_id=$2', [pq.reward_gold, userId]);
  }
  if (pq.reward_fragments > 0) {
    await pool.query(
      `INSERT INTO fragments (user_id, amount) VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET amount=fragments.amount+$2`,
      [userId, pq.reward_fragments],
    );
  }

  let leveledUp = false, newLevel = null;
  if (pq.reward_xp > 0) {
    const { rows: pRows } = await pool.query('SELECT * FROM players WHERE user_id=$1', [userId]);
    const player = pRows[0];
    let { xp, xp_next, level, atk, def, max_hp } = player;
    xp += pq.reward_xp;
    const gains = statGainOnLevelUp(player.class);
    while (xp >= xp_next) {
      xp -= xp_next;
      level++;
      xp_next = xpForNextLevel(level);
      atk += gains.atk;
      def += gains.def;
      max_hp += gains.hp;
      leveledUp = true;
      newLevel = level;
    }
    await pool.query(
      'UPDATE players SET xp=$1::integer, xp_next=$2::integer, level=$3::integer, atk=$4::integer, def=$5::integer, max_hp=$6::integer WHERE user_id=$7',
      [xp, xp_next, level, atk, def, max_hp, userId],
    );
  }

  return { name: pq.name, gold: pq.reward_gold, xp: pq.reward_xp, fragments: pq.reward_fragments, leveledUp, newLevel };
}
