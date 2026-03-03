import 'dotenv/config';
import { REST, Routes } from 'discord.js';
import { readdirSync } from 'fs';
import { pathToFileURL } from 'url';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const commands = [];
const files = readdirSync(join(__dirname, 'commands')).filter(f => f.endsWith('.js'));

for (const file of files) {
  const mod = await import(pathToFileURL(join(__dirname, 'commands', file)).href);
  if (mod.data) commands.push(mod.data.toJSON());
}

const rest = new REST().setToken(process.env.DISCORD_TOKEN);
await rest.put(Routes.applicationCommands(process.env.CLIENT_ID), { body: commands });
console.log(`✅ ${commands.length} commandes enregistrées : ${commands.map(c => c.name).join(', ')}`);
