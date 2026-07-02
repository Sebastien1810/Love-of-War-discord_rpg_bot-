import {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  MessageFlags, ContainerBuilder, TextDisplayBuilder, SectionBuilder,
  ThumbnailBuilder, SeparatorBuilder,
} from 'discord.js';
import { pool, rollItemStats } from '../utils/database.js';
import { RARITY, SPRITES, getSpriteAttachment } from '../utils/game.js';

function getZoltanDialogue(player) {
  if (Math.random() < 0.25) {
    return [
      "Belle journée pour faire des affaires ! J'ai vendu une épée légendaire ce matin. À moitié prix.",
      "Le marché est dur en ce moment. Les monstres ne lâchent plus rien de valable. Enfin... j'ai quand même quelque chose.",
      "Entre nous... j'ai reçu un colis cette nuit. Je sais pas d'où ça vient. Je pose pas de questions. Tu veux voir ?",
    ][Math.floor(Math.random() * 3)];
  }
  if (player.hp < player.max_hp * 0.5) return "Tu as l'air... défraîchi. Bonne nouvelle — j'ai exactement ce qu'il faut. Moyennant finance.";
  if (player.level >= 50) return "Une légende qui fait ses courses chez moi... Je vais pouvoir me vanter pendant des années.";
  if (player.level >= 30) return "Un vétéran ! Pour toi j'ai sorti mes meilleures marchandises. Enfin... presque.";
  if (player.level >= 10) return "Mon ami ! Tu reviens... J'espère que ton porte-monnaie est plus garni qu'hier.";
  return "Ah, un nouveau visage ! Les débutants sont mes clients préférés. Bienvenue !";
}

function getShopPrice(rarity, level) {
  const tier = level <= 10 ? 0 : level <= 20 ? 1 : 2;
  return { common: [50, 100, 200], rare: [200, 400, 800], epic: [800, 1500, 3000], legendary: [4000, 8000, 15000] }[rarity]?.[tier] || 200;
}
function getShopRarities(level) {
  if (level <= 5) return ['common', 'common', 'rare'];
  if (level <= 10) return ['common', 'rare', 'epic'];
  if (level <= 20) return ['rare', 'rare', 'epic'];
  return ['epic', 'epic', 'legendary'];
}
async function generateDailyStock(level) {
  const today = new Date().toISOString().split('T')[0];
  await pool.query('DELETE FROM shop_daily WHERE shop_date != $1', [today]);
  const { rows: existing } = await pool.query(
    'SELECT sd.*,i.name,i.rarity,i.type FROM shop_daily sd JOIN items i ON sd.item_id=i.id WHERE sd.shop_date=$1 ORDER BY sd.slot',
    [today],
  );
  const rarities = getShopRarities(level);
  if (existing.length === rarities.length) return existing;

  await pool.query('DELETE FROM shop_daily WHERE shop_date=$1', [today]);
  const stock = [];
  for (let i = 0; i < rarities.length; i++) {
    const rarity = rarities[i];
    const { rows: items } = await pool.query("SELECT * FROM items WHERE rarity=$1 AND type != 'consumable' ORDER BY RANDOM() LIMIT 1", [rarity]);
    if (!items[0]) continue;
    const item = items[0];
    const price = getShopPrice(rarity, level);
    const { rows: ins } = await pool.query(
      'INSERT INTO shop_daily (item_id, slot, price_gold) VALUES ($1,$2,$3) RETURNING id',
      [item.id, i + 1, price],
    );
    stock.push({ ...item, shop_id: ins[0].id, price_gold: price });
  }
  return stock;
}

