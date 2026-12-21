import source from '../pin-data/source.json'
import type { PinDataSource } from './core/mcu'

export const APP_TITLE = 'Avionics Configuration Manager'

/** ST pin data release this build is pinned to. */
export const PIN_DATA: PinDataSource = source

/** Folder of the board configs inside the repository. */
export const CONFIG_DIR = 'configs'

/** Repository the site was built from ("owner/name"). Set by the Pages workflow; empty in local builds. */
export const BUILD_REPO: string = import.meta.env.VITE_GITHUB_REPO ?? ''
export const BUILD_BRANCH: string = import.meta.env.VITE_GITHUB_BRANCH || 'main'
