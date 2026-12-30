export const ADMINTOOL_URL = 'https://admintool-zephira.interactive-games.fr'
export const ZEPHIRA_MAIN_PROFILE_SLUG = 'zephira'
export const ZEPHIRA_MAIN_PROFILE_URL = 'https://admintool-zephira.interactive-games.fr/dashboard/files-updater?profile=zephira'

// Configuration d'autostart du serveur (se connecte et lance le jeu automatiquement)
export const AUTO_START_SERVER = {
  enabled: true,
  ip: '82.64.85.47',
  port: 25566
}

// Discord Rich Presence (optionnel) — crée une application sur https://discord.com/developers/applications
// et colle son Client ID ici. Laisse vide pour désactiver.
export const DISCORD_CLIENT_ID = '1585362348573597708'


export const AUTO_START_MINECRAFT = {
  version: '1.20.1',
  loader: {
    loader: 'forge' as const,
    version: '1.20.1-47.4.20'
  },
  modpackUrl: 'https://admintool-zephira.interactive-games.fr/api/files-updater/zephira'
}
