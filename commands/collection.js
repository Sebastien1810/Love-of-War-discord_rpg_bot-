import {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ComponentType,
} from 'discord.js';
import { pool, getPlayer } from '../utils/database.js';
import {
  CREATURE_ABILITIES, CREATURE_SCALING, CREATURE_MASTERY_MULTIPLIERS,
  CAPTURABLE_MONSTERS, CAPTURABLE_ZONES, ZONE_SHORT_LABEL,
  computeStats, ensureSummonerStarters,
} from '../utils/game.js';

// Stats affichées = stats réelles de combat (recalculées depuis l'ATK/HP max
// actuels du joueur, comme au moment de l'invocation — voir attack.js), pas
// les valeurs figées en DB qui ne servent plus que de référence pour les
// créatures capturées (base_atk/base_hp).
async function fetchEquippedForPreview(player) {
  async function fetchItem(invId) {
    if (!invId) return null;
    const { rows } = await pool.query(
      `SELECT i.*, inv.rolled_atk, inv.rolled_def, inv.rolled_hp, inv.rolled_effect_val, inv.enchantments
       FROM items i JOIN inventory inv ON inv.item_id = i.id WHERE inv.id = $1`,
      [invId]
    );
    return rows[0] || null;
  }
  const [weapon, armor, accessory] = await Promise.all([
    fetchItem(player.equipped_weapon),
    fetchItem(player.equipped_armor),
    fetchItem(player.equipped_accessory),
  ]);
  return { weapon, armor, accessory };
}

function previewCreatureStats(row, effectiveAtk, playerMaxHp) {
  const scaling = CREATURE_SCALING[row.creature_name];
  const rawAtk = scaling
    ? Math.floor(effectiveAtk * scaling.atkPct)
    : Math.floor(effectiveAtk * ((row.base_atk || 20) / 100));
  const hp = scaling
    ? Math.floor(playerMaxHp * scaling.hpPct)
    : Math.floor(playerMaxHp * ((row.base_hp || 100) / 500));
  const masteryMult = CREATURE_MASTERY_MULTIPLIERS[(row.mastery_level || 1) - 1] || 1.0;
  return { atk: Math.floor(rawAtk * masteryMult), hp };
}

const CREATURE_EMOJI = {
  'Loup des Ombres':   '🐺',
  'Golem de Pierre':   '🪨',
  'Totem de Soin':     '💚',
  'Gobelin':           '👺',
  'Araignée Géante':   '🕷️',
  'Fantôme':           '👻',
  'Squelette':         '💀',
  'Troll des Cavernes':'🧌',
  'Chevalier Noir':    '⚫',
  'Dragon Rouge':      '🐉',
  'Démon des Abysses': '😈',
  'Liche Ancienne':    '☠️',
  'Spectre du Néant':  '🌌',
};

const SHORT_ABILITY_LABEL = {
  double_attack:  'Double attaque',
  poison:         'Poison',
  ignore_def_20:  'Ignore 20% DEF',
  ignore_def_30:  'Ignore 30% DEF',
  ignore_def_40:  'Ignore 40% DEF',
  tank:           'Tank (absorbe TOUT)',
  regen:          'Régénération',
  lifesteal:      'Vol de vie',
  burn:           'Brûlure',
  drain:          'Drain HP',
  heal_totem:     'Soin 8% HP/tour',
};

export const data = new SlashCommandBuilder()
  .setName('collection')
  .setDescription('Voir et gérer ta collection de créatures (Invocateur).');

