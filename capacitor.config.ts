import type { CapacitorConfig } from '@capacitor/cli'

/**
 * CreatorLand for iPhone (mobile/README.md). The web layer is built into
 * mobile/dist (npm run build:mobile) and copied into the Xcode project in
 * mobile/ios by `npx cap sync ios`.
 */
const config: CapacitorConfig = {
  appId: 'com.creatorland.mobile',
  appName: 'CreatorLand',
  webDir: 'mobile/dist',
  ios: {
    path: 'mobile/ios',
    contentInset: 'never',
    backgroundColor: '#0B0B0F',
    // Large exports and imports stay in the app's own storage; nothing is loaded from the network.
    limitsNavigationsToAppBoundDomains: false
  }
}

export default config
