import { assetUrl } from '@/engine/config/assetUrl';
export const EXTERNAL_CONFIG = {
  API: {
    FORMSPREE: "https://formspree.io/f/xkgdbkpz"
  },
  ASSETS: {
    // AUDIO section cleared. Music handled by MusicManifest.
    ICONS: {
      FAVICON: assetUrl('/favicon.ico')
    }
  }
} as const;
