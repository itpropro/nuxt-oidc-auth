import { defineNuxtConfig } from 'nuxt/config'

const plausibleScriptId = process.env['NUXT_PUBLIC_PLAUSIBLE_SCRIPT_ID']

export default defineNuxtConfig({
  modules: [
    '@visorian/code-standards/nuxt',
    '@nuxt/fonts',
    '@nuxt/content',
    '@vueuse/nuxt',
    '@nuxt/scripts',
    '@nuxt/ui',
    '@nuxtjs/seo',
    '@nuxt/image',
    'nuxt-vitalizer',
  ],

  $production: {
    runtimeConfig: {
      public: {
        plausibleScriptId,
      },
    },
  },

  ssr: true,

  devtools: {
    enabled: true,

    timeline: {
      enabled: true,
    },
  },

  app: {
    head: {
      meta: [
        { name: 'theme-color', content: '#18181b', media: '(prefers-color-scheme: dark)' },
        { name: 'theme-color', content: 'white', media: '(prefers-color-scheme: light)' },
      ],
      templateParams: {
        separator: '·',
      },
    },
  },

  css: ['~/assets/css/main.css'],

  site: {
    name: 'Nuxt OIDC Auth Docs',
    url: 'nuxtoidc.cloud',
  },

  content: {
    experimental: {
      sqliteConnector: 'native',
    },
  },

  routeRules: {
    '/': { prerender: true },
    '/sitemap.xml': { prerender: true },
  },

  future: {
    compatibilityVersion: 4,
  },

  compatibilityDate: '2024-07-03',

  nitro: {
    prerender: {
      // Each social preview starts Chrome. Bound parallel launches on GitHub runners.
      concurrency: 2,
      crawlLinks: true,
      routes: ['/', '/provider/logto', '/sitemap.xml'],
      failOnError: true,
    },
  },

  hooks: {
    'components:extend': (components) => {
      for (const component of components) {
        if (
          component.pascalName === 'UButton' ||
          component.pascalName === 'UIcon' ||
          component.pascalName === 'UAlert'
        ) {
          component.global = true
        }
      }
    },
  },

  fonts: {
    families: [{ name: 'DM Sans', provider: 'bunny', weights: [400, 700] }],
    providers: {
      google: false,
    },
  },

  icon: {
    collections: ['simple-icons', 'carbon', 'heroicons'],
    clientBundle: {
      icons: ['carbon:bare-metal-server', 'carbon:block-storage', 'carbon:book', 'carbon:code'],
      scan: {
        globInclude: ['app/**/*.{vue,ts}', 'content/**/*.{md,yml,yaml}'],
      },
    },
    serverBundle: {
      collections: ['simple-icons', 'carbon', 'heroicons'],
    },
  },

  ogImage: {
    compatibility: {
      prerender: {
        browser: 'chrome-launcher',
      },
    },
    security: {
      renderTimeout: 30000,
    },
    zeroRuntime: true,
  },

  scripts: {
    registry: {
      plausibleAnalytics: { bundle: false, proxy: false },
    },
  },
})
