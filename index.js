import { Client, GatewayIntentBits, Collection, EmbedBuilder } from 'discord.js';
import { readdirSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import dotenv from 'dotenv';
import cron from 'node-cron';
import { initDatabase } from './utils/database.js';
import { farmCycle } from './utils/npc_adventurers.js';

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

  try {
    await command.execute(interaction);
  } catch (error) {
    console.error(`Error in command ${interaction.commandName}:`, error);
    const msg = { content: '❌ Une erreur est survenue. Réessayez dans quelques instants.', ephemeral: true };
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply(msg).catch(() => {});
    } else {
      await interaction.reply(msg).catch(() => {});
    }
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

// ─── CRONS NPC ───────────────────────────────────────────────────────────────
// Aldric : 06:00 - 11:00 - 16:00 - 21:00
cron.schedule('0 6,11,16,21 * * *', () => farmCycle('aldric').catch(e => console.error('[NPC cron] aldric:', e.message)));
// Seïla  : 06:30 - 11:30 - 16:30 - 21:30
cron.schedule('30 6,11,16,21 * * *', () => farmCycle('seila').catch(e => console.error('[NPC cron] seila:', e.message)));
// Morvyn : 07:00 - 12:00 - 17:00 - 22:00
cron.schedule('0 7,12,17,22 * * *', () => farmCycle('morvyn').catch(e => console.error('[NPC cron] morvyn:', e.message)));
console.log('[NPC] Planning de farm initialisé.');
