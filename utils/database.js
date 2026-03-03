import pg from "pg";
import dotenv from "dotenv";
dotenv.config();

const { Pool } = pg;

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl:
    process.env.NODE_ENV === "production"
      ? { rejectUnauthorized: false }
      : false,
});

export async function initDatabase() {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS players (
        user_id       TEXT PRIMARY KEY,
        username      TEXT NOT NULL,
        class         TEXT NOT NULL DEFAULT 'warrior',
        level         INTEGER NOT NULL DEFAULT 1,
        xp            INTEGER NOT NULL DEFAULT 0,
        xp_next       INTEGER NOT NULL DEFAULT 100,
        hp            INTEGER NOT NULL DEFAULT 100,
        max_hp        INTEGER NOT NULL DEFAULT 100,
        atk           INTEGER NOT NULL DEFAULT 15,
        def           INTEGER NOT NULL DEFAULT 5,
        gold          INTEGER NOT NULL DEFAULT 0,
        monsters_killed INTEGER NOT NULL DEFAULT 0,
        attacks_used  INTEGER NOT NULL DEFAULT 0,
        last_attack_reset TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        equipped_weapon   INTEGER DEFAULT NULL,
        equipped_armor    INTEGER DEFAULT NULL,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS items (
        id          SERIAL PRIMARY KEY,
        name        TEXT NOT NULL,
        type        TEXT NOT NULL CHECK (type IN ('weapon','armor','accessory')),
        rarity      TEXT NOT NULL DEFAULT 'common' CHECK (rarity IN ('common','rare','epic','legendary')),
        atk_bonus   INTEGER NOT NULL DEFAULT 0,
        def_bonus   INTEGER NOT NULL DEFAULT 0,
        hp_bonus    INTEGER NOT NULL DEFAULT 0,
        description TEXT
      );

      CREATE TABLE IF NOT EXISTS inventory (
        id        SERIAL PRIMARY KEY,
        user_id   TEXT NOT NULL REFERENCES players(user_id) ON DELETE CASCADE,
        item_id   INTEGER NOT NULL REFERENCES items(id),
        obtained_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS trade_offers (
        id              SERIAL PRIMARY KEY,
        sender_id       TEXT NOT NULL REFERENCES players(user_id),
        receiver_id     TEXT NOT NULL REFERENCES players(user_id),
        sender_inv_id   INTEGER NOT NULL REFERENCES inventory(id),
        receiver_inv_id INTEGER NOT NULL REFERENCES inventory(id),
        status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined','cancelled','expired')),
        created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        expires_at      TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '10 minutes'
      );

      CREATE TABLE IF NOT EXISTS monsters (
        id      SERIAL PRIMARY KEY,
        name    TEXT NOT NULL,
        emoji   TEXT NOT NULL DEFAULT '👾',
        min_level INTEGER NOT NULL DEFAULT 1,
        hp      INTEGER NOT NULL,
        atk     INTEGER NOT NULL,
        def     INTEGER NOT NULL,
        xp_reward INTEGER NOT NULL,
        gold_min  INTEGER NOT NULL DEFAULT 5,
        gold_max  INTEGER NOT NULL DEFAULT 20,
        loot_chance REAL NOT NULL DEFAULT 0.25,
        image_url   TEXT DEFAULT NULL
      );
    `);

    // Seed items if empty
    const { rows: itemCount } = await client.query(
      "SELECT COUNT(*) FROM items",
    );
    if (parseInt(itemCount[0].count) === 0) {
      await client.query(`
        INSERT INTO items (name, type, rarity, atk_bonus, def_bonus, hp_bonus, description) VALUES
        ('Epee rouillée', 'weapon', 'common', 3, 0, 0, 'Une vieille epee.'),
        ('Dague effilee', 'weapon', 'common', 5, 0, 0, 'Rapide et discrete.'),
        ('Arc de bois', 'weapon', 'common', 4, 0, 0, 'Simple mais efficace.'),
        ('Epee de fer', 'weapon', 'rare', 10, 0, 0, 'Forgee par un artisan.'),
        ('Baton de feu', 'weapon', 'rare', 12, 0, 0, 'Crepite de magie.'),
        ('Lame du Chaos', 'weapon', 'epic', 20, 0, 0, 'Metal maudit.'),
        ('Foudre Eternelle', 'weapon', 'legendary', 35, 0, 0, 'Arme divine.'),
        ('Tunique de cuir', 'armor', 'common', 0, 4, 10, 'Legere et souple.'),
        ('Armure de mailles', 'armor', 'common', 0, 7, 15, 'Protection correcte.'),
        ('Plastron de fer', 'armor', 'rare', 0, 12, 25, 'Solide et intimidante.'),
        ('Robe de Archimage', 'armor', 'rare', 5, 8, 20, 'Tissee de sorts.'),
        ('Armure du Dragon', 'armor', 'epic', 0, 22, 40, 'Ecailles de dragon.'),
        ('Egide Celeste', 'armor', 'legendary', 0, 35, 60, 'Forgee dans les etoiles.');
      `);
    }

    // Seed monsters if empty
    const { rows: monsterCount } = await client.query(
      "SELECT COUNT(*) FROM monsters",
    );
    if (parseInt(monsterCount[0].count) === 0) {
      await client.query(`
        INSERT INTO monsters (name, emoji, min_level, hp, atk, def, xp_reward, gold_min, gold_max, loot_chance) VALUES
        ('Rat des Égouts',      '🐀', 1,  30,  4,  1,  20,  3, 10, 0.15),
        ('Gobelin',             '👺', 1,  50,  7,  2,  35,  5, 15, 0.20),
        ('Loup Sauvage',        '🐺', 1,  65,  9,  3,  50,  8, 20, 0.22),
        ('Squelette',           '💀', 2,  80, 11,  4,  65, 10, 25, 0.25),
        ('Orc Pillard',         '👹', 3, 110, 14,  6,  90, 15, 35, 0.28),
        ('Araignée Géante',     '🕷️', 3, 120, 16,  5, 100, 15, 35, 0.28),
        ('Vampire',             '🧛', 5, 160, 20,  8, 140, 25, 50, 0.32),
        ('Golem de Pierre',     '🗿', 6, 200, 18, 15, 170, 30, 60, 0.35),
        ('Nécromancien',        '🧙', 7, 220, 25, 10, 200, 35, 70, 0.38),
        ('Wyrm des Abysses',    '🐲', 8, 280, 30, 12, 250, 50, 90, 0.40),
        ('Liche Ancienne',      '☠️', 10,350, 38, 18, 320, 70,120, 0.45),
        ('Dragon Rouge',        '🔥', 12,500, 50, 22, 450,100,200, 0.55);
      `);
    }

    console.log("✅ Database initialized");
  } finally {
    client.release();
  }
}
