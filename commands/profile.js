import fs from 'node:fs';
import path from 'node:path';
import {
  SlashCommandBuilder,
  ContainerBuilder,
  TextDisplayBuilder,
  SectionBuilder,
  SeparatorBuilder,
  ThumbnailBuilder,
  AttachmentBuilder,
  MessageFlags,
} from "discord.js";
import { pool, getPlayer } from "../utils/database.js";
import {
  CLASSES,
  RARITY,
  COUNTRIES,
  SPEC_BRANCHES,
  SPRITES,
  getSpriteAttachment,
  hpBar,
  xpBar,
  getPlayerSkills,
  formatItemEffects,
  computeStats,
  MASTERY_NAMES,
  getPlayerSkillsWithChoices,
} from "../utils/game.js";

const SPEC_TO_SPRITE_KEY = {
  paladin:     'paladin',
  berserker:   'berserker',
  dk:          'chevalier_mort',
  necro:       'necromancien',
  elementalist:'elementaliste',
  bard:        'barde',
  assassin:    'assassin',
  ranger:      'rodeur',
  bounty:      'chasseur',
  forgeur:     'forgeur',
  invocateur:  'invocateur',
};
const CLASS_TO_SPRITE_KEY = {
  warrior: 'guerrier',
  mage:    'mage',
  archer:  'archer',
};

function getClassSprite(cls, spec) {
  const key = (spec && SPEC_TO_SPRITE_KEY[spec]) || CLASS_TO_SPRITE_KEY[cls];
  if (!key) return null;
  const spritePath = SPRITES.classes[key];
  if (!spritePath) return null;
  const cleanName = `${key}.png`;
  const { files, thumbnailUrl } = getSpriteAttachment(spritePath, cleanName);
  if (!thumbnailUrl) return null;
  return { file: files[0], filename: cleanName };
}

export const data = new SlashCommandBuilder()
  .setName("profile")
  .setDescription("Affiche votre fiche personnage.")
  .addUserOption((o) =>
    o.setName("joueur").setDescription("Voir le profil d'un autre joueur"),
  );

