import {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  MessageFlags, ContainerBuilder, TextDisplayBuilder, SectionBuilder,
  ThumbnailBuilder, SeparatorBuilder, StringSelectMenuBuilder, ComponentType,
} from 'discord.js';
import { pool, rollItemStats } from '../utils/database.js';
import { RARITY, SPRITES, getSpriteAttachment, sendTutorialTip, ENCHANT_COSTS, ENCHANT_EFFECTS, ENCHANT_MAX, getUpgradeCost, rollUpgradeBonus, EFFECT_CHANGE_COST } from '../utils/game.js';

// ─── ENCHANTEMENT ─────────────────────────────────────────────────────────────
// Redirection depuis /inventory : Discord ne permet pas d'invoquer une slash
// command depuis un bouton, donc /inventory dépose ici l'item que le joueur
// veut enchanter, et la prochaine ouverture de /forge saute direct à l'écran
// de confirmation pour cet item.
export const pendingEnchantPreselect = new Map(); // userId -> invId

function enchantCost(type, currentCount) {
  const costs = ENCHANT_COSTS[type] || ENCHANT_COSTS.accessory;
  return currentCount < costs.length ? costs[currentCount] : null;
}

async function fetchEnchantableItems(userId, player) {
  const ids = [player.equipped_weapon, player.equipped_armor, player.equipped_accessory].filter(Boolean);
  if (!ids.length) return [];
  const { rows } = await pool.query(
    `SELECT inv.id AS inv_id, inv.enchantments, i.name, i.type, i.rarity
     FROM inventory inv JOIN items i ON inv.item_id = i.id
     WHERE inv.id = ANY($1) AND inv.user_id = $2`,
    [ids, userId]
  );
  return rows;
}

function buildEnchantSelectContainer(items, player) {
  const options = items.map(it => {
    const count = (it.enchantments || []).length;
    const cost = enchantCost(it.type, count);
    const costStr = cost === null ? 'MAX atteint' : `${cost.toLocaleString()} or`;
    return {
      label: `${it.name} — ${count} enchantement(s)`.slice(0, 100),
      description: `Coût prochain : ${costStr}`.slice(0, 100),
      value: String(it.inv_id),
    };
  });
  const text = [
    `⚗️ **Enchanter un item**`,
    ``,
    `Choisis l'item équipé à enchanter :`,
    `💰 **Or :** ${player.gold.toLocaleString()}`,
  ].join('\n');
  const c = new ContainerBuilder()
    .setAccentColor(0x9b59b6)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(text))
    .addSeparatorComponents(new SeparatorBuilder())
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`forge_enchant_select_${player.user_id}`)
        .setPlaceholder("Choisis un item à enchanter...")
        .addOptions(options),
    ))
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`forge_leave_${player.user_id}`).setLabel('❌ Annuler').setStyle(ButtonStyle.Danger),
    ));
  return c;
}

function buildEnchantConfirmContainer(item, player, cost) {
  const enchants = item.enchantments || [];
  const list = enchants.length
    ? enchants.map(e => {
        const def = ENCHANT_EFFECTS.find(x => x.id === e.effect);
        return `• ${def?.label || e.effect} — ${def?.description || ''}`;
      }).join('\n')
    : 'Aucun';
  const text = [
    `⚗️ **Enchanter ${item.name}**`,
    ``,
    `Enchantements actuels (${enchants.length}/${ENCHANT_MAX}) :`,
    list,
    ``,
    `💰 **Coût :** ${cost.toLocaleString()} or`,
    `🎲 L'effet sera aléatoire parmi tous les effets disponibles`,
    `⚠️ L'effet peut se répéter sur le même item.`,
  ].join('\n');
  return new ContainerBuilder()
    .setAccentColor(0x9b59b6)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(text))
    .addSeparatorComponents(new SeparatorBuilder())
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`forge_enchant_confirm_${item.inv_id}_${player.user_id}`).setLabel('✅ Confirmer').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`forge_enchant_cancel_${player.user_id}`).setLabel('❌ Annuler').setStyle(ButtonStyle.Secondary),
    ));
}

// ─── AMÉLIORATION D'ITEM ────────────────────────────────────────────────────────
// Fetch complet des items équipés (stats roulées + upgrade + enchantements),
// utilisé par les 2 nouveaux systèmes (amélioration ET changement d'effet).
async function fetchEquippedItemsFull(userId, player) {
  const ids = [player.equipped_weapon, player.equipped_armor, player.equipped_accessory].filter(Boolean);
  if (!ids.length) return [];
  const { rows } = await pool.query(
    `SELECT inv.id AS inv_id, inv.enchantments, inv.rolled_atk, inv.rolled_def, inv.rolled_hp,
            inv.upgrade_count, inv.upgrade_bonus, i.name, i.type, i.rarity
     FROM inventory inv JOIN items i ON inv.item_id = i.id
     WHERE inv.id = ANY($1) AND inv.user_id = $2`,
    [ids, userId]
  );
  return rows;
}

