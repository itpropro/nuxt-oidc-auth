import { fileURLToPath } from 'node:url'

import { loadNuxt } from '@nuxt/kit'
import type { NuxtApp } from '@nuxt/schema'
import { describe, expect, it } from 'vitest'

const NOOP_MIDDLEWARE_PATH = /runtime\/middleware\/noop$/u
const SCHEMA_TYPE_PATH = /nuxt-oidc-auth-schema\.d\.ts$/u

const fixtureDir = fileURLToPath(new URL('../fixtures/oidcApp', import.meta.url))

type TypeReference = { path?: string; types?: string }

type PrepareTypesPayload = {
  references: TypeReference[]
  nodeReferences?: TypeReference[]
  sharedReferences?: TypeReference[]
}

type PrepareTypesHook = (payload: PrepareTypesPayload) => unknown

function getModulePrepareTypesHook(nuxt: object): PrepareTypesHook {
  const hooks =
    (nuxt as { hooks?: { _hooks?: Record<string, PrepareTypesHook[]> } }).hooks?._hooks?.[
      'prepare:types'
    ] ?? []
  const hook = hooks.find((candidate) => candidate.toString().includes('schemaTemplate'))
  expect(hook).toBeDefined()
  return hook as PrepareTypesHook
}

describe('module setup', () => {
  it('publishes only the middleware redirect flag to the browser', async () => {
    const nuxt = await loadNuxt({
      cwd: fixtureDir,
      dev: false,
      overrides: {
        oidc: {
          middleware: { globalMiddlewareEnabled: false, redirect: false },
        },
      },
    })

    try {
      expect(nuxt.options.runtimeConfig.public.oidc).toStrictEqual({
        middleware: { redirect: false },
      })
    } finally {
      await nuxt.close()
    }
  })

  it('keeps the named middleware resolvable as a no-op when the module is disabled', async () => {
    const nuxt = await loadNuxt({
      cwd: fixtureDir,
      dev: false,
      overrides: { oidc: { enabled: false } },
    })

    try {
      const app: NuxtApp = {
        dir: fixtureDir,
        extensions: [],
        plugins: [],
        components: [],
        layouts: {},
        middleware: [],
        templates: [],
        configs: [],
      }
      await nuxt.callHook('app:resolve', app)
      const middleware = app.middleware.find(({ name }) => name === 'oidc-auth')
      expect(middleware?.path).toMatch(NOOP_MIDDLEWARE_PATH)
    } finally {
      await nuxt.close()
    }
  })

  it('registers the schema type template for Nuxt 3 prepare:types payloads', async () => {
    const nuxt = await loadNuxt({ cwd: fixtureDir, dev: false })
    try {
      const references: TypeReference[] = []
      await getModulePrepareTypesHook(nuxt)({ references })
      expect(references).toContainEqual({ path: expect.stringMatching(SCHEMA_TYPE_PATH) })
    } finally {
      await nuxt.close()
    }
  })

  it('registers the schema type template in shared and node references for Nuxt 4 payloads', async () => {
    const nuxt = await loadNuxt({ cwd: fixtureDir, dev: false })
    try {
      const payload: Required<PrepareTypesPayload> = {
        references: [],
        nodeReferences: [],
        sharedReferences: [],
      }
      await getModulePrepareTypesHook(nuxt)(payload)
      expect(payload.sharedReferences).toContainEqual({
        path: expect.stringMatching(SCHEMA_TYPE_PATH),
      })
      expect(payload.nodeReferences).toContainEqual({
        path: expect.stringMatching(SCHEMA_TYPE_PATH),
      })
      expect(payload.references).toStrictEqual([])
    } finally {
      await nuxt.close()
    }
  })

  it('registers SSO runtime support when static provider config disables it', async () => {
    const nuxt = await loadNuxt({
      cwd: fixtureDir,
      dev: false,
      overrides: {
        oidc: {
          providers: {
            oidc: {
              redirectUri: 'http://localhost:3000/auth/oidc/callback',
              sessionConfiguration: { singleSignOut: false },
            },
            keycloak: {
              redirectUri: 'http://localhost:3000/auth/keycloak/callback',
              sessionConfiguration: { singleSignOut: false },
            },
          },
        },
      },
    })

    try {
      expect(
        nuxt.options.plugins.some((plugin) =>
          (typeof plugin === 'string' ? plugin : plugin.src).includes('sso.client'),
        ),
      ).toBe(true)
      expect(nuxt.options.serverHandlers).toContainEqual(
        expect.objectContaining({ route: '/api/_auth/sso', method: 'get' }),
      )
      expect(nuxt.options.nitro.imports).toHaveProperty(
        'presets',
        expect.arrayContaining([expect.objectContaining({ imports: ['useOidcProviderConfig'] })]),
      )
    } finally {
      await nuxt.close()
    }
  })
})
