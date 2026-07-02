import {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ComponentType,
} from 'discord.js';
import { pool, rollItemStats, getPlayer } from '../utils/database.js';
import {
  PROFESSIONS,
  RECIPES,
  getProfessionXpRequired,
  sendTutorialTip,
} from '../utils/game.js';
import { incrementQuestProgress, announceQuestCompletions } from '../utils/quests.js';
import { checkAndUnlockAchievement, updateServerScore } from '../utils/achievements.js';

export const data = new SlashCommandBuilder()
  .setName('craft')
  .setDescription('Système de métier et de fabrication')
  .addSubcommand(sub =>
    sub.setName('metier').setDescription('Voir votre métier, niveau et progression'))
  .addSubcommand(sub =>
    sub.setName('recettes').setDescription('Voir les recettes disponibles et verrouillées'))
  .addSubcommand(sub =>
    sub.setName('fabriquer')
      .setDescription('Fabriquer un objet avec vos matériaux')
      .addStringOption(opt =>
        opt.setName('nom').setDescription('Nom exact de la recette').setRequired(true)));

export async function execute(interaction) {
  await interaction.deferReply();
  const userId = interaction.user.id;

  const player = await getPlayer(userId);
  if (!player || !player.class) return interaction.editReply('⚔️ Tu n\'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !');
  const sub = interaction.options.getSubcommand();

  // Tutorial tip — premier accès à /craft
  await sendTutorialTip(userId, 'first_craft_open', interaction.channel, "Tu peux fabriquer des équipements avec tes matériaux ! Chaque métier a ses propres recettes — consulte **/craft recettes** pour voir ce que tu peux créer.").catch(() => {});

  if (sub === 'metier') return showMetier(interaction, player);
  if (sub === 'recettes') return showRecettes(interaction, player);
  if (sub === 'fabriquer') return fabriquer(interaction, player, interaction.options.getString('nom'));
}

// ─── /craft metier ────────────────────────────────────────────────────────────
async function showMetier(interaction, player) {
  const profKey = player.specialization || player.class;
  const prof = PROFESSIONS[profKey];
  if (!prof || !player.profession) {
    return interaction.editReply('❌ Vous n\'avez pas encore de métier. Créez un personnage avec `/start`.');
  }

  const level = parseInt(player.craft_level) || 1;
  const xp    = parseInt(player.craft_xp)    || 0;
  const xpNeeded = getProfessionXpRequired(level);
  const xpPct = Math.min(100, Math.floor((xp / xpNeeded) * 100));
  const barFilled = Math.floor(xpPct / 10);
  const xpBar = '█'.repeat(barFilled) + '░'.repeat(10 - barFilled);

  const recipes = RECIPES[player.profession] || [];
  const unlocked = recipes.filter(r => r.level <= level);
  const nextRecipe = recipes.find(r => r.level > level);

  const embed = new EmbedBuilder()
    .setTitle(`${prof.emoji} Métier — ${player.profession}`)
    .setColor(prof.color)
    .setDescription([
      `**${player.username}** • Niveau de métier **${level}**`,
      '',
      `📊 XP : **${xp} / ${xpNeeded}** *(${xpPct}%)*`,
      `\`${xpBar}\``,
      '',
      unlocked.length
        ? `✅ **Recettes débloquées :** ${unlocked.map(r => r.name).join(', ')}`
        : '🔒 Aucune recette débloquée pour l\'instant.',
      nextRecipe ? `\n🔒 Prochaine recette : **${nextRecipe.name}** au niveau **${nextRecipe.level}**` : '',
    ].join('\n'))
    .setFooter({ text: 'Utilisez /craft recettes pour voir toutes les recettes.' });

  await interaction.editReply({ embeds: [embed] });
}

// ─── /craft recettes ──────────────────────────────────────────────────────────
async function showRecettes(interaction, player) {
  const prof = PROFESSIONS[player.specialization || player.class];
  if (!prof || !player.profession) {
    return interaction.editReply('❌ Vous n\'avez pas encore de métier.');
  }

  const level = parseInt(player.craft_level) || 1;
  const recipes = RECIPES[player.profession] || [];

  const lines = recipes.map(r => {
    const available = r.level <= level;
    const matList = Object.entries(r.materials).map(([m, q]) => `${m} ×${q}`).join(', ');
    const icon = available ? '✅' : `🔒 Niv.${r.level}`;
    return `${icon} **${r.name}**\n> ${matList}`;
  });

  const embed = new EmbedBuilder()
    .setTitle(`${prof.emoji} Recettes — ${player.profession}`)
    .setColor(prof.color)
    .setDescription(lines.join('\n\n') || 'Aucune recette disponible.')
    .setFooter({ text: 'Utilisez /craft fabriquer <nom> pour fabriquer un objet.' });

  await interaction.editReply({ embeds: [embed] });
}