function buildZoltanContainer(player, dialogue, stock, boughtIds, userId, thumbnailUrl = null) {
  const today = new Date().toISOString().split('T')[0];
  const negoUsed = player.last_zoltan_nego && new Date(player.last_zoltan_nego).toISOString().split('T')[0] === today;

  const shopLines = stock.map((item, i) => {
    const r = RARITY[item.rarity];
    const bought = boughtIds.has(item.shop_id || item.id);
    const canAfford = player.gold >= item.price_gold;
    const status = bought ? '✅ Acheté' : canAfford ? '🛒 Dispo' : '❌ Trop cher';
    return `**${i + 1}.** ${r.emoji} **${item.name}** — 💰 ${item.price_gold.toLocaleString()} or — ${status}`;
  });

  const mainText = `💰 **Le Marché de Zoltan**\n` +
    `Des étals colorés s'étendent à perte de vue. Zoltan te repère immédiatement.\n\n` +
    `**Zoltan :** *"${dialogue}"*\n\n` +
    `📦 **Boutique du jour :**\n${shopLines.join('\n')}\n\n` +
    `💰 Or disponible : **${player.gold.toLocaleString()}**`;

  const container = new ContainerBuilder().setAccentColor(0xf39c12);
  if (thumbnailUrl) {
    container.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(mainText))
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(thumbnailUrl)),
    );
  } else {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(mainText));
  }
  container.addSeparatorComponents(new SeparatorBuilder());

  // Boutons d'achat
  const buyBtns = stock
    .filter((_, i) => i < 4)
    .map((item, i) => {
      const bought = boughtIds.has(item.shop_id || item.id);
      const canAfford = player.gold >= item.price_gold;
      return new ButtonBuilder()
        .setCustomId(`zoltan_buy_${item.shop_id || item.id}_${userId}`)
        .setLabel(`${i + 1}. Acheter — ${item.price_gold}💰`)
        .setStyle(bought ? ButtonStyle.Success : ButtonStyle.Primary)
        .setDisabled(bought || !canAfford);
    });
  if (buyBtns.length > 0) container.addActionRowComponents(new ActionRowBuilder().addComponents(...buyBtns));

  container.addActionRowComponents(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`zoltan_nego_${userId}`).setLabel('💬 Négocier (-30%)').setStyle(ButtonStyle.Success).setDisabled(!!negoUsed),
    new ButtonBuilder().setCustomId(`zoltan_market_${userId}`).setLabel('📦 Marché joueurs').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`zoltan_leave_${userId}`).setLabel('❌ Partir').setStyle(ButtonStyle.Danger),
  ));

  return container;
}

function infoContainer(color, text) {
  return new ContainerBuilder().setAccentColor(color).addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
}

export const data = new SlashCommandBuilder()
  .setName('marche')
  .setDescription('Rendre visite à Zoltan le Marchand — boutique du jour, marché des joueurs...');

