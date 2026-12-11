import { defineConfig } from 'wxt';

export default defineConfig({
  manifestVersion: 3,
  manifest: ({ browser }) => ({
    name: 'Snagly',
    description: '__MSG_description__',
    default_locale: 'en',
    permissions: ['activeTab', 'scripting', 'downloads', 'contextMenus','storage','nativeMessaging','webRequest',...(browser==='firefox'?[]:['offscreen' as const])],
    ...(browser==='firefox'?{}:{minimum_chrome_version:'116'}),
    host_permissions: ['https://www.youtube.com/*','https://youtube.com/*','https://m.youtube.com/*'],
    optional_host_permissions: ['https://*.x.com/*','https://*.twitter.com/*','https://*.instagram.com/*','https://*.facebook.com/*','https://cdn.syndication.twimg.com/*', 'https://video.twimg.com/*', 'https://*.cdninstagram.com/*', 'https://*.fbcdn.net/*','https://*.googlevideo.com/*'],
    content_security_policy: {
      extension_pages: "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self'; font-src 'self'; media-src https: blob:; img-src https:; connect-src https://cdn.syndication.twimg.com https://video.twimg.com https://*.cdninstagram.com https://*.fbcdn.net https://*.googlevideo.com; object-src 'none'; base-uri 'none'; form-action 'none'",
    },
    ...(browser === 'firefox' && {
      browser_specific_settings: {
        gecko: {
          id: 'snagly@snagly-extension',
          strict_min_version: '140.0',
          data_collection_permissions: { required: ['none'] },
        },
      },
    }),
  }),
});