export async function execute(interaction) {
  await interaction.deferReply();
  const userId = interaction.user.id;

  const player = await getPlayer(userId);
  if (!player || !player.class) {
    return interaction.editReply('⚔️ Tu n\'as pas encore de personnage ou ton personnage a été réinitialisé.\nUtilise **/start** pour commencer ton aventure !');
  }
  if (player.specialization !== 'invocateur') {
    return interaction.editReply('❌ Cette commande est réservée aux **Invocateurs**. Un étranger pourrait t\'en apprendre plus au niveau 10, via `/specialize`...');
  }

  const { rows: creatures } = await pool.query(
    'SELECT * FROM summoner_collection WHERE user_id = $1 ORDER BY created_at ASC',
    [userId]
  );

  if (!creatures.length) {
    const emptyMsg = await interaction.editReply({
      embeds: [
        new EmbedBuilder()
          .setTitle(`📚 Ta Collection — ${player.username}`)
          .setColor(0x9b59b6)
          .setDescription(
            'Ta collection est vide.\nSi tu viens de devenir Invocateur, utilise **/specialize** à nouveau\nou contacte un admin.',
          ),
      ],
      components: [
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId('coll_recover')
            .setLabel('🔄 Récupérer mes créatures de base')
            .setStyle(ButtonStyle.Primary),
        ),
      ],
    });

    const emptyCollector = emptyMsg.createMessageComponentCollector({
      componentType: ComponentType.Button,
      time: 60000,
      filter: (i) => i.user.id === userId,
      max: 1,
    });

    emptyCollector.on('collect', async (i) => {
      await i.deferUpdate();
      await ensureSummonerStarters(userId).catch(err => console.error('[COLLECTION] ensureSummonerStarters:', err.message));
      await i.editReply({
        embeds: [
          new EmbedBuilder()
            .setTitle('🔄 Créatures récupérées !')
            .setColor(0x2ecc71)
            .setDescription('🐺 Loup des Ombres\n🪨 Golem de Pierre\n💚 Totem de Soin\n\nRelance `/collection` pour les voir.'),
        ],
        components: [],
      });
    });

    emptyCollector.on('end', (_, reason) => {
      if (reason === 'time') emptyMsg.edit({ components: [] }).catch(() => {});
    });
    return;
  }

  const maxCollection = player.level >= 20 ? 7 : 6;

  const { weapon, armor, accessory } = await fetchEquippedForPreview(player);
  const { atk: effectiveAtk, maxHp: playerMaxHp } = computeStats(player, weapon, armor, accessory);

  const lines = creatures.map((c) => {
    const emoji = CREATURE_EMOJI[c.creature_name] || '✨';
    const origin = c.creature_source === 'starter'
      ? '[fixe]'
      : `[capturée — ${ZONE_SHORT_LABEL[c.creature_source] || c.creature_source}]`;
    const ability = SHORT_ABILITY_LABEL[c.ability] || CREATURE_ABILITIES[c.ability] || c.ability;
    const isDead = c.hp <= 0;
    const preview = previewCreatureStats(c, effectiveAtk, playerMaxHp);
    const deadTag = isDead ? ' 💀 restaurée au prochain combat' : '';
    return `${emoji} **${c.creature_name}** ★${c.mastery_level} ${origin}${deadTag}\nATK: ${preview.atk} | HP: ${preview.hp} | Capacité: ${ability}`;
  });

  // ── Section "Monstres capturables" — zones + déjà capturés / manquants ────
  const capturedNames = new Set(creatures.map((c) => c.creature_name));
  const allCapturableNames = Object.keys(CAPTURABLE_MONSTERS);
  const zoneLines = CAPTURABLE_ZONES.map((zone) => {
    const monsterLines = zone.monsters.map((name) => {
      const ability = CAPTURABLE_MONSTERS[name]?.ability;
      const label = SHORT_ABILITY_LABEL[ability] || CREATURE_ABILITIES[ability] || ability || '?';
      return `• ${name} — Capacité: ${label}`;
    });
    return `${zone.label} :\n${monsterLines.join('\n')}`;
  });
  const alreadyCaptured = allCapturableNames.filter((n) => capturedNames.has(n));
  const notCaptured = allCapturableNames.filter((n) => !capturedNames.has(n));
  const captureSection = [
    '────────────────',
    "🔮 Monstres capturables (utilise Capture d'Âme en combat)",
    ...zoneLines,
    `✅ Déjà dans ta collection : ${alreadyCaptured.length ? alreadyCaptured.join(', ') : 'Aucun'}`,
    `❌ Pas encore capturés : ${notCaptured.length ? notCaptured.join(', ') : 'Aucun'}`,
    '────────────────',
  ].join('\n');

  const embed = new EmbedBuilder()
    .setTitle(`📚 Ta Collection — ${player.username}`)
    .setColor(0x9b59b6)
    .setDescription(
      (lines.join('\n\n') || 'Aucune créature pour l\'instant.') +
      `\n\n**[${creatures.length}/${maxCollection} créatures]**` +
      (player.summoner_capture_pending ? ' — 🔮 Capture d\'Âme activée pour le prochain combat !' : ' — Capture d\'Âme disponible via `/collection`') +
      `\n\n${captureSection}`
    );

  const buttons = [
    new ButtonBuilder()
      .setCustomId('coll_capture')
      .setLabel('🔮 Activer Capture d\'Âme')
      .setStyle(ButtonStyle.Success)
      .setDisabled(!!player.summoner_capture_pending),
  ];
  if (creatures.length >= maxCollection) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId('coll_release')
        .setLabel('🗑️ Libérer une créature')
        .setStyle(ButtonStyle.Danger)
    );
  }

  const msg = await interaction.editReply({ embeds: [embed], components: [new ActionRowBuilder().addComponents(buttons)] });

  const collector = msg.createMessageComponentCollector({
    time: 60000,
    filter: (i) => i.user.id === userId,
  });

  collector.on('collect', async (i) => {
    if (i.componentType === ComponentType.Button && i.customId === 'coll_capture') {
      await i.deferUpdate();
      await pool.query('UPDATE players SET summoner_capture_pending = true WHERE user_id = $1', [userId]);
      await i.editReply({
        embeds: [
          new EmbedBuilder()
            .setTitle('🔮 Capture d\'Âme activée !')
            .setColor(0x9b59b6)
            .setDescription('Le prochain monstre que tu vaincras en combat aura une chance d\'être capturé.'),
        ],
        components: [],
      });
      collector.stop();
      return;
    }

    if (i.componentType === ComponentType.Button && i.customId === 'coll_release') {
      await i.deferUpdate();
      const { weapon: relWeapon, armor: relArmor, accessory: relAccessory } = await fetchEquippedForPreview(player);
      const relStats = computeStats(player, relWeapon, relArmor, relAccessory);
      const options = creatures.map((c) => {
        const preview = previewCreatureStats(c, relStats.atk, relStats.maxHp);
        return {
          label: `${c.creature_name} (★${c.mastery_level})`,
          value: String(c.id),
          description: `ATK ${preview.atk} | HP ${preview.hp}`,
        };
      });
      const selectRow = new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('coll_release_select')
          .setPlaceholder('Choisis une créature à libérer...')
          .addOptions(options)
      );
      await i.editReply({ content: '🗑️ Quelle créature veux-tu libérer ? **Cette action est irréversible.**', embeds: [], components: [selectRow] });
      return;
    }

    if (i.componentType === ComponentType.StringSelect && i.customId === 'coll_release_select') {
      await i.deferUpdate();
      const creatureId = parseInt(i.values[0], 10);
      const released = creatures.find((c) => c.id === creatureId);
      await pool.query('DELETE FROM summoner_collection WHERE id = $1 AND user_id = $2', [creatureId, userId]);
      await i.editReply({
        content: `🗑️ **${released?.creature_name || 'Créature'}** a été libérée de ta collection.`,
        components: [],
      });
      collector.stop();
    }
  });

  collector.on('end', (_, reason) => {
    if (reason === 'time') msg.edit({ components: [] }).catch(() => {});
  });
}
