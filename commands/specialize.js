import {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
} from "discord.js";
import { pool, getPlayer } from "../utils/database.js";
import {
  CLASSES,
  SPEC_BRANCHES,
  SPEC_SKILLS,
  SPEC_TREE,
  SPEC_TIERS,
  PROFESSIONS,
  getPendingSpecs,
  SUMMONER_STARTER_CREATURES,
} from "../utils/game.js";

export const data = new SlashCommandBuilder()
  .setName("specialize")
  .setDescription("Consultez et choisissez vos spécialisations de compétences.");

export async function execute(interaction) {
  await interaction.deferReply();
  const userId = interaction.user.id;

  const player = await getPlayer(userId);
  if (!player || !player.class)
    return interaction.editReply("⚔️ Tu n'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !");
  const cls = CLASSES[player.class];

  // ── Niveau insuffisant ─────────────────────────────────────────────────────
  if (player.level < 10) {
    return interaction.editReply({
      embeds: [
        new EmbedBuilder()
          .setTitle(`${cls.emoji} Spécialisation — ${player.username}`)
          .setColor(cls.color)
          .setDescription(
            `Tu dois atteindre le **niveau 10** pour te spécialiser.\nTu es actuellement niveau **${player.level}**.`,
          ),
      ],
    });
  }

  // ── Choix de branche (niveau 10, choix unique) ─────────────────────────────
  if (!player.spec_chosen) {
    return showBranchSelect(interaction, player, cls);
  }

  // ── Branche déjà choisie : afficher skills + SPEC_TREE en attente ──────────
  return showSpecStatus(interaction, player, cls);
}

