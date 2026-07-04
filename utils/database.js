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

// ─── ROLL STATS AU DROP ────────────────────────────────────────────────────────
const ROLL_RANGES = {
  common:    { min: 0.7, max: 1.0 },
  rare:      { min: 0.8, max: 1.2 },
  epic:      { min: 0.9, max: 1.4 },
  legendary: { min: 1.0, max: 1.8 },
};

export function rollItemStats(item) {
  const range = ROLL_RANGES[item.rarity] || ROLL_RANGES.common;
  const mult = range.min + Math.random() * (range.max - range.min);
  return {
    rolled_atk:
      item.atk_bonus > 0 ? Math.max(1, Math.round(item.atk_bonus * mult)) : 0,
    rolled_def:
      item.def_bonus > 0 ? Math.max(1, Math.round(item.def_bonus * mult)) : 0,
    rolled_hp:
      item.hp_bonus > 0 ? Math.max(1, Math.round(item.hp_bonus * mult)) : 0,
    rolled_effect_val:
      item.effect_1_val > 0
        ? Math.max(1, Math.round(item.effect_1_val * mult))
        : null,
  };
}

export async function initDatabase() {
  const client = await pool.connect();
  try {
    // ─── TABLES PRINCIPALES ────────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS players (
        user_id             TEXT PRIMARY KEY,
        username            TEXT NOT NULL,
        class               TEXT NOT NULL DEFAULT 'warrior',
        level               INTEGER NOT NULL DEFAULT 1,
        xp                  INTEGER NOT NULL DEFAULT 0,
        xp_next             INTEGER NOT NULL DEFAULT 100,
        hp                  INTEGER NOT NULL DEFAULT 100,
        max_hp              INTEGER NOT NULL DEFAULT 100,
        atk                 INTEGER NOT NULL DEFAULT 15,
        def                 INTEGER NOT NULL DEFAULT 5,
        gold                INTEGER NOT NULL DEFAULT 0,
        monsters_killed     INTEGER NOT NULL DEFAULT 0,
        attacks_used        INTEGER NOT NULL DEFAULT 0,
        last_attack_reset   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        equipped_weapon     INTEGER DEFAULT NULL,
        equipped_armor      INTEGER DEFAULT NULL,
        equipped_accessory  INTEGER DEFAULT NULL,
        country             TEXT DEFAULT NULL,
        created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS items (
        id            SERIAL PRIMARY KEY,
        name          TEXT NOT NULL,
        type          TEXT NOT NULL CHECK (type IN ('weapon','armor','accessory')),
        rarity        TEXT NOT NULL DEFAULT 'common' CHECK (rarity IN ('common','rare','epic','legendary')),
        atk_bonus     INTEGER NOT NULL DEFAULT 0,
        def_bonus     INTEGER NOT NULL DEFAULT 0,
        hp_bonus      INTEGER NOT NULL DEFAULT 0,
        effect_1      TEXT DEFAULT NULL,
        effect_1_val  INTEGER DEFAULT NULL,
        effect_2      TEXT DEFAULT NULL,
        effect_2_val  INTEGER DEFAULT NULL,
        effect_3      TEXT DEFAULT NULL,
        effect_3_val  INTEGER DEFAULT NULL,
        zone_key      TEXT DEFAULT NULL,
        description   TEXT
      );

      CREATE TABLE IF NOT EXISTS inventory (
        id                SERIAL PRIMARY KEY,
        user_id           TEXT NOT NULL REFERENCES players(user_id) ON DELETE CASCADE,
        item_id           INTEGER NOT NULL REFERENCES items(id),
        rolled_atk        INTEGER NOT NULL DEFAULT 0,
        rolled_def        INTEGER NOT NULL DEFAULT 0,
        rolled_hp         INTEGER NOT NULL DEFAULT 0,
        rolled_effect_val INTEGER DEFAULT NULL,
        obtained_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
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
        id              SERIAL PRIMARY KEY,
        name            TEXT NOT NULL,
        emoji           TEXT NOT NULL DEFAULT '👾',
        zone_key        TEXT NOT NULL DEFAULT 'forest',
        min_level       INTEGER NOT NULL DEFAULT 1,
        hp              INTEGER NOT NULL,
        atk             INTEGER NOT NULL,
        def             INTEGER NOT NULL,
        xp_reward       INTEGER NOT NULL,
        gold_min        INTEGER NOT NULL DEFAULT 5,
        gold_max        INTEGER NOT NULL DEFAULT 20,
        loot_chance     REAL NOT NULL DEFAULT 0.25,
        trait           TEXT NOT NULL DEFAULT 'none',
        skill_name      TEXT DEFAULT NULL,
        skill_emoji     TEXT DEFAULT NULL,
        skill_dmg_mult  REAL DEFAULT NULL,
        skill_cooldown  INTEGER DEFAULT NULL
      );

      -- ─── TABLES ÉCONOMIE (manquantes) ─────────────────────────────────────
      CREATE TABLE IF NOT EXISTS fragments (
        user_id TEXT PRIMARY KEY REFERENCES players(user_id) ON DELETE CASCADE,
        amount  INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS shop_daily (
        id         SERIAL PRIMARY KEY,
        item_id    INTEGER NOT NULL REFERENCES items(id),
        shop_date  DATE NOT NULL DEFAULT CURRENT_DATE,
        slot       INTEGER NOT NULL DEFAULT 1,
        price_gold INTEGER NOT NULL DEFAULT 100
      );

      CREATE TABLE IF NOT EXISTS shop_purchases (
        id        SERIAL PRIMARY KEY,
        user_id   TEXT NOT NULL REFERENCES players(user_id) ON DELETE CASCADE,
        shop_id   INTEGER NOT NULL REFERENCES shop_daily(id),
        bought_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS market_listings (
        id          SERIAL PRIMARY KEY,
        seller_id   TEXT NOT NULL REFERENCES players(user_id) ON DELETE CASCADE,
        inv_id      INTEGER NOT NULL REFERENCES inventory(id) ON DELETE CASCADE,
        price_gold  INTEGER DEFAULT NULL,
        price_frags INTEGER DEFAULT NULL,
        listed_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        expires_at  TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '10 hours'
      );

      CREATE TABLE IF NOT EXISTS zones (
        id        SERIAL PRIMARY KEY,
        key       TEXT UNIQUE NOT NULL,
        name      TEXT NOT NULL,
        emoji     TEXT NOT NULL DEFAULT '🗺️',
        min_level INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS pvp_stats (
        user_id TEXT PRIMARY KEY REFERENCES players(user_id) ON DELETE CASCADE,
        wins    INTEGER NOT NULL DEFAULT 0,
        losses  INTEGER NOT NULL DEFAULT 0,
        draws   INTEGER NOT NULL DEFAULT 0,
        points  INTEGER NOT NULL DEFAULT 0,
        streak  INTEGER NOT NULL DEFAULT 0,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS pvp_history (
        id               SERIAL PRIMARY KEY,
        challenger_id    TEXT NOT NULL REFERENCES players(user_id) ON DELETE CASCADE,
        defender_id      TEXT NOT NULL REFERENCES players(user_id) ON DELETE CASCADE,
        winner_id        TEXT REFERENCES players(user_id) ON DELETE SET NULL,
        mise             INTEGER NOT NULL DEFAULT 0,
        points_exchanged INTEGER NOT NULL DEFAULT 0,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      -- ─── GROUPES ──────────────────────────────────────────────────────────────
      CREATE TABLE IF NOT EXISTS groups (
        id          SERIAL PRIMARY KEY,
        leader_id   TEXT,
        invite_code VARCHAR(8) UNIQUE,
        status      VARCHAR(20) DEFAULT 'idle',
        created_at  TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS group_members (
        id         SERIAL PRIMARY KEY,
        group_id   INTEGER REFERENCES groups(id) ON DELETE CASCADE,
        user_id    TEXT UNIQUE,
        username   VARCHAR(100),
        joined_at  TIMESTAMP DEFAULT NOW()
      );

      -- ─── DONJONS ──────────────────────────────────────────────────────────────
      CREATE TABLE IF NOT EXISTS dungeons (
        id         SERIAL PRIMARY KEY,
        name       VARCHAR(100),
        zone_key   VARCHAR(20),
        boss_name  VARCHAR(100),
        boss_hp    INTEGER,
        boss_atk   INTEGER,
        boss_def   INTEGER,
        created_at TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS dungeon_cooldowns (
        user_id    TEXT,
        dungeon_id INTEGER REFERENCES dungeons(id),
        last_completed TIMESTAMP,
        PRIMARY KEY(user_id, dungeon_id)
      );

      CREATE TABLE IF NOT EXISTS npc_adventurers (
        id                SERIAL PRIMARY KEY,
        npc_id            VARCHAR(20) UNIQUE NOT NULL,
        name              VARCHAR(50) NOT NULL,
        class             VARCHAR(20) NOT NULL DEFAULT 'warrior',
        specialization    VARCHAR(30) DEFAULT NULL,
        level             INTEGER NOT NULL DEFAULT 1,
        xp                INTEGER NOT NULL DEFAULT 0,
        hp                INTEGER NOT NULL DEFAULT 130,
        max_hp            INTEGER NOT NULL DEFAULT 130,
        atk               INTEGER NOT NULL DEFAULT 18,
        def               INTEGER NOT NULL DEFAULT 8,
        gold              INTEGER NOT NULL DEFAULT 0,
        equipped_weapon   INTEGER DEFAULT NULL REFERENCES items(id),
        equipped_armor    INTEGER DEFAULT NULL REFERENCES items(id),
        equipped_accessory INTEGER DEFAULT NULL REFERENCES items(id),
        last_farm         TIMESTAMPTZ DEFAULT NULL,
        farm_count        INTEGER NOT NULL DEFAULT 0,
        kills             INTEGER NOT NULL DEFAULT 0,
        deaths            INTEGER NOT NULL DEFAULT 0,
        win_streak        INTEGER NOT NULL DEFAULT 0,
        current_streak    INTEGER NOT NULL DEFAULT 0,
        last_death        TIMESTAMPTZ DEFAULT NULL,
        created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    await client.query(`
      INSERT INTO npc_adventurers (npc_id, name, class, hp, max_hp, atk, def)
      VALUES
        ('aldric', 'Aldric le Vagabond', 'warrior', 130, 130, 18, 8),
        ('seila',  'Seïla la Rôdeuse',   'archer',  110, 110, 20, 6),
        ('morvyn', 'Morvyn le Proscrit', 'mage',     90,  90, 25, 4)
      ON CONFLICT (npc_id) DO NOTHING
    `);

    // ─── COLONNES MANQUANTES (ajout idempotent) ────────────────────────────────
    await client.query(`
      ALTER TABLE players ADD COLUMN IF NOT EXISTS skill_specs       JSONB       DEFAULT '{}';
      ALTER TABLE players ADD COLUMN IF NOT EXISTS skill_choices     JSONB       DEFAULT '{}';
      ALTER TABLE players ADD COLUMN IF NOT EXISTS specialization    VARCHAR     DEFAULT NULL;
      ALTER TABLE players ADD COLUMN IF NOT EXISTS spec_chosen       BOOLEAN     DEFAULT false;
      ALTER TABLE players ADD COLUMN IF NOT EXISTS last_daily        TIMESTAMPTZ DEFAULT NULL;
      ALTER TABLE players ADD COLUMN IF NOT EXISTS last_gold_heal    TIMESTAMPTZ DEFAULT NULL;
      ALTER TABLE players ADD COLUMN IF NOT EXISTS last_free_heal    DATE        DEFAULT NULL;
      ALTER TABLE players ADD COLUMN IF NOT EXISTS last_zoltan_nego  DATE        DEFAULT NULL;
      ALTER TABLE players ADD COLUMN IF NOT EXISTS profession        VARCHAR(50) DEFAULT NULL;
      ALTER TABLE players ADD COLUMN IF NOT EXISTS craft_level       INTEGER     DEFAULT 1;
      ALTER TABLE players ADD COLUMN IF NOT EXISTS craft_xp          INTEGER     DEFAULT 0;
      ALTER TABLE monsters ADD COLUMN IF NOT EXISTS is_named         BOOLEAN     DEFAULT false;
      ALTER TABLE monsters ADD COLUMN IF NOT EXISTS monster_level    INTEGER     DEFAULT 1;
      ALTER TABLE monsters ADD COLUMN IF NOT EXISTS monster_xp       INTEGER     DEFAULT 0;
      ALTER TABLE items    ADD COLUMN IF NOT EXISTS zone_key         TEXT        DEFAULT NULL;
      ALTER TABLE items    ADD COLUMN IF NOT EXISTS class_restriction VARCHAR(50) DEFAULT NULL;
      ALTER TABLE players  ADD COLUMN IF NOT EXISTS tutorial_flags   JSONB       DEFAULT '{}';
      ALTER TABLE players  ADD COLUMN IF NOT EXISTS free_heal_count  INTEGER     DEFAULT 0;
      ALTER TABLE inventory ADD COLUMN IF NOT EXISTS quantity        INTEGER     NOT NULL DEFAULT 1;
    `);

    // ─── /adminreset — permet class=NULL le temps que le joueur refasse /start ─
    await client.query(`ALTER TABLE players ALTER COLUMN class DROP NOT NULL;`);

    // ─── ITEMS — autoriser le type 'consumable' (potions) ─────────────────────
    await client.query(`
      ALTER TABLE items DROP CONSTRAINT IF EXISTS items_type_check;
      ALTER TABLE items ADD CONSTRAINT items_type_check CHECK (type IN ('weapon','armor','accessory','consumable'));
    `);

    // ─── MIGRATION MÉTIERS — assigne profession aux joueurs existants ─────────
    await client.query(`
      UPDATE players SET
        profession = CASE
          WHEN specialization = 'paladin'      THEN 'Forgeron Sacré'
          WHEN specialization = 'berserker'    THEN 'Forgeron de Sang'
          WHEN specialization = 'dk'           THEN 'Forgeron des Ténèbres'
          WHEN specialization = 'necro'        THEN 'Nécro-Enchanteur'
          WHEN specialization = 'elementalist' THEN 'Enchanteur Élémentaire'
          WHEN specialization = 'bard'         THEN 'Enchanteur Harmonique'
          WHEN specialization = 'assassin'     THEN 'Artificier des Ombres'
          WHEN specialization = 'ranger'       THEN 'Artificier Naturel'
          WHEN specialization = 'bounty'       THEN 'Artificier de Chasse'
          WHEN specialization = 'forgeur'      THEN 'Ingénieur de Combat'
          WHEN class = 'warrior'               THEN 'Forgeron de Guerre'
          WHEN class = 'mage'                  THEN 'Enchanteur'
          WHEN class = 'archer'                THEN 'Artificier'
          ELSE profession
        END,
        craft_level = COALESCE(NULLIF(craft_level, 0), 1),
        craft_xp    = COALESCE(craft_xp, 0)
      WHERE profession IS NULL OR craft_level IS NULL OR craft_level = 0
    `);

    // ─── TABLES MÉTIERS ───────────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS materials (
        id             SERIAL PRIMARY KEY,
        name           VARCHAR(100) UNIQUE,
        monster_source VARCHAR(100),
        rarity         VARCHAR(20) DEFAULT 'common',
        description    TEXT
      );

      CREATE TABLE IF NOT EXISTS player_materials (
        id          SERIAL PRIMARY KEY,
        user_id     TEXT,
        material_id INTEGER REFERENCES materials(id),
        quantity    INTEGER DEFAULT 0,
        UNIQUE(user_id, material_id)
      );

      CREATE TABLE IF NOT EXISTS craft_recipes (
        id             SERIAL PRIMARY KEY,
        name           VARCHAR(100),
        result_item_id INTEGER REFERENCES items(id),
        profession     VARCHAR(50),
        level_required INTEGER DEFAULT 1,
        materials      JSONB,
        description    TEXT
      );
    `);

    // ─── SEED MATÉRIAUX ────────────────────────────────────────────────────────
    await client.query(`
      INSERT INTO materials (name, monster_source, rarity, description) VALUES
        ('Croc de Gobelin',    'Gobelin',          'common',    'Une dent acérée arrachée à un gobelin'),
        ('Toile Venimeuse',    'Araignée Géante',  'common',    'Fil de soie imbibé de venin'),
        ('Essence Spectrale',  'Fantôme',          'rare',      'Résidu éthéré d''un esprit dissous'),
        ('Os Maudit',          'Squelette',        'common',    'Os imprégné de magie noire'),
        ('Peau de Troll',      'Troll des Cavernes','rare',     'Peau régénérante d''un troll'),
        ('Acier Maudit',       'Chevalier Noir',   'rare',      'Métal forgé dans les ténèbres'),
        ('Écaille de Dragon',  'Dragon Rouge',     'epic',      'Écaille iridescente d''un dragon'),
        ('Corne de Démon',     'Archidémon',       'epic',      'Corne imprégnée d''énergie démoniaque'),
        ('Cristal d''Âme',     'Liche Ancienne',   'legendary', 'Cristal contenant une âme emprisonnée'),
        ('Fragment du Vide',   'Seigneur du Néant','legendary', 'Éclat de néant pur')
      ON CONFLICT (name) DO NOTHING;
    `);

    // Migrer zone_min → zone_key si zone_key est vide
    await client.query(`
      UPDATE items SET zone_key = zone_min WHERE zone_key IS NULL AND zone_min IS NOT NULL
    `).catch(() => {});

    // ─── SEED ITEMS ────────────────────────────────────────────────────────────
    const { rows: ic } = await client.query("SELECT COUNT(*) FROM items");
    if (parseInt(ic[0].count) === 0) {
      await client.query(`
        INSERT INTO items (name, type, rarity, atk_bonus, def_bonus, hp_bonus, effect_1, effect_1_val, zone_key) VALUES
        ('Épée Rouillée','weapon','common',3,0,0,NULL,NULL,'forest'),
        ('Dague Émoussée','weapon','common',4,0,0,NULL,NULL,'forest'),
        ('Arc de Bois','weapon','common',3,0,0,NULL,NULL,'forest'),
        ('Gourdin Clouté','weapon','common',5,0,0,NULL,NULL,'forest'),
        ('Hache Rouillée','weapon','common',4,0,0,NULL,NULL,'forest'),
        ('Épée de Fer','weapon','rare',10,0,0,'crit_bonus',5,'ruins'),
        ('Bâton de Feu','weapon','rare',12,0,0,'ignore_def',8,'ruins'),
        ('Arc Long','weapon','rare',9,0,0,'crit_bonus',8,'ruins'),
        ('Hache de Guerre','weapon','rare',13,0,0,NULL,NULL,'ruins'),
        ('Dague du Serpent','weapon','rare',8,0,0,'poison',6,'ruins'),
        ('Lame du Chaos','weapon','epic',20,0,0,'ignore_def',20,'mines'),
        ('Bâton des Tempêtes','weapon','epic',22,0,0,'crit_bonus',15,'mines'),
        ('Arc du Chasseur','weapon','epic',18,0,0,'lifesteal',12,'castle'),
        ('Faux Maudite','weapon','epic',25,0,0,'poison',15,'castle'),
        ('Marteau de Guerre','weapon','epic',23,0,0,'ignore_def',25,'castle'),
        ('Foudre Éternelle','weapon','legendary',35,0,0,'crit_bonus',25,'dragon'),
        ('Lame du Destin','weapon','legendary',40,0,0,'ignore_def',35,'dragon'),
        ('Bâton du Néant','weapon','legendary',38,0,0,'lifesteal',20,'dragon'),
        ('Arc de Lumière','weapon','legendary',33,0,0,'enrage_self',30,'dragon'),
        ('Épée du Roi Démon','weapon','legendary',45,0,0,'poison',25,'dragon'),
        ('Tunique de Cuir','armor','common',0,4,10,NULL,NULL,'forest'),
        ('Bouclier de Bois','armor','common',0,5,5,NULL,NULL,'forest'),
        ('Robe de Novice','armor','common',0,3,15,NULL,NULL,'forest'),
        ('Jambières de Cuir','armor','common',0,4,8,NULL,NULL,'forest'),
        ('Armure de Mailles','armor','rare',0,12,25,'thorns',8,'ruins'),
        ('Plastron de Fer','armor','rare',0,14,20,NULL,NULL,'ruins'),
        ('Robe d''Archimage','armor','rare',5,8,30,NULL,NULL,'ruins'),
        ('Cape de l''Ombre','armor','rare',0,10,20,'absorb',10,'ruins'),
        ('Armure du Dragon','armor','epic',0,22,40,'thorns',15,'castle'),
        ('Robe des Arcanes','armor','epic',8,15,35,'regen',12,'castle'),
        ('Cuirasse de Guerre','armor','epic',0,25,45,'absorb',20,'castle'),
        ('Manteau du Spectre','armor','epic',0,18,50,'thorns',18,'castle'),
        ('Égide Céleste','armor','legendary',0,35,60,'absorb',35,'dragon'),
        ('Armure du Néant','armor','legendary',0,40,70,'thorns',30,'dragon'),
        ('Robe de l''Éternité','armor','legendary',10,30,80,'regen',25,'dragon'),
        ('Bouclier Sacré','armor','legendary',0,45,65,'absorb',40,'dragon'),
        ('Anneau de Cuivre','accessory','common',2,2,5,NULL,NULL,'forest'),
        ('Amulette Usée','accessory','common',0,0,15,NULL,NULL,'forest'),
        ('Bague Terne','accessory','common',3,0,0,NULL,NULL,'forest'),
        ('Anneau de Vigueur','accessory','rare',0,5,20,'regen',8,'ruins'),
        ('Amulette de Sang','accessory','rare',5,0,0,'lifesteal',8,'ruins'),
        ('Bague du Critique','accessory','rare',0,0,0,'crit_bonus',10,'ruins'),
        ('Talisman de Pierre','accessory','rare',0,8,15,'thorns',6,'ruins'),
        ('Anneau du Chaos','accessory','epic',8,8,20,'lifesteal',15,'castle'),
        ('Amulette Maudite','accessory','epic',0,0,0,'crit_bonus',20,'castle'),
        ('Pierre de Frénésie','accessory','epic',0,0,0,'enrage_self',25,'castle'),
        ('Talisman du Vampire','accessory','epic',10,0,0,'lifesteal',20,'castle'),
        ('Œil du Dragon','accessory','legendary',15,15,30,'lifesteal',25,'dragon'),
        ('Anneau de l''Abysse','accessory','legendary',0,0,0,'crit_bonus',30,'dragon'),
        ('Cœur de Liche','accessory','legendary',0,20,50,'regen',30,'dragon'),
        ('Sceau du Roi Démon','accessory','legendary',20,0,0,'enrage_self',40,'dragon');
      `);
    }

    // ─── SEED MONSTERS ─────────────────────────────────────────────────────────
    const { rows: mc } = await client.query("SELECT COUNT(*) FROM monsters");
    if (parseInt(mc[0].count) === 0) {
      await client.query(`
        INSERT INTO monsters (name,emoji,zone_key,min_level,hp,atk,def,xp_reward,gold_min,gold_max,loot_chance,trait,skill_name,skill_emoji,skill_dmg_mult,skill_cooldown) VALUES
        ('Rat des Égouts','🐀','forest',1,35,8,1,20,3,10,0.20,'none',NULL,NULL,NULL,NULL),
        ('Gobelin','👺','forest',1,55,12,2,35,5,15,0.25,'gold_steal',NULL,NULL,NULL,NULL),
        ('Loup Sauvage','🐺','forest',1,70,15,3,50,8,20,0.25,'double_attack',NULL,NULL,NULL,NULL),
        ('Bandit','🗡️','forest',2,80,14,4,60,8,22,0.25,'none','Coup Bas','🗡️',1.5,3),
        ('Squelette','💀','forest',2,90,16,5,70,10,25,0.28,'high_def',NULL,NULL,NULL,NULL),
        ('Sanglier Enragé','🐗','forest',3,110,18,4,85,12,28,0.28,'atk_growth','Charge','💨',1.8,3),
        ('Orc Pillard','👹','ruins',4,140,22,7,110,15,35,0.30,'enrage','Rage Bestiale','😡',2.0,4),
        ('Araignée Géante','🕷️','ruins',4,130,20,5,100,15,35,0.30,'atk_reduce','Venin Mortel','🕸️',1.3,3),
        ('Fantôme','👻','ruins',5,150,25,8,130,20,40,0.32,'def_reduce',NULL,NULL,NULL,NULL),
        ('Minotaure','🐂','ruins',5,180,28,9,150,22,45,0.32,'double_attack','Piétinement','🐾',1.6,4),
        ('Sorcière','🧙','ruins',6,160,30,6,160,25,50,0.35,'atk_growth','Malédiction','🔮',1.7,3),
        ('Vampire','🧛','mines',7,200,32,9,180,30,60,0.35,'lifesteal','Morsure Profonde','🩸',1.8,3),
        ('Golem de Pierre','🗿','mines',7,260,28,18,200,35,65,0.38,'def_growth',NULL,NULL,NULL,NULL),
        ('Nécromancien','💀','mines',8,240,38,11,220,38,75,0.38,'resurrection','Drain d''Âme','💜',1.5,4),
        ('Troll des Cavernes','👾','mines',8,300,30,15,240,40,80,0.40,'atk_growth','Coup de Masse','🪨',2.0,4),
        ('Manticore','🦁','mines',9,280,42,13,260,45,90,0.40,'double_attack','Griffes','🦎',1.6,3),
        ('Chevalier Noir','🗡️','castle',10,350,45,20,300,60,110,0.42,'counter','Frappe d''Élite','⚔️',2.2,4),
        ('Liche Ancienne','☠️','castle',10,380,48,18,320,65,120,0.45,'resurrection','Nova de Mort','💀',2.0,3),
        ('Banshee','👤','castle',11,320,52,14,340,68,125,0.45,'def_reduce','Cri de la Mort','😱',1.9,3),
        ('Wyrm des Abysses','🐲','castle',12,450,50,16,380,75,140,0.48,'fire_breath','Morsure','🦷',1.7,3),
        ('Géant de Givre','❄️','castle',14,520,46,25,420,85,155,0.50,'atk_growth','Avalanche','🌨️',2.1,4),
        ('Gardien des Flammes','🔥','dragon',15,580,58,22,480,100,180,0.52,'fire_breath','Flammes Éternelles','🔥',2.5,3),
        ('Dragon Rouge','🐉','dragon',15,700,65,25,550,120,220,0.55,'fire_breath','Souffle Dévastateur','🔥',3.0,3),
        ('Dragon de l''Ombre','🌑','dragon',17,750,70,28,600,130,240,0.55,'def_reduce','Déchirure des Ombres','🌑',2.8,3),
        ('Hydre','🐍','dragon',18,820,60,30,650,140,260,0.58,'resurrection','Triple Morsure','💚',2.2,2),
        ('Dragon Ancien','👑','dragon',20,999,80,35,800,160,300,0.60,'fire_breath','Extinction','☄️',3.5,3);
      `);
    }

    // ─── COLONNES COMBAT MANQUANTES ───────────────────────────────────────────
    await client.query(`
      ALTER TABLE players ADD COLUMN IF NOT EXISTS gold_total_stolen INTEGER DEFAULT 0;
    `).catch(() => {});

    // ─── SEED ABYSS MONSTERS (si zone vide) ───────────────────────────────────
    const { rows: abyssCheck } = await client.query("SELECT COUNT(*) FROM monsters WHERE zone_key='abyss'");
    if (parseInt(abyssCheck[0].count) === 0) {
      await client.query(`
        INSERT INTO monsters (name,emoji,zone_key,min_level,hp,atk,def,xp_reward,gold_min,gold_max,loot_chance,trait,skill_name,skill_emoji,skill_dmg_mult,skill_cooldown) VALUES
        ('Ombre Dévorante','🌑','abyss',20,800,70,22,700,150,280,0.55,'def_reduce','Morsure du Néant','💀',2.5,3),
        ('Titan de Cristal','💎','abyss',22,1100,68,35,820,175,320,0.58,'def_growth','Éclat Cristallin','💎',2.2,4),
        ('Esprit du Chaos','🌀','abyss',24,950,85,20,900,200,360,0.60,'atk_growth','Explosion Chaotique','💥',3.0,3),
        ('Seigneur des Abysses','👑','abyss',27,1400,92,30,1050,230,420,0.62,'enrage','Morsure Abyssale','⚫',2.8,4),
        ('Archidémon','😈','abyss',29,1600,100,28,1200,260,480,0.65,'resurrection','Flammes Infernales','🔥',3.5,3)
      `);
    }

    // ─── SEED VOID MONSTERS (si zone vide) ────────────────────────────────────
    const { rows: voidCheck } = await client.query("SELECT COUNT(*) FROM monsters WHERE zone_key='void'");
    if (parseInt(voidCheck[0].count) === 0) {
      await client.query(`
        INSERT INTO monsters (name,emoji,zone_key,min_level,hp,atk,def,xp_reward,gold_min,gold_max,loot_chance,trait,skill_name,skill_emoji,skill_dmg_mult,skill_cooldown) VALUES
        ('Spectre du Vide','👤','void',30,2000,110,30,1400,300,550,0.68,'atk_growth','Déchirure Dimensionnelle','⚡',3.2,3),
        ('Colosse Éternel','🗿','void',33,3200,102,52,1700,360,670,0.70,'def_growth','Frappe Titanesque','💢',2.5,4),
        ('Seigneur du Néant','🌌','void',37,2600,135,36,2000,420,800,0.72,'enrage','Vague d''Apocalypse','☄️',4.0,4),
        ('Dieu de la Destruction','⚡','void',42,4500,160,42,3000,550,1100,0.80,'resurrection','Jugement Divin Final','👑',5.0,5)
      `);
    }

    // ─── SEED ITEM MANQUANT (16e accessoire common) ───────────────────────────
    const { rows: accCheck } = await client.query("SELECT COUNT(*) FROM items WHERE type='accessory' AND rarity='common'");
    if (parseInt(accCheck[0].count) < 4) {
      await client.query(`
        INSERT INTO items (name, type, rarity, atk_bonus, def_bonus, hp_bonus, effect_1, effect_1_val, zone_key)
        VALUES ('Bracelet de Fer','accessory','common',0,3,10,NULL,NULL,'forest')
        ON CONFLICT DO NOTHING
      `).catch(() => {});
    }

    // ─── ARMURES ANTI-CRIT (idempotent) ───────────────────────────────────────
    const { rows: anticritCheck } = await client.query(
      "SELECT COUNT(*) FROM items WHERE effect_1='crit_reduction'"
    );
    if (parseInt(anticritCheck[0].count) === 0) {
      await client.query(`
        INSERT INTO items (name, type, rarity, def_bonus, effect_1, effect_1_val, zone_key) VALUES
        ('Plastron Anti-Lame',         'armor', 'rare',      20, 'crit_reduction', 20, 'ruins'),
        ('Armure du Rempart',          'armor', 'epic',      35, 'crit_reduction', 35, 'castle'),
        ('Cuirasse Inébranlable',      'armor', 'epic',      40, 'crit_reduction', 40, 'dragon'),
        ('Armure Légendaire du Titan', 'armor', 'legendary', 60, 'crit_reduction', 50, 'void')
        ON CONFLICT DO NOTHING
      `);
    }

    // ─── ITEMS EXCLUSIFS DONJONS (idempotent) ────────────────────────────────
    const { rows: dungeonItemCheck } = await client.query(
      "SELECT COUNT(*) FROM items WHERE name = 'Couronne du Roi Gobelin'"
    );
    if (parseInt(dungeonItemCheck[0].count) === 0) {
      await client.query(`
        INSERT INTO items (name, type, rarity, atk_bonus, def_bonus, hp_bonus, effect_1, effect_1_val, zone_key) VALUES
        ('Couronne du Roi Gobelin',  'armor',     'legendary',   0,  30,  50, 'crit_reduction', 25, 'forest'),
        ('Grimoire de l''Archimage', 'weapon',    'legendary',  60,   0,   0, 'ignore_def',     50, 'ruins'),
        ('Peau de Golem',            'armor',     'legendary',   0,  80, 100, 'thorns',         30, 'mines'),
        ('Cendres du Seigneur',      'accessory', 'legendary',  50,  30,   0, 'absorb',         40, 'castle'),
        ('Écaille du Dragon Ancien', 'armor',     'legendary',   0, 100, 150, 'regen',          30, 'dragon'),
        ('Trident Démoniaque',       'weapon',    'legendary',  90,   0,   0, 'lifesteal',      35, 'abyss'),
        ('Fragment d''Éternité',     'accessory', 'legendary',  80,  80,  80, 'absorb',         50, 'void'),
        ('Anneau du Temps',          'accessory', 'legendary',  70,   0,   0, 'ignore_def',     60, 'special'),
        ('Lame des Légendes',        'weapon',    'legendary', 120,   0,   0, 'ignore_def',     75, 'special')
      `);
    }

    // ─── ITEMS SPÉCIALISATIONS (idempotent) ──────────────────────────────────
    const { rows: specItemCheck } = await client.query(
      "SELECT 1 FROM items WHERE name = 'Marteau Sacré'"
    );
    if (!specItemCheck.length) {
      await client.query(`
        INSERT INTO items (name, type, rarity, atk_bonus, def_bonus, hp_bonus, effect_1, effect_1_val, zone_key) VALUES
        -- Paladin (heal_power)
        ('Marteau Sacré',             'weapon',    'epic',      38,  0,   0,  'heal_power',      20, 'castle'),
        ('Bouclier du Paladin',       'armor',     'epic',       0, 40,  60,  'heal_power',      15, 'castle'),
        ('Relique de Lumière',        'accessory', 'rare',       0, 10,  25,  'heal_power',      10, 'ruins'),
        -- Berserker (rage_fuel)
        ('Hache de Frénésie',         'weapon',    'epic',      50,  0,   0,  'rage_fuel',        1, 'castle'),
        ('Médaillon du Berserker',    'accessory', 'rare',      12,  0,   0,  'rage_fuel',        1, 'ruins'),
        ('Armure de Rage',            'armor',     'epic',       0, 25,  40,  'rage_fuel',        1, 'castle'),
        -- Chevalier de la Mort (poison_boost + soul_harvest)
        ('Lame Maudite du DK',        'weapon',    'epic',      42,  0,   0,  'poison_boost',    30, 'castle'),
        ('Suaire Ténébreux',          'armor',     'epic',       0, 28,  50,  'soul_harvest',    30, 'castle'),
        ('Anneau des Damnés',         'accessory', 'rare',       8,  0,  15,  'soul_harvest',    20, 'ruins'),
        -- Nécromancien (summon_power)
        ('Grimoire Nécrotique',       'weapon',    'epic',      32,  0,   0,  'summon_power',    25, 'castle'),
        ('Linceul Invocateur',        'armor',     'epic',       0, 20,  45,  'summon_power',    20, 'castle'),
        ('Fémur Runique',             'accessory', 'rare',       0,  0,  20,  'summon_power',    10, 'ruins'),
        -- Élémentaliste (elemental_amp)
        ('Sceptre Élémentaire',       'weapon',    'epic',      36,  0,   0,  'elemental_amp',   25, 'castle'),
        ('Robe des Éléments',         'armor',     'epic',       0, 15,  40,  'elemental_amp',   20, 'castle'),
        ('Gemme Élémentaire',         'accessory', 'rare',       8,  0,   0,  'elemental_amp',   12, 'ruins'),
        -- Barde (heal_power + mana_shield)
        ('Luth des Guerriers',        'weapon',    'rare',      22,  0,   0,  'heal_power',      12, 'ruins'),
        ('Habit Bardique',            'armor',     'rare',       0, 14,  30,  'mana_shield',     15, 'ruins'),
        ('Plectre Enchanté',          'accessory', 'common',     8,  0,   0,  'heal_power',       6, 'forest'),
        -- Assassin (crit_devastation)
        ('Stylet de l''Ombre',        'weapon',    'epic',      38,  0,   0,  'crit_devastation',25, 'castle'),
        ('Masque de l''Assassin',     'armor',     'rare',       0, 18,  30,  'crit_devastation',15, 'ruins'),
        ('Bague du Sicaire',          'accessory', 'rare',      10,  0,   0,  'crit_devastation',10, 'ruins'),
        -- Rôdeur (summon_power + adaptive_armor)
        ('Arc de la Forêt Ancienne',  'weapon',    'epic',      34,  0,   0,  'summon_power',    20, 'castle'),
        ('Cape Sauvage',              'armor',     'epic',       0, 20,  50,  'adaptive_armor',  20, 'castle'),
        ('Amulette du Loup Alpha',    'accessory', 'rare',       0,  0,  25,  'summon_power',    12, 'ruins'),
        -- Chasseur de Primes (crit_devastation + mana_shield)
        ('Arbalète de Chasseur',      'weapon',    'epic',      36,  0,   0,  'crit_devastation',20, 'castle'),
        ('Armure du Mercenaire',      'armor',     'rare',       0, 18,  35,  'mana_shield',     15, 'ruins'),
        ('Médaillon de Prime',        'accessory', 'rare',       8,  0,  10,  'mana_shield',     10, 'ruins'),
        -- Forgeur (turret_power)
        ('Clé à Molette Runique',     'weapon',    'epic',      32,  0,   0,  'turret_power',    30, 'castle'),
        ('Armure Mécanique Lourde',   'armor',     'epic',       0, 38,  40,  'turret_power',    20, 'castle'),
        ('Module Amélioré',           'accessory', 'rare',      10,  0,   0,  'turret_power',    15, 'ruins')
      `);
    }

    // ─── ITEMS SUMMON_POWER UNIVERSELS (idempotent) ──────────────────────────
    // Accessoires — bonus ATK invocations, utilisables par Nécromancien,
    // Forgeur, Rôdeur et Invocateur (tout ce qui invoque des créatures/tourelles).
    const { rows: summonItemCheck } = await client.query(
      "SELECT 1 FROM items WHERE name = 'Amulette des Morts'"
    );
    if (!summonItemCheck.length) {
      await client.query(`
        INSERT INTO items (name, type, rarity, atk_bonus, def_bonus, hp_bonus, effect_1, effect_1_val, zone_key) VALUES
        ('Amulette des Morts',   'accessory', 'rare',      0,  5,  15, 'summon_power', 20, 'ruins'),
        ('Orbe des Invocations', 'accessory', 'epic',     10, 10,  20, 'summon_power', 35, 'castle'),
        ('Couronne du Seigneur', 'accessory', 'legendary',15, 20,  40, 'summon_power', 50, 'dragon')
      `);
    }

    // ─── SEED DONJONS (idempotent) ────────────────────────────────────────────
    const { rows: dungeonCount } = await client.query("SELECT COUNT(*) FROM dungeons");
    if (parseInt(dungeonCount[0].count) === 0) {
      await client.query(`
        INSERT INTO dungeons (name, zone_key, boss_name, boss_hp, boss_atk, boss_def) VALUES
        ('Caverne Oubliée',        'forest', 'Roi Gobelin',          500,   25,  10),
        ('Crypte Maudite',         'ruins',  'Archimage Déchu',      800,   40,  15),
        ('Profondeurs Infernales', 'mines',  'Golem de Pierre',      1200,  55,  30),
        ('Trône des Condamnés',    'castle', 'Seigneur des Cendres', 2000,  80,  40),
        ('Antre du Dragon Ancien', 'dragon', 'Dragon Ancien',        4000,  120, 60),
        ('Abîme Sans Fond',        'abyss',  'Seigneur Démon',       8000,  180, 80),
        ('Cœur du Néant',          'void',   'Entité du Vide',       15000, 300, 150)
      `);
    }

    // ─── SEED ITEMS CRAFT (idempotent) ────────────────────────────────────────
    const { rows: craftItemCheck } = await client.query(
      "SELECT 1 FROM items WHERE name = 'Lame du Berserker'"
    );
    if (!craftItemCheck.length) {
      await client.query(`
        INSERT INTO items (name, type, rarity, atk_bonus, def_bonus, hp_bonus, effect_1, effect_1_val, zone_key) VALUES
        -- Guerrier / Forgeron de Guerre
        ('Lame du Berserker',      'weapon','epic',      55, 0,  0,  'lifesteal',     15, 'mines'),
        ('Épée du Dragon',         'weapon','legendary', 90, 0,  20, 'ignore_def',    40, 'dragon'),
        -- Paladin / Forgeron Sacré
        ('Bouclier de Foi',        'armor', 'common',     0,15, 30,  NULL,           NULL,'forest'),
        ('Armure Sacrée',          'armor', 'rare',        0,30, 50,  'regen',        12, 'ruins'),
        ('Casque du Paladin',      'armor', 'epic',       10,45, 80,  'absorb',       20, 'mines'),
        ('Armure Divine',          'armor', 'legendary',  20,70,120,  'crit_reduction',35,'dragon'),
        -- Berserker / Forgeron de Sang
        ('Lame Sanglante',         'weapon','common',     18, 0,  0,  'poison',        6, 'forest'),
        ('Hache Brutale',          'weapon','rare',       35, 0,  0,  'enrage_self',  15, 'ruins'),
        ('Épaulières du Berserker','armor', 'epic',        5,40, 60,  'lifesteal',    15, 'mines'),
        ('Armure du Chaos',        'armor', 'legendary',   0,55,100,  'enrage_self',  40, 'void'),
        -- Chevalier de la Mort / Forgeron des Ténèbres
        ('Lame Maudite',           'weapon','common',     20, 0,  0,  NULL,           NULL,'forest'),
        ('Armure des Morts',       'armor', 'rare',        0,28, 40,  NULL,           NULL,'ruins'),
        ('Faux du Chevalier',      'weapon','epic',       50, 0,  0,  'ignore_def',   25, 'castle'),
        -- Mage / Enchanteur
        ('Bâton de Bois',          'weapon','common',     12, 0,  0,  NULL,           NULL,'forest'),
        ('Orbe Magique',           'weapon','rare',       28, 0,  0,  'ignore_def',   10, 'ruins'),
        ('Grimoire Ancien',        'weapon','epic',       45, 0,  0,  'crit_bonus',   20, 'castle'),
        ('Bâton de l''Apocalypse', 'weapon','legendary',  75, 0,  0,  'ignore_def',   50, 'void'),
        -- Nécromancien / Nécro-Enchanteur
        ('Sceptre des Morts',      'weapon','common',     15, 0,  0,  NULL,           NULL,'forest'),
        ('Couronne Funèbre',       'armor', 'rare',        0,18, 30,  NULL,           NULL,'ruins'),
        ('Tome des Âmes',          'weapon','epic',       42, 0,  0,  'lifesteal',    12, 'castle'),
        ('Bâton de la Liche',      'weapon','legendary',  80, 0,  0,  'lifesteal',    30, 'void'),
        -- Élémentaliste / Enchanteur Élémentaire
        ('Baguette de Givre',      'weapon','common',     13, 0,  0,  NULL,           NULL,'forest'),
        ('Orbe de Foudre',         'weapon','rare',       30, 0,  0,  'crit_bonus',   10, 'ruins'),
        ('Sceptre du Chaos Élémentaire','weapon','legendary',70,0, 0, 'ignore_def',   45, 'void'),
        -- Barde / Enchanteur Harmonique
        ('Luth Enchanté',          'weapon','common',     11, 0,  0,  NULL,           NULL,'forest'),
        ('Harpe des Songes',       'weapon','rare',       25, 0,  0,  'regen',         8, 'ruins'),
        ('Flûte de l''Âme',        'weapon','epic',       40, 0,  0,  'lifesteal',    10, 'castle'),
        ('Instrument du Destin',   'weapon','legendary',  65, 0,  0,  'crit_bonus',   30, 'void'),
        -- Archer / Artificier
        ('Arc Simple',             'weapon','common',     14, 0,  0,  NULL,           NULL,'forest'),
        ('Arc du Dragon',          'weapon','epic',       48, 0,  0,  'crit_bonus',   20, 'mines'),
        ('Arc du Néant',           'weapon','legendary',  78, 0,  0,  'ignore_def',   40, 'void'),
        -- Assassin / Artificier des Ombres
        ('Dague Empoisonnée',      'weapon','common',     16, 0,  0,  'poison',        5, 'forest'),
        ('Lame de l''Ombre',       'weapon','rare',       32, 0,  0,  'ignore_def',   10, 'ruins'),
        ('Double Dague du Néant',  'weapon','epic',       52, 0,  0,  'crit_bonus',   25, 'castle'),
        ('Lames Spectrales',       'weapon','legendary',  85, 0,  0,  'lifesteal',    30, 'void'),
        -- Rôdeur / Artificier Naturel
        ('Piège de Bois',          'weapon','common',     10, 0,  0,  'poison',        4, 'forest'),
        ('Arc du Rôdeur',          'weapon','rare',       27, 0,  0,  'crit_bonus',    8, 'ruins'),
        ('Carquois Enchanté',      'accessory','epic',    15,10, 20,  'regen',        10, 'mines'),
        ('Arc de la Forêt Éternelle','weapon','legendary',72,0,  0,  'lifesteal',    25, 'void'),
        -- Chasseur de Primes / Artificier de Chasse
        ('Arbalète Basique',       'weapon','common',     17, 0,  0,  NULL,           NULL,'forest'),
        ('Filet de Chasseur',      'armor', 'rare',        0,22, 35,  NULL,           NULL,'ruins'),
        ('Arbalète du Bounty',     'weapon','epic',       47, 0,  0,  'enrage_self',  20, 'castle'),
        ('Canon du Chasseur',      'weapon','legendary',  82, 0,  0,  'crit_bonus',   35, 'void');
      `);
    }

    // ─── SEED ITEMS CRAFT FORGEUR (idempotent) ────────────────────────────────
    const { rows: forgeurItemCheck } = await client.query(
      "SELECT 1 FROM items WHERE name = 'Pistolet à Vapeur'"
    );
    if (!forgeurItemCheck.length) {
      await client.query(`
        INSERT INTO items (name, type, rarity, atk_bonus, def_bonus, hp_bonus, effect_1, effect_1_val, zone_key) VALUES
        ('Pistolet à Vapeur',      'weapon','common',     15, 0,  0,  NULL,           NULL,'forest'),
        ('Bouclier Motorisé',      'armor', 'rare',        0,24, 30,  NULL,           NULL,'ruins'),
        ('Canon de Tourelle',      'weapon','epic',       46, 0,  0,  'crit_bonus',   18, 'mines'),
        ('Exoarmure de Combat',    'armor', 'legendary',   0,60, 80,  'regen',        15, 'void');
      `);
    }

    // ─── SEED POTIONS DE SOIN (idempotent) ────────────────────────────────────
    const { rows: potionCheck } = await client.query(
      "SELECT COUNT(*) FROM items WHERE name = 'Potion Mineure'"
    );
    if (parseInt(potionCheck[0].count) === 0) {
      await client.query(`
        INSERT INTO items (name, type, rarity, atk_bonus, def_bonus, hp_bonus, effect_1) VALUES
        ('Potion Mineure', 'consumable', 'common', 0, 0, 0, 'heal_50'),
        ('Potion Majeure', 'consumable', 'rare', 0, 0, 0, 'heal_100');
      `);
    }

    // ─── QUÊTES — tables + seed du pool ────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS quests (
        id SERIAL PRIMARY KEY,
        type VARCHAR(20),
        name VARCHAR(100),
        description TEXT,
        objective_type VARCHAR(50),
        objective_count INTEGER,
        reward_gold INTEGER,
        reward_xp INTEGER,
        reward_fragments INTEGER DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS player_quests (
        id SERIAL PRIMARY KEY,
        user_id VARCHAR(20),
        quest_id INTEGER REFERENCES quests(id),
        quest_type VARCHAR(20),
        progress INTEGER DEFAULT 0,
        progress_data JSONB DEFAULT '{}',
        completed BOOLEAN DEFAULT false,
        claimed BOOLEAN DEFAULT false,
        assigned_at TIMESTAMP DEFAULT NOW(),
        expires_at TIMESTAMP
      );
    `);
    // progress_data : utilisé par les objectifs nécessitant plus qu'un compteur
    // (ex: explore_zones doit mémoriser les zones distinctes déjà visitées).
    await client.query(`
      ALTER TABLE player_quests ADD COLUMN IF NOT EXISTS progress_data JSONB DEFAULT '{}';
    `);

    // ─── MAÎTRISE DES SORTS ────────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS spell_mastery (
        id            SERIAL PRIMARY KEY,
        user_id       VARCHAR(20),
        skill_id      VARCHAR(50),
        uses          INTEGER DEFAULT 0,
        mastery_level INTEGER DEFAULT 1,
        UNIQUE(user_id, skill_id)
      );
    `);

    // ─── INVOCATEUR — collection de créatures ──────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS summoner_collection (
        id                 SERIAL PRIMARY KEY,
        user_id            VARCHAR(20),
        creature_name      VARCHAR(100),
        creature_source    VARCHAR(100),
        base_atk           INTEGER,
        base_hp            INTEGER,
        base_def           INTEGER,
        atk                FLOAT,
        hp                 INTEGER,
        max_hp             INTEGER,
        def                INTEGER,
        ability            VARCHAR(50),
        mastery_uses       INTEGER DEFAULT 0,
        mastery_level      INTEGER DEFAULT 1,
        is_active          BOOLEAN DEFAULT false,
        last_death_combat  INTEGER DEFAULT NULL,
        created_at         TIMESTAMP DEFAULT NOW(),
        UNIQUE(user_id, creature_name)
      );
    `);
    await client.query(`
      ALTER TABLE players ADD COLUMN IF NOT EXISTS summoner_combat_count INTEGER DEFAULT 0;
      ALTER TABLE players ADD COLUMN IF NOT EXISTS summoner_capture_pending BOOLEAN DEFAULT false;
    `);

    // Réparation — certains joueurs devenus Invocateur avant l'ajout du
    // try/catch sur le bouton Kael ont pu se retrouver sans leurs 3 créatures
    // de départ (échec silencieux en cours de boucle). Idempotent (ON CONFLICT
    // DO NOTHING) — s'exécute à chaque démarrage sans effet si déjà complet.
    await client.query(`
      INSERT INTO summoner_collection
        (user_id, creature_name, creature_source,
         base_atk, base_hp, base_def,
         atk, hp, max_hp, def, ability)
      SELECT p.user_id, c.name, 'starter',
        c.atk, c.hp, c.def, c.atk, c.hp, c.hp, c.def, c.ability
      FROM players p
      CROSS JOIN (VALUES
        ('Loup des Ombres', 30, 200, 8, 'double_attack'),
        ('Golem de Pierre', 15, 400, 25, 'tank'),
        ('Totem de Soin', 0, 300, 10, 'heal_totem')
      ) AS c(name, atk, hp, def, ability)
      WHERE p.specialization = 'invocateur'
      ON CONFLICT (user_id, creature_name) DO NOTHING;
    `).catch(err => console.warn('[DB] Réparation collection Invocateur:', err.message));

    // ─── MIGRATION — Esprit Vengeur remplacé par Totem de Soin ────────────────
    // Supprime l'ancienne créature de départ des collections existantes et
    // donne le Totem de Soin à tous les Invocateurs déjà créés (idempotent).
    await client.query(`
      DELETE FROM summoner_collection
      WHERE creature_name = 'Esprit Vengeur'
      AND creature_source = 'starter';
    `).catch(err => console.warn('[DB] Suppression Esprit Vengeur:', err.message));
    await client.query(`
      INSERT INTO summoner_collection
        (user_id, creature_name, creature_source,
         base_atk, base_hp, base_def,
         atk, hp, max_hp, def, ability)
      SELECT user_id, 'Totem de Soin', 'starter',
        0, 300, 10, 0, 300, 300, 10, 'heal_totem'
      FROM players
      WHERE specialization = 'invocateur'
      ON CONFLICT (user_id, creature_name) DO NOTHING;
    `).catch(err => console.warn('[DB] Ajout Totem de Soin:', err.message));

    const { rows: questCount } = await client.query('SELECT COUNT(*) FROM quests');
    if (parseInt(questCount[0].count) === 0) {
      await client.query(`
        INSERT INTO quests (type, name, description, objective_type, objective_count, reward_gold, reward_xp, reward_fragments) VALUES
        ('daily', 'Chasseur du Jour', 'Tuer 10 monstres', 'kill_monsters', 10, 200, 500, 0),
        ('daily', 'Duelliste', 'Gagner 2 combats PVP', 'win_pvp', 2, 300, 0, 1),
        ('daily', 'Explorateur', 'Combattre dans 3 zones différentes', 'explore_zones', 3, 150, 300, 0),
        ('daily', 'Crafteur', 'Réussir 1 craft', 'craft_success', 1, 250, 0, 2),
        ('daily', 'Survivant', 'Terminer 5 combats sans mourir', 'win_no_death', 5, 400, 800, 0),
        ('weekly', 'Légende de la Semaine', 'Tuer 100 monstres', 'kill_monsters', 100, 2000, 5000, 0),
        ('weekly', 'Champion PVP', 'Gagner 10 combats PVP', 'win_pvp', 10, 3000, 0, 10),
        ('weekly', 'Maître Crafteur', 'Réussir 10 crafts', 'craft_success', 10, 2500, 0, 15),
        ('weekly', 'Conquérant', 'Compléter 3 donjons', 'complete_dungeon', 3, 4000, 0, 20),
        ('weekly', 'Survivant Légendaire', 'Terminer 50 combats sans mourir', 'win_no_death', 50, 5000, 0, 25)
        ON CONFLICT DO NOTHING;
      `);
    }

    // ─── MIGRATION STATS MONSTRES ×1.15 ATK / ×1.10 DEF / ×1.20 HP ─────────
    await client.query(`
      ALTER TABLE monsters ADD COLUMN IF NOT EXISTS rebalanced BOOLEAN DEFAULT false
    `);
    await client.query(`
      UPDATE monsters
      SET atk = ROUND(atk * 1.15),
          def = ROUND(def * 1.10),
          hp  = ROUND(hp  * 1.20),
          xp_reward = ROUND(xp_reward * 1.10),
          rebalanced = true
      WHERE rebalanced = false OR rebalanced IS NULL
    `);

    // ─── MIGRATION 2 — RÉÉQUILIBRE CIBLÉ (challengeant mais faisable) ────────
    await client.query(`ALTER TABLE monsters ADD COLUMN IF NOT EXISTS rebalanced2 BOOLEAN DEFAULT false`);
    await client.query(`
      UPDATE monsters SET rebalanced2 = true, hp = v.hp, atk = v.atk, def = v.def
      FROM (VALUES
        ('Rat des Égouts',          100,  20,  8),
        ('Gobelin',                 115,  22,  9),
        ('Loup Sauvage',            130,  25,  9),
        ('Bandit',                  145,  26, 10),
        ('Squelette',               155,  27, 11),
        ('Sanglier Enragé',         175,  29, 11),
        ('Orc Pillard',             200,  32, 12),
        ('Araignée Géante',         220,  33, 13),
        ('Fantôme',                 250,  38, 14),
        ('Minotaure',               285,  42, 15),
        ('Sorcière',                315,  44, 16),
        ('Vampire',                 355,  46, 18),
        ('Golem de Pierre',         440,  48, 24),
        ('Nécromancien',            390,  52, 19),
        ('Troll des Cavernes',      490,  53, 22),
        ('Manticore',               510,  60, 20),
        ('Chevalier Noir',          555,  66, 26),
        ('Liche Ancienne',          625,  72, 28),
        ('Banshee',                 590,  74, 26),
        ('Wyrm des Abysses',        720,  78, 31),
        ('Géant de Givre',          790,  83, 33),
        ('Gardien des Flammes',     810,  92, 36),
        ('Dragon Rouge',            960, 108, 40),
        ('Dragon de l''Ombre',     1020, 113, 42),
        ('Hydre',                  1110, 118, 44),
        ('Dragon Ancien',          1200, 128, 47),
        ('Ombre Dévorante',        1220, 132, 49),
        ('Titan de Cristal',       1420, 143, 56),
        ('Esprit du Chaos',        1510, 153, 53),
        ('Seigneur des Abysses',   1660, 162, 61),
        ('Archidémon',             1800, 174, 64),
        ('Spectre du Vide',        1810, 176, 66),
        ('Colosse Éternel',        2120, 187, 73),
        ('Seigneur du Néant',      2360, 202, 79),
        ('Dieu de la Destruction', 2600, 220, 84)
      ) AS v(name, hp, atk, def)
      WHERE monsters.name = v.name
        AND (monsters.rebalanced2 = false OR monsters.rebalanced2 IS NULL)
    `).catch(e => console.warn('[DB] rebalanced2 skip:', e.message));

    // ─── MIGRATION 3 — RÉÉQUILIBRE ABYSS/VOID (roster jamais couvert par la migration 2) ──
    // Audit dégâts monstres par zone : les 9 monstres ci-dessous (Golem Abyssal,
    // Kraken, Démon des Abysses, Ombre Ancestrale, Titan de Pierre, Spectre du
    // Néant, Dragon du Néant, Liche Éternelle, Dieu Déchu) portent des noms qui
    // ne correspondent à AUCUNE entrée de la migration 2 — ils n'ont donc jamais
    // été ramenés dans les fourchettes cibles et restaient sur leurs stats
    // d'origine (×1.15/1.10/1.20 de la migration 1 seulement). Résultat mesuré :
    // abyss avg 2125 HP / 171 ATK / 75 DEF (cible 1200-1800 / 130-175 / 48-65)
    // et void avg 4608 HP / 278 ATK / 117 DEF (cible 1800-2600 / 175-220 / 65-85)
    // — HP/DEF jusqu'à 2× la cible. 'Seigneur des Abysses' est correct et déjà
    // couvert par la migration 2 — non dupliqué ici.
    await client.query(`ALTER TABLE monsters ADD COLUMN IF NOT EXISTS rebalanced3 BOOLEAN DEFAULT false`);
    await client.query(`
      UPDATE monsters SET rebalanced3 = true, hp = v.hp, atk = v.atk, def = v.def
      FROM (VALUES
        ('Golem Abyssal',       1220, 133, 49),
        ('Kraken',              1700, 168, 62),
        ('Démon des Abysses',   1750, 172, 64),
        ('Ombre Ancestrale',    1800, 175, 65),
        ('Titan de Pierre',     1900, 180, 68),
        ('Spectre du Néant',    2100, 192, 73),
        ('Dragon du Néant',     2300, 202, 77),
        ('Liche Éternelle',     2450, 211, 81),
        ('Dieu Déchu',          2600, 220, 85)
      ) AS v(name, hp, atk, def)
      WHERE monsters.name = v.name
        AND (monsters.rebalanced3 = false OR monsters.rebalanced3 IS NULL)
    `).catch(e => console.warn('[DB] rebalanced3 skip:', e.message));

    // ─── MIGRATION 4 — ROSTER DES 3 NOUVELLES ZONES (void_primordial, midas_kingdom, beyond) ──
    // Pas de contrainte UNIQUE sur `monsters` (seule la PK sur id existe) — donc
    // pas d'ON CONFLICT possible. Idempotence via WHERE NOT EXISTS (name, zone_key).
    // extra_traits (colonne existante mais jusqu'ici jamais peuplée) porte les
    // traits secondaires des monstres "beyond" à mécaniques combinées (trait =
    // principal, extra_traits = le reste) — voir generateMonstersForInteractive
    // et les checks mob.trait/mob.extraTraits dans les 3 moteurs de combat.
    await client.query(`
      INSERT INTO monsters
        (name, emoji, min_level, hp, atk, def, xp_reward, gold_min, gold_max, loot_chance, zone_key, trait, is_named, extra_traits)
      SELECT v.name, v.emoji, v.min_level, v.hp, v.atk, v.def, v.xp_reward, v.gold_min, v.gold_max, v.loot_chance, v.zone_key, v.trait, v.is_named, v.extra_traits
      FROM (VALUES
        ('Dévoreur du Vide',       '🕳️', 35, 2800, 240, 95,  220, 88,  143, 0.65, 'void_primordial', 'absorption_invoc',      false, ARRAY[]::text[]),
        ('Spectre du Néant',       '👻', 36, 3100, 255, 102, 235, 94,  153, 0.65, 'void_primordial', 'malediction_croissante',false, ARRAY[]::text[]),
        ('Ombre Dévorante',        '🌘', 35, 2900, 245, 98,  225, 90,  147, 0.65, 'void_primordial', 'absorption_invoc',      false, ARRAY[]::text[]),
        ('Néant Incarné',          '⚫', 37, 3200, 260, 105, 240, 96,  156, 0.65, 'void_primordial', 'malediction_croissante',false, ARRAY[]::text[]),
        ('Vide Ambulant',          '🌌', 35, 2700, 235, 92,  215, 86,  140, 0.65, 'void_primordial', 'absorption_invoc',      false, ARRAY[]::text[]),
        ('L''Éradicateur du Vide', '💀', 40, 8000, 380, 150, 600, 280, 455, 0.85, 'void_primordial', 'eradicator',            true,  ARRAY[]::text[]),
        ('Garde Doré',      '🛡️', 50, 3800, 300, 120, 280, 160, 260, 0.70, 'midas_kingdom', 'gold_steal_pct', false, ARRAY[]::text[]),
        ('Voleur de Midas', '💰', 51, 3500, 315, 115, 270, 152, 247, 0.70, 'midas_kingdom', 'gold_steal_pct', false, ARRAY[]::text[]),
        ('Chevalier Doré',  '⚔️', 52, 4200, 295, 128, 290, 168, 273, 0.70, 'midas_kingdom', 'gold_steal_pct', false, ARRAY[]::text[]),
        ('Golem d''Or',      '🗿', 53, 4500, 290, 135, 300, 176, 286, 0.70, 'midas_kingdom', 'gold_steal_pct', false, ARRAY[]::text[]),
        ('Sphinx Doré',     '🦁', 50, 4000, 305, 122, 285, 164, 267, 0.70, 'midas_kingdom', 'gold_steal_pct', false, ARRAY[]::text[]),
        ('Roi de Midas',    '👑', 55, 12000, 480, 200, 900, 480, 780, 0.90, 'midas_kingdom', 'midas_king',    true,  ARRAY[]::text[]),
        ('Transcendant Mineur',  '✨', 75, 5200, 370, 150, 450, 184, 299, 0.75, 'beyond', 'phase_shield', false, ARRAY['regen_15','reflect_15']::text[]),
        ('Gardien de l''Au-delà', '🔱', 76, 5600, 385, 158, 470, 192, 312, 0.75, 'beyond', 'regen_15',     false, ARRAY['reflect_15']::text[]),
        ('Entité Primordiale',   '🌀', 75, 5400, 378, 153, 460, 188, 306, 0.75, 'beyond', 'phase_shield', false, ARRAY['reflect_15']::text[]),
        ('Ange Déchu',           '🖤', 77, 5800, 392, 162, 480, 196, 319, 0.75, 'beyond', 'regen_15',     false, ARRAY['reflect_15']::text[]),
        ('Séraphin Corrompu',    '😈', 76, 5500, 382, 156, 465, 190, 309, 0.75, 'beyond', 'phase_shield', false, ARRAY['regen_15']::text[]),
        ('Le Transcendant',      '🌟', 80, 18000, 600, 250, 1500, 640, 1040, 0.95, 'beyond', 'transcendent_boss', true, ARRAY[]::text[])
      ) AS v(name, emoji, min_level, hp, atk, def, xp_reward, gold_min, gold_max, loot_chance, zone_key, trait, is_named, extra_traits)
      WHERE NOT EXISTS (
        SELECT 1 FROM monsters m WHERE m.name = v.name AND m.zone_key = v.zone_key
      )
    `).catch(e => console.warn('[DB] roster nouvelles zones skip:', e.message));

    // ─── MIGRATION 5 — base_atk SUR monsters ─────────────────────────────────
    // Requis par malediction_croissante/midas_king pour calculer les stacks
    // d'ATK à partir d'une référence fixe (mob.atk est modifié en combat par
    // le scaling dynamique et les stacks eux-mêmes — voir attack.js).
    await client.query(`
      ALTER TABLE monsters ADD COLUMN IF NOT EXISTS base_atk INTEGER DEFAULT NULL;
      UPDATE monsters SET base_atk = atk WHERE base_atk IS NULL;
    `).catch(e => console.warn('[DB] base_atk monsters skip:', e.message));

    // ─── SUCCÈS & TITRES ──────────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS achievements (
        id               SERIAL PRIMARY KEY,
        key              VARCHAR(50) UNIQUE,
        name             VARCHAR(100),
        description      TEXT,
        type             VARCHAR(20),
        category         VARCHAR(20),
        objective_type   VARCHAR(50),
        objective_count  INTEGER,
        title_reward     VARCHAR(100),
        icon             VARCHAR(10)
      );

      CREATE TABLE IF NOT EXISTS player_achievements (
        id               SERIAL PRIMARY KEY,
        user_id          VARCHAR(20),
        achievement_key  VARCHAR(50) REFERENCES achievements(key),
        progress         INTEGER DEFAULT 0,
        unlocked         BOOLEAN DEFAULT false,
        unlocked_at      TIMESTAMP,
        UNIQUE(user_id, achievement_key)
      );

      CREATE TABLE IF NOT EXISTS player_titles (
        id         SERIAL PRIMARY KEY,
        user_id    VARCHAR(20),
        title      VARCHAR(100),
        source     VARCHAR(50),
        expires_at TIMESTAMP DEFAULT NULL,
        is_active  BOOLEAN DEFAULT false,
        earned_at  TIMESTAMP DEFAULT NOW(),
        UNIQUE(user_id, title)
      );

      CREATE TABLE IF NOT EXISTS server_achievements (
        id              SERIAL PRIMARY KEY,
        guild_id        VARCHAR(20),
        achievement_key VARCHAR(50),
        score           INTEGER DEFAULT 0,
        month           VARCHAR(7),
        UNIQUE(guild_id, achievement_key, month)
      );

      CREATE TABLE IF NOT EXISTS server_achievement_winners (
        id              SERIAL PRIMARY KEY,
        guild_id        VARCHAR(20),
        achievement_key VARCHAR(50),
        month           VARCHAR(7),
        score           INTEGER,
        reward_title    VARCHAR(100),
        announced_at    TIMESTAMP DEFAULT NOW(),
        UNIQUE(guild_id, achievement_key, month)
      );
    `);

    await client.query(`
      ALTER TABLE players ADD COLUMN IF NOT EXISTS guild_id     VARCHAR(20) DEFAULT NULL;
      ALTER TABLE players ADD COLUMN IF NOT EXISTS active_title VARCHAR(100) DEFAULT NULL;
    `);

    await client.query(`
      INSERT INTO achievements (key, name, description, type, category, objective_type, objective_count, title_reward, icon) VALUES
      ('first_blood',       'Premier Sang',            'Gagner ton premier combat',                          'personal', 'combat',      'win_combat',            1,    'Guerrier en Herbe',      '🩸'),
      ('hunter',            'Chasseur',                'Tuer 100 monstres',                                  'personal', 'combat',      'kill_monsters',         100,  NULL,                    '🗡️'),
      ('exterminator',      'Exterminateur',           'Tuer 500 monstres',                                  'personal', 'combat',      'kill_monsters',         500,  'Fléau des Monstres',    '☠️'),
      ('war_legend',        'Légende de Guerre',       'Tuer 1000 monstres',                                 'personal', 'combat',      'kill_monsters',         1000, 'Démon de Guerre',       '⚔️'),
      ('boss_slayer',       'Tueur de Boss',           'Vaincre 10 boss nommés',                             'personal', 'combat',      'kill_named_boss',       10,   'Chasseur de Boss',      '👑'),
      ('survivor',          'Survivant',               'Gagner 50 combats sans mourir',                      'personal', 'combat',      'win_no_death',          50,   NULL,                    '🛡️'),
      ('apprentice',        'Apprenti',                'Atteindre le niveau 10',                             'personal', 'progression', 'reach_level',           10,   NULL,                    '⭐'),
      ('veteran',           'Vétéran',                 'Atteindre le niveau 25',                             'personal', 'progression', 'reach_level',           25,   NULL,                    '🌟'),
      ('champion',          'Champion',                'Atteindre le niveau 50',                             'personal', 'progression', 'reach_level',           50,   'Champion',              '💫'),
      ('legend',            'Légende',                 'Atteindre le niveau 100',                            'personal', 'progression', 'reach_level',           100,  'Légende Vivante',       '🔱'),
      ('duelist',           'Duelliste',               'Gagner 10 duels PVP',                                'personal', 'pvp',         'win_pvp',               10,   NULL,                    '🥊'),
      ('gladiator',         'Gladiateur',              'Atteindre le rang Or en arène',                      'personal', 'pvp',         'reach_pvp_rank',        300,  'Gladiateur',            '🏟️'),
      ('craftsman',         'Artisan',                 'Réussir 10 crafts',                                  'personal', 'craft',       'craft_success',         10,   NULL,                    '⚒️'),
      ('master_craftsman',  'Maître Artisan',          'Réussir 50 crafts',                                  'personal', 'craft',       'craft_success',         50,   'Maître Forgeron',       '🔨'),
      ('explorer',          'Explorateur',             'Compléter un donjon dans chaque zone',               'personal', 'exploration', 'complete_all_dungeons', 7,    'Explorateur des Abysses','🗺️'),
      ('server_dominant',   'Serveur Dominant',        'Serveur avec le plus de monstres tués ce mois',      'server',   'competition', 'server_kills',          0,    'Conquérant du Royaume', '🌍'),
      ('guild_legends',     'Guilde de Légendes',      'Serveur avec le niveau moyen le plus élevé',         'server',   'competition', 'server_avg_level',      0,    'Élite du Royaume',      '👑'),
      ('abyss_conquerors',  'Conquérants des Abysses', 'Serveur avec le plus de donjons complétés',          'server',   'competition', 'server_dungeons',       0,    'Maîtres des Abysses',   '🏚️'),
      ('royal_forge',       'Forge Royale',            'Serveur avec le plus d''items craftés',              'server',   'competition', 'server_crafts',         0,    'Artisans Royaux',       '⚙️'),
      ('arena_champions',   'Champions de l''Arène',   'Serveur avec le plus de victoires PVP',              'server',   'competition', 'server_pvp_wins',       0,    'Champions de l''Arène', '🏆')
      ON CONFLICT (key) DO NOTHING;
    `);

    // ─── ENCHANTEMENTS D'ITEMS (Gareth — /forge) ──────────────────────────────
    // Stocke les effets enchantés : [{ effect: 'poison_boost', value: 0.25 }, ...]
    // Max 4 enchantements par item (appliqué côté application, pas en DB).
    await client.query(`
      ALTER TABLE inventory ADD COLUMN IF NOT EXISTS enchantments JSONB DEFAULT '[]';
    `);

    // ─── AMÉLIORATION D'ITEMS (Gareth — /forge) ───────────────────────────────
    // upgrade_count : nombre d'améliorations déjà effectuées sur CETTE instance
    // d'item (sert à calculer le coût de la prochaine — voir getUpgradeCost()).
    // upgrade_bonus : bonus cumulatif en points de pourcentage (ex: 27 = +27%
    // sur les stats de base) — additionné à chaque amélioration, pas une
    // fraction (cohérent avec rollUpgradeBonus() qui roll 3 à 15).
    await client.query(`
      ALTER TABLE inventory ADD COLUMN IF NOT EXISTS upgrade_count INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE inventory ADD COLUMN IF NOT EXISTS upgrade_bonus FLOAT NOT NULL DEFAULT 0;
    `);

    console.log("✅ Database initialized");
  } finally {
    client.release();
  }
}

export async function getPlayer(userId) {
  const { rows } = await pool.query("SELECT * FROM players WHERE user_id=$1", [userId]);
  return rows[0] || null;
}
