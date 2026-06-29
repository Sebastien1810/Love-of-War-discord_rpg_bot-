import {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  MessageFlags, ContainerBuilder, TextDisplayBuilder, SectionBuilder,
  ThumbnailBuilder, SeparatorBuilder,
} from 'discord.js';
import { pool } from '../utils/database.js';
import { SPRITES, getSpriteAttachment, sendTutorialTip } from '../utils/game.js';

function getSeraphinaDialogue(player) {
  if (player.hp < player.max_hp * 0.5) return "Tu es revenu. C'est ce qui compte. Laisse-moi t'examiner... tu as subi plus que tu ne le montres.";
  if (player.level >= 50) return "Tu as survécu à des choses que je n'ose même pas imaginer. Assieds-toi. Tu mérites un moment de paix.";
  if (player.level >= 30) return "Tant de cicatrices pour quelqu'un de si jeune encore. Laisse-moi au moins soulager ce que je peux.";
  if (player.level >= 10) return "Tu grandis vite. C'est bien... mais n'oublie pas que le corps a ses limites.";
  return "Bienvenue, jeune aventurier. Je vois dans tes yeux la détermination... et l'inexpérience. Prends soin de toi.";
}
const SERA_TALKS = [
  "J'ai soigné un jeune guerrier ce matin qui avait l'air perdu. Il m'a rappelé quelqu'un...",
  "La violence de ce monde me pèse parfois. Mais tant que je peux aider...",
  "Tu as des blessures plus profondes que celles que je peux soigner. Prends soin de toi.",
  "Le Vide... les aventuriers qui en reviennent ont toujours quelque chose de brisé dans le regard.",
];

function buildSeraphinaContainer(player, dialogue, userId, thumbnailUrl = null) {
  const text = `✨ **Le Sanctuaire de Seraphina**\n` +
    `Une lumière douce baigne la pièce. L'odeur d'herbes médicinales flotte dans l'air.\n\n` +
    `**Seraphina :** *"${dialogue}"*\n\n` +
    `❤️ HP : **${player.hp}/${player.max_hp}** | 💰 Or : **${player.gold}**`;
  const c = new ContainerBuilder().setAccentColor(0x2ecc71);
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
      new ButtonBuilder().setCustomId(`sera_heal_${userId}`).setLabel('💊 Se soigner').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`sera_rest_${userId}`).setLabel('😴 Se reposer').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`sera_talk_${userId}`).setLabel('💬 Parler').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`sera_leave_${userId}`).setLabel('❌ Partir').setStyle(ButtonStyle.Danger),
    ));
}
function infoContainer(color, text) {
  return new ContainerBuilder().setAccentColor(color).addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
}

export const data = new SlashCommandBuilder()
  .setName('sanctuaire')
  .setDescription('Rendre visite à Seraphina la Guérisseuse — soins, repos, conseil...');