async function showBranchSelect(interaction, player, cls) {
  const branches = SPEC_BRANCHES[player.class];
  if (!branches) return interaction.editReply("❌ Classe inconnue.");

  const embed = new EmbedBuilder()
    .setTitle(`⚡ Choisissez votre Spécialisation`)
    .setColor(0xf39c12)
    .setDescription(
      [
        `${cls.emoji} **${player.username}** — ${cls.name} Niv.**${player.level}**`,
        "",
        "Votre branche est **permanente**. Réfléchissez bien avant de choisir.",
        "",
        ...Object.entries(branches).map(
          ([, b]) => `${b.emoji} **${b.name}** — ${b.desc}`,
        ),
      ].join("\n"),
    )
    .setFooter({ text: "⚠️ Ce choix est définitif et ne peut pas être annulé." });

  const options = Object.entries(branches).map(([key, b]) => ({
    label: `${b.emoji} ${b.name}`,
    description: b.desc.substring(0, 100),
    value: key,
  }));

  const selectRow = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId("branch_select")
      .setPlaceholder("Choisissez votre branche…")
      .addOptions(options),
  );

  const msg = await interaction.editReply({ embeds: [embed], components: [selectRow] });

  const collector = msg.createMessageComponentCollector({
    componentType: ComponentType.StringSelect,
    time: 90000,
    filter: (i) => i.user.id === player.user_id,
    max: 1,
  });

  collector.on("collect", async (sel) => {
    await sel.deferUpdate();
    const branchKey = sel.values[0];
    const branch = branches[branchKey];

    // Forgeur — branche secrète : on enregistre l'intérêt et on redirige vers /forge
    if (branchKey === 'forgeur') {
      const existingChoices = player.skill_choices || {};
      const updatedChoices = { ...existingChoices, forgeur_interest: 'true' };
      await pool.query(
        "UPDATE players SET skill_choices=$1 WHERE user_id=$2",
        [JSON.stringify(updatedChoices), player.user_id],
      );
      const redirectEmbed = new EmbedBuilder()
        .setTitle(`🔧 La forge vous appelle…`)
        .setColor(0xe67e22)
        .setDescription(
          [
            `**${player.username}**, vous avez manifesté un intérêt pour l'art du Forgeur de Combat.`,
            "",
            "Rendez-vous chez **Gareth le Forgeron** avec `/forge` pour en apprendre davantage.",
            "",
            "_Il aura quelque chose de spécial à vous proposer…_",
          ].join("\n"),
        );
      await msg.edit({ embeds: [redirectEmbed], components: [] });
      return;
    }

    // Invocateur — branche secrète : dialogue de Kael l'Étranger avant de confirmer
    if (branchKey === 'invocateur') {
      const kaelEmbed = new EmbedBuilder()
        .setTitle("🌟 Un étranger dans la rue…")
        .setColor(0x9b59b6)
        .setDescription(
          [
            "*Un inconnu t'accoste dans la rue. Ses yeux brillent d'une lumière étrange.*",
            "",
            "**Kael :** *\"Tu as un don... Je peux te montrer comment lier les âmes des créatures à ta volonté.",
            "C'est un chemin solitaire, mais redoutable.\"*",
          ].join("\n"),
        );
      const kaelRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId("kael_accept").setLabel("✨ Accepter l'enseignement de Kael").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId("kael_refuse").setLabel("❌ Refuser").setStyle(ButtonStyle.Secondary),
      );
      await msg.edit({ embeds: [kaelEmbed], components: [kaelRow] });

      const kaelCollector = msg.createMessageComponentCollector({
        componentType: ComponentType.Button,
        time: 60000,
        filter: (b) => b.user.id === player.user_id,
        max: 1,
      });

      kaelCollector.on("collect", async (kbtn) => {
        await kbtn.deferUpdate();
        if (kbtn.customId === "kael_refuse") {
          await msg.edit({
            embeds: [
              new EmbedBuilder()
                .setTitle("Refusé")
                .setColor(0x95a5a6)
                .setDescription("*Kael hausse les épaules et disparaît dans la foule.*\n\nRevenez à `/specialize` quand vous serez prêt à choisir votre voie."),
            ],
            components: [],
          });
          return;
        }

        try {
          console.log("[KAEL] Acceptation pour user:", player.user_id);

          await pool.query(
            `UPDATE players SET specialization='invocateur', spec_chosen=true, profession='Maître des Bêtes' WHERE user_id=$1`,
            [player.user_id],
          );
          console.log("[KAEL] Spécialisation mise à jour");

          // Filet de sécurité — la table est déjà créée par initDatabase() au
          // démarrage, mais on s'assure qu'elle existe avant l'INSERT quand même.
          await pool.query(`
            CREATE TABLE IF NOT EXISTS summoner_collection (
              id SERIAL PRIMARY KEY,
              user_id VARCHAR(20),
              creature_name VARCHAR(100),
              creature_source VARCHAR(100),
              base_atk INTEGER DEFAULT 0,
              base_hp INTEGER DEFAULT 0,
              base_def INTEGER DEFAULT 0,
              atk FLOAT DEFAULT 0,
              hp INTEGER DEFAULT 0,
              max_hp INTEGER DEFAULT 0,
              def INTEGER DEFAULT 0,
              ability VARCHAR(50),
              mastery_uses INTEGER DEFAULT 0,
              mastery_level INTEGER DEFAULT 1,
              is_active BOOLEAN DEFAULT false,
              last_death_combat INTEGER DEFAULT NULL,
              created_at TIMESTAMP DEFAULT NOW(),
              UNIQUE(user_id, creature_name)
            )
          `);
          console.log("[KAEL] Table summoner_collection OK");

          for (const creature of SUMMONER_STARTER_CREATURES) {
            // $4/$5/$6 réutilisés pour base_atk/base_hp/base_def (INTEGER) ET
            // atk/hp/def (atk est DOUBLE PRECISION) — cast explicite requis
            // sinon Postgres lève "inconsistent types deduced for parameter"
            // (42P08), catché par le try/catch englobant : le joueur devenait
            // Invocateur mais avec une collection vide (message d'erreur
            // affiché à la place de la confirmation). Voir aussi le même bug
            // dans processInvocateurPostCombat/ensureSummonerStarters.
            await pool.query(
              `INSERT INTO summoner_collection
                (user_id, creature_name, creature_source, base_atk, base_hp, base_def, atk, hp, max_hp, def, ability)
               VALUES ($1, $2, $3, $4::integer, $5::integer, $6::integer, $4::float, $5::integer, $5::integer, $6::integer, $7)
               ON CONFLICT (user_id, creature_name) DO NOTHING`,
              [player.user_id, creature.name, creature.source, creature.base_atk, creature.base_hp, creature.base_def, creature.ability],
            );
          }
          console.log("[KAEL] Créatures insérées");

          const doneEmbed = new EmbedBuilder()
            .setTitle("🌟 Un pacte est scellé…")
            .setColor(0x9b59b6)
            .setDescription(
              [
                `**${player.username}** devient **Invocateur** — Maître des Bêtes !`,
                "",
                "Tes 3 premières créatures rejoignent ta collection :",
                "🐺 Loup des Ombres — Double attaque",
                "🪨 Golem de Pierre — Tank total (absorbe tous les coups)",
                "💚 Totem de Soin — Soigne 8% HP/tour",
                "",
                "Utilise `/collection` pour les consulter, et `/attack` pour partir au combat !",
              ].join("\n"),
            );
          await msg.edit({ embeds: [doneEmbed], components: [] });
          console.log("[KAEL] Message final envoyé OK");
        } catch (error) {
          console.error("[KAEL] ERREUR:", error);
          try {
            await msg.edit({
              embeds: [],
              content: "❌ Une erreur est survenue lors de l'acceptation. Réessaie avec `/specialize`.",
              components: [],
            });
          } catch (e) {
            console.error("[KAEL] Impossible d'envoyer le message d'erreur:", e.message);
          }
        }
      });

      kaelCollector.on("end", (_, reason) => {
        if (reason === "time") msg.edit({ components: [] }).catch(() => {});
      });
      return;
    }

    const newProfession = PROFESSIONS[branchKey]?.name || player.profession;
    await pool.query(
      `UPDATE players SET
         specialization=$1, spec_chosen=true, profession=$2,
         craft_level=GREATEST(1, COALESCE(craft_level, 1)),
         craft_xp=COALESCE(craft_xp, 0)
       WHERE user_id=$3`,
      [branchKey, newProfession, player.user_id],
    );

    const skills = (SPEC_SKILLS[branchKey] || []).slice(0, 3);
    const skillLines = skills
      .map((s) => `${s.emoji} **${s.name}** *(Niv.${s.unlockLevel})* — ${s.desc}`)
      .join("\n");

    const confirmEmbed = new EmbedBuilder()
      .setTitle(`✅ Branche choisie : ${branch.emoji} ${branch.name}`)
      .setColor(branch.color)
      .setDescription(
        [
          `**${player.username}** est maintenant un(e) **${branch.name}** !`,
          "",
          branch.desc,
          "",
          "**Premières compétences débloquées :**",
          skillLines,
          "",
          "Continuez à progresser pour débloquer toutes vos compétences.",
        ].join("\n"),
      );

    await msg.edit({ embeds: [confirmEmbed], components: [] });
  });

  collector.on("end", (_, reason) => {
    if (reason === "time") msg.edit({ components: [] }).catch(() => {});
  });
}

