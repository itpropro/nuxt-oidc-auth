import { afterEach, describe, expect, it } from 'vitest'

import { HandlerHarness } from './handler-harness'

const runtimeConfig = {
  oidc: {
    session: {
      maxAge: 3600,
      automaticRefresh: false,
      expirationCheck: false,
    },
    providers: {
      oidc: {
        clientId: 'functional-client',
        clientSecret: 'functional-secret',
        authorizationUrl: 'https://identity.example.test/authorize',
        tokenUrl: 'https://identity.example.test/token',
        redirectUri: 'https://app.example.test/auth/oidc/callback',
      },
    },
  },
}

let removeHook: (() => void) | undefined

afterEach(() => {
  removeHook?.()
  removeHook = undefined
})

describe('fetchUserSession', () => {
  it('returns the session the fetch hooks changed without storing their changes', async () => {
    const harness = new HandlerHarness({ runtimeConfig })
    const now = Math.trunc(Date.now() / 1000)
    harness.cookieJar.seedSession('nuxt-oidc-auth', {
      provider: 'oidc',
      canRefresh: false,
      expireAt: now + 3600,
      loggedInAt: now,
      claims: { groups: ['staff'] },
    })
    const { fetchUserSession, getUserSession, sessionHooks, setUserSession } =
      await import('../../src/runtime/server/utils/session')
    removeHook = sessionHooks.hook('fetch', (session) => {
      session.claims = { ...session.claims, role: 'admin' }
    })
    const request = harness.createEvent({ path: '/api/profile' })

    const fetchedSession = await fetchUserSession(request.event)
    const storedSession = await getUserSession(request.event)
    await setUserSession(request.event, { ...storedSession, claims: { theme: 'dark' } })
    request.commitResponseCookies()

    expect(fetchedSession.claims).toStrictEqual({ groups: ['staff'], role: 'admin' })
    expect(harness.inspectSession('nuxt-oidc-auth')?.data['claims']).toStrictEqual({
      groups: ['staff'],
      theme: 'dark',
    })
  })

  it('skips the fetch hooks when it redirects an invalid session', async () => {
    const harness = new HandlerHarness({ runtimeConfig })
    const { fetchUserSession, sessionHooks } =
      await import('../../src/runtime/server/utils/session')
    let hookCalls = 0
    removeHook = sessionHooks.hook('fetch', (session) => {
      hookCalls += 1
      session.claims = { ...session.claims, role: 'admin' }
    })
    const request = harness.createEvent({ path: '/api/profile' })

    await fetchUserSession(request.event, { errorBehavior: 'redirect' })

    expect(request.response).toMatchObject({ status: 302, location: '/' })
    expect(hookCalls).toBe(0)
  })
})
