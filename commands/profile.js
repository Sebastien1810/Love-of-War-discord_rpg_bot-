import { SlashCommandBuilder, EmbedBuilder } from "discord.js";
import { pool } from "../utils/database.js";
import {
  CLASSES,
  RARITY,
  COUNTRIES,
  hpBar,
  xpBar,
  nextResetMs,
  formatMs,
  getPlayerSkills,
  formatItemEffects,
  computeStats,
  ATTACKS_PER_HOUR,
} from "../utils/game.js";

export const data = new SlashCommandBuilder()
  .setName("profile")
  .setDescription("Affiche votre fiche personnage.")
  .addUserOption((o) =>
    o.setName("joueur").setDescription("Voir le profil d'un autre joueur"),
  );

export async function execute(interaction) {
  await interaction.deferReply();
  const target = interaction.options.getUser("joueur") || interaction.user;

  const { rows } = await pool.query("SELECT * FROM players WHERE user_id=$1", [
    target.id,
  ]);
  if (!rows.length)
    return interaction.editReply(
      `❌ **${target.username}** n'a pas encore de personnage.`,
    );

  const p = rows[0];
  const cls = CLASSES[p.class];
  const country = COUNTRIES.find((c) => c.code === p.country);
  const remaining = Math.max(0, ATTACKS_PER_HOUR - p.attacks_used);

  // Récupérer équipement
  async function fetchEquipped(invId) {
    if (!invId) return null;
    const { rows } = await pool.query(
      `SELECT i.*, inv.rolled_atk, inv.rolled_def, inv.rolled_hp, inv.rolled_effect_val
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

  // ✅ FIX : calculer les vraies stats avec équipement
  const {
    atk: realAtk,
    def: realDef,
    maxHp: realMaxHp,
  } = computeStats(p, weapon, armor, accessory);

  // HP affiché : min(hp_db, realMaxHp) pour éviter l'affichage 524/384
  const displayHp = Math.min(p.hp, realMaxHp);

  // Fragments
  const { rows: fragRows } = await pool.query(
    "SELECT amount FROM fragments WHERE user_id=$1",
    [p.user_id],
  );
  const frags = fragRows[0]?.amount || 0;

  // Skills
  const skills = getPlayerSkills(p.class, p.level, p.skill_specs || {});
  const skillStr = skills.length
    ? skills
        .map(
          (s) => `${s.emoji} **${s.name}** (Niv.${s.unlockLevel})\n*${s.desc}*`,
        )
        .join("\n\n")
    : "Aucune compétence débloquée";

  function itemStr(item) {
    if (!item) return "*Aucun*";
    const r = RARITY[item.rarity];
    const stats = [
      item.rolled_atk > 0 ? `⚔️+${item.rolled_atk}` : null,
      item.rolled_def > 0 ? `🛡️+${item.rolled_def}` : null,
      item.rolled_hp > 0 ? `❤️+${item.rolled_hp}` : null,
    ]
      .filter(Boolean)
      .join(" ");
    const fx = formatItemEffects(item);
    return `${r.emoji} **${item.name}**\n${stats || "—"}${fx ? "\n" + fx : ""}`;
  }

  const embed = new EmbedBuilder()
    .setTitle(`${cls.emoji} ${p.username} — ${cls.name} Niv.${p.level}`)
    .setColor(cls.color)
    .setDescription(
      `${country?.label || "🌍"} | 💀 **${p.monsters_killed}** monstres tués | 💰 **${p.gold.toLocaleString()}** or | 💎 **${frags}** fragments`,
    )
    .addFields(
      // ✅ FIX : affichage HP avec vrai max incluant équipement
      {
        name: "❤️ HP",
        value: `${hpBar(displayHp, realMaxHp)} ${displayHp}/${realMaxHp}`,
        inline: false,
      },
      {
        name: "✨ XP",
        value: `${xpBar(p.xp, p.xp_next)} ${p.xp}/${p.xp_next}`,
        inline: false,
      },
      // ✅ FIX : ATK et DEF avec bonus équipement
      { name: "⚔️ ATK", value: `${realAtk}`, inline: true },
      { name: "🛡️ DEF", value: `${realDef}`, inline: true },
      {
        name: "⚡ Attaques",
        value: `${remaining}/${ATTACKS_PER_HOUR}`,
        inline: true,
      },
      { name: "🗡️ Arme", value: itemStr(weapon), inline: true },
      { name: "🛡️ Armure", value: itemStr(armor), inline: true },
      { name: "💍 Accessoire", value: itemStr(accessory), inline: true },
      { name: "🔮 Compétences", value: skillStr, inline: false },
    )
    .setFooter({
      text: `Personnage créé le ${new Date(p.created_at).toLocaleDateString("fr-FR")}`,
    });

  if (remaining < ATTACKS_PER_HOUR)
    embed.addFields({
      name: "⏰ Recharge",
      value: formatMs(Math.max(0, nextResetMs(p))),
      inline: true,
    });

  return interaction.editReply({ embeds: [embed] });
}