async function showSpecStatus(interaction, player, cls) {
  const branches = SPEC_BRANCHES[player.class];
  const branchKey = player.specialization;
  const branch = branches?.[branchKey];
  const skillSpecs = player.skill_specs || {};

  const embed = new EmbedBuilder()
    .setTitle(`${cls.emoji} Spécialisations — ${player.username}`)
    .setColor(branch?.color || cls.color);

  // Afficher la branche choisie
  if (branch) {
    const unlockedSkills = (SPEC_SKILLS[branchKey] || []).filter(
      (s) => s.unlockLevel <= player.level,
    );
    const lockedSkills = (SPEC_SKILLS[branchKey] || []).filter(
      (s) => s.unlockLevel > player.level,
    );

    const unlockedLines = unlockedSkills
      .map((s) => `${s.emoji} **${s.name}** *(Niv.${s.unlockLevel})* — ${s.desc}`)
      .join("\n") || "Aucune pour l'instant.";
    const lockedLines = lockedSkills
      .map((s) => `🔒 **${s.name}** *(Niv.${s.unlockLevel})*`)
      .join("\n") || "Toutes débloquées !";

    embed.setDescription(
      `${branch.emoji} **Branche : ${branch.name}**\n${branch.desc}\n\n` +
      `*Tu es déjà spécialisé en **${branch.name}** — ce choix est définitif. Eldric (jeudi/vendredi, 10 000 or) peut réinitialiser tes choix de palier (Niv.12-24), mais pas changer de branche.*`,
    );
    embed.addFields(
      { name: "✅ Compétences débloquées", value: unlockedLines, inline: false },
      { name: "🔒 À venir", value: lockedLines, inline: false },
    );
  }

  // Afficher les choix SPEC_TREE effectués
  const madeChoices = Object.entries(skillSpecs);
  if (madeChoices.length > 0) {
    const choiceLines = madeChoices
      .map(([specId, choice]) => `**${specId}** → ${choice}`)
      .join("\n");
    embed.addFields({ name: "📋 Spécialisations Arbre (Niv.20+)", value: choiceLines });
  }

  // Afficher les choix SPEC_TREE en attente
  const pending = getPendingSpecs(player.class, player.level, skillSpecs);
  if (pending.length > 0) {
    embed.addFields({
      name: `⚡ ${pending.length} choix en attente !`,
      value: pending
        .slice(0, 3)
        .map(({ tier }) => `• Niveau ${tier}`)
        .join("\n"),
    });
    embed.setFooter({ text: "Cliquez sur le bouton pour choisir vos spécialisations." });

    const btnRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("open_tree")
        .setLabel(`⚡ Choisir (${pending.length} en attente)`)
        .setStyle(ButtonStyle.Primary),
    );

    const msg = await interaction.editReply({ embeds: [embed], components: [btnRow] });

    const collector = msg.createMessageComponentCollector({
      componentType: ComponentType.Button,
      time: 120000,
      filter: (b) => b.user.id === player.user_id,
    });

    let currentPendingIndex = 0;

    collector.on("collect", async (btn) => {
      await btn.deferUpdate();
      if (btn.customId === "open_tree") {
        const { tier, node } = pending[currentPendingIndex];
        await showTreeChoice(msg, player, { tier, node }, skillSpecs, pending.length - currentPendingIndex, collector);
      } else if (btn.customId === "spec_A" || btn.customId === "spec_B") {
        const { tier, node } = pending[currentPendingIndex];
        const choice = btn.customId === "spec_A" ? "A" : "B";
        const chosenOption = choice === "A" ? node.A : node.B;
        const newSpecs = { ...skillSpecs, [node.specId]: choice };

        await pool.query("UPDATE players SET skill_specs=$1 WHERE user_id=$2", [
          JSON.stringify(newSpecs),
          player.user_id,
        ]);
        Object.assign(skillSpecs, newSpecs);
        currentPendingIndex++;

        const remaining = pending.length - currentPendingIndex;
        const confirmEmbed = new EmbedBuilder()
          .setTitle("✅ Spécialisation choisie !")
          .setColor(0x2ecc71)
          .setDescription(
            [
              `Niveau **${tier}** — ${node.title}`,
              `Vous avez choisi : **${chosenOption.label}**`,
              `*${chosenOption.desc}*`,
              "",
              remaining > 0
                ? `📋 Il reste **${remaining}** choix en attente.`
                : "✨ Tous vos choix sont à jour !",
            ].join("\n"),
          );

        if (remaining > 0) {
          const nextBtn = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setCustomId("open_tree")
              .setLabel(`⚡ Choix suivant (${remaining} restants)`)
              .setStyle(ButtonStyle.Primary),
          );
          await msg.edit({ embeds: [confirmEmbed], components: [nextBtn] });
        } else {
          await msg.edit({ embeds: [confirmEmbed], components: [] });
          collector.stop();
        }
      }
    });

    collector.on("end", (_, reason) => {
      if (reason === "time") msg.edit({ components: [] }).catch(() => {});
    });
  } else {
    const nextTier = SPEC_TIERS.find((t) => t > player.level);
    embed.setFooter({
      text: nextTier
        ? `Prochain palier SPEC_TREE : Niveau ${nextTier}`
        : "Maîtrise complète atteinte !",
    });
    await interaction.editReply({ embeds: [embed] });
  }
}

async function showTreeChoice(msg, player, { tier, node }, skillSpecs, remaining) {
  const choiceEmbed = new EmbedBuilder()
    .setTitle(`⚡ Niveau ${tier} — ${node.title}`)
    .setColor(0xf39c12)
    .setDescription(
      [
        `> ${node.desc || "Choisissez votre variante. Ce choix est **définitif**."}`,
        "",
        `🅰️ **${node.A.label}**\n*${node.A.desc}*`,
        "",
        `🅱️ **${node.B.label}**\n*${node.B.desc}*`,
        "",
        remaining > 1 ? `⚠️ Vous avez **${remaining}** choix en attente.` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    )
    .setFooter({ text: "⚠️ Ce choix est permanent." });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("spec_A")
      .setLabel(`🅰️ ${node.A.label}`)
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId("spec_B")
      .setLabel(`🅱️ ${node.B.label}`)
      .setStyle(ButtonStyle.Danger),
  );

  await msg.edit({ embeds: [choiceEmbed], components: [row] });
}
