import { defineEventHandler } from 'h3'

import {
  fetchUserSession,
  setUserSession,
} from '../../../../../../src/runtime/server/utils/session'

export default defineEventHandler(async (event) => {
  const session = await fetchUserSession(event, { errorBehavior: 'throw' })
  // Updating the session afterwards must not store what the fetch hook added
  await setUserSession(event, {
    provider: session.provider,
    canRefresh: session.canRefresh,
    expireAt: session.expireAt,
    updatedAt: session.updatedAt,
  })
  return session
})
