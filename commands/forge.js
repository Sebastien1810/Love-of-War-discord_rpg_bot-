import {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  MessageFlags, ContainerBuilder, TextDisplayBuilder, SectionBuilder,
  ThumbnailBuilder, SeparatorBuilder,
} from 'discord.js';
import { pool, rollItemStats } from '../utils/database.js';
import { RARITY, SPRITES, getSpriteAttachment, sendTutorialTip } from '../utils/game.js';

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
      new ButtonBuilder().setCustomId(`forge_talk_${player.user_id}`).setLabel('💬 Parler').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`forge_leave_${player.user_id}`).setLabel('❌ Partir').setStyle(ButtonStyle.Danger),
    ));
}

function infoContainer(color, text) {
  return new ContainerBuilder()
    .setAccentColor(color)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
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

  const dialogue = getGarethDialogue(player);
  const msg = await interaction.editReply({
    flags: MessageFlags.IsComponentsV2,
    files,
    components: [buildMainContainer(player, frags, dialogue, thumbnailUrl)],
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
