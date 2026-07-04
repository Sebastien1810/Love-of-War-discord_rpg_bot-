import { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType } from 'discord.js';
import { pool } from '../utils/database.js';
import { CLASSES } from '../utils/game.js';
import { activeCombatUsers } from './attack.js';
import { activeDungeonStates } from './donjon.js';
import { activePvpUsers } from '../utils/pvp.js';
import { activeGroupCombats } from '../utils/group_combat.js';

export const data = new SlashCommandBuilder()
  .setName('adminreset')
  .setDescription('[ADMIN] Réinitialise tous les joueurs du serveur — action irréversible.');

const ANNOUNCE_TEXT = `⚔️ **Love of War — Lancement Officiel !**

*"Il y a des siècles, les dieux ont abandonné ce monde.
Ce qu'ils ont laissé derrière eux : des ruines, des monstres,
et des légendes oubliées.
Tu es l'une d'elles — tu l'ignores encore.
Il est temps de leur rappeler ton nom."*

✨ **Nouveautés du lancement :**
🗡️ 10 spécialisations dont une classe secrète (Forgeur de Combat)
👥 Combats et donjons en groupe (max 4 joueurs)
⚔️ Combats multi-mobs avec ciblage
🧙 Système de maîtrise des sorts (★1 à ★5)
🏘️ PNJ interactifs — Gareth, Mira, Seraphina, Eldric, Zoltan
⚗️ Métiers de craft liés à ta spécialisation
📋 Quêtes journalières et hebdomadaires
🏆 Succès et titres inter-serveur
💊 Potions de soin achetables

🚀 **Utilise /start pour commencer ta légende !**
🆘 **Utilise /help pour voir toutes les commandes disponibles.**`;

export async function execute(interaction) {
  if (interaction.user.id !== process.env.ADMIN_ID) {
    return interaction.reply({ content: '❌ Cette commande est réservée à l\'administrateur.', ephemeral: true });
  }

  const warnEmbed = new EmbedBuilder()
    .setTitle('⚠️ Réinitialisation globale du serveur')
    .setColor(0xe74c3c)
    .setDescription(
      '**Ceci va réinitialiser TOUS les joueurs.**\n\n' +
      'Seront effacés : inventaires, matériaux, stats et historique PVP, cooldowns de donjon, ' +
      'progression des quêtes, achats boutique, annonces marché, fragments, groupes, maîtrise des sorts, ' +
      'succès et titres.\n\n' +
      'Chaque joueur repart niveau 1, **sans classe** — il devra refaire `/start` pour la choisir (pays conservé).\n' +
      'Les PNJ aventuriers (Aldric, Seïla, Morvyn) ne sont **pas** affectés.\n\n' +
      '**Cette action est irréversible.**'
    )
    .setFooter({ text: 'Une annonce de lancement sera envoyée après le reset.' });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('adminreset_confirm').setLabel('Confirmer le reset global').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('adminreset_cancel').setLabel('Annuler').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('adminreset_unstuck_all').setLabel('🔓 Débloquer tous les combats').setStyle(ButtonStyle.Primary),
  );

  const reply = await interaction.reply({ embeds: [warnEmbed], components: [row], ephemeral: true });

  const collector = reply.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: 60000,
    filter: (b) => b.user.id === interaction.user.id,
  });

  collector.on('collect', async (btn) => {
    await btn.deferUpdate();

    if (btn.customId === 'adminreset_cancel') {
      collector.stop();
      return interaction.editReply({ content: 'Reset annulé.', embeds: [], components: [] });
    }

    if (btn.customId === 'adminreset_unstuck_all') {
      collector.stop();
      // Purge globale des Maps/Sets de combat en mémoire — n'affecte AUCUNE
      // stat de personnage, seulement l'état "en combat" bloquant /attack,
      // /duel, /groupe et /donjon. Filet de secours si /unstuck (ciblé par
      // joueur) ne suffit pas ou en cas d'incident touchant plusieurs joueurs.
      const nCombat = activeCombatUsers.size;
      const nPvp = activePvpUsers.size;
      const nDungeon = activeDungeonStates.size;
      const nGroups = activeGroupCombats.size;
      activeCombatUsers.clear();
      activePvpUsers.clear();
      activeDungeonStates.clear();
      activeGroupCombats.clear();
      await pool.query("UPDATE groups SET status = 'idle' WHERE status != 'idle'").catch(() => {});
      await interaction.editReply({
        content: `✅ Combats débloqués — ${nCombat} joueur(s) solo, ${nPvp} duel(s), ${nDungeon} donjon(s), ${nGroups} groupe(s) purgés. Aucun personnage n'a été modifié.`,
        embeds: [], components: [],
      });
      return;
    }

    if (btn.customId === 'adminreset_confirm') {
      collector.stop();
      await interaction.editReply({ content: '⏳ Reset en cours…', embeds: [], components: [] });
      try {
        const count = await runGlobalReset();
        await interaction.editReply({ content: `✅ Reset global terminé — ${count} joueur(s) remis à zéro.`, embeds: [], components: [] });
        await sendLaunchAnnouncement(interaction.client);
      } catch (err) {
        console.error('[ADMINRESET]', err);
        await interaction.editReply({ content: '❌ Erreur pendant le reset : ' + err.message, embeds: [], components: [] });
      }
    }
  });

  collector.on('end', (_, reason) => {
    if (reason === 'time') {
      interaction.editReply({ content: '⏰ Temps écoulé, reset annulé.', embeds: [], components: [] }).catch(() => {});
    }
  });
}