export async function execute(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const userId = interaction.user.id;

  const { rows } = await pool.query('SELECT * FROM players WHERE user_id=$1', [userId]);
  if (!rows[0] || !rows[0].class) return interaction.editReply({ content: '⚔️ Tu n\'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !' });
  let player = rows[0];

  const stock    = await generateDailyStock(player.level);
  const { rows: bought } = await pool.query(
    'SELECT sp.shop_id FROM shop_purchases sp WHERE sp.user_id=$1 AND sp.bought_at::date=CURRENT_DATE',
    [userId],
  );
  const boughtIds = new Set(bought.map(b => b.shop_id));
  // Négociant Habile (bounty choice_15b) : -20% sur tous les prix
  const hagglerActive = (player.specialization === 'bounty') && (() => {
    try { const ch = JSON.parse(player.skill_choices || '{}'); return Object.values(ch).some(v => v === 'bnt_choice_15b'); } catch { return false; }
  })();
  if (hagglerActive) { for (const item of stock) item.price_gold = Math.floor(item.price_gold * 0.80); }

  const { files, thumbnailUrl } = getSpriteAttachment(SPRITES.npcs.zoltan, 'zoltan.png');
  const dialogue = getZoltanDialogue(player);
  const msg = await interaction.editReply({
    flags: MessageFlags.IsComponentsV2,
    files,
    components: [buildZoltanContainer(player, dialogue, stock, boughtIds, userId, thumbnailUrl)],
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

  async function refreshAndRebuild(line = null) {
    const fr = await pool.query('SELECT * FROM players WHERE user_id=$1', [userId]);
    player = fr.rows[0];
    const diag = line ?? getZoltanDialogue(player);
    await interaction.editReply({
      flags: MessageFlags.IsComponentsV2,
      files,
      components: [buildZoltanContainer(player, diag, stock, boughtIds, userId, thumbnailUrl)],
    });
  }

  collector.on('collect', async i => {
    await i.deferUpdate();
    const rawId = i.customId;

    if (rawId.startsWith(`zoltan_leave_${userId}`)) {
      await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [infoContainer(0xf39c12, '**Zoltan :** *"Reviens vite ! Et dis à tes amis que Zoltan a les meilleurs prix de la région !"*')] });
      return collector.stop('done');
    }

    if (rawId.startsWith(`zoltan_market_${userId}`)) {
      await refreshAndRebuild("Pour parcourir le marché des joueurs, utilise `/market browse`. Les meilleures affaires s'y font entre aventuriers !");
      return;
    }

    if (rawId.startsWith(`zoltan_nego_${userId}`)) {
      const today = new Date().toISOString().split('T')[0];
      await pool.query('UPDATE players SET last_zoltan_nego=CURRENT_DATE WHERE user_id=$1', [userId]);
      // Appliquer la remise sur les prix du stock en mémoire
      for (const item of stock) item.price_gold = Math.floor(item.price_gold * 0.7);
      await refreshAndRebuild("Hmm... tu as l'air d'un bon client. **30% de réduction** sur la boutique du jour. Aujourd'hui seulement. 🤝");
      return;
    }

    if (rawId.startsWith('zoltan_buy_')) {
      // Format: zoltan_buy_{shopId}_{userId}
      const parts = rawId.split('_');
      const shopId = parseInt(parts[2]);
      if (boughtIds.has(shopId)) { await refreshAndRebuild("Tu as déjà acheté cet article aujourd'hui !"); return; }

      const item = stock.find(s => (s.shop_id || s.id) === shopId);
      if (!item) return;

      const fr = await pool.query('SELECT gold FROM players WHERE user_id=$1', [userId]);
      const currentGold = fr.rows[0].gold;

      if (currentGold < item.price_gold) {
        await refreshAndRebuild(`Ah mon ami, ton porte-monnaie est un peu... léger. Il te faut **${item.price_gold}** or. Tu en as **${currentGold}**.`);
        return;
      }

      // Chercher le vrai item (item.id pourrait être undefined si stock généré)
      const { rows: fullItems } = await pool.query('SELECT * FROM items WHERE id=$1', [item.item_id || item.id]);
      if (!fullItems[0]) return;
      const fullItem = fullItems[0];

      await pool.query('UPDATE players SET gold=gold-$1 WHERE user_id=$2', [item.price_gold, userId]);
      const rolled = rollItemStats(fullItem);
      await pool.query(
        'INSERT INTO inventory (user_id, item_id, rolled_atk, rolled_def, rolled_hp, rolled_effect_val) VALUES ($1,$2,$3,$4,$5,$6)',
        [userId, fullItem.id, rolled.rolled_atk, rolled.rolled_def, rolled.rolled_hp, rolled.rolled_effect_val],
      );
      await pool.query('INSERT INTO shop_purchases (user_id, shop_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [userId, shopId]);
      boughtIds.add(shopId);

      const r = RARITY[fullItem.rarity];
      const stats = [
        rolled.rolled_atk > 0 ? `⚔️ +${rolled.rolled_atk}` : null,
        rolled.rolled_def > 0 ? `🛡️ +${rolled.rolled_def}` : null,
        rolled.rolled_hp  > 0 ? `❤️ +${rolled.rolled_hp}`  : null,
      ].filter(Boolean).join(' | ') || '—';

      await refreshAndRebuild(`Excellent choix ! ${r.emoji} **${fullItem.name}** (${stats}) — ajouté à ton inventaire. /inventory pour équiper !`);
    }
  });

  collector.on('end', (_, reason) => {
    if (reason !== 'done') {
      interaction.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [infoContainer(0x95a5a6, '**Zoltan :** *"Reviens vite !"* *(menu expiré)*')],
      }).catch(() => {});
    }
  });
}
