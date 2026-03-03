import { SlashCommandBuilder, EmbedBuilder } from 'discord.js';
import { pool } from '../utils/database.js';
import { CLASSES, RARITY, COUNTRIES, hpBar, xpBar, attacksRemaining, nextResetMs, formatMs, getAvailableSkills, SKILLS, formatItemEffects } from '../utils/game.js';

export const data = new SlashCommandBuilder()
  .setName('profile')
  .setDescription('Affiche votre fiche personnage.')
  .addUserOption(o => o.setName('joueur').setDescription('Voir le profil d\'un autre joueur'));

export async function execute(interaction) {
  await interaction.deferReply();
  const target = interaction.options.getUser('joueur') || interaction.user;

  const { rows } = await pool.query('SELECT * FROM players WHERE user_id=$1', [target.id]);
  if (!rows.length) return interaction.editReply(`❌ **${target.username}** n'a pas encore de personnage.`);

  const p = rows[0];
  const cls = CLASSES[p.class];
  const country = COUNTRIES.find(c => c.code === p.country);
  const remaining = attacksRemaining(p);

  // Equipped items
  const weaponRow = p.equipped_weapon ? (await pool.query('SELECT i.* FROM items i JOIN inventory inv ON inv.item_id=i.id WHERE inv.id=$1', [p.equipped_weapon])).rows[0] : null;
  const armorRow  = p.equipped_armor  ? (await pool.query('SELECT i.* FROM items i JOIN inventory inv ON inv.item_id=i.id WHERE inv.id=$1', [p.equipped_armor])).rows[0]  : null;

  // Available skills
  const skills = getAvailableSkills(p.class, p.level);
  const skillStr = skills.length ? skills.map(s => `${s.emoji} **${s.name}** (Niv.${s.unlockLevel})`).join('\n') : 'Aucune compétence débloquée';

  const weaponStr = weaponRow
    ? `${RARITY[weaponRow.rarity].emoji} **${weaponRow.name}** (${weaponRow.weapon_type})\n${formatItemEffects(weaponRow) || ''}`
    : '*Aucune*';
  const armorStr = armorRow
    ? `${RARITY[armorRow.rarity].emoji} **${armorRow.name}** (${armorRow.armor_type})\n${formatItemEffects(armorRow) || ''}`
    : '*Aucune*';

  const embed = new EmbedBuilder()
    .setTitle(`${cls.emoji} ${p.username} — ${cls.name} Niv.${p.level}`)
    .setColor(cls.color)
    .setDescription(`${country?.label || '🌍'} | 💀 **${p.monsters_killed}** monstres tués | 💰 **${p.gold}** or`)
    .addFields(
      { name: '❤️ HP',      value: `${hpBar(p.hp, p.max_hp)} ${p.hp}/${p.max_hp}`, inline: false },
      { name: '✨ XP',      value: `${xpBar(p.xp, p.xp_next)} ${p.xp}/${p.xp_next}`, inline: false },
      { name: '⚔️ ATK',    value: `${p.atk}`, inline: true },
      { name: '🛡️ DEF',    value: `${p.def}`, inline: true },
      { name: '⚡ Attaques',value: `${remaining}/5`, inline: true },
      { name: '🗡️ Arme',   value: weaponStr, inline: true },
      { name: '🛡️ Armure', value: armorStr,  inline: true },
      { name: '🔮 Compétences', value: skillStr, inline: false },
    )
    .setFooter({ text: `Personnage créé le ${new Date(p.created_at).toLocaleDateString('fr-FR')}` });

  if (remaining < 5) embed.addFields({ name: '⏰ Recharge', value: formatMs(Math.max(0, nextResetMs(p))), inline: true });

  return interaction.editReply({ embeds: [embed] });
}