function buildUpgradeSelectContainer(items, player) {
  const options = items.map(it => {
    const cost = getUpgradeCost(it.upgrade_count);
    return {
      label: `${it.name} — Amélioration ${it.upgrade_count} — Coût: ${cost.toLocaleString()} or`.slice(0, 100),
      description: `Bonus cumulatif actuel : +${it.upgrade_bonus}%`.slice(0, 100),
      value: String(it.inv_id),
    };
  });
  const text = [
    `⬆️ **Améliorer un item**`,
    ``,
    `Choisis l'item équipé à améliorer :`,
    `💰 **Or :** ${player.gold.toLocaleString()}`,
  ].join('\n');
  return new ContainerBuilder()
    .setAccentColor(0xe67e22)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(text))
    .addSeparatorComponents(new SeparatorBuilder())
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`forge_upgrade_select_${player.user_id}`)
        .setPlaceholder("Choisis un item à améliorer...")
        .addOptions(options),
    ))
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`forge_leave_${player.user_id}`).setLabel('❌ Annuler').setStyle(ButtonStyle.Danger),
    ));
}

function buildUpgradeConfirmContainer(item, player, cost) {
  const text = [
    `⬆️ **Améliorer ${item.name}**`,
    ``,
    `Améliorations actuelles : ${item.upgrade_count}`,
    `Bonus cumulatif actuel : +${item.upgrade_bonus}% stats`,
    ``,
    `Cette amélioration ajoutera entre **+3%** et **+15%** à toutes les stats de l'item.`,
    ``,
    `💰 **Coût :** ${cost.toLocaleString()} or`,
    `🎲 Le bonus est aléatoire entre +3% et +15%`,
  ].join('\n');
  return new ContainerBuilder()
    .setAccentColor(0xe67e22)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(text))
    .addSeparatorComponents(new SeparatorBuilder())
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`forge_upgrade_confirm_${item.inv_id}_${player.user_id}`).setLabel('✅ Confirmer').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`forge_enchant_cancel_${player.user_id}`).setLabel('❌ Annuler').setStyle(ButtonStyle.Secondary),
    ));
}

// ─── CHANGEMENT D'EFFET ─────────────────────────────────────────────────────────
function buildEffectChangeSelectContainer(items, player) {
  const enchantedItems = items.filter(it => (it.enchantments || []).length > 0);
  const options = enchantedItems.map(it => ({
    label: `${it.name} — ${it.enchantments.length} enchantement(s)`.slice(0, 100),
    value: String(it.inv_id),
  }));
  const text = [
    `🔄 **Changer un effet**`,
    ``,
    `Choisis l'item équipé à modifier :`,
    `💰 **Or :** ${player.gold.toLocaleString()}`,
  ].join('\n');
  return new ContainerBuilder()
    .setAccentColor(0x9b59b6)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(text))
    .addSeparatorComponents(new SeparatorBuilder())
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`forge_effect_select_${player.user_id}`)
        .setPlaceholder("Choisis un item à modifier...")
        .addOptions(options),
    ))
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`forge_leave_${player.user_id}`).setLabel('❌ Annuler').setStyle(ButtonStyle.Danger),
    ));
}

function buildEffectChangeConfirmContainer(item, player) {
  const enchants = item.enchantments || [];
  const list = enchants.map(e => {
    const def = ENCHANT_EFFECTS.find(x => x.id === e.effect);
    return `• ${def?.label || e.effect} — ${def?.description || ''}`;
  }).join('\n');
  const text = [
    `🔄 **Changer un effet — ${item.name}**`,
    ``,
    `Effets actuels :`,
    list,
    ``,
    `💰 **Coût :** ${EFFECT_CHANGE_COST.toLocaleString()} or`,
    `⚠️ Un effet aléatoire sera **REMPLACÉ** par un autre effet aléatoire.`,
    `Tu ne peux pas choisir lequel sera remplacé ni le remplaçant.`,
  ].join('\n');
  return new ContainerBuilder()
    .setAccentColor(0x9b59b6)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(text))
    .addSeparatorComponents(new SeparatorBuilder())
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`forge_effect_confirm_${item.inv_id}_${player.user_id}`).setLabel('✅ Confirmer').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`forge_enchant_cancel_${player.user_id}`).setLabel('❌ Annuler').setStyle(ButtonStyle.Secondary),
    ));
}

// ─── GARETH ───────────────────────────────────────────────────────────────────
function getGarethDialogue(player) {
  if (Math.random() < 0.2) {
    return [
      "J'ai pas dormi. Sois bref.",
      "Bonne journée aujourd'hui. J'ai forgé une lame magnifique ce matin. Tu veux quoi ?",
      "J'ai trouvé quelque chose d'étrange dans le minerai hier... Enfin. C'est pas ton problème.",
    ][Math.floor(Math.random() * 3)];
  }
  if (player.hp < player.max_hp * 0.5) return "T'as pris une raclée hein. Ça se voit. Montre-moi tes armes.";
  if (player.level >= 50) return "... Respect. Assieds-toi. Je m'occupe de toi en priorité.";
  if (player.level >= 30) return "Un vétéran. Je t'écoute.";
  if (player.level >= 10) return "Ah. T'es encore vivant. Bien. Qu'est-ce que tu veux ?";
  return "T'as l'air d'un bleu. Fais pas casser mon matériel.";
}