export async function execute(interaction) {
  await interaction.deferReply();

  const self = await getPlayer(interaction.user.id);
  if (!self || !self.class) {
    return interaction.editReply({
      content: '⚔️ Tu n\'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !',
    });
  }

  const target = interaction.options.getUser("joueur") || interaction.user;

  const [{ rows }, { rows: achRows }, { rows: topSortRows }] = await Promise.all([
    pool.query("SELECT * FROM players WHERE user_id=$1", [target.id]),
    pool.query("SELECT COUNT(*) FROM player_achievements WHERE user_id=$1 AND unlocked=true AND achievement_key IN (SELECT key FROM achievements WHERE type='personal')", [target.id]).catch(() => ({ rows: [{ count: 0 }] })),
    pool.query("SELECT skill_id, uses, mastery_level FROM spell_mastery WHERE user_id=$1 AND mastery_level >= 2 ORDER BY uses DESC LIMIT 3", [target.id]).catch(() => ({ rows: [] })),
  ]);
  if (!rows.length)
    return interaction.editReply(`❌ **${target.username}** n'a pas encore de personnage.`);

  const p = rows[0];
  const achCount = parseInt(achRows[0]?.count || 0);
  const cls = CLASSES[p.class];
  const country = COUNTRIES.find((c) => c.code === p.country);

  async function fetchEquipped(invId) {
    if (!invId) return null;
    const { rows } = await pool.query(
      `SELECT i.*, inv.rolled_atk, inv.rolled_def, inv.rolled_hp, inv.rolled_effect_val, inv.enchantments, inv.upgrade_count, inv.upgrade_bonus
       FROM items i JOIN inventory inv ON inv.item_id=i.id WHERE inv.id=$1`,
      [invId],
    );
    return rows[0] || null;
  }

  const [weapon, armor, accessory] = await Promise.all([
    fetchEquipped(p.equipped_weapon),
    fetchEquipped(p.equipped_armor),
    fetchEquipped(p.equipped_accessory),
  ]);

  const { atk: realAtk, def: realDef, maxHp: realMaxHp } = computeStats(p, weapon, armor, accessory);
  const displayHp = Math.min(p.hp, realMaxHp);

  const { rows: fragRows } = await pool.query("SELECT amount FROM fragments WHERE user_id=$1", [p.user_id]);
  const frags = fragRows[0]?.amount || 0;

  const skills = getPlayerSkills(p.class, p.level, p.skill_specs || {}, p.specialization);

  function itemStr(item) {
    if (!item) return "*Aucun*";
    const r = RARITY[item.rarity];
    const totalAtk = (item.atk_bonus || 0) + (item.rolled_atk || 0);
    const totalDef = (item.def_bonus || 0) + (item.rolled_def || 0);
    const totalHp  = (item.hp_bonus  || 0) + (item.rolled_hp  || 0);
    const stats = [
      totalAtk > 0 ? `⚔️+${totalAtk}` : null,
      totalDef > 0 ? `🛡️+${totalDef}` : null,
      totalHp  > 0 ? `❤️+${totalHp}`  : null,
    ].filter(Boolean).join(" ");
    const fx = formatItemEffects(item);
    const enchants = item.enchantments || [];
    const badges = `${enchants.length ? "✨" : ""}${item.upgrade_count > 0 ? "⬆️" : ""}`;
    const enchantSuffix = enchants.length ? ` — ${enchants.length} enchantement${enchants.length > 1 ? "s" : ""}` : "";
    return `${r.emoji} ${badges ? badges + " " : ""}**${item.name}**${enchantSuffix}\n${stats || "—"}${fx ? "\n" + fx : ""}`;
  }

  // ── Spécialisation ────────────────────────────────────────────────────────
  const branchKey = p.specialization;
  const branch = branchKey && SPEC_BRANCHES[p.class]?.[branchKey];
  const specLine = branch
    ? `${branch.emoji} **${branch.name}** (branche choisie)`
    : p.level >= 10
    ? "⚡ Utilisez `/specialize` pour choisir votre branche !"
    : `🔒 Spécialisation disponible au niveau 10`;

  // ── Skills ────────────────────────────────────────────────────────────────
  const skillChunks = [];
  for (let i = 0; i < skills.length; i += 3) {
    skillChunks.push(
      skills.slice(i, i + 3).map((s) => `${s.emoji} **${s.name}** *(Niv.${s.unlockLevel})*\n${s.desc}`).join("\n\n"),
    );
  }

  // ── Sprite de classe / spécialisation ────────────────────────────────────
  const classSprite = getClassSprite(p.class, p.specialization);

  // ── Components V2 layout ──────────────────────────────────────────────────
  const container = new ContainerBuilder()
    .setAccentColor(cls.color)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        [
          `## ${cls.emoji} ${p.username} — ${cls.name} Niv.**${p.level}**`,
          p.active_title ? `🏅 *${p.active_title}*` : '',
          `${country?.label || "🌍"} | 💀 **${p.monsters_killed}** monstres | 💰 **${p.gold.toLocaleString()}** or | 💎 **${frags}** fragments`,
          `🏆 **${achCount}/15** succès débloqués`,
          "",
          specLine,
        ].join("\n"),
      ),
    )
    .addSeparatorComponents(new SeparatorBuilder())
    .addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent(
            [
              `❤️ **HP** — ${hpBar(displayHp, realMaxHp)} ${displayHp}/${realMaxHp}`,
              `✨ **XP** — ${xpBar(p.xp, p.xp_next)} ${p.xp}/${p.xp_next}`,
            ].join("\n"),
          ),
        )
        .setThumbnailAccessory(
          new ThumbnailBuilder().setURL(
            classSprite ? `attachment://${classSprite.filename}` : target.displayAvatarURL()
          ),
        ),
    )
    .addSeparatorComponents(new SeparatorBuilder())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        [
          `⚔️ **ATK** ${realAtk}  🛡️ **DEF** ${realDef}`,
          "",
          `🗡️ **Arme** — ${itemStr(weapon)}`,
          `🛡️ **Armure** — ${itemStr(armor)}`,
          `💍 **Accessoire** — ${itemStr(accessory)}`,
        ].join("\n"),
      ),
    );

  if (skills.length) {
    container
      .addSeparatorComponents(new SeparatorBuilder())
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent("### 🔮 Compétences"),
      );
    for (const chunk of skillChunks) {
      container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(chunk),
      );
    }
  }

  if (topSortRows.length) {
    const allSkills = getPlayerSkillsWithChoices(p);
    const skillNameMap = Object.fromEntries(allSkills.map(s => [s.id, s]));
    const topSortsStr = topSortRows.map(row => {
      const lvl = parseInt(row.mastery_level) - 1;
      const sk = skillNameMap[row.skill_id];
      const name = sk ? `${sk.emoji} ${sk.name}` : row.skill_id;
      return `${name} ★${lvl + 1}`;
    }).join('  ');
    container
      .addSeparatorComponents(new SeparatorBuilder())
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(`📚 **Sorts maîtrisés :** ${topSortsStr}`),
      );
  }

  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(
      `-# Personnage créé le ${new Date(p.created_at).toLocaleDateString("fr-FR")}`,
    ),
  );

  return interaction.editReply({
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    ...(classSprite ? { files: [classSprite.file] } : {}),
  });
}
