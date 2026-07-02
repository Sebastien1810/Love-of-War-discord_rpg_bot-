import { pool } from './database.js';
import { MASTERY_MULTIPLIERS, getMasteryLevel } from './game.js';

export async function incrementSpellUse(userId, skillId) {
  const result = await pool.query(
    `INSERT INTO spell_mastery (user_id, skill_id, uses, mastery_level)
     VALUES ($1, $2, 1, 1)
     ON CONFLICT (user_id, skill_id)
     DO UPDATE SET uses = spell_mastery.uses + 1
     RETURNING uses`,
    [userId, skillId]
  );
  const uses = parseInt(result.rows[0].uses);
  const newLevel = getMasteryLevel(uses);
  await pool.query(
    'UPDATE spell_mastery SET mastery_level = $1 WHERE user_id = $2 AND skill_id = $3',
    [newLevel + 1, userId, skillId]
  );
  return { uses, level: newLevel };
}

export async function getSpellMastery(userId, skillId) {
  const result = await pool.query(
    'SELECT uses, mastery_level FROM spell_mastery WHERE user_id = $1 AND skill_id = $2',
    [userId, skillId]
  );
  if (!result.rows.length) return { uses: 0, level: 0, multiplier: 1.0 };
  const { uses, mastery_level } = result.rows[0];
  return {
    uses: parseInt(uses),
    level: parseInt(mastery_level) - 1,
    multiplier: MASTERY_MULTIPLIERS[parseInt(mastery_level) - 1] || 1.0,
  };
}

export async function getAllSpellMastery(userId) {
  const result = await pool.query(
    'SELECT skill_id, uses, mastery_level FROM spell_mastery WHERE user_id = $1 ORDER BY uses DESC',
    [userId]
  );
  return result.rows;
}
