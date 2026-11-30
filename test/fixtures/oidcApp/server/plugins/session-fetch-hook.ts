import { defineNitroPlugin } from 'nitropack/runtime'

import { sessionHooks } from '../../../../../src/runtime/server/utils/session'

export default defineNitroPlugin(() => {
  // Counts the calls, so a hook change that reaches the session cookie shows up on the next read
  sessionHooks.hook('fetch', (session) => {
    const calls = session.claims?.['fetchHookCalls']
    session.claims = {
      ...session.claims,
      fetchHookCalls: (typeof calls === 'number' ? calls : 0) + 1,
    }
  })
})
