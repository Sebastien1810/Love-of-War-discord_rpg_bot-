import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';

// ─── PAGINATION DES SORTS EN COMBAT ───────────────────────────────────────────
// Page 0 : Attaquer + 3 premiers sorts (+ "Plus de sorts" si besoin)
// Page N : 4 sorts + navigation (précédent / suivant)
// Utilisé par attack.js (prefix 'atk'), group_combat.js (prefix 'gc') et donjon.js (prefix 'dng'/'gdj').

function addSkillButton(row, skill, cooldowns, userId, customPrefix, masteryMap = {}) {
  const cd = cooldowns[skill.id] || 0;
  const mastery = masteryMap[skill.id];
  const mastStar = mastery && mastery.level > 0 ? ` ★${mastery.level + 1}` : '';
  const maxNameLen = mastStar ? 16 : 18;
  const baseName = skill.buttonLabel || skill.name;
  const label = baseName.length > maxNameLen
    ? baseName.substring(0, maxNameLen - 3) + '...'
    : baseName;
  const cdLabel = cd === Infinity ? ' (utilisé)' : cd > 0 ? ` (${cd})` : '';

  row.addComponents(
    new ButtonBuilder()
      .setCustomId(`${customPrefix}_sk_${skill.id}_${userId}`)
      .setLabel(`${skill.emoji ? skill.emoji + ' ' : ''}${label}${mastStar}${cdLabel}`)
      .setStyle(cd > 0 ? ButtonStyle.Secondary : ButtonStyle.Danger)
      .setDisabled(cd > 0)
  );
}

export function buildSkillButtons(skills, cooldowns, userId, currentPage = 0, customPrefix = 'attack', masteryMap = {}) {
  const rows = [];

  // Trie les sorts : disponibles en premier
  const sortedSkills = [...skills].sort((a, b) => {
    const cdA = cooldowns[a.id] || 0;
    const cdB = cooldowns[b.id] || 0;
    return cdA - cdB;
  });

  const skillRow = new ActionRowBuilder();

  if (currentPage === 0) {
    // Page 0 : bouton Attaquer + 3 sorts + (bouton suivant si plus de sorts)
    skillRow.addComponents(
      new ButtonBuilder()
        .setCustomId(`${customPrefix}_basic_${userId}`)
        .setLabel('⚔️ Attaquer')
        .setStyle(ButtonStyle.Primary)
    );

    const pageSkills = sortedSkills.slice(0, 3);
    for (const skill of pageSkills) {
      addSkillButton(skillRow, skill, cooldowns, userId, customPrefix, masteryMap);
    }

    if (sortedSkills.length > 3) {
      skillRow.addComponents(
        new ButtonBuilder()
          .setCustomId(`${customPrefix}_page_next_${userId}`)
          .setLabel('➡️ Plus de sorts')
          .setStyle(ButtonStyle.Secondary)
      );
    }

    rows.push(skillRow);
    return rows;
  }

  // Pages suivantes : 4 sorts max + navigation
  const startIdx = 3 + (currentPage - 1) * 4;
  const pageSkills = sortedSkills.slice(startIdx, startIdx + 4);

  for (const skill of pageSkills) {
    addSkillButton(skillRow, skill, cooldowns, userId, customPrefix, masteryMap);
  }

  rows.push(skillRow);

  const navRow = new ActionRowBuilder();
  navRow.addComponents(
    new ButtonBuilder()
      .setCustomId(`${customPrefix}_page_prev_${userId}`)
      .setLabel('⬅️ Page précédente')
      .setStyle(ButtonStyle.Secondary)
  );

  if (startIdx + 4 < sortedSkills.length) {
    navRow.addComponents(
      new ButtonBuilder()
        .setCustomId(`${customPrefix}_page_next_${userId}`)
        .setLabel('➡️ Page suivante')
        .setStyle(ButtonStyle.Secondary)
    );
  }

  rows.push(navRow);
  return rows;
}

// Retourne 'next' / 'prev' / null selon le customId d'un clic de pagination.
export function getPageDirection(customId, customPrefix) {
  if (customId.startsWith(`${customPrefix}_page_next_`)) return 'next';
  if (customId.startsWith(`${customPrefix}_page_prev_`)) return 'prev';
  return null;
}

// Extrait l'id du sort depuis un customId `${prefix}_sk_${skillId}_${userId}`.
// Nécessaire car skillId peut lui-même contenir des underscores (ex: nec_dmg1).
export function parseSkillIdFromCustomId(customId, customPrefix, userId) {
  const fullPrefix = `${customPrefix}_sk_`;
  if (!customId.startsWith(fullPrefix)) return null;
  const rest = customId.slice(fullPrefix.length);
  const suffix = `_${userId}`;
  return rest.endsWith(suffix) ? rest.slice(0, -suffix.length) : null;
}