export async function execute(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const userId = interaction.user.id;

  const { rows } = await pool.query('SELECT * FROM players WHERE user_id=$1', [userId]);
  if (!rows[0]) return interaction.editReply({ content: '❌ Pas de personnage — utilise `/start` !' });
  let player = rows[0];

  const { files, thumbnailUrl } = getSpriteAttachment(SPRITES.npcs.seraphina, 'seraphina.png');
  const msg = await interaction.editReply({
    flags: MessageFlags.IsComponentsV2,
    files,
    components: [buildSeraphinaContainer(player, getSeraphinaDialogue(player), userId, thumbnailUrl)],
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

    if (id === 'sera_leave') {
      await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [infoContainer(0x2ecc71, '**Seraphina :** *"Prends soin de toi. Je serai là si tu as besoin."*')] });
      return collector.stop('done');
    }

    const F = { flags: MessageFlags.IsComponentsV2, files };
    const BC = (p, d) => buildSeraphinaContainer(p, d, userId, thumbnailUrl);

    if (id === 'sera_talk') {
      const line = SERA_TALKS[Math.floor(Math.random() * SERA_TALKS.length)];
      await interaction.editReply({ ...F, components: [BC(player, line)] });
      return;
    }

    if (id === 'sera_rest') {
      if (player.hp >= player.max_hp) {
        await interaction.editReply({ ...F, components: [BC(player, "Tu es déjà en pleine forme. Garde ton énergie.")] });
        return;
      }
      await pool.query('UPDATE players SET hp=max_hp WHERE user_id=$1', [userId]);
      const healed = player.max_hp - player.hp;
      await interaction.editReply({ ...F, components: [BC({ ...player, hp: player.max_hp }, `Repose-toi ici. Je veille sur toi. ✨ +**${healed}** HP restaurés !`)] });
      return;
    }

    if (id === 'sera_heal') {
      const missingHp = player.max_hp - player.hp;
      if (missingHp === 0) { await interaction.editReply({ ...F, components: [BC(player, "Tu es déjà en pleine forme. Garde ton or.")] }); return; }

      const cost = Math.max(10, Math.floor(missingHp * 0.8));
      const today = new Date().toISOString().split('T')[0];
      const freeAvail = !player.last_free_heal || new Date(player.last_free_heal).toISOString().split('T')[0] !== today;

      const HEAL_COOLDOWN_MS = 3600000;
      const lastHeal = player.last_gold_heal ? new Date(player.last_gold_heal).getTime() : 0;
      const elapsed  = Date.now() - lastHeal;
      const onCooldown = elapsed < HEAL_COOLDOWN_MS;

      if (player.gold >= cost && !onCooldown) {
        await pool.query('UPDATE players SET hp=max_hp, gold=gold-$1, last_gold_heal=NOW() WHERE user_id=$2', [cost, userId]);
        await sendTutorialTip(userId, 'first_heal', i.channel, "Seraphina peut te soigner gratuitement une fois par jour ! Pense à revenir chaque jour.").catch(() => {});
        await interaction.editReply({ ...F, components: [BC({ ...player, hp: player.max_hp, gold: player.gold - cost }, `✨ Soin complet. **+${missingHp}** HP. Coût : **-${cost}** or.`)] });
      } else if (onCooldown) {
        const rem = Math.ceil((HEAL_COOLDOWN_MS - elapsed) / 60000);
        if (freeAvail) {
          await pool.query('UPDATE players SET hp=max_hp, last_free_heal=CURRENT_DATE WHERE user_id=$1', [userId]);
          await interaction.editReply({ ...F, components: [BC({ ...player, hp: player.max_hp }, "Tu n'as pas encore assez attendu depuis ton dernier soin payant... Je ne peux pas te laisser partir dans cet état. Soin **gratuit** cette fois. Sois prudent. ✨")] });
        } else {
          await interaction.editReply({ ...F, components: [BC(player, `Ton corps a besoin de temps pour récupérer. Reviens dans **${rem} min**, ou repose-toi.`)] });
        }
      } else if (freeAvail) {
        await pool.query('UPDATE players SET hp=max_hp, last_free_heal=CURRENT_DATE WHERE user_id=$1', [userId]);
        await interaction.editReply({ ...F, components: [BC({ ...player, hp: player.max_hp }, `Tu n'as pas assez d'or... Je ne peux pas te laisser partir dans cet état. Soin **gratuit** cette fois. Promets-moi d'être prudent. ✨`)] });
      } else {
        await interaction.editReply({ ...F, components: [BC(player, `Il te faut **${cost}** or pour ce soin. Et je t'ai déjà aidé gratuitement aujourd'hui. Reviens demain ou trouve de l'or.`)] });
      }
    }
  });

  collector.on('end', (_, reason) => {
    if (reason !== 'done') {
      interaction.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [infoContainer(0x95a5a6, '**Seraphina :** *"Prends soin de toi."* *(menu expiré)*')],
      }).catch(() => {});
    }
  });
}