const GARETH_TALKS = [
  "Le meilleur acier vient des Mines du niveau 3. Mais peu osent y aller.",
  "J'ai forgé pendant 40 ans. Chaque arme que je crée a une âme.",
  "Un jour quelqu'un m'a apporté un métal que j'avais jamais vu. Noir comme la nuit. J'ai refusé de le travailler.",
  "Les guerriers modernes savent plus prendre soin de leurs armes. C'est une honte.",
];

// ─── FORGE LOGIC ─────────────────────────────────────────────────────────────
function getForgeCost(fromRarity, level) {
  const tier = level <= 10 ? 0 : level <= 20 ? 1 : 2;
  const costs = {
    common: { frags: 5,  gold: [150, 300, 500] },
    rare:   { frags: 15, gold: [600, 1200, 2000] },
    epic:   { frags: 40, gold: [2000, 4000, 8000] },
  };
  const c = costs[fromRarity];
  return c ? { frags: c.frags, gold: c.gold[tier] } : null;
}
const FORGE_UP = { common: 'rare', rare: 'epic', epic: 'legendary' };

// ─── BUILDERS ─────────────────────────────────────────────────────────────────
function buildMainContainer(player, frags, dialogue, thumbnailUrl = null) {
  const opts = ['common', 'rare', 'epic'].map(r => {
    const cost = getForgeCost(r, player.level);
    const target = FORGE_UP[r];
    const ok = frags >= cost.frags && player.gold >= cost.gold;
    return `${ok ? '✅' : '❌'} ${RARITY[r].emoji} **${RARITY[r].label}** → ${RARITY[target].emoji} **${RARITY[target].label}** — 💎 ${cost.frags} frags + 💰 ${cost.gold.toLocaleString()} or`;
  });
  const mainText = `⚒️ **La Forge de Gareth**\n` +
    `La chaleur du feu te frappe dès l'entrée. Des armes en cours de fabrication jonchent les établis.\n\n` +
    `**Gareth :** *"${dialogue}"*\n\n` +
    `**Forger un item** — résultat entièrement aléatoire :\n${opts.join('\n')}\n\n` +
    `💎 **Fragments :** ${frags} | 💰 **Or :** ${player.gold.toLocaleString()}`;

  const c = new ContainerBuilder().setAccentColor(0xe67e22);
  if (thumbnailUrl) {
    c.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(mainText))
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(thumbnailUrl)),
    );
  } else {
    c.addTextDisplayComponents(new TextDisplayBuilder().setContent(mainText));
  }
  return c
    .addSeparatorComponents(new SeparatorBuilder())
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`forge_common_${player.user_id}`).setLabel('Commun → Rare').setStyle(ButtonStyle.Primary).setDisabled(frags < 5 || player.gold < getForgeCost('common', player.level).gold),
      new ButtonBuilder().setCustomId(`forge_rare_${player.user_id}`).setLabel('Rare → Épique').setStyle(ButtonStyle.Primary).setDisabled(frags < 15 || player.gold < getForgeCost('rare', player.level).gold),
      new ButtonBuilder().setCustomId(`forge_epic_${player.user_id}`).setLabel('Épique → Légendaire').setStyle(ButtonStyle.Success).setDisabled(frags < 40 || player.gold < getForgeCost('epic', player.level).gold),
    ))
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`forge_enchant_${player.user_id}`).setLabel('⚗️ Enchanter un item').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`forge_upgrade_${player.user_id}`).setLabel('⬆️ Améliorer un item').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`forge_effect_${player.user_id}`).setLabel('🔄 Changer un effet').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`forge_talk_${player.user_id}`).setLabel('💬 Parler').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`forge_leave_${player.user_id}`).setLabel('❌ Partir').setStyle(ButtonStyle.Danger),
    ));
}

function infoContainer(color, text) {
  return new ContainerBuilder()
    .setAccentColor(color)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
}

function infoContainerWithBack(color, text, userId) {
  return new ContainerBuilder()
    .setAccentColor(color)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(text))
    .addSeparatorComponents(new SeparatorBuilder())
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`forge_enchant_cancel_${userId}`).setLabel('🔙 Retour').setStyle(ButtonStyle.Secondary),
    ));
}

// ─── EXECUTE ──────────────────────────────────────────────────────────────────
export const data = new SlashCommandBuilder()
  .setName('forge')
  .setDescription('Rendre visite à Gareth le Forgeron — forger des items de rareté supérieure.');