// ─── /craft fabriquer ─────────────────────────────────────────────────────────
async function fabriquer(interaction, player, itemName) {
  const prof = PROFESSIONS[player.specialization || player.class];
  if (!prof || !player.profession) {
    return interaction.editReply('❌ Vous n\'avez pas encore de métier.');
  }

  const level = parseInt(player.craft_level) || 1;
  const xp    = parseInt(player.craft_xp)    || 0;
  const recipes = RECIPES[player.profession] || [];
  const recipe = recipes.find(r => r.name.toLowerCase() === itemName.toLowerCase());

  if (!recipe) return interaction.editReply(`❌ Recette introuvable : **${itemName}**\nUtilisez \`/craft recettes\` pour voir les recettes disponibles.`);
  if (recipe.level > level) return interaction.editReply(`🔒 Cette recette requiert le niveau de métier **${recipe.level}** (vous avez ${level}).`);

  // Vérifier les matériaux disponibles
  const { rows: matRows } = await pool.query(
    `SELECT m.name, pm.quantity, m.id
     FROM player_materials pm
     JOIN materials m ON m.id = pm.material_id
     WHERE pm.user_id = $1`,
    [player.user_id]
  );
  const stock = {};
  for (const r of matRows) stock[r.name] = { qty: parseInt(r.quantity), id: r.id };

  const missing = [];
  for (const [matName, needed] of Object.entries(recipe.materials)) {
    const have = stock[matName]?.qty || 0;
    if (have < needed) missing.push(`**${matName}** : ${have}/${needed}`);
  }

  if (missing.length) {
    return interaction.editReply(
      `❌ Matériaux insuffisants pour **${recipe.name}** :\n${missing.join('\n')}`
    );
  }

  // Taux de succès selon le niveau
  const successRate = level <= 10 ? 0.60 : level <= 30 ? 0.70 : level <= 60 ? 0.80 : 0.90;
  const success = Math.random() < successRate;

  // Trouver l'item dans la DB
  const { rows: itemRows } = await pool.query(
    'SELECT * FROM items WHERE name = $1',
    [recipe.name]
  );
  const baseItem = itemRows[0];

  if (success) {
    // Consommer tous les matériaux
    for (const [matName, needed] of Object.entries(recipe.materials)) {
      await pool.query(
        'UPDATE player_materials SET quantity = quantity - $1 WHERE user_id = $2 AND material_id = $3',
        [needed, player.user_id, stock[matName].id]
      );
    }

    // Ajouter l'item à l'inventaire avec stats rolées
    let addedItem = recipe.name;
    if (baseItem) {
      const rolled = rollItemStats(baseItem);
      await pool.query(
        `INSERT INTO inventory (user_id, item_id, rolled_atk, rolled_def, rolled_hp, rolled_effect_val)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [player.user_id, baseItem.id, rolled.rolled_atk, rolled.rolled_def, rolled.rolled_hp, rolled.rolled_effect_val]
      );
      addedItem = `${baseItem.name} (+${rolled.rolled_atk} ATK / +${rolled.rolled_def} DEF / +${rolled.rolled_hp} HP)`;
    }

    // +20 XP craft, vérifier level up
    const newXp = xp + 20;
    const xpNeeded = getProfessionXpRequired(level);
    let newLevel = level;
    let newCraftXp = newXp;
    if (newXp >= xpNeeded) {
      newLevel = level + 1;
      newCraftXp = newXp - xpNeeded;
    }
    await pool.query(
      'UPDATE players SET craft_level=$1, craft_xp=$2 WHERE user_id=$3',
      [newLevel, newCraftXp, player.user_id]
    );

    const embed = new EmbedBuilder()
      .setTitle(`${prof.emoji} Craft réussi !`)
      .setColor(0x2ecc71)
      .setDescription([
        `✅ Vous avez fabriqué : **${addedItem}** !`,
        '',
        `🔬 XP Métier : +20 *(${newCraftXp}/${getProfessionXpRequired(newLevel)})*`,
        newLevel > level ? `\n✨ **Niveau de métier ${newLevel} atteint !**` : '',
      ].join('\n'));

    await interaction.editReply({ embeds: [embed] });
    const questCompletions = await incrementQuestProgress(player.user_id, 'craft_success', 1).catch(() => []);
    await announceQuestCompletions(interaction.channel, questCompletions);
    const _gIdC = interaction.guildId;
    await checkAndUnlockAchievement(player.user_id, 'craft_success', 1, _gIdC, interaction.channel).catch(() => {});
    await updateServerScore(_gIdC, 'server_crafts', 1).catch(() => {});
  } else {
    // Échec — récupérer 50% des matériaux
    const recovered = [];
    for (const [matName, needed] of Object.entries(recipe.materials)) {
      const lost = Math.ceil(needed * 0.5);
      const kept = needed - lost;
      if (kept > 0) {
        await pool.query(
          'UPDATE player_materials SET quantity = quantity - $1 WHERE user_id = $2 AND material_id = $3',
          [lost, player.user_id, stock[matName].id]
        );
        recovered.push(`${matName} (perdu ${lost}, conservé ${kept})`);
      } else {
        await pool.query(
          'UPDATE player_materials SET quantity = quantity - $1 WHERE user_id = $2 AND material_id = $3',
          [needed, player.user_id, stock[matName].id]
        );
        recovered.push(`${matName} (tout perdu)`);
      }
    }

    // +8 XP même en cas d'échec
    const newXp = xp + 8;
    const xpNeeded = getProfessionXpRequired(level);
    let newLevel = level;
    let newCraftXp = newXp;
    if (newXp >= xpNeeded) {
      newLevel = level + 1;
      newCraftXp = newXp - xpNeeded;
    }
    await pool.query(
      'UPDATE players SET craft_level=$1, craft_xp=$2 WHERE user_id=$3',
      [newLevel, newCraftXp, player.user_id]
    );

    const embed = new EmbedBuilder()
      .setTitle(`${prof.emoji} Craft échoué…`)
      .setColor(0xe74c3c)
      .setDescription([
        `❌ La fabrication de **${recipe.name}** a échoué ! (${Math.round(successRate * 100)}% de chance)`,
        '',
        '**Matériaux :**',
        recovered.join('\n'),
        '',
        `🔬 XP Métier : +8 *(${newCraftXp}/${getProfessionXpRequired(newLevel)})*`,
        newLevel > level ? `\n✨ **Niveau de métier ${newLevel} atteint !**` : '',
      ].join('\n'));

    await interaction.editReply({ embeds: [embed] });
  }
}
