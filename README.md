# ⚔️ Discord RPG Bot

Bot RPG complet pour Discord avec classes, combat, inventaire et échanges entre joueurs.

## Commandes

| Commande | Description |
|----------|-------------|
| `/start` | Créer son personnage et choisir une classe |
| `/profile [@joueur]` | Voir sa fiche de personnage (ou celle d'un autre) |
| `/attack` | Attaquer un monstre (5x/heure) |
| `/monsters` | Liste des monstres disponibles |
| `/inventory` | Voir ses objets |
| `/equip <id>` | Équiper un objet |
| `/trade @joueur <ton_id> <leur_id>` | Proposer un échange |
| `/daily` | Récompense quotidienne |
| `/top` | Classement du serveur |
| `/help` | Guide des commandes |

## Classes

- ⚔️ **Guerrier** — HP élevés, défense solide
- 🔮 **Mage** — ATK très haute, HP faibles, DPS maximum
- 🏹 **Archer** — Équilibré, 20% de chance de coup critique

---

## 🚀 Installation

### 1. Prérequis
- [Node.js](https://nodejs.org/) v18+
- Une base de données PostgreSQL
- Un bot Discord (voir étape 2)

### 2. Créer le bot Discord
1. Aller sur [discord.com/developers/applications](https://discord.com/developers/applications)
2. Cliquer **New Application** → donner un nom
3. Onglet **Bot** → **Reset Token** → copier le token
4. Activer **Server Members Intent** et **Message Content Intent**
5. Onglet **OAuth2 → URL Generator** → cocher `bot` + `applications.commands`
6. Permissions : **Send Messages**, **Use Slash Commands**, **Embed Links**, **Read Message History**
7. Copier l'URL générée et inviter le bot sur votre serveur

### 3. Configurer le projet
```bash
# Cloner / dézipper le projet
cd discord-rpg-bot

# Installer les dépendances
npm install

# Copier le fichier d'environnement
cp .env.example .env
```

Éditer `.env` :
```env
DISCORD_TOKEN=votre_token_ici
CLIENT_ID=id_de_votre_application_discord
DATABASE_URL=postgresql://user:password@host:5432/nom_db
ATTACKS_PER_HOUR=5
```

> **CLIENT_ID** : se trouve sur la page OAuth2 de votre application Discord.

### 4. Enregistrer les commandes slash
```bash
npm run deploy
```

### 5. Lancer le bot
```bash
npm start
```

---

## ☁️ Déploiement sur Railway (recommandé, gratuit)

1. Créer un compte sur [railway.app](https://railway.app)
2. **New Project** → **Deploy from GitHub repo** (ou upload ZIP)
3. Ajouter un service **PostgreSQL** dans le projet
4. Dans les variables d'environnement du bot, ajouter :
   - `DISCORD_TOKEN`
   - `CLIENT_ID`
   - `DATABASE_URL` (copier depuis le service PostgreSQL de Railway)
   - `NODE_ENV=production`
   - `ATTACKS_PER_HOUR=5`
5. Railway lance automatiquement `npm start`

---

## 🔧 Structure du projet

```
discord-rpg-bot/
├── index.js              # Point d'entrée principal
├── deploy-commands.js    # Script d'enregistrement des commandes
├── package.json
├── .env.example
├── commands/
│   ├── start.js          # Création de personnage
│   ├── profile.js        # Fiche personnage
│   ├── attack.js         # Système de combat
│   ├── inventory.js      # Inventaire
│   ├── equip.js          # Équipement
│   ├── trade.js          # Échanges multijoueur
│   ├── monsters.js       # Bestiaire
│   ├── daily.js          # Récompense quotidienne
│   ├── top.js            # Classement
│   └── help.js           # Aide
└── utils/
    ├── database.js        # Connexion PostgreSQL + schéma
    └── game.js            # Formules, constantes, helpers
```