export async function execute(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const userId = interaction.user.id;

  const [{ rows: pRows }, { rows: fRows }] = await Promise.all([
    pool.query('SELECT * FROM players WHERE user_id=$1', [userId]),
    pool.query('SELECT amount FROM fragments WHERE user_id=$1', [userId]),
  ]);
  if (!pRows[0] || !pRows[0].class) return interaction.editReply({ content: '⚔️ Tu n\'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !' });
  let player = pRows[0];
  let frags = fRows[0]?.amount || 0;

  const { files, thumbnailUrl } = getSpriteAttachment(SPRITES.npcs.gareth, 'gareth.png');

  // Tutorial tip — première visite de la forge
  await sendTutorialTip(userId, 'first_forge_visit', interaction.channel, "Gareth peut améliorer tes items en échange de fragments. Démantèle les items inutiles avec **/dismantle** pour obtenir des fragments !").catch(() => {});

  // ── Forgeur de Combat — dialogue spécial ────────────────────────────────────
  const forInteret = player.skill_choices?.forgeur_interest === 'true' || player.skill_choices?.forgeur_interest === true;
  if (forInteret && !player.specialization && player.level >= 10) {
    const forgeurText = [
      `⚒️ **La Forge de Gareth**`,
      ``,
      `**Gareth :** *"...Attends. Je t'ai observé la dernière fois que t'es venu. Y'a quelque chose de différent dans ta façon de te battre. T'as pas juste de la force brute. T'as... de l'ingéniosité."*`,
      ``,
      `*Il pose son marteau lentement et te regarde droit dans les yeux.*`,
      ``,
      `**Gareth :** *"J'ai mis 30 ans à mettre au point ce style. L'art du Forgeur de Combat. Tourelles, bombes, pièges mécaniques. Tu veux vraiment apprendre ça ?"*`,
      ``,
      `⚠️ **Ce choix est permanent.** Tu deviendras un **Forgeur de Combat** — une spécialisation secrète disponible pour toutes les classes.`,
    ].join('\n');
    const forgeurC = new ContainerBuilder()
      .setAccentColor(0xe67e22)
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(forgeurText))
      .addSeparatorComponents(new SeparatorBuilder())
      .addActionRowComponents(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`forge_become_forgeur_${userId}`).setLabel("⚙️ Apprendre l'art du Forgeur").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`forge_leave_${userId}`).setLabel('❌ Peut-être une autre fois').setStyle(ButtonStyle.Danger),
      ));
    const forgeurMsg = await interaction.editReply({
      flags: MessageFlags.IsComponentsV2,
      files,
      components: [forgeurC],
    });
    const forgeurCollector = forgeurMsg.createMessageComponentCollector({
      filter: i => i.user.id === userId,
      time: 120000,
      max: 1,
    });
    forgeurCollector.on('collect', async i => {
      await i.deferUpdate();
      if (i.customId === `forge_become_forgeur_${userId}`) {
        try {
          console.log('[FORGEUR] Acceptation pour user:', userId);
          await pool.query(
            "UPDATE players SET specialization='forgeur', spec_chosen=true, profession='Ingénieur de Combat' WHERE user_id=$1",
            [userId],
          );
          console.log('[FORGEUR] Spécialisation mise à jour');
          await interaction.editReply({
            flags: MessageFlags.IsComponentsV2,
            components: [new ContainerBuilder().setAccentColor(0x2ecc71)
              .addTextDisplayComponents(new TextDisplayBuilder().setContent(
                `✅ **Tu es maintenant un Forgeur de Combat !**\n\n**Gareth :** *"Bien. L'entraînement commence maintenant. Commence par poser ta première tourelle au combat — tu verras."*\n\nUtilise \`/attack\` pour découvrir tes nouvelles compétences.`
              ))],
          });
          console.log('[FORGEUR] Message final envoyé OK');
        } catch (error) {
          console.error('[FORGEUR] ERREUR:', error);
          try {
            await interaction.editReply({
              flags: MessageFlags.IsComponentsV2,
              components: [infoContainer(0xe74c3c, "❌ Une erreur est survenue lors de l'acceptation. Réessaie avec `/forge`.")],
            });
          } catch (e) {
            console.error('[FORGEUR] Impossible d\'envoyer le message d\'erreur:', e.message);
          }
        }
      } else {
        await interaction.editReply({
          flags: MessageFlags.IsComponentsV2,
          components: [infoContainer(0x95a5a6, `**Gareth :** *"Quand t'auras pris ta décision, reviens me voir."*`)],
        });
      }
    });
    forgeurCollector.on('end', (_, reason) => {
      if (reason === 'time') interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [infoContainer(0x95a5a6, '*(menu expiré)*')] }).catch(() => {});
    });
    return;
  }

  // Redirection depuis /inventory — item pré-sélectionné pour enchantement :
  // on saute direct à l'écran de confirmation au lieu du menu principal.
  let initialComponents = null;
  if (pendingEnchantPreselect.has(userId)) {
    const preselectInvId = pendingEnchantPreselect.get(userId);
    pendingEnchantPreselect.delete(userId);
    const items = await fetchEnchantableItems(userId, player);
    const preselectItem = items.find(it => it.inv_id === preselectInvId);
    if (preselectItem) {
      const count = (preselectItem.enchantments || []).length;
      const cost = enchantCost(preselectItem.type, count);
      initialComponents = cost === null
        ? [infoContainerWithBack(0xe74c3c, `❌ Cet item a déjà ${ENCHANT_MAX} enchantements — maximum atteint !`, userId)]
        : [buildEnchantConfirmContainer(preselectItem, player, cost)];
    }
  }

  const dialogue = getGarethDialogue(player);
  const msg = await interaction.editReply({
    flags: MessageFlags.IsComponentsV2,
    files,
    components: initialComponents || [buildMainContainer(player, frags, dialogue, thumbnailUrl)],
  });

  const collector = msg.createMessageComponentCollector({
    filter: i => {
      if (i.user.id !== userId) {
        i.reply({ content: "Ce n'est pas ton menu.", flags: MessageFlags.Ephemeral }).catch(() => {});
        return false;
      }
      return true;
    },
    time: 300000,
  });

  collector.on('collect', async i => {
    await i.deferUpdate();
    const id = i.customId.replace(`_${userId}`, '');

    if (id === 'forge_leave') {
      await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [infoContainer(0xe67e22, '**Gareth :** *"Reviens quand t\'as besoin."*')] });
      return collector.stop('done');
    }

    if (id === 'forge_talk') {
      const line = GARETH_TALKS[Math.floor(Math.random() * GARETH_TALKS.length)];
      const fresh = await pool.query('SELECT * FROM players WHERE user_id=$1', [userId]);
      player = fresh.rows[0];
      await interaction.editReply({ flags: MessageFlags.IsComponentsV2, files, components: [buildMainContainer(player, frags, line, thumbnailUrl)] });
      return;
    }

    // ── Enchantement ────────────────────────────────────────────────────────
    if (id === 'forge_enchant') {
      const items = await fetchEnchantableItems(userId, player);
      if (!items.length) {
        await interaction.editReply({
          flags: MessageFlags.IsComponentsV2,
          components: [infoContainerWithBack(0xe74c3c, "❌ Tu dois avoir au moins un item équipé pour l'enchanter. Utilise `/inventory` pour équiper un objet.", userId)],
        });
        return;
      }
      await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [buildEnchantSelectContainer(items, player)] });
      return;
    }

    if (i.componentType === ComponentType.StringSelect && id === 'forge_enchant_select') {
      const invId = parseInt(i.values[0], 10);
      const items = await fetchEnchantableItems(userId, player);
      const item = items.find(it => it.inv_id === invId);
      if (!item) {
        await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [infoContainerWithBack(0xe74c3c, '❌ Item introuvable.', userId)] });
        return;
      }
      const count = (item.enchantments || []).length;
      const cost = enchantCost(item.type, count);
      if (cost === null) {
        await interaction.editReply({
          flags: MessageFlags.IsComponentsV2,
          components: [infoContainerWithBack(0xe74c3c, `❌ Cet item a déjà ${ENCHANT_MAX} enchantements — maximum atteint !`, userId)],
        });
        return;
      }
      await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [buildEnchantConfirmContainer(item, player, cost)] });
      return;
    }

    if (id === 'forge_enchant_cancel') {
      const fresh = await pool.query('SELECT * FROM players WHERE user_id=$1', [userId]);
      player = fresh.rows[0];
      await interaction.editReply({
        flags: MessageFlags.IsComponentsV2,
        files,
        components: [buildMainContainer(player, frags, getGarethDialogue(player), thumbnailUrl)],
      });
      return;
    }

    if (id.startsWith('forge_enchant_confirm_')) {
      const invId = parseInt(id.replace('forge_enchant_confirm_', ''), 10);

      const [{ rows: itemRows }, { rows: goldRows }] = await Promise.all([
        pool.query(
          `SELECT inv.id AS inv_id, inv.enchantments, i.name, i.type, i.rarity
           FROM inventory inv JOIN items i ON inv.item_id = i.id
           WHERE inv.id = $1 AND inv.user_id = $2`,
          [invId, userId]
        ),
        pool.query('SELECT gold FROM players WHERE user_id=$1', [userId]),
      ]);
      const item = itemRows[0];
      const gold = goldRows[0]?.gold || 0;

      if (!item) {
        await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [infoContainerWithBack(0xe74c3c, '❌ Item introuvable — a-t-il été déséquipé ?', userId)] });
        return;
      }
      const count = (item.enchantments || []).length;
      const cost = enchantCost(item.type, count);
      if (cost === null) {
        await interaction.editReply({
          flags: MessageFlags.IsComponentsV2,
          components: [infoContainerWithBack(0xe74c3c, `❌ Cet item a déjà ${ENCHANT_MAX} enchantements — maximum atteint !`, userId)],
        });
        return;
      }
      if (gold < cost) {
        await interaction.editReply({
          flags: MessageFlags.IsComponentsV2,
          components: [infoContainerWithBack(0xe74c3c, `❌ Il te faut **${cost.toLocaleString()} or** pour enchanter cet item. Tu as **${gold.toLocaleString()} or**.`, userId)],
        });
        return;
      }

      await pool.query('UPDATE players SET gold = gold - $1 WHERE user_id = $2', [cost, userId]);
      const effect = ENCHANT_EFFECTS[Math.floor(Math.random() * ENCHANT_EFFECTS.length)];
      const newEnchant = { effect: effect.id, value: effect.value };
      const { rows: updatedRows } = await pool.query(
        `UPDATE inventory SET enchantments = enchantments || $1::jsonb WHERE id = $2 AND user_id = $3 RETURNING enchantments`,
        [JSON.stringify([newEnchant]), invId, userId]
      );
      const finalEnchants = updatedRows[0]?.enchantments || [];

      const fresh = await pool.query('SELECT * FROM players WHERE user_id=$1', [userId]);
      player = fresh.rows[0];

      const list = finalEnchants.map(e => {
        const def = ENCHANT_EFFECTS.find(x => x.id === e.effect);
        return `• ${def?.label || e.effect} — ${def?.description || ''}`;
      }).join('\n');

      const resultText = [
        `✨ **Enchantement réussi !**`,
        `${item.name} reçoit l'effet **${effect.label}** — ${effect.description}`,
        ``,
        `Enchantements (${finalEnchants.length}/${ENCHANT_MAX}) :`,
        list,
      ].join('\n');

      await interaction.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [
          new ContainerBuilder()
            .setAccentColor(0x2ecc71)
            .addTextDisplayComponents(new TextDisplayBuilder().setContent(resultText))
            .addSeparatorComponents(new SeparatorBuilder())
            .addActionRowComponents(new ActionRowBuilder().addComponents(
              new ButtonBuilder().setCustomId(`forge_enchant_cancel_${userId}`).setLabel('🔙 Retour à la Forge').setStyle(ButtonStyle.Secondary),
              new ButtonBuilder().setCustomId(`forge_leave_${userId}`).setLabel('❌ Partir').setStyle(ButtonStyle.Danger),
            )),
        ],
      });
      return;
    }

    // ── Amélioration d'item ────────────────────────────────────────────────────
    if (id === 'forge_upgrade') {
      const items = await fetchEquippedItemsFull(userId, player);
      if (!items.length) {
        await interaction.editReply({
          flags: MessageFlags.IsComponentsV2,
          components: [infoContainerWithBack(0xe74c3c, "❌ Tu dois avoir au moins un item équipé pour l'améliorer. Utilise `/inventory` pour équiper un objet.", userId)],
        });
        return;
      }
      await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [buildUpgradeSelectContainer(items, player)] });
      return;
    }

    if (i.componentType === ComponentType.StringSelect && id === 'forge_upgrade_select') {
      const invId = parseInt(i.values[0], 10);
      const items = await fetchEquippedItemsFull(userId, player);
      const item = items.find(it => it.inv_id === invId);
      if (!item) {
        await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [infoContainerWithBack(0xe74c3c, '❌ Item introuvable.', userId)] });
        return;
      }
      const cost = getUpgradeCost(item.upgrade_count);
      if (player.gold < cost) {
        await interaction.editReply({
          flags: MessageFlags.IsComponentsV2,
          components: [infoContainerWithBack(0xe74c3c, `❌ Il te faut **${cost.toLocaleString()} or** pour améliorer cet item. Tu as **${player.gold.toLocaleString()} or**.`, userId)],
        });
        return;
      }
      await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [buildUpgradeConfirmContainer(item, player, cost)] });
      return;
    }

    if (id.startsWith('forge_upgrade_confirm_')) {
      const invId = parseInt(id.replace('forge_upgrade_confirm_', ''), 10);

      const [{ rows: itemRows }, { rows: goldRows }] = await Promise.all([
        pool.query(
          `SELECT inv.id AS inv_id, inv.upgrade_count, inv.upgrade_bonus, i.name
           FROM inventory inv JOIN items i ON inv.item_id = i.id
           WHERE inv.id = $1 AND inv.user_id = $2`,
          [invId, userId]
        ),
        pool.query('SELECT gold FROM players WHERE user_id=$1', [userId]),
      ]);
      const item = itemRows[0];
      const gold = goldRows[0]?.gold || 0;

      if (!item) {
        await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [infoContainerWithBack(0xe74c3c, '❌ Item introuvable — a-t-il été déséquipé ?', userId)] });
        return;
      }
      const cost = getUpgradeCost(item.upgrade_count);
      if (gold < cost) {
        await interaction.editReply({
          flags: MessageFlags.IsComponentsV2,
          components: [infoContainerWithBack(0xe74c3c, `❌ Il te faut **${cost.toLocaleString()} or** pour améliorer cet item. Tu as **${gold.toLocaleString()} or**.`, userId)],
        });
        return;
      }

      await pool.query('UPDATE players SET gold = gold - $1 WHERE user_id = $2', [cost, userId]);
      const bonus = rollUpgradeBonus();
      const { rows: updatedRows } = await pool.query(
        `UPDATE inventory SET
           upgrade_count = upgrade_count + 1,
           upgrade_bonus = upgrade_bonus + $1,
           rolled_atk = ROUND(rolled_atk * (1 + $1 / 100.0)),
           rolled_def = ROUND(rolled_def * (1 + $1 / 100.0)),
           rolled_hp  = ROUND(rolled_hp  * (1 + $1 / 100.0))
         WHERE id = $2 AND user_id = $3
         RETURNING upgrade_count, upgrade_bonus`,
        [bonus, invId, userId]
      );
      const updated = updatedRows[0];

      const fresh = await pool.query('SELECT * FROM players WHERE user_id=$1', [userId]);
      player = fresh.rows[0];

      const nextCost = getUpgradeCost(updated.upgrade_count);
      const resultText = [
        `✨ **Amélioration réussie !**`,
        `${item.name} gagne **+${bonus}%** sur toutes ses stats !`,
        ``,
        `Bonus cumulatif : +${updated.upgrade_bonus}%`,
        `Prochaine amélioration : ${nextCost.toLocaleString()} or`,
      ].join('\n');

      await interaction.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [
          new ContainerBuilder()
            .setAccentColor(0x2ecc71)
            .addTextDisplayComponents(new TextDisplayBuilder().setContent(resultText))
            .addSeparatorComponents(new SeparatorBuilder())
            .addActionRowComponents(new ActionRowBuilder().addComponents(
              new ButtonBuilder().setCustomId(`forge_enchant_cancel_${userId}`).setLabel('🔙 Retour à la Forge').setStyle(ButtonStyle.Secondary),
              new ButtonBuilder().setCustomId(`forge_leave_${userId}`).setLabel('❌ Partir').setStyle(ButtonStyle.Danger),
            )),
        ],
      });
      return;
    }

    // ── Changement d'effet ─────────────────────────────────────────────────────
    if (id === 'forge_effect') {
      const items = await fetchEquippedItemsFull(userId, player);
      const enchantedItems = items.filter(it => (it.enchantments || []).length > 0);
      if (!enchantedItems.length) {
        await interaction.editReply({
          flags: MessageFlags.IsComponentsV2,
          components: [infoContainerWithBack(0xe74c3c, "❌ Aucun de tes items équipés n'a d'enchantement à remplacer. Utilise **⚗️ Enchanter un item** d'abord.", userId)],
        });
        return;
      }
      await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [buildEffectChangeSelectContainer(items, player)] });
      return;
    }

    if (i.componentType === ComponentType.StringSelect && id === 'forge_effect_select') {
      const invId = parseInt(i.values[0], 10);
      const items = await fetchEquippedItemsFull(userId, player);
      const item = items.find(it => it.inv_id === invId);
      if (!item) {
        await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [infoContainerWithBack(0xe74c3c, '❌ Item introuvable.', userId)] });
        return;
      }
      if (!(item.enchantments || []).length) {
        await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [infoContainerWithBack(0xe74c3c, '❌ Cet item n\'a aucun enchantement à remplacer.', userId)] });
        return;
      }
      if (player.gold < EFFECT_CHANGE_COST) {
        await interaction.editReply({
          flags: MessageFlags.IsComponentsV2,
          components: [infoContainerWithBack(0xe74c3c, `❌ Il te faut **${EFFECT_CHANGE_COST.toLocaleString()} or** pour changer un effet. Tu as **${player.gold.toLocaleString()} or**.`, userId)],
        });
        return;
      }
      await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [buildEffectChangeConfirmContainer(item, player)] });
      return;
    }

    if (id.startsWith('forge_effect_confirm_')) {
      const invId = parseInt(id.replace('forge_effect_confirm_', ''), 10);

      const [{ rows: itemRows }, { rows: goldRows }] = await Promise.all([
        pool.query(
          `SELECT inv.id AS inv_id, inv.enchantments, i.name
           FROM inventory inv JOIN items i ON inv.item_id = i.id
           WHERE inv.id = $1 AND inv.user_id = $2`,
          [invId, userId]
        ),
        pool.query('SELECT gold FROM players WHERE user_id=$1', [userId]),
      ]);
      const item = itemRows[0];
      const gold = goldRows[0]?.gold || 0;
      const enchants = item?.enchantments || [];

      if (!item || !enchants.length) {
        await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [infoContainerWithBack(0xe74c3c, '❌ Item introuvable ou sans enchantement — a-t-il été déséquipé ?', userId)] });
        return;
      }
      if (gold < EFFECT_CHANGE_COST) {
        await interaction.editReply({
          flags: MessageFlags.IsComponentsV2,
          components: [infoContainerWithBack(0xe74c3c, `❌ Il te faut **${EFFECT_CHANGE_COST.toLocaleString()} or** pour changer un effet. Tu as **${gold.toLocaleString()} or**.`, userId)],
        });
        return;
      }

      await pool.query('UPDATE players SET gold = gold - $1 WHERE user_id = $2', [EFFECT_CHANGE_COST, userId]);
      const indexToReplace = Math.floor(Math.random() * enchants.length);
      const oldEnchant = enchants[indexToReplace];
      const newEffect = ENCHANT_EFFECTS[Math.floor(Math.random() * ENCHANT_EFFECTS.length)];
      const newEnchants = [...enchants];
      newEnchants[indexToReplace] = { effect: newEffect.id, value: newEffect.value };

      await pool.query(
        `UPDATE inventory SET enchantments = $1::jsonb WHERE id = $2 AND user_id = $3`,
        [JSON.stringify(newEnchants), invId, userId]
      );

      const fresh = await pool.query('SELECT * FROM players WHERE user_id=$1', [userId]);
      player = fresh.rows[0];

      const oldDef = ENCHANT_EFFECTS.find(x => x.id === oldEnchant.effect);
      const list = newEnchants.map(e => {
        const def = ENCHANT_EFFECTS.find(x => x.id === e.effect);
        return `• ${def?.label || e.effect}`;
      }).join('\n');

      const resultText = [
        `🔄 **Effet modifié !**`,
        ``,
        `~~${oldDef?.label || oldEnchant.effect}~~ → **${newEffect.label}**`,
        ``,
        `Effets actuels :`,
        list,
      ].join('\n');

      await interaction.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [
          new ContainerBuilder()
            .setAccentColor(0x2ecc71)
            .addTextDisplayComponents(new TextDisplayBuilder().setContent(resultText))
            .addSeparatorComponents(new SeparatorBuilder())
            .addActionRowComponents(new ActionRowBuilder().addComponents(
              new ButtonBuilder().setCustomId(`forge_enchant_cancel_${userId}`).setLabel('🔙 Retour à la Forge').setStyle(ButtonStyle.Secondary),
              new ButtonBuilder().setCustomId(`forge_leave_${userId}`).setLabel('❌ Partir').setStyle(ButtonStyle.Danger),
            )),
        ],
      });
      return;
    }

    // ── Forge ────────────────────────────────────────────────────────────────
    const fromRarity = id.replace('forge_', '');
    if (!FORGE_UP[fromRarity]) return;
    const targetRarity = FORGE_UP[fromRarity];
    const cost = getForgeCost(fromRarity, player.level);

    // Vérif fraîche
    const [{ rows: fr }, { rows: pr }] = await Promise.all([
      pool.query('SELECT amount FROM fragments WHERE user_id=$1', [userId]),
      pool.query('SELECT gold FROM players WHERE user_id=$1', [userId]),
    ]);
    frags = fr[0]?.amount || 0;
    const gold = pr[0]?.gold || 0;

    if (frags < cost.frags || gold < cost.gold) {
      const line = frags < cost.frags
        ? `T'as pas assez de fragments. Il t'en faut **${cost.frags}**, t'en as **${frags}**.`
        : `L'or d'abord. Il t'en faut **${cost.gold.toLocaleString()}**, t'en as **${gold.toLocaleString()}**.`;
      await interaction.editReply({ flags: MessageFlags.IsComponentsV2, files, components: [buildMainContainer(player, frags, line, thumbnailUrl)] });
      return;
    }

    // Déduction
    await pool.query('UPDATE fragments SET amount=amount-$1 WHERE user_id=$2', [cost.frags, userId]);
    await pool.query('UPDATE players SET gold=gold-$1 WHERE user_id=$2', [cost.gold, userId]);
    frags -= cost.frags;

    const { rows: itemPool } = await pool.query("SELECT * FROM items WHERE rarity=$1 AND type != 'consumable' ORDER BY RANDOM() LIMIT 1", [targetRarity]);
    if (!itemPool[0]) {
      await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [infoContainer(0xe74c3c, '❌ Aucun item trouvé dans la base. Réessaie.')] });
      return;
    }
    const item = itemPool[0];
    const rolled = rollItemStats(item);
    await pool.query(
      'INSERT INTO inventory (user_id, item_id, rolled_atk, rolled_def, rolled_hp, rolled_effect_val) VALUES ($1,$2,$3,$4,$5,$6)',
      [userId, item.id, rolled.rolled_atk, rolled.rolled_def, rolled.rolled_hp, rolled.rolled_effect_val],
    );

    const r = RARITY[targetRarity];
    const stats = [
      rolled.rolled_atk > 0 ? `⚔️ +${rolled.rolled_atk}` : null,
      rolled.rolled_def > 0 ? `🛡️ +${rolled.rolled_def}` : null,
      rolled.rolled_hp  > 0 ? `❤️ +${rolled.rolled_hp}`  : null,
    ].filter(Boolean).join(' | ') || '— aucun bonus stat —';

    // Refresh player
    const freshP = await pool.query('SELECT * FROM players WHERE user_id=$1', [userId]);
    player = freshP.rows[0];

    const resultText = `⚒️ **Forge réussie !** ${r.emoji}\n\n` +
      `**Gareth :** *"Sage décision. Je déteste voir du bon matériel gâché."*\n\n` +
      `🎁 Item obtenu : ${r.emoji} **${item.name}** (${r.label})\n` +
      `📊 Stats : ${stats}\n\n` +
      `💎 Fragments restants : **${frags}** | 💰 Or restant : **${player.gold.toLocaleString()}**\n` +
      `*(Retrouvez votre item dans /inventory)*`;
    const resultC = new ContainerBuilder().setAccentColor(r.color);
    if (thumbnailUrl) {
      resultC.addSectionComponents(
        new SectionBuilder()
          .addTextDisplayComponents(new TextDisplayBuilder().setContent(resultText))
          .setThumbnailAccessory(new ThumbnailBuilder().setURL(thumbnailUrl)),
      );
    } else {
      resultC.addTextDisplayComponents(new TextDisplayBuilder().setContent(resultText));
    }
    resultC
      .addSeparatorComponents(new SeparatorBuilder())
      .addActionRowComponents(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`forge_common_${userId}`).setLabel('🔨 Forger encore').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId(`forge_leave_${userId}`).setLabel('❌ Partir').setStyle(ButtonStyle.Danger),
      ));

    await interaction.editReply({ flags: MessageFlags.IsComponentsV2, files, components: [resultC] });
  });

  collector.on('end', (_, reason) => {
    if (reason !== 'done') {
      interaction.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [infoContainer(0x95a5a6, '**Gareth :** *"Reviens quand t\'as besoin."* *(menu expiré)*')],
      }).catch(() => {});
    }
  });
}
