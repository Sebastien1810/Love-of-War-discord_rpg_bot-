import {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  MessageFlags, ContainerBuilder, TextDisplayBuilder, SectionBuilder,
  ThumbnailBuilder, SeparatorBuilder,
} from 'discord.js';
import { pool } from '../utils/database.js';
import { computeStats, SPRITES, getSpriteAttachment } from '../utils/game.js';

function getMiraDialogue(player) {
  if (Math.random() < 0.15) {
    return [
      "Belle journée ! J'ai vendu une épée légendaire ce matin. À moitié prix. Ne me demande pas pourquoi.",
      "J'ai entendu dire que Zoltan a reçu un colis mystérieux cette nuit...",
      "Y'a eu une bagarre hier soir entre deux aventuriers. J'ai dû sortir le balai.",
    ][Math.floor(Math.random() * 3)];
  }
  if (player.hp < player.max_hp * 0.5) return "Oh mon pauvre... t'as une tête à faire peur. Assieds-toi, je te prépare quelque chose de chaud.";
  if (player.level >= 50) return "Une légende qui daigne m'honorer ! Allez, je t'offre une tournée, tu l'as bien mérité.";
  if (player.level >= 30) return "Un vétéran dans ma taverne, ça fait toujours plaisir. Les jeunes te regardent avec des étoiles dans les yeux.";
  if (player.level >= 10) return "Ah te revoilà ! J'ai gardé ta place habituelle. Tu veux la même chose que d'habitude ?";
  return "Oh, un nouveau ! Bienvenue à la taverne ! Installe-toi.";
}
function getRumeur(player) {
  if (player.level >= 30) return "L'Abîme... personne qui descend là n'en revient vraiment pareil. Je te le dis moi.";
  if (player.level >= 15) return "Le Chevalier Noir qu'on a signalé au Château... c'était pas n'importe qui. Quelqu'un de connu avant.";
  if (player.level >= 10) return "Les mineurs ont abandonné le niveau 3 la semaine dernière. Paraît qu'il y a quelque chose de gros là-dedans.";
  if (player.level >= 4) return "Un aventurier est revenu des Ruines hier. Il avait l'air... différent. Il a rien voulu dire. Bizarre non ?";
  return "J'ai entendu dire qu'un bûcheron a vu des gobelins plus grands que d'habitude rôder près des arbres du nord. Fais attention.";
}
const EXTRA_RUMEURS = [
  "Tu savais que Zoltan a reçu une livraison mystérieuse cette nuit ? Il voulait pas me dire ce que c'était.",
  "Isaac le gamin rôde encore autour de la forge. Gareth le chasse mais il revient toujours.",
  "Y'a eu une bagarre hier soir entre deux aventuriers. J'ai dû sortir le balai.",
];

function buildMiraContainer(player, dialogue, userId, thumbnailUrl = null) {
  const text = `🍺 **La Taverne du Sanglier Ivre**\n` +
    `Les odeurs de cuisine chaude et de bière t'accueillent. Mira s'affaire derrière le comptoir.\n\n` +
    `**Mira :** *"${dialogue}"*\n\n` +
    `❤️ HP : **${player.hp}/${player.max_hp}** | 💰 Or : **${player.gold}**`;
  const c = new ContainerBuilder().setAccentColor(0xe74c3c);
  if (thumbnailUrl) {
    c.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(text))
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(thumbnailUrl)),
    );
  } else {
    c.addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
  }
  return c
    .addSeparatorComponents(new SeparatorBuilder())
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`mira_quete_${userId}`).setLabel('📋 Quêtes').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`mira_rest_${userId}`).setLabel('💤 Se reposer').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`mira_rumeurs_${userId}`).setLabel('💬 Rumeurs').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`mira_leave_${userId}`).setLabel('❌ Partir').setStyle(ButtonStyle.Danger),
    ));
}
function infoContainer(color, text) {
  return new ContainerBuilder().setAccentColor(color).addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
}

