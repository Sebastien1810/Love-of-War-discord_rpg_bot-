import { SlashCommandBuilder } from "discord.js";
import { execute as profileExecute } from "./profile.js";

export const data = new SlashCommandBuilder()
  .setName("myprofile")
  .setDescription("Affiche rapidement votre propre fiche personnage.");

export async function execute(interaction) {
  return profileExecute(interaction);
}
