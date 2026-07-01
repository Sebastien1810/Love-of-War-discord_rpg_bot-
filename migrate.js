// NE PAS EXÉCUTER EN PRODUCTION — utiliser uniquement database.js (initDatabase)
// Ce script de migration est obsolète et peut créer des incohérences (ex. noms de monstres sans accents).
import pg from 'pg';
import dotenv from 'dotenv';
dotenv.config();

const { Pool } = pg;
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});

async function migrate() {
  const client = await pool.connect();
  try {
    console.log('🔄 Début de la migration...');

    // ─── PLAYERS — nouvelles colonnes ───────────────────────────────────────
    const playerColumns = [
      `ALTER TABLE players ADD COLUMN IF NOT EXISTS country TEXT NOT NULL DEFAULT 'unknown'`,
      `ALTER TABLE players ADD COLUMN IF NOT EXISTS last_gold_heal TIMESTAMPTZ DEFAULT NULL`,
      `ALTER TABLE players ADD COLUMN IF NOT EXISTS skill_1_used_at TIMESTAMPTZ DEFAULT NULL`,
      `ALTER TABLE players ADD COLUMN IF NOT EXISTS skill_2_used_at TIMESTAMPTZ DEFAULT NULL`,
      `ALTER TABLE players ADD COLUMN IF NOT EXISTS skill_3_used_at TIMESTAMPTZ DEFAULT NULL`,
      `ALTER TABLE players ADD COLUMN IF NOT EXISTS pvp_wins INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE players ADD COLUMN IF NOT EXISTS boss_kills INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE players ADD COLUMN IF NOT EXISTS last_daily TIMESTAMPTZ DEFAULT NULL`,
    ];
    for (const q of playerColumns) await client.query(q);
    console.log('✅ Table players mise à jour');

    // ─── ZONES — nouvelle table ──────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS zones (
        id            SERIAL PRIMARY KEY,
        key           TEXT NOT NULL UNIQUE,
        name          TEXT NOT NULL,
        emoji         TEXT NOT NULL,
        min_level     INTEGER NOT NULL DEFAULT 1,
        description   TEXT
      );
    `);
    console.log('✅ Table zones créée');

    // ─── MONSTERS — nouvelles colonnes ──────────────────────────────────────
    const monsterColumns = [
      `ALTER TABLE monsters ADD COLUMN IF NOT EXISTS zone_key TEXT DEFAULT 'forest'`,
      `ALTER TABLE monsters ADD COLUMN IF NOT EXISTS trait TEXT NOT NULL DEFAULT 'none'`,
      `ALTER TABLE monsters ADD COLUMN IF NOT EXISTS trait_value INTEGER NOT NULL DEFAULT 0`,
    ];
    for (const q of monsterColumns) await client.query(q);
    // Supprimer l'ancienne colonne min_level qui est remplacée par zone_key
    console.log('✅ Table monsters mise à jour');

    // ─── ITEMS — nouvelles colonnes ──────────────────────────────────────────
    const itemColumns = [
      `ALTER TABLE items ADD COLUMN IF NOT EXISTS weapon_type TEXT DEFAULT NULL`,
      `ALTER TABLE items ADD COLUMN IF NOT EXISTS armor_type TEXT DEFAULT NULL`,
      `ALTER TABLE items ADD COLUMN IF NOT EXISTS effect_1 TEXT DEFAULT NULL`,
      `ALTER TABLE items ADD COLUMN IF NOT EXISTS effect_1_val INTEGER DEFAULT NULL`,
      `ALTER TABLE items ADD COLUMN IF NOT EXISTS effect_2 TEXT DEFAULT NULL`,
      `ALTER TABLE items ADD COLUMN IF NOT EXISTS effect_2_val INTEGER DEFAULT NULL`,
      `ALTER TABLE items ADD COLUMN IF NOT EXISTS effect_3 TEXT DEFAULT NULL`,
      `ALTER TABLE items ADD COLUMN IF NOT EXISTS effect_3_val INTEGER DEFAULT NULL`,
    ];
    for (const q of itemColumns) await client.query(q);
    console.log('✅ Table items mise à jour');

    // ─── SEED ZONES ──────────────────────────────────────────────────────────
    const { rows: zoneCount } = await client.query('SELECT COUNT(*) FROM zones');
    if (parseInt(zoneCount[0].count) === 0) {
      await client.query(`
        INSERT INTO zones (key, name, emoji, min_level, description) VALUES
        ('forest',  'Forêt des Débuts',  '🌲', 1,  'Zone de départ. Monstres faibles, idéale pour apprendre.'),
        ('ruins',   'Ruines Maudites',   '🏚️', 4,  'Les ruines cachent des créatures corrompues. Loot rare possible.'),
        ('mines',   'Mines Profondes',   '⛏️', 7,  'Obscurité totale. Les monstres y sont plus dangereux et imprévisibles.'),
        ('castle',  'Château Maudit',    '🏰', 10, 'Forteresse abandonnée peuplée de créatures qui retournent vos stratégies.'),
        ('dragon',  'Antre du Dragon',   '🌋', 15, 'Le territoire du Dragon Rouge. Seuls les plus forts survivent.');
      `);
      console.log('✅ Zones seedées');
    }

    // ─── RESEED MONSTERS avec zones et traits ────────────────────────────────
    await client.query('DELETE FROM monsters');
    await client.query(`
      INSERT INTO monsters (name, emoji, zone_key, hp, atk, def, xp_reward, gold_min, gold_max, loot_chance, trait, trait_value) VALUES
      -- Forêt des Débuts
      ('Rat des Egouts',   '🐀', 'forest',  35,   5,  1,  20,  3, 10, 0.15, 'double_attack',   50),
      ('Gobelin',          '👺', 'forest',  55,   8,  2,  35,  5, 15, 0.20, 'gold_steal',      10),
      ('Loup Sauvage',     '🐺', 'forest',  70,  10,  3,  50,  8, 20, 0.22, 'atk_growth',      10),
      -- Ruines Maudites
      ('Squelette',        '💀', 'ruins',   90,  13,  8,  70, 10, 25, 0.25, 'high_def',         0),
      ('Orc Pillard',      '👹', 'ruins',  120,  15,  6,  95, 15, 35, 0.28, 'enrage',          50),
      ('Araignee Geante',  '🕷️', 'ruins',  110,  14,  5, 100, 15, 35, 0.28, 'atk_reduce',      15),
      -- Mines Profondes
      ('Vampire',          '🧛', 'mines',  170,  22,  8, 145, 25, 50, 0.32, 'lifesteal',       25),
      ('Golem de Pierre',  '🗿', 'mines',  220,  19, 18, 175, 30, 60, 0.35, 'counter',         30),
      -- Château Maudit
      ('Necromancien',     '🧙', 'castle', 240,  27, 11, 205, 35, 70, 0.38, 'resurrection',    30),
      ('Liche Ancienne',   '☠️', 'castle', 370,  40, 20, 325, 70,120, 0.45, 'def_reduce',      20),
      -- Antre du Dragon
      ('Wyrm des Abysses', '🐲', 'dragon', 300,  33, 14, 260, 50, 90, 0.40, 'def_growth',      10),
      ('Dragon Rouge',     '🔥', 'dragon', 550,  55, 25, 460,100,200, 0.55, 'fire_breath',      3);
    `);
    console.log('✅ Monstres reseedés avec zones et traits');

    // ─── RESEED ITEMS avec types et effets procéduraux de base ───────────────
    await client.query('DELETE FROM inventory');
    await client.query('DELETE FROM items');
    await client.query(`
      INSERT INTO items (name, type, weapon_type, armor_type, rarity, atk_bonus, def_bonus, hp_bonus, effect_1, effect_1_val, description) VALUES
      -- ARMES COMMUNES (0 effet)
      ('Epee Rouillée',     'weapon', 'sword',   NULL, 'common',  4, 0,  0,  NULL,         NULL, 'Une vieille epee trouvee dans un fosse.'),
      ('Dague Ebrechee',    'weapon', 'dagger',  NULL, 'common',  5, 0,  0,  NULL,         NULL, 'Rapide malgre son etat.'),
      ('Baton Fendu',       'weapon', 'staff',   NULL, 'common',  3, 0,  0,  NULL,         NULL, 'Un baton de mage abime.'),
      ('Arc de Bois',       'weapon', 'bow',     NULL, 'common',  4, 0,  0,  NULL,         NULL, 'Simple mais fonctionnel.'),
      ('Marteau Rouillee',  'weapon', 'hammer',  NULL, 'common',  6, 0,  0,  NULL,         NULL, 'Lourd et lent.'),
      ('Faux Brisee',       'weapon', 'scythe',  NULL, 'common',  4, 0,  0,  NULL,         NULL, 'Tranche encore un peu.'),
      -- ARMURES COMMUNES (0 effet)
      ('Tunique de Cuir',   'armor',  NULL, 'leather',  'common',  0, 4, 10,  NULL,         NULL, 'Legere et souple.'),
      ('Cotte de Mailles',  'armor',  NULL, 'chainmail','common',  0, 7, 15,  NULL,         NULL, 'Protection correcte.'),
      ('Plastron de Fer',   'armor',  NULL, 'plate',    'common',  0, 9,  8,  NULL,         NULL, 'Solide mais lourde.'),
      ('Robe de Novice',    'armor',  NULL, 'robe',     'common',  2, 3, 12,  NULL,         NULL, 'Tissee pour les apprentis.'),
      -- ARMES RARES (1 effet)
      ('Epee de Fer',       'weapon', 'sword',   NULL, 'rare',   11, 0,  0,  'lifesteal',   12, 'Forgee par un artisan.'),
      ('Dague du Chasseur', 'weapon', 'dagger',  NULL, 'rare',   13, 0,  0,  'crit_bonus',  15, 'Taille pour les critiques.'),
      ('Baton de Feu',      'weapon', 'staff',   NULL, 'rare',   14, 0,  0,  'ignore_def',  20, 'Crepite de magie.'),
      ('Arc Long',          'weapon', 'bow',     NULL, 'rare',   12, 0,  0,  'poison',      10, 'Portee superieure.'),
      ('Marteau de Guerre', 'weapon', 'hammer',  NULL, 'rare',   16, 0,  0,  'ignore_def',  25, 'Ecrase les armures.'),
      ('Faux de lombre',    'weapon', 'scythe',  NULL, 'rare',   12, 0,  0,  'lifesteal',   18, 'Draine la vie.'),
      -- ARMURES RARES (1 effet)
      ('Armure de Mailles', 'armor',  NULL, 'chainmail','rare',   0, 13, 20,  'regen',        8, 'Se repare seule.'),
      ('Cuir Renforce',     'armor',  NULL, 'leather',  'rare',   0,  9, 25,  'thorns',      10, 'Des pics vers lexterieur.'),
      ('Plastron de Acier', 'armor',  NULL, 'plate',    'rare',   0, 18, 15,  'absorb',      15, 'Absorbe les chocs.'),
      ('Robe Arcanique',    'armor',  NULL, 'robe',     'rare',   5, 10, 18,  'regen',       10, 'Tissee de sorts.');
    `);

    // EPIQUES et LEGENDAIRES avec 2-3 effets — insérés séparément
    await client.query(`
      INSERT INTO items (name, type, weapon_type, armor_type, rarity, atk_bonus, def_bonus, hp_bonus, effect_1, effect_1_val, effect_2, effect_2_val, description) VALUES
      -- ARMES EPIQUES (2 effets)
      ('Lame du Chaos',      'weapon', 'sword',  NULL, 'epic', 22, 0,  0, 'lifesteal', 20, 'ignore_def',  30, 'Taillee dans un metal maudit.'),
      ('Dague de lOmbre',    'weapon', 'dagger', NULL, 'epic', 20, 0,  0, 'crit_bonus',25, 'poison',      15, 'Frappe dans les angles morts.'),
      ('Sceptre Maudit',     'weapon', 'staff',  NULL, 'epic', 26, 0,  0, 'ignore_def', 40, 'lifesteal',  15, 'Maudit ses porteurs.'),
      ('Arc du Predateur',   'weapon', 'bow',    NULL, 'epic', 23, 0,  0, 'poison',    20, 'crit_bonus',  20, 'Empoisonne et critique.'),
      ('Marteau du Titan',   'weapon', 'hammer', NULL, 'epic', 28, 0,  0, 'ignore_def', 35, 'enrage_self',20, 'Porte de lAncien.'),
      ('Grande Faux Maudite','weapon', 'scythe', NULL, 'epic', 24, 0,  0, 'lifesteal', 28, 'enrage_self', 15, 'Moissonne les ames.'),
      -- ARMURES EPIQUES (2 effets)
      ('Armure du Dragon',   'armor', NULL, 'plate',    'epic',  0, 25, 40, 'thorns',  20, 'absorb',      25, 'Ecailles du dernier dragon.'),
      ('Cape du Fantome',    'armor', NULL, 'leather',  'epic',  0, 16, 35, 'absorb',  20, 'regen',       15, 'Passage entre les mondes.'),
      ('Robe du Liche',      'armor', NULL, 'robe',     'epic',  8, 18, 30, 'regen',   18, 'thorns',      12, 'Portee par un mort-vivant.'),
      ('Cuirasse de Guerre', 'armor', NULL, 'chainmail','epic',  0, 22, 45, 'absorb',  18, 'regen',       12, 'Forgee pour les grandes batailles.');
    `);

    await client.query(`
      INSERT INTO items (name, type, weapon_type, armor_type, rarity, atk_bonus, def_bonus, hp_bonus, effect_1, effect_1_val, effect_2, effect_2_val, effect_3, effect_3_val, description) VALUES
      -- ARMES LEGENDAIRES (3 effets)
      ('Excalibur Maudite',  'weapon', 'sword',  NULL, 'legendary', 40, 0, 0, 'lifesteal', 30, 'ignore_def', 50, 'crit_bonus',  30, 'La lame des rois dechue.'),
      ('Ombre Eternelle',    'weapon', 'dagger', NULL, 'legendary', 38, 0, 0, 'crit_bonus',35, 'poison',     25, 'lifesteal',   20, 'Née dans les tenebres absolues.'),
      ('Sceptre du Neant',   'weapon', 'staff',  NULL, 'legendary', 45, 0, 0, 'ignore_def',60, 'lifesteal',  25, 'enrage_self', 25, 'Pouvoir au prix de la raison.'),
      ('Arc Divin',          'weapon', 'bow',    NULL, 'legendary', 42, 0, 0, 'poison',    30, 'crit_bonus', 35, 'ignore_def',  25, 'Fletches de lumiere pure.'),
      ('Mjolnir Maudit',     'weapon', 'hammer', NULL, 'legendary', 48, 0, 0, 'ignore_def',55, 'enrage_self',30, 'lifesteal',   20, 'Le marteau des dieux dechue.'),
      ('Faux de la Mort',    'weapon', 'scythe', NULL, 'legendary', 44, 0, 0, 'lifesteal', 35, 'ignore_def', 40, 'poison',      20, 'La faux de la Mort elle-meme.'),
      -- ARMURES LEGENDAIRES (3 effets)
      ('Egide Celeste',      'armor', NULL, 'plate',    'legendary', 0, 40, 60, 'absorb', 35, 'thorns', 25, 'regen', 20, 'Forgee dans les etoiles.'),
      ('Manteau de lAube',   'armor', NULL, 'leather',  'legendary', 0, 28, 55, 'absorb', 28, 'regen',  22, 'thorns',18, 'Tisse a partir de rayons de soleil.'),
      ('Robe de lUnivers',   'armor', NULL, 'robe',     'legendary',12, 30, 50, 'regen',  25, 'absorb', 25, 'thorns',15, 'Contient les secrets du cosmos.'),
      ('Armure du Chaos',    'armor', NULL, 'chainmail','legendary', 0, 35, 65, 'thorns', 30, 'absorb', 30, 'regen', 18, 'Forgee dans le chaos primordial.');
    `);
    console.log('✅ Items reseedés avec types et effets');

    console.log('');
    console.log('🎉 Migration terminée avec succès !');
    console.log('');
    console.log('Nouvelles tables    : zones');
    console.log('Tables mises à jour : players, monsters, items');
    console.log('Données reseedées   : zones, monsters, items');

  } catch (err) {
    console.error('❌ Erreur migration:', err.message);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

migrate();
