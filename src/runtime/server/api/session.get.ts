import { defineEventHandler, isError } from 'h3'

import { fetchUserSession } from '../utils/session'

export default defineEventHandler(async (event) => {
  try {
    return await fetchUserSession(event)
  } catch (error) {
    if (isError(error) && error.statusCode === 401) {
      return {}
    }
    throw error
  }
})
