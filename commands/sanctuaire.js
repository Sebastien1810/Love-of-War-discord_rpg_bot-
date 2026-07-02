import {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  MessageFlags, ContainerBuilder, TextDisplayBuilder, SectionBuilder,
  ThumbnailBuilder, SeparatorBuilder,
} from 'discord.js';
import { pool } from '../utils/database.js';
import { SPRITES, getSpriteAttachment, sendTutorialTip, computeStats } from '../utils/game.js';

async function fetchInvItem(invId) {
  if (!invId) return null;
  const { rows } = await pool.query(
    `SELECT i.*, inv.rolled_atk, inv.rolled_def, inv.rolled_hp, inv.rolled_effect_val
     FROM items i JOIN inventory inv ON inv.item_id=i.id WHERE inv.id=$1`,
    [invId],
  );
  return rows[0] || null;
}

async function getRealMaxHp(player) {
  const [weapon, armor, accessory] = await Promise.all([
    fetchInvItem(player.equipped_weapon),
    fetchInvItem(player.equipped_armor),
    fetchInvItem(player.equipped_accessory),
  ]);
  return computeStats(player, weapon, armor, accessory).maxHp;
}

const FREE_HEAL_DAILY_LIMIT = 20;
const POTIONS = {
  mineure: { name: 'Potion Mineure', cost: 40, healPct: 50 },
  majeure: { name: 'Potion Majeure', cost: 100, healPct: 100 },
};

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
      new ButtonBuilder().setCustomId(`sera_heal_${userId}`).setLabel('💊 Se soigner gratuitement').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`sera_rest_${userId}`).setLabel('😴 Se reposer').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`sera_potions_${userId}`).setLabel('🧪 Acheter des potions').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`sera_talk_${userId}`).setLabel('💬 Parler').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`sera_leave_${userId}`).setLabel('❌ Partir').setStyle(ButtonStyle.Danger),
    ));
}

function buildPotionShopContainer(player, dialogue, userId, thumbnailUrl = null) {
  const text = `🧪 **Potions disponibles**\n` +
    `Une étagère de fioles colorées s'aligne contre le mur du sanctuaire.\n\n` +
    (dialogue ? `**Seraphina :** *"${dialogue}"*\n\n` : '') +
    `🧪 **${POTIONS.mineure.name}** — Restaure ${POTIONS.mineure.healPct}% des HP max — **${POTIONS.mineure.cost}** or\n` +
    `✨ **${POTIONS.majeure.name}** — Restaure ${POTIONS.majeure.healPct}% des HP max — **${POTIONS.majeure.cost}** or\n\n` +
    `💰 Or disponible : **${player.gold}**`;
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
      new ButtonBuilder().setCustomId(`sera_buy_mineure_${userId}`).setLabel('Acheter Potion Mineure').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`sera_buy_majeure_${userId}`).setLabel('Acheter Potion Majeure').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`sera_back_${userId}`).setLabel('← Retour').setStyle(ButtonStyle.Secondary),
    ));
}

function infoContainer(color, text) {
  return new ContainerBuilder().setAccentColor(color).addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
}

// Ajoute une potion à l'inventaire (empile sur la ligne existante si déjà présente).
async function addPotionToInventory(userId, itemName) {
  const { rows: itemRows } = await pool.query('SELECT id FROM items WHERE name=$1', [itemName]);
  const itemId = itemRows[0]?.id;
  if (!itemId) return false;
  const { rows: existing } = await pool.query(
    'SELECT id FROM inventory WHERE user_id=$1 AND item_id=$2',
    [userId, itemId],
  );
  if (existing.length) {
    await pool.query('UPDATE inventory SET quantity=quantity+1 WHERE id=$1', [existing[0].id]);
  } else {
    await pool.query('INSERT INTO inventory (user_id, item_id, quantity) VALUES ($1,$2,1)', [userId, itemId]);
  }
  return true;
}

export const data = new SlashCommandBuilder()
  .setName('sanctuaire')
  .setDescription('Rendre visite à Seraphina la Guérisseuse — soins, repos, conseil...');

