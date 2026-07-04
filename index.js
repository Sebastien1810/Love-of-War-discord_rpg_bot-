import { Client, GatewayIntentBits, Collection, EmbedBuilder } from 'discord.js';
import { readdirSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import dotenv from 'dotenv';
import cron from 'node-cron';
import { initDatabase, pool } from './utils/database.js';
import { farmCycle } from './utils/npc_adventurers.js';
import { ensurePlayerQuests } from './utils/quests.js';
import { announceMonthlyWinners } from './utils/achievements.js';

dotenv.config();

process.on('unhandledRejection', (reason) => {
  console.error('[UNHANDLED REJECTION]', reason);
});
process.on('uncaughtException', (err) => {
  console.error('[UNCAUGHT EXCEPTION]', err);
});

const __dirname = dirname(fileURLToPath(import.meta.url));

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages],
});

client.commands = new Collection();

// Load all commands
const commandFiles = readdirSync(join(__dirname, 'commands')).filter(f => f.endsWith('.js'));
for (const file of commandFiles) {
  const command = await import(`./commands/${file}`);
  client.commands.set(command.data.name, command);
}

// Handle slash commands
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  const command = client.commands.get(interaction.commandName);
  if (!command) return;

  // Première action du joueur aujourd'hui/cette semaine → assigne ses quêtes si besoin.
  ensurePlayerQuests(interaction.user.id).catch(err => console.error('[QUESTS] ensurePlayerQuests:', err.message));

  try {
    await command.execute(interaction);
  } catch (error) {
    console.error(`Error in command ${interaction.commandName}:`, error);
    const msg = { content: '❌ Une erreur est survenue. Réessaie dans quelques secondes.', ephemeral: true };
    try {
      if (interaction.replied) {
        // La commande avait déjà envoyé une réponse complète avant de planter
        // (ex. erreur dans du nettoyage post-reply) — editReply() écraserait
        // silencieusement ce message réussi par l'erreur ; followUp() ajoute
        // un message séparé sans toucher à la réponse déjà envoyée.
        await interaction.followUp(msg);
      } else if (interaction.deferred) {
        await interaction.editReply(msg);
      } else {
        await interaction.reply(msg);
      }
    } catch (e) {}
  }
});

client.once('ready', async () => {
  console.log(`✅ Bot connecté en tant que ${client.user.tag}`);
  client.user.setActivity('⚔️ /start pour jouer !', { type: 0 });

  // Annonce de reset si ANNOUNCE_CHANNEL_ID est défini
  const channelId = process.env.ANNOUNCE_CHANNEL_ID;
  if (channelId) {
    try {
      const channel = await client.channels.fetch(channelId);
      if (channel?.isTextBased()) {
        const embed = new EmbedBuilder()
          .setTitle('⚔️ Love of War — Grande Refonte !')
          .setColor(0xc9a84c)
          .setDescription([
            '**Un vent nouveau souffle sur le royaume.**',
            '',
            'Afin d\'offrir une expérience plus équilibrée et plus riche, **tous les personnages ont été réinitialisés**.',
            'Vos user_id, classe et pays sont conservés — tout le reste repart de zéro.',
            '',
            '## Nouveautés',
            '🌿 **Spécialisations de classe (Niv.10)** — Choisissez votre branche définitive :',
            '⚔️ Guerrier → Paladin ✨ / Berserker 🩸 / Chevalier de la Mort 💀',
            '🔮 Mage → Nécromancien ☠️ / Élémentaliste 🌪️ / Barde 🎵',
            '🏹 Archer → Assassin 🗡️ / Rôdeur 🌿 / Chasseur de Primes 💰',
            '',
            '⚡ **Attaques illimitées** — Plus de cooldown d\'attaque !',
            '🛠️ **Bugs corrigés** — Boutique, marché, craft, spécialisations, soins...',
            '⚖️ **Équilibrage** — XP, loot, crits et poison revus.',
            '',
            '*Utilisez `/start` si vous n\'avez pas encore de personnage, `/specialize` à niveau 10 pour choisir votre voie !*',
          ].join('\n'))
          .setFooter({ text: 'Que l\'aventure recommence !' })
          .setTimestamp();
        await channel.send({ embeds: [embed] });
      }
    } catch (err) {
      console.warn('Impossible d\'envoyer l\'annonce :', err.message);
    }
  }
});

// Init DB then login
await initDatabase();
await client.login(process.env.DISCORD_TOKEN);

// ─── NPC PLANNING DYNAMIQUE ───────────────────────────────────────────────────
function scheduleNpcFight(npcId, minMinutes = 20, maxMinutes = 30) {
  const delay = (Math.floor(Math.random() * (maxMinutes - minMinutes + 1)) + minMinutes) * 60 * 1000;
  setTimeout(async () => {
    await farmCycle(npcId).catch(e => console.error(`[NPC] ${npcId}:`, e.message));
    scheduleNpcFight(npcId, minMinutes, maxMinutes);
  }, delay);
}

// Décalage initial : Aldric immédiat, Seïla +10 min, Morvyn +20 min
setTimeout(() => scheduleNpcFight('aldric'), 0);
setTimeout(() => scheduleNpcFight('seila'),  10 * 60 * 1000);
setTimeout(() => scheduleNpcFight('morvyn'), 20 * 60 * 1000);
console.log('[NPC] Planning dynamique initialisé — combat toutes les 20-30min par NPC');

// ─── QUÊTES — crons de nettoyage ───────────────────────────────────────────────
// Les nouvelles quêtes sont assignées paresseusement (ensurePlayerQuests) à la
// prochaine action du joueur — ces crons ne font que purger les lignes expirées.
cron.schedule('0 0 * * *', async () => {
  try {
    const { rowCount } = await pool.query("DELETE FROM player_quests WHERE quest_type='daily' AND expires_at <= NOW()");
    console.log(`[QUESTS] Reset journalier — ${rowCount} quête(s) expirée(s) supprimée(s)`);
  } catch (err) {
    console.error('[QUESTS] Erreur reset journalier:', err.message);
  }
});

cron.schedule('0 0 * * 1', async () => {
  try {
    const { rowCount } = await pool.query("DELETE FROM player_quests WHERE quest_type='weekly' AND expires_at <= NOW()");
    console.log(`[QUESTS] Reset hebdomadaire — ${rowCount} quête(s) expirée(s) supprimée(s)`);
  } catch (err) {
    console.error('[QUESTS] Erreur reset hebdomadaire:', err.message);
  }
});

// ─── SUCCÈS INTER-SERVEUR — annonce le 1er de chaque mois à 20h ──────────────
cron.schedule('0 20 1 * *', async () => {
  try {
    console.log('[MONTHLY_WINNERS] Lancement annonce mensuelle…');
    await announceMonthlyWinners(client);
  } catch (err) {
    console.error('[MONTHLY_WINNERS] Erreur:', err.message);
  }
});
