import pg from "pg";
import dotenv from "dotenv";
dotenv.config();

const { Pool } = pg;
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: false } : false,
});

const CLASS_BASE = {
  warrior: { hp: 130, atk: 18, def: 8 },
  mage:    { hp: 90,  atk: 25, def: 4 },
  archer:  { hp: 110, atk: 20, def: 6 },
};

async function resetAll() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    await client.query("DELETE FROM market_listings").catch(() => {});
    await client.query("DELETE FROM shop_purchases").catch(() => {});
    await client.query("UPDATE trade_offers SET status='cancelled' WHERE status='pending'").catch(() => {});
    await client.query("DELETE FROM inventory");
    await client.query("DELETE FROM fragments").catch(() => {});

    const { rows: players } = await client.query("SELECT user_id, class FROM players");
    console.log(`Resetting ${players.length} players…`);

    for (const { user_id, class: cls } of players) {
      const base = CLASS_BASE[cls] || CLASS_BASE.warrior;
      await client.query(`
        UPDATE players SET
          level=1, xp=0, xp_next=100,
          hp=$2, max_hp=$2, atk=$3, def=$4,
          gold=0, monsters_killed=0, attacks_used=0,
          last_attack_reset=NOW(),
          equipped_weapon=NULL, equipped_armor=NULL, equipped_accessory=NULL,
          skill_specs='{}', specialization=NULL, spec_chosen=false,
          last_daily=NULL, last_gold_heal=NULL
        WHERE user_id=$1
      `, [user_id, base.hp, base.atk, base.def]);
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