export async function execute(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const userId = interaction.user.id;

  const { rows } = await pool.query('SELECT * FROM players WHERE user_id=$1', [userId]);
  if (!rows[0] || !rows[0].class) return interaction.editReply({ content: '⚔️ Tu n\'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !' });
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

    const F  = { flags: MessageFlags.IsComponentsV2, files };
    const BC = (p, d) => buildSeraphinaContainer(p, d, userId, thumbnailUrl);
    const PC = (p, d) => buildPotionShopContainer(p, d, userId, thumbnailUrl);

    if (id === 'sera_talk') {
      const line = SERA_TALKS[Math.floor(Math.random() * SERA_TALKS.length)];
      await interaction.editReply({ ...F, components: [BC(player, line)] });
      return;
    }

    if (id === 'sera_rest') {
      const realMaxHp = await getRealMaxHp(player);
      if (player.hp >= realMaxHp) {
        await interaction.editReply({ ...F, components: [BC(player, "Tu es déjà en pleine forme. Garde ton énergie.")] });
        return;
      }
      const healed = realMaxHp - player.hp;
      await pool.query('UPDATE players SET hp=$1 WHERE user_id=$2', [realMaxHp, userId]);
      await interaction.editReply({ ...F, components: [BC({ ...player, hp: realMaxHp }, `Repose-toi ici. Je veille sur toi. ✨ +**${healed}** HP restaurés !`)] });
      return;
    }

    // ─── SOIN GRATUIT (jusqu'à 20×/jour, reset à minuit) ────────────────────
    if (id === 'sera_heal') {
      const realMaxHp = await getRealMaxHp(player);
      if (player.hp >= realMaxHp) {
        await interaction.editReply({ ...F, components: [BC(player, "Tu es déjà en pleine forme. Garde ton or.")] });
        return;
      }

      const today = new Date().toISOString().split('T')[0];
      const usedToday = player.last_free_heal && new Date(player.last_free_heal).toISOString().split('T')[0] === today
        ? (parseInt(player.free_heal_count) || 0)
        : 0;

      if (usedToday >= FREE_HEAL_DAILY_LIMIT) {
        await interaction.editReply({ ...F, components: [BC(player, `Tu as déjà utilisé tous tes soins gratuits aujourd'hui (**${FREE_HEAL_DAILY_LIMIT}/${FREE_HEAL_DAILY_LIMIT}**). Reviens demain, ou achète une potion !`)] });
        return;
      }

      const healed = realMaxHp - player.hp;
      const { rows: healRows } = await pool.query(
        `UPDATE players SET
           hp = $2,
           free_heal_count = CASE WHEN last_free_heal = CURRENT_DATE THEN free_heal_count + 1 ELSE 1 END,
           last_free_heal = CURRENT_DATE
         WHERE user_id=$1
         RETURNING free_heal_count`,
        [userId, realMaxHp],
      );
      const newCount = healRows[0]?.free_heal_count || usedToday + 1;
      await sendTutorialTip(userId, 'first_heal', i.channel, `Seraphina peut te soigner gratuitement jusqu'à ${FREE_HEAL_DAILY_LIMIT} fois par jour ! Pense à revenir chaque jour.`).catch(() => {});
      await interaction.editReply({ ...F, components: [BC({ ...player, hp: realMaxHp }, `✨ Soin gratuit. **+${healed}** HP restaurés ! *(${newCount}/${FREE_HEAL_DAILY_LIMIT} aujourd'hui)*`)] });
      return;
    }

    // ─── BOUTIQUE DE POTIONS ─────────────────────────────────────────────────
    if (id === 'sera_potions') {
      await interaction.editReply({ flags: MessageFlags.IsComponentsV2, files, components: [PC(player, null)] });
      return;
    }

    if (id === 'sera_back') {
      await interaction.editReply({ ...F, components: [BC(player, getSeraphinaDialogue(player))] });
      return;
    }

    if (id === 'sera_buy_mineure' || id === 'sera_buy_majeure') {
      const potion = id === 'sera_buy_majeure' ? POTIONS.majeure : POTIONS.mineure;

      if ((player.gold || 0) < potion.cost) {
        await interaction.editReply({ flags: MessageFlags.IsComponentsV2, files, components: [PC(player, "Tu n'as pas assez d'or pour cette potion... Reviens quand tu en auras.")] });
        return;
      }

      const added = await addPotionToInventory(userId, potion.name);
      if (!added) {
        await interaction.editReply({ flags: MessageFlags.IsComponentsV2, files, components: [PC(player, "Hmm, je n'ai plus cette potion en réserve... étrange. Reviens plus tard.")] });
        return;
      }
      await pool.query('UPDATE players SET gold=gold-$1 WHERE user_id=$2', [potion.cost, userId]);

      const updatedPlayer = { ...player, gold: player.gold - potion.cost };
      await interaction.editReply({
        flags: MessageFlags.IsComponentsV2, files,
        components: [PC(updatedPlayer, `Voilà ta **${potion.name}** ! Garde-la pour un moment difficile. ✨`)],
      });
      return;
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