async function runGlobalReset() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query('DELETE FROM inventory');
    await client.query('DELETE FROM player_materials');
    await client.query('DELETE FROM pvp_stats');
    await client.query('DELETE FROM pvp_history');
    await client.query('DELETE FROM dungeon_cooldowns');
    await client.query('DELETE FROM player_quests');
    await client.query('DELETE FROM shop_purchases');
    await client.query('DELETE FROM market_listings');
    await client.query('DELETE FROM fragments');
    await client.query('DELETE FROM group_members');
    await client.query('DELETE FROM groups');
    await client.query('DELETE FROM spell_mastery');
    await client.query('DELETE FROM player_achievements');
    await client.query('DELETE FROM player_titles');
    await client.query('DELETE FROM server_achievements');

    // Boss nommés — reset de la progression (level/xp accumulés depuis le début).
    // is_named N'EST PAS touché : c'est un flag permanent de template marquant
    // quels monstres SONT des boss nommés, jamais réassigné ailleurs dans le code.
    // Le mettre à false désignerait définitivement ces lignes comme non-nommées.
    await client.query('UPDATE monsters SET monster_level = 1, monster_xp = 0 WHERE is_named = true');

    const { rows: players } = await client.query('SELECT user_id, class FROM players');

    for (const { user_id, class: cls } of players) {
      // La classe redevient NULL — le joueur doit refaire /start pour la choisir.
      // hp/atk/def gardent une valeur (contrainte NOT NULL) dérivée de l'ancienne
      // classe ; /start les écrasera de toute façon au moment du nouveau choix.
      const base = CLASSES[cls]?.base || CLASSES.warrior.base;
      await client.query(`
        UPDATE players SET
          level=1, xp=0, xp_next=100, gold=0,
          class=NULL,
          hp=$2, max_hp=$2, atk=$3, def=$4,
          monsters_killed=0, attacks_used=0, last_attack_reset=NOW(),
          equipped_weapon=NULL, equipped_armor=NULL, equipped_accessory=NULL,
          specialization=NULL, spec_chosen=false, skill_specs='{}', skill_choices='{}',
          profession=NULL, craft_level=1, craft_xp=0,
          tutorial_flags='{}', active_title=NULL,
          last_daily=NULL, last_gold_heal=NULL, last_free_heal=NULL, last_zoltan_nego=NULL
        WHERE user_id=$1
      `, [user_id, base.hp, base.atk, base.def]);
    }

    await client.query('COMMIT');
    return players.length;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function sendLaunchAnnouncement(client) {
  const channelId = process.env.ANNOUNCE_CHANNEL_ID;
  if (!channelId) {
    console.warn('[ADMINRESET] ANNOUNCE_CHANNEL_ID non défini — annonce non envoyée.');
    return;
  }
  try {
    const channel = await client.channels.fetch(channelId);
    if (channel?.isTextBased()) await channel.send({ content: ANNOUNCE_TEXT });
  } catch (err) {
    console.warn('[ADMINRESET] Annonce impossible :', err.message);
  }
}
