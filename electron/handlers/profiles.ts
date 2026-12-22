import { ipcMain } from 'electron'
import { Profiles } from 'eml-lib'
import logger from 'electron-log/main'
import { ADMINTOOL_URL, ZEPHIRA_MAIN_PROFILE_SLUG, ZEPHIRA_MAIN_PROFILE_URL } from '../const'

export function registerProfilesHandlers() {
  ipcMain.handle('profiles:get', async () => {
    const profiles = new Profiles(ADMINTOOL_URL)

    try {
      const list = await profiles.getProfiles()
      const sorted = list.filter((profile) => profile.slug === ZEPHIRA_MAIN_PROFILE_SLUG)

      if (sorted.length === 0) {
        logger.warn(`Target profile ${ZEPHIRA_MAIN_PROFILE_SLUG} not found. Check ${ZEPHIRA_MAIN_PROFILE_URL}`)
      }

      return sorted
    } catch (err) {
      logger.error('Failed to fetch profiles:', err)
      return null
    }
  })
}