export const data = new SlashCommandBuilder()
  .setName('taverne')
  .setDescription('Rendre visite à Mira la Tavernière — se reposer, écouter des rumeurs...');

export async function execute(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const userId = interaction.user.id;

  const { rows } = await pool.query('SELECT * FROM players WHERE user_id=$1', [userId]);
  if (!rows[0] || !rows[0].class) return interaction.editReply({ content: '⚔️ Tu n\'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !' });
  let player = rows[0];

  const { files, thumbnailUrl } = getSpriteAttachment(SPRITES.npcs.mira, 'mira.png');
  const msg = await interaction.editReply({
    flags: MessageFlags.IsComponentsV2,
    files,
    components: [buildMiraContainer(player, getMiraDialogue(player), userId, thumbnailUrl)],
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
    const fresh = await pool.query('SELECT * FROM players WHERE user_id=$1', [userId]);
    player = fresh.rows[0];

    if (id === 'mira_leave') {
      await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [infoContainer(0xe74c3c, '**Mira :** *"Reviens quand tu veux ! Et sois prudent là-dehors !"*')] });
      return collector.stop('done');
    }

    if (id === 'mira_rumeurs') {
      const rumeur = getRumeur(player);
      const extra  = EXTRA_RUMEURS[Math.floor(Math.random() * EXTRA_RUMEURS.length)];
      await interaction.editReply({
        flags: MessageFlags.IsComponentsV2, files,
        components: [buildMiraContainer(player, `${rumeur}\n\n*... et aussi — ${extra}*`, userId, thumbnailUrl)],
      });
      return;
    }

    if (id === 'mira_quete') {
      await interaction.editReply({
        flags: MessageFlags.IsComponentsV2, files,
        components: [buildMiraContainer(player, "Au fait, un marchand offre une belle récompense pour nettoyer la Forêt de ses gobelins. Utilise `/attaque` pour y aller !", userId, thumbnailUrl)],
      });
      return;
    }

    if (id === 'mira_rest') {
      // Récupérer les vrais maxHP avec équipement
      async function fetchInvItem(invId) {
        if (!invId) return null;
        const { rows: r } = await pool.query(
          'SELECT i.*,inv.rolled_atk,inv.rolled_def,inv.rolled_hp,inv.rolled_effect_val FROM items i JOIN inventory inv ON inv.item_id=i.id WHERE inv.id=$1',
          [invId],
        );
        return r[0] || null;
      }
      const [weapon, armor, accessory] = await Promise.all([
        fetchInvItem(player.equipped_weapon),
        fetchInvItem(player.equipped_armor),
        fetchInvItem(player.equipped_accessory),
      ]);
      const { maxHp: realMaxHp } = computeStats(player, weapon, armor, accessory);

      if (player.hp >= realMaxHp) {
        await interaction.editReply({
          flags: MessageFlags.IsComponentsV2, files,
          components: [buildMiraContainer(player, "T'as pas l'air blessé du tout ! Profites-en.", userId, thumbnailUrl)],
        });
        return;
      }
      const healed = realMaxHp - player.hp;
      await pool.query('UPDATE players SET hp=$1 WHERE user_id=$2', [realMaxHp, userId]);
      await interaction.editReply({
        flags: MessageFlags.IsComponentsV2, files,
        components: [buildMiraContainer({ ...player, hp: realMaxHp, max_hp: realMaxHp }, `Voilà ! +**${healed}** HP récupérés. ❤️ **${realMaxHp}/${realMaxHp}** HP. Dors bien !`, userId, thumbnailUrl)],
      });
    }
  });

  collector.on('end', (_, reason) => {
    if (reason !== 'done') {
      interaction.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [infoContainer(0x95a5a6, '**Mira :** *"Reviens quand tu veux !"* *(menu expiré)*')],
      }).catch(() => {});
    }
  });
}
