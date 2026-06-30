import pg from "pg";
import dotenv from "dotenv";
dotenv.config();
import { CLASSES, PROFESSIONS } from "./utils/game.js";

const { Pool } = pg;
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: false } : false,
});

// Audit pré-lancement : CLASS_BASE était une copie figée de CLASSES (utils/game.js)
// qui avait dérivé (warrior 130/18/8 au lieu de 160/22/10, archer atk 20 au lieu
// de 18) — un reset donnait donc des stats DIFFÉRENTES d'un /start classique.
// On lit désormais CLASSES directement pour ne plus jamais désynchroniser les deux.

async function resetAll() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    await client.query("DELETE FROM market_listings").catch(() => {});
    await client.query("DELETE FROM shop_purchases").catch(() => {});
    await client.query("UPDATE trade_offers SET status='cancelled' WHERE status='pending'").catch(() => {});
    await client.query("DELETE FROM inventory");
    await client.query("DELETE FROM fragments").catch(() => {});
    await client.query("DELETE FROM player_materials").catch(() => {});
    await client.query("UPDATE pvp_stats SET wins=0, losses=0, draws=0, points=0, streak=0, updated_at=NOW()").catch(() => {});

    const { rows: players } = await client.query("SELECT user_id, class FROM players");
    console.log(`Resetting ${players.length} players…`);

    for (const { user_id, class: cls } of players) {
      const base = CLASSES[cls]?.base || CLASSES.warrior.base;
      const profession = PROFESSIONS[cls]?.name || null;
      await client.query(`
        UPDATE players SET
          level=1, xp=0, xp_next=100,
          hp=$2, max_hp=$2, atk=$3, def=$4,
          gold=0, monsters_killed=0, attacks_used=0,
          last_attack_reset=NOW(),
          equipped_weapon=NULL, equipped_armor=NULL, equipped_accessory=NULL,
          skill_specs='{}', skill_choices='{}', specialization=NULL, spec_chosen=false,
          profession=$5, craft_level=1, craft_xp=0,
          tutorial_flags='{}',
          last_daily=NULL, last_gold_heal=NULL
        WHERE user_id=$1
      `, [user_id, base.hp, base.atk, base.def, profession]);
    }

    await client.query("COMMIT");
    console.log(`✅ Reset terminé — ${players.length} joueurs remis à zéro.`);
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("❌ Reset échoué :", err);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

resetAll();
