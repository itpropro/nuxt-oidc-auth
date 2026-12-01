import { createDefu, defu } from 'defu'
import type { H3Error, H3Event, SessionConfig, SessionManager } from 'h3'
import {
  createError,
  deleteCookie,
  getCookie,
  isError,
  sealSession,
  sendRedirect,
  unsealSession,
  useSession,
} from 'h3'
import { createHooks } from 'hookable'
import { useStorage } from 'nitropack/runtime'

import { useRuntimeConfig } from '#imports'

import * as providerPresets from '../../providers'
import type {
  AuthSession,
  AuthSessionConfig,
  PersistentSession,
  ProviderKeys,
  ProviderSessionConfig,
  UserSession,
} from '../../types'
import { isProductionEnvironment } from '../../utils/environment'
import {
  formatProviderConfigValidation,
  resolveEffectiveProviderConfig,
  resolveProviderConfig,
  resolveProviderSessionConfig,
  validateProviderConfig,
} from './config'
import { useOidcLogger } from './logger'
import type { OidcProviderConfig } from './provider'
import { isProviderTimeout, isProviderUnavailable, ProviderUnavailableError } from './provider'
import { isOidcProvider } from './provider-config'
import { withAppBase } from './redirect'
import {
  decryptToken,
  encryptToken,
  generateRandomUrlSafeString,
  hashToBase64Url,
  parseJwtToken,
} from './security'
import { resolveMissingPersistentSessionMode } from './session-options'
import { refreshAccessToken } from './token-refresh'
import type { IdTokenContinuityClaims } from './token-validation'

const DEFAULT_SESSION_NAME = 'nuxt-oidc-auth'
// Browsers drop a cookie whose name and value exceed 4096 bytes
const MAX_COOKIE_BYTES = 4096
const AUTHENTICATION_USER_SESSION_FIELDS = [
  'accessToken',
  'claims',
  'idToken',
  'userInfo',
  'userName',
  'expireAt',
  'canRefresh',
  'tokensStored',
  'provider',
  'singleSignOut',
  'loggedInAt',
  'updatedAt',
] as const satisfies readonly (keyof UserSession)[]
const REFRESHED_USER_SESSION_FIELDS = [
  'accessToken',
  'claims',
  'idToken',
  'expireAt',
  'canRefresh',
  'updatedAt',
] as const satisfies readonly (keyof UserSession)[]
const EXPOSED_TOKEN_FIELDS = [
  'accessToken',
  'idToken',
] as const satisfies readonly (keyof UserSession)[]
// Arrays in session updates replace the stored ones. defu appends arrays, so passing the current
// session back to setUserSession would repeat their values with every update.
const mergeUserSession = createDefu((object, key, value) => {
  if (!Array.isArray(value)) {
    return false
  }
  object[key] = value
  return true
})
// Session data whose userInfo getUserSession read from the token record
const sessionsWithStoredUserInfo = new WeakSet<UserSession>()
let sessionConfig: (Pick<SessionConfig, 'name' | 'password'> & AuthSessionConfig) | undefined
const providerSessionConfigs: Partial<Record<ProviderKeys, ProviderSessionConfig>> = {}
const REFRESH_PAUSE_MS = 30_000
// Colons keep generation keys apart from user session IDs, which are stored as raw keys
const SINGLE_SIGN_OUT_GENERATION_PREFIX = 'sso-generation'
// Providers whose refresh requests timed out in this server process, until refreshes resume
const refreshesPausedUntil = new Map<ProviderKeys, number>()
const refreshesInProgress = new Map<string, Promise<SessionTokenRefresh>>()
const presets = { ...providerPresets }

export type SessionErrorBehavior = 'throw' | 'redirect'

export interface SessionBehaviorOptions {
  errorBehavior?: SessionErrorBehavior
}

export interface SessionHooks {
  /**
   * Called when the session API or `fetchUserSession` reads the session
   */
  fetch: (session: UserSession, event: H3Event) => void | Promise<void>
  /**
   * Called before clearing the session
   */
  clear: (event: H3Event) => void | Promise<void>
  /**
   * Called before refreshing the session
   */
  refresh: (session: UserSession, event: H3Event) => void | Promise<void>
}

/** Hooks receive the provider of the cleared session, since identities of different providers can share a key */
export interface LogoutHooks {
  // oxlint-disable-next-line typescript/consistent-indexed-object-style -- Preserve declaration merging for this exported interface.
  [key: string]: (provider?: string) => void | Promise<void>
}

function resolveRefreshExpiration(
  tokenExpiration: number | undefined,
  expiresIn: string | undefined,
  currentExpiration: number,
  now: number,
): number {
  if (tokenExpiration !== undefined) {
    if (Number.isFinite(tokenExpiration)) {
      return tokenExpiration
    }
    throw new Error('Refreshed access token expiration must be finite')
  }

  const providerExpiresIn = expiresIn === undefined ? Number.NaN : Number(expiresIn)
  if (Number.isFinite(providerExpiresIn) && providerExpiresIn >= 0) {
    return now + providerExpiresIn
  }
  if (Number.isFinite(currentExpiration)) {
    return currentExpiration
  }
  throw new Error('Token refresh did not provide a finite expiration')
}

function createIdTokenContinuityClaims(
  payload: ReturnType<typeof parseJwtToken>,
): IdTokenContinuityClaims {
  if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
    throw new Error('Original ID token sub must be a non-empty string')
  }
  if (typeof payload.iss !== 'string' || payload.iss.length === 0) {
    throw new Error('Original ID token iss must be a non-empty string')
  }
  const audiences = typeof payload.aud === 'string' ? [payload.aud] : payload.aud
  if (
    !Array.isArray(audiences) ||
    audiences.length === 0 ||
    !audiences.every((audience) => typeof audience === 'string' && audience.length > 0)
  ) {
    throw new Error('Original ID token aud must contain non-empty strings')
  }
  if (payload['azp'] !== undefined && typeof payload['azp'] !== 'string') {
    throw new Error('Original ID token azp must be a string')
  }
  if (payload['auth_time'] !== undefined && typeof payload['auth_time'] !== 'number') {
    throw new Error('Original ID token auth_time must be a number')
  }
  return {
    audiences: [...new Set(audiences)],
    authenticationTime: payload['auth_time'],
    authorizedParty: payload['azp'],
    issuer: payload.iss,
    subject: payload.sub,
  }
}

export async function useAuthSession(
  event: H3Event,
  maxAge = 300,
): Promise<SessionManager<AuthSession>> {
  const { name, cookie } = resolveAuthSessionCookie(useRuntimeConfig(event).oidc.session)
  const session = await useSession<AuthSession>(event, {
    name,
    password: getRequiredSecret('NUXT_OIDC_AUTH_SESSION_SECRET'),
    maxAge,
    cookie,
  })
  return session
}

/** Browsers ignore the deletion of a __Host- cookie without the attributes it was set with. */
export function deleteAuthSessionCookie(event: H3Event): void {
  const { name, cookie } = resolveAuthSessionCookie(useRuntimeConfig(event).oidc.session)
  deleteCookie(event, name, cookie)
}

export const sessionHooks = createHooks<SessionHooks>()
export const logoutHooks = createHooks<LogoutHooks>()

/**
 * Set a user session by merging `data` into the stored session, including nested objects. An array
 * in `data` replaces the stored array. Sessions with a token record keep `accessToken` and
 * `idToken` out of the cookie, since `getUserSession` reads them from the record. Sessions whose
 * token record holds the userinfo keep `userInfo` unchanged.
 * @param event
 * @param data User session data, please only store public information since it can be decoded with API calls
 */
export async function setUserSession(event: H3Event, data: UserSession): Promise<UserSession> {
  const session = await useUserSession(event)
  const update = mergeUserSession(data, session.data)
  const sealsTokens = EXPOSED_TOKEN_FIELDS.some((field) => update[field] !== undefined)
  await updateSessionCookie(session, update, [
    ...(sealsTokens && (await readsTokensFromRecord(session, update)) ? EXPOSED_TOKEN_FIELDS : []),
    ...((await keepsUserInfoInRecord(session, update)) ? (['userInfo'] as const) : []),
  ])
  return session.data
}

/**
 * Seal the session cookie without the fields that getUserSession reads from the token record. The
 * session data keeps their current values for the rest of the request.
 */
async function updateSessionCookie(
  session: SessionManager<UserSession>,
  update: Partial<UserSession>,
  recordFields: readonly (keyof UserSession)[],
): Promise<void> {
  const recordValues = Object.fromEntries(
    recordFields.flatMap((field) =>
      session.data[field] === undefined ? [] : [[field, session.data[field]]],
    ),
  )
  clearUserSessionFields(update, recordFields)
  clearUserSessionFields(session.data, recordFields)
  await session.update(update)
  Object.assign(session.data, recordValues)
}

/** Whether the token record of a session holds its userinfo. */
async function keepsUserInfoInRecord(
  session: SessionManager<UserSession>,
  data: UserSession,
): Promise<boolean> {
  if (sessionsWithStoredUserInfo.has(session.data)) {
    return true
  }
  if (data.userInfo === undefined || session.data.userInfo !== undefined || !data.canRefresh) {
    return false
  }
  const persistentSession = await useStorage('oidc').getItem<PersistentSession>(
    resolveSessionId(session),
  )
  return persistentSession?.userInfo !== undefined
}

/** Whether getUserSession reads the exposed tokens of a session from its token record. */
async function readsTokensFromRecord(
  session: SessionManager<UserSession>,
  data: UserSession,
): Promise<boolean> {
  if (data.provider === 'dev' || data.tokensStored === false) {
    return false
  }
  if (data.tokensStored === true || data.canRefresh) {
    return true
  }
  // Sessions stored before tokensStored existed
  return (await useStorage('oidc').getItem(resolveSessionId(session))) !== null
}

/**
 * Replace the user session after an authentication with a session under a new ID, so a copy of the
 * previous session cookie cannot reach the new tokens. Keeps the application fields of the previous
 * session, stores the tokens under the new ID and removes the token record of the previous session.
 * Returns false and keeps the session and token storage unchanged when the sealed session cookie
 * would exceed the browser cookie size limit.
 */
export async function rotateUserSession(
  event: H3Event,
  user: UserSession,
  persistentSession?: PersistentSession,
): Promise<boolean> {
  const session = await useUserSession(event)
  const runtimeSessionConfig = useRuntimeConfig(event).oidc.session
  const config = resolveSessionConfig(runtimeSessionConfig)
  const sessionName = resolveSessionName(runtimeSessionConfig)
  const previousId = resolveSessionId(session)
  event.context.sessions ??= {}
  const sessions = event.context.sessions
  const previousSession = sessions[sessionName]
  if (!previousSession) {
    throw new Error('User session is not available')
  }
  const applicationData = { ...session.data }
  clearUserSessionFields(applicationData, AUTHENTICATION_USER_SESSION_FIELDS)

  // Replace the session in the event context: after session.clear(), h3 reads the request cookie
  // again, so a following update would keep the previous ID.
  const id = globalThis.crypto.randomUUID()
  sessions[sessionName] = { id, createdAt: Date.now(), data: { ...applicationData, ...user } }
  try {
    // session.update() seals this same session again, which yields a cookie of the same size
    const sealedSession = await sealSession(event, config)
    if (`${sessionName}=${encodeURIComponent(sealedSession)}`.length > MAX_COOKIE_BYTES) {
      sessions[sessionName] = previousSession
      return false
    }
    if (persistentSession) {
      await useStorage('oidc').setItem<PersistentSession>(id, persistentSession)
    }
    // Retire the previous record before installing the new cookie, so a failure logs the browser out
    // rather than leaving the previous cookie with a record or a new record without a cookie
    await useStorage('oidc').removeItem(previousId)
    await session.update({})
  } catch (error) {
    sessions[sessionName] = previousSession
    if (persistentSession) {
      await removeUninstalledPersistentSession(id)
    }
    throw error
  }
  return true
}

/** Best-effort removal of a token record whose session cookie was never installed. */
async function removeUninstalledPersistentSession(sessionId: string): Promise<void> {
  try {
    await useStorage('oidc').removeItem(sessionId)
  } catch (error) {
    useOidcLogger().warn(`Failed to remove an unused persistent user session: ${String(error)}`)
  }
}

/**
 * Whether the token record of a session still exists and the single sign-out group of the loaded
 * record was not signed out, so a refresh cannot recreate a removed or revoked session.
 */
async function isPersistentSessionCurrent(
  sessionId: string,
  provider: string,
  loadedPersistentSession: PersistentSession,
): Promise<boolean> {
  return (
    (await useStorage('oidc').getItem<PersistentSession>(sessionId)) !== null &&
    (await hasCurrentSingleSignOutGeneration(provider, loadedPersistentSession))
  )
}

export async function clearUserSession(event: H3Event, skipHook = false): Promise<void> {
  const session = await useUserSession(event)
  const config = resolveSessionConfig(useRuntimeConfig(event).oidc.session)
  const sessionId = resolveSessionId(session)
  const provider = session.data.provider
  let singleSignOutSessionId: string | undefined
  if (Boolean(session.data.singleSignOut) && session.data.tokensStored !== false) {
    const persistentSession = await loadPersistentSession(session)
    singleSignOutSessionId =
      persistentSession === null ? undefined : resolveSingleSignOutId(persistentSession)
  }
  if (singleSignOutSessionId !== undefined) {
    // Revoke the group in shared storage before this session is cleared or peers are notified
    await rotateSingleSignOutGeneration(provider, singleSignOutSessionId)
  }
  await useStorage('oidc').removeItem(sessionId)

  if (!skipHook) {
    await sessionHooks.callHookParallel('clear', event)
  }

  await session.clear()
  // Replaces the cleared cookie, so it needs h3's attributes: browsers ignore a deletion of a
  // prefixed cookie without the Secure or HttpOnly attribute its prefix requires
  deleteCookie(event, resolveSessionName(config), {
    httpOnly: true,
    path: '/',
    secure: true,
    ...config.cookie,
  })

  await logoutHooks.callHookParallel(singleSignOutSessionId ?? sessionId, provider)
}

async function handleSessionError(
  event: H3Event,
  message: string,
  options: SessionBehaviorOptions = {},
): Promise<never> {
  if (options.errorBehavior === 'redirect') {
    await sendRedirect(event, withAppBase('/'), 302)
    // SAFETY: H3 resolves with void after sending the redirect. Preserve the legacy non-returning API type.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Changing redirect return types requires a public API decision.
    return undefined as never
  }

  throw createError({
    statusCode: 401,
    message,
  })
}

/** A refresh the provider did not answer keeps the session, so a later attempt can succeed. */
function createProviderUnavailableError(provider: string): H3Error {
  return createError({ statusCode: 503, message: `[${provider}] Provider unavailable` })
}

/** Whether a session refresh failed because the provider did not answer, keeping the session. */
export function isProviderUnavailableError(error: unknown): boolean {
  return isError(error) && error.statusCode === 503
}

/** After a timeout, each refresh would wait for the timeout again until the provider answers. */
function pauseRefreshesAfterTimeout(provider: ProviderKeys, timedOut: boolean): void {
  if (timedOut) {
    useOidcLogger().warn(`[${provider}] Pausing token refreshes for ${REFRESH_PAUSE_MS / 1000}s`)
    refreshesPausedUntil.set(provider, Date.now() + REFRESH_PAUSE_MS)
  }
}

type RefreshedTokens = Awaited<ReturnType<typeof refreshAccessToken>>

/** A token refresh of a user session that requests of the session share. */
type SessionTokenRefresh =
  | { failure: string }
  | {
      exposedTokens: Pick<UserSession, 'accessToken' | 'idToken'>
      idTokenRefreshed: boolean
      storedUserInfo: Pick<UserSession, 'userInfo'>
      user: Omit<RefreshedTokens['user'], 'accessToken' | 'idToken'>
    }

/**
 * Refresh the tokens of the user session.
 * Throws an HTTP 401 error, or redirects with `errorBehavior: 'redirect'`, and clears the session
 * when it cannot be refreshed. Throws an HTTP 503 error and keeps the session when the provider
 * does not answer the refresh.
 */
export async function refreshUserSession(
  event: H3Event,
  options: SessionBehaviorOptions = {},
): Promise<UserSession> {
  const session = await useUserSession(event)
  const refreshed = await shareSessionTokenRefresh(session)
  if ('failure' in refreshed) {
    await clearUserSession(event)
    return await handleSessionError(event, refreshed.failure, options)
  }

  // Slide the cookie expiry forward by resetting h3's internal createdAt.
  // Without this, h3 computes Expires from the original login timestamp,
  // causing the session cookie to expire even after successful token refresh.
  const sessionName = resolveSessionName(sessionConfig)
  const rawSession = event.context.sessions?.[sessionName]
  if (rawSession) {
    rawSession.createdAt = Date.now()
  }

  clearUserSessionFields(
    session.data,
    refreshed.idTokenRefreshed
      ? REFRESHED_USER_SESSION_FIELDS
      : REFRESHED_USER_SESSION_FIELDS.filter((field) => field !== 'claims'),
  )
  await updateSessionCookie(
    session,
    structuredClone(refreshed.user),
    sessionsWithStoredUserInfo.has(session.data) ? ['userInfo'] : [],
  )

  // Requests that share the refresh each get their own copy
  const { userInfo } = structuredClone(refreshed.storedUserInfo)
  if (userInfo !== undefined) {
    session.data.userInfo = userInfo
    sessionsWithStoredUserInfo.add(session.data)
  }

  return { ...session.data, ...refreshed.exposedTokens }
}

/**
 * Concurrent requests of a session share its refresh, since a provider that rotates refresh tokens
 * may accept the current one only once.
 */
async function shareSessionTokenRefresh(
  session: SessionManager<UserSession>,
): Promise<SessionTokenRefresh> {
  const sessionId = resolveSessionId(session)
  const refreshInProgress = refreshesInProgress.get(sessionId)
  if (refreshInProgress !== undefined) {
    return await refreshInProgress
  }
  const refresh = refreshSessionTokens(session)
  refreshesInProgress.set(sessionId, refresh)
  try {
    return await refresh
  } finally {
    refreshesInProgress.delete(sessionId)
  }
}

/** Refresh and store the tokens of a user session without changing the session of a request. */
async function refreshSessionTokens(
  session: SessionManager<UserSession>,
  retried = false,
): Promise<SessionTokenRefresh> {
  const provider = session.data.provider
  const sessionId = resolveSessionId(session)
  const persistentSession = await loadPersistentSession(session)
  const logger = useOidcLogger()

  if (!session.data.canRefresh || !persistentSession?.refreshToken || !isOidcProvider(provider)) {
    return { failure: `[${provider}] Token refresh failed: No refresh token` }
  }

  if ((refreshesPausedUntil.get(provider) ?? 0) > Date.now()) {
    throw createProviderUnavailableError(provider)
  }

  // Refresh the access token
  let config: OidcProviderConfig
  try {
    config = await resolveEffectiveProviderConfig(
      useRuntimeConfig().oidc.providers[provider],
      presets[provider],
    )
  } catch (error) {
    logger.error(`[${provider}] Provider discovery failed: ${String(error)}`)
    if (isProviderUnavailable(error)) {
      pauseRefreshesAfterTimeout(provider, isProviderTimeout(error))
      throw createProviderUnavailableError(provider)
    }
    return { failure: `[${provider}] Provider discovery failed` }
  }
  const validationResult = validateProviderConfig(config, 'refresh')
  if (!validationResult.valid) {
    logger.error(
      `[${provider}] Invalid configuration: ${formatProviderConfigValidation(validationResult)}`,
    )
    return { failure: `[${provider}] Invalid configuration` }
  }

  let tokenRefreshResponse: RefreshedTokens
  let tokenKey: string
  try {
    tokenKey = getRequiredSecret('NUXT_OIDC_TOKEN_KEY')
    const refreshToken = await decryptToken(persistentSession.refreshToken, tokenKey)
    let expectedIdTokenClaims: IdTokenContinuityClaims | undefined
    if (config.tokenValidationMode === 'strict' && Boolean(config.validateIdToken)) {
      if (!persistentSession.idToken) {
        throw new Error('Strict refresh validation requires the original ID token')
      }
      const originalIdToken = await decryptToken(persistentSession.idToken, tokenKey)
      expectedIdTokenClaims = createIdTokenContinuityClaims(parseJwtToken(originalIdToken))
    }
    tokenRefreshResponse = await refreshAccessToken(refreshToken, config, expectedIdTokenClaims)
  } catch (error) {
    logger.error(`[${provider}] Token refresh failed: ${String(error)}`)
    if (error instanceof ProviderUnavailableError) {
      pauseRefreshesAfterTimeout(provider, error.timedOut)
      throw createProviderUnavailableError(provider)
    }
    // Another server process refreshed the session with the same refresh token first
    const storedRefreshToken = (await useStorage('oidc').getItem<PersistentSession>(sessionId))
      ?.refreshToken
    if (
      !retried &&
      storedRefreshToken !== undefined &&
      storedRefreshToken.encryptedToken !== persistentSession.refreshToken.encryptedToken
    ) {
      logger.info(`[${provider}] Session was refreshed by another request, refreshing again`)
      return await refreshSessionTokens(session, true)
    }
    return { failure: `[${provider}] Token refresh failed` }
  }
  refreshesPausedUntil.delete(provider)

  const { user, tokens, expiresIn, parsedAccessToken } = tokenRefreshResponse
  const timestamp = Math.trunc(Date.now() / 1000)
  let refreshedExpiration: number
  try {
    refreshedExpiration = resolveRefreshExpiration(
      parsedAccessToken.exp,
      expiresIn,
      session.data.expireAt,
      timestamp,
    )
  } catch (error) {
    logger.error(`[${provider}] Token refresh failed: ${String(error)}`)
    return { failure: `[${provider}] Token refresh failed` }
  }
  user.expireAt = refreshedExpiration

  // Replace the session storage

  const updatedPersistentSession: PersistentSession = {
    createdAt: persistentSession.createdAt,
    updatedAt: new Date(),
    exp: refreshedExpiration,
    iat: parsedAccessToken.iat ?? timestamp,
    accessToken: await encryptToken(tokens.accessToken, tokenKey),
    refreshToken: await encryptToken(tokens.refreshToken, tokenKey),
    // Without a new ID token, the stored one still describes the authentication
    ...(tokens.idToken.length > 0
      ? { idToken: await encryptToken(tokens.idToken, tokenKey) }
      : persistentSession.idToken !== undefined && { idToken: persistentSession.idToken }),
    ...(persistentSession.userInfo !== undefined && { userInfo: persistentSession.userInfo }),
    ...(persistentSession.singleSignOutId !== undefined &&
      persistentSession.singleSignOutId.length > 0 && {
        singleSignOutId: persistentSession.singleSignOutId,
      }),
    // Keep the loaded generation, so a write that races a group sign-out stays revoked
    ...(persistentSession.singleSignOutGeneration !== undefined && {
      singleSignOutGeneration: persistentSession.singleSignOutGeneration,
    }),
  }

  // Rotation, logout or a single sign-out of the group ended the session while the provider answered.
  // Storage has no conditional writes, so a removal between this check and the write can still restore
  // the record, which only holds this session's own tokens and never those of the session that
  // replaced it. It keeps the loaded generation, so a group sign-out in that window still revokes it.
  if (!(await isPersistentSessionCurrent(sessionId, provider, persistentSession))) {
    logger.info(`[${provider}] Session ended during token refresh`)
    return { failure: `[${provider}] Token refresh failed: Session ended` }
  }
  await useStorage('oidc').setItem<PersistentSession>(sessionId, updatedPersistentSession)
  const { accessToken: _accessToken, idToken: _idToken, ...userWithoutToken } = user

  let idToken = tokens.idToken
  if (idToken.length === 0 && Boolean(config.exposeIdToken) && persistentSession.idToken) {
    // An unreadable stored token, for example after a token key change, is treated as missing
    idToken = await decryptToken(persistentSession.idToken, tokenKey).catch(() => '')
  }
  return {
    exposedTokens: {
      ...(tokens.accessToken.length > 0 &&
        Boolean(config.exposeAccessToken) && { accessToken: tokens.accessToken }),
      ...(idToken.length > 0 && Boolean(config.exposeIdToken) && { idToken }),
    },
    idTokenRefreshed: tokens.idToken.length > 0,
    storedUserInfo: await readStoredUserInfo(persistentSession),
    user: userWithoutToken,
  }
}

// Deprecated, please use getUserSession
export async function requireUserSession(
  event: H3Event,
  options: SessionBehaviorOptions = {},
): Promise<UserSession> {
  return await getUserSession(event, options)
}

/**
 * Get the user session and refresh it when it expires, as configured.
 * Throws an HTTP 401 error, or redirects with `errorBehavior: 'redirect'`, when the session is
 * invalid or expired and cannot be refreshed. Throws an HTTP 503 error and keeps the session when
 * the provider does not answer the refresh. When the provider does not answer an early refresh
 * within `expirationThreshold`, returns the current session until its access token expires.
 */
export async function getUserSession(
  event: H3Event,
  options: SessionBehaviorOptions = {},
): Promise<UserSession> {
  const logger = useOidcLogger()
  const session = await useUserSession(event)
  const userSession = session.data

  if (Object.keys(userSession).length === 0) {
    return await handleSessionError(event, 'Unauthorized', options)
  }

  const provider = userSession.provider
  const providerSessionConfig = provider === 'dev' ? undefined : providerSessionConfigs[provider]

  const expirationCheck =
    providerSessionConfig !== undefined && Boolean(providerSessionConfig.expirationCheck)
  let persistentSession: PersistentSession | null = null
  // Logout, session rotation and single sign-out remove the token record, so a refreshable session
  // needs it whether or not its expiration is checked
  if (providerSessionConfig !== undefined && userSession.canRefresh) {
    persistentSession = await loadPersistentSession(session)
    if (!persistentSession) {
      const missingPersistentSessionMode = resolveMissingPersistentSessionMode(
        providerSessionConfig,
        userSession,
      )
      if (missingPersistentSessionMode === 'clear') {
        logger.info('Persistent user session not found, clearing stale session')
        await clearUserSession(event)
        return await handleSessionError(event, 'Session not found', options)
      }

      if (missingPersistentSessionMode === 'warn') {
        logger.warn('Persistent user session not found')
      }
    }
  }

  // Expiration check
  if (expirationCheck) {
    const threshold = providerSessionConfig.expirationThreshold
    const expirationThreshold =
      typeof threshold === 'number' && !Number.isNaN(threshold) ? threshold : 0
    const expireAt = persistentSession === null ? userSession.expireAt : persistentSession.exp
    const expired = expireAt <= Math.trunc(Date.now() / 1000) + expirationThreshold
    if (expired) {
      logger.info('Session expired')
      // Automatic token refresh
      if (providerSessionConfig.automaticRefresh !== true) {
        logger.warn('Session expired, automatic refresh disabled')
        await clearUserSession(event)
        return await handleSessionError(event, 'Session expired', options)
      }
      try {
        return await refreshUserSession(event, options)
      } catch (error) {
        // An early refresh the provider did not answer leaves the unexpired access token usable.
        if (!isProviderUnavailableError(error) || expireAt <= Math.trunc(Date.now() / 1000)) {
          throw error
        }
        logger.warn('Provider unavailable, keeping the unexpired session')
      }
    }
  }

  if (provider === 'dev') {
    return userSession
  }

  // Expose tokens if configured
  if (!isOidcProvider(provider)) {
    throw createError({
      statusCode: 500,
      message: `Unknown OIDC provider: ${userSession.provider}`,
    })
  }
  const runtimeProviderConfig = useRuntimeConfig(event).oidc.providers[provider]
  const providerPreset = presets[provider]
  if (!runtimeProviderConfig) {
    throw createError({
      statusCode: 500,
      message: `Unknown OIDC provider: ${provider}`,
    })
  }
  const providerConfig = resolveProviderConfig(runtimeProviderConfig, providerPreset)
  const { exposeAccessToken, exposeIdToken } = providerConfig
  // The token record keeps the userinfo of refreshable sessions, except for sessions stored before
  const userInfoStored = userSession.canRefresh && userSession.userInfo === undefined

  if (Boolean(exposeAccessToken) || Boolean(exposeIdToken) || userInfoStored) {
    const tokenSession = persistentSession ?? (await loadPersistentSession(session))
    try {
      if (Boolean(exposeAccessToken) && tokenSession) {
        userSession.accessToken = await decryptToken(
          tokenSession.accessToken,
          getRequiredSecret('NUXT_OIDC_TOKEN_KEY'),
        )
      }
      if (Boolean(exposeIdToken) && tokenSession?.idToken) {
        userSession.idToken =
          (await decryptToken(tokenSession.idToken, getRequiredSecret('NUXT_OIDC_TOKEN_KEY'))) ||
          undefined
      }
    } catch {
      return await handleSessionError(event, 'Session tokens not available', options)
    }
    const { userInfo } = userInfoStored ? await readStoredUserInfo(tokenSession) : {}
    if (userInfo !== undefined) {
      userSession.userInfo = userInfo
      sessionsWithStoredUserInfo.add(userSession)
    }
  }
  return userSession
}

/**
 * Get the user session like `getUserSession`, with the changes of the `fetch` hooks, as
 * `useOidcAuth` gets it. The hooks change a copy and leave the stored session unchanged. Read the
 * session with `getUserSession` before you update it, since passing this result to
 * `setUserSession` stores the hook changes.
 */
export async function fetchUserSession(
  event: H3Event,
  options: SessionBehaviorOptions = {},
): Promise<UserSession> {
  const userSession: UserSession | undefined = await getUserSession(event, options)
  // With errorBehavior 'redirect', getUserSession answers an invalid session with a redirect and
  // returns nothing, although its type keeps the legacy non-returning contract.
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- The redirect path returns undefined at runtime.
  if (userSession === undefined) {
    return userSession
  }
  const fetchedSession = structuredClone(userSession)
  await sessionHooks.callHookParallel('fetch', fetchedSession, event)
  return fetchedSession
}

export async function hasValidUserSession(event: H3Event): Promise<boolean> {
  const session = await useUserSession(event)
  const userSession = session.data
  const provider = userSession.provider
  if (
    typeof provider !== 'string' ||
    provider.length === 0 ||
    typeof userSession.canRefresh !== 'boolean' ||
    typeof userSession.expireAt !== 'number'
  ) {
    return false
  }

  const providerSessionConfig = provider === 'dev' ? undefined : providerSessionConfigs[provider]
  if (provider !== 'dev' && !providerSessionConfig) {
    return false
  }

  const persistentSession = userSession.canRefresh ? await loadPersistentSession(session) : null
  if (userSession.canRefresh && !persistentSession) {
    return false
  }

  const expirationCheck = provider === 'dev' || providerSessionConfig?.expirationCheck
  const expireAt = persistentSession?.exp ?? userSession.expireAt
  return expirationCheck !== true || expireAt > Math.trunc(Date.now() / 1000)
}

export async function getUserSessionId(event: H3Event): Promise<string> {
  return resolveSessionId(await useUserSession(event))
}

/**
 * Read the ID token from the encrypted persistent session storage without exposing it to the client.
 * Used server-side (for example to build the RP-initiated logout id_token_hint) so it works
 * independently of the exposeIdToken flag, which only controls client visibility.
 */
export async function getPersistedIdToken(event: H3Event): Promise<string | undefined> {
  const session = await useUserSession(event)
  if (session.data.tokensStored === false) {
    return undefined
  }
  const persistentSession = await loadPersistentSession(session)
  if (!persistentSession?.idToken) {
    return undefined
  }
  // An unreadable token, for example after a token key change, is treated as missing
  try {
    return (
      (await decryptToken(persistentSession.idToken, getRequiredSecret('NUXT_OIDC_TOKEN_KEY'))) ||
      undefined
    )
  } catch {
    return undefined
  }
}

/**
 * Get the access token of the current user session for server-side requests to downstream APIs.
 * Validates and automatically refreshes the session like getUserSession, independently of the
 * exposeAccessToken flag. Do not return the token to the client.
 * Throws an HTTP 401 error when the session is invalid or no unexpired, readable access token is stored.
 * Throws an HTTP 503 error and keeps the session when the provider does not answer the refresh.
 */
export async function getAccessToken(event: H3Event): Promise<string> {
  const userSession = await getUserSession(event)
  if (userSession.provider === 'dev') {
    if (userSession.accessToken !== undefined && userSession.accessToken.length > 0) {
      return userSession.accessToken
    }
    return await handleSessionError(event, 'Access token not available')
  }
  // A stateless sign-in can reuse a session id that still has tokens from an earlier login.
  if (!(userSession.tokensStored ?? userSession.canRefresh)) {
    return await handleSessionError(event, 'Access token not available')
  }

  const persistentSession = await loadPersistentSession(await useUserSession(event))
  if (!persistentSession?.accessToken) {
    return await handleSessionError(event, 'Access token not available')
  }
  const exp = persistentSession.exp
  if (!Number.isFinite(exp) || exp <= Math.trunc(Date.now() / 1000)) {
    return await handleSessionError(event, 'Access token expired')
  }
  let accessToken: string
  try {
    accessToken = await decryptToken(
      persistentSession.accessToken,
      getRequiredSecret('NUXT_OIDC_TOKEN_KEY'),
    )
  } catch {
    return await handleSessionError(event, 'Access token not available')
  }
  return accessToken || (await handleSessionError(event, 'Access token not available'))
}

export async function hasEligibleSingleSignOutSessionCookie(event: H3Event): Promise<boolean> {
  const runtimeConfig = useRuntimeConfig(event).oidc
  const config = runtimeConfig.session
  const sealedSession = getCookie(event, resolveSessionName(config))
  if (sealedSession === undefined || sealedSession.length === 0) {
    return false
  }

  try {
    const session = await unsealSession(event, resolveSessionConfig(config), sealedSession)
    const data: Partial<UserSession> | undefined = session.data
    const provider = data?.provider
    if (
      typeof session.id !== 'string' ||
      session.id.length === 0 ||
      !data ||
      !isOidcProvider(provider) ||
      !Object.hasOwn(runtimeConfig.providers, provider) ||
      typeof data.canRefresh !== 'boolean' ||
      typeof data.expireAt !== 'number' ||
      !Number.isFinite(data.expireAt) ||
      data.singleSignOut !== true
    ) {
      return false
    }

    const runtimeProviderConfig = runtimeConfig.providers[provider]
    const providerSessionConfig = resolveProviderSessionConfig(
      runtimeProviderConfig,
      resolveProviderConfig(runtimeProviderConfig, presets[provider]).sessionConfiguration,
      config,
    )
    const expirationThreshold =
      typeof providerSessionConfig.expirationThreshold === 'number'
        ? providerSessionConfig.expirationThreshold
        : 0
    const expired = data.expireAt <= Math.trunc(Date.now() / 1000) + expirationThreshold

    return (
      providerSessionConfig.expirationCheck !== true ||
      !expired ||
      (data.canRefresh && providerSessionConfig.automaticRefresh === true)
    )
  } catch {
    return false
  }
}

export async function getSingleSignOutSessionId(event: H3Event): Promise<string | undefined> {
  const session = await useUserSession(event)
  if (session.data.singleSignOut !== true) {
    return undefined
  }
  if (session.data.tokensStored === false) {
    return resolveSessionId(session)
  }
  const persistentSession = await loadPersistentSession(session)
  if (session.data.canRefresh && !persistentSession) {
    const provider = session.data.provider
    const providerSessionConfig = provider === 'dev' ? undefined : providerSessionConfigs[provider]
    if (resolveMissingPersistentSessionMode(providerSessionConfig, session.data) === 'clear') {
      await clearUserSession(event)
    }
    return undefined
  }
  const singleSignOutId = persistentSession ? resolveSingleSignOutId(persistentSession) : undefined
  return singleSignOutId ?? session.id
}

/**
 * Stamp a persistent session with the current generation of its single sign-out group, creating the
 * first generation of the group. A session without a single sign-out identity stays unchanged.
 */
export async function stampSingleSignOutGeneration(
  provider: ProviderKeys,
  persistentSession: PersistentSession,
): Promise<PersistentSession> {
  const singleSignOutId = resolveSingleSignOutId(persistentSession)
  if (singleSignOutId === undefined) {
    return persistentSession
  }
  const singleSignOutGeneration =
    (await readSingleSignOutGeneration(provider, singleSignOutId)) ??
    (await rotateSingleSignOutGeneration(provider, singleSignOutId))
  return { ...persistentSession, singleSignOutGeneration }
}

function resolveSingleSignOutId(persistentSession: PersistentSession): string | undefined {
  const singleSignOutId = persistentSession.singleSignOutId
  return singleSignOutId !== undefined && singleSignOutId.length > 0 ? singleSignOutId : undefined
}

async function resolveSingleSignOutGenerationKey(
  provider: string,
  singleSignOutId: string,
): Promise<string> {
  // Hashing keeps arbitrary identity values free of storage key separators
  return `${SINGLE_SIGN_OUT_GENERATION_PREFIX}:${provider}:${await hashToBase64Url(singleSignOutId)}`
}

async function readSingleSignOutGeneration(
  provider: string,
  singleSignOutId: string,
): Promise<string | undefined> {
  const generation = await useStorage('oidc').getItem<unknown>(
    await resolveSingleSignOutGenerationKey(provider, singleSignOutId),
  )
  return typeof generation === 'string' && generation.length > 0 ? generation : undefined
}

async function rotateSingleSignOutGeneration(
  provider: string,
  singleSignOutId: string,
): Promise<string> {
  const generation = generateRandomUrlSafeString(32)
  await useStorage('oidc').setItem(
    await resolveSingleSignOutGenerationKey(provider, singleSignOutId),
    generation,
  )
  return generation
}

/** A session in a single sign-out group is current only while it carries the group's stored generation. */
async function hasCurrentSingleSignOutGeneration(
  provider: string,
  persistentSession: PersistentSession,
): Promise<boolean> {
  const singleSignOutId = resolveSingleSignOutId(persistentSession)
  if (singleSignOutId === undefined) {
    return true
  }
  const stampedGeneration = persistentSession.singleSignOutGeneration
  return (
    stampedGeneration !== undefined &&
    stampedGeneration.length > 0 &&
    stampedGeneration === (await readSingleSignOutGeneration(provider, singleSignOutId))
  )
}

/** The userinfo of the token record. An unreadable one, for example after a token key change, is treated as missing. */
async function readStoredUserInfo(
  persistentSession: PersistentSession | null,
): Promise<Pick<UserSession, 'userInfo'>> {
  if (persistentSession?.userInfo === undefined) {
    return {}
  }
  const userInfo = await decryptToken(
    persistentSession.userInfo,
    getRequiredSecret('NUXT_OIDC_TOKEN_KEY'),
  ).catch(() => null)
  // SAFETY: The callback stored the JSON of the userinfo object, and decryption authenticated it.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The stored JSON is the userinfo object.
  return userInfo === null ? {} : { userInfo: JSON.parse(userInfo) as UserSession['userInfo'] }
}

/** Load the persistent session and remove it when a sign-out of its single sign-out group revoked it. */
async function loadPersistentSession(
  session: SessionManager<UserSession>,
): Promise<PersistentSession | null> {
  const sessionId = resolveSessionId(session)
  const persistentSession = await useStorage('oidc').getItem<PersistentSession>(sessionId)
  if (
    persistentSession === null ||
    (await hasCurrentSingleSignOutGeneration(session.data.provider, persistentSession))
  ) {
    return persistentSession
  }
  useOidcLogger().info('Single sign-out revoked the persistent user session, removing it')
  await useStorage('oidc').removeItem(sessionId)
  return null
}

function resolveSessionName(config: AuthSessionConfig | undefined): string {
  const customName = config?.cookieName
  return customName !== undefined && customName.length > 0 ? customName : DEFAULT_SESSION_NAME
}

/**
 * Only an explicit `secure: false` changes the auth session cookie. The __Host- prefix keeps other
 * hosts of the site from planting a login transaction, and SameSite=None lets the cross-site
 * form_post callback of a provider carry it. Browsers accept both only with Secure, so a cookie for
 * plain HTTP keeps the unprefixed name and the browser's default SameSite.
 */
function resolveAuthSessionCookie(config: AuthSessionConfig | undefined): {
  name: string
  cookie: Exclude<SessionConfig['cookie'], false | undefined>
} {
  return config?.cookie?.secure === false
    ? { name: 'oidc', cookie: { secure: false } }
    : { name: '__Host-oidc', cookie: { path: '/', sameSite: 'none', secure: true } }
}

function resolveSessionConfig(config: AuthSessionConfig) {
  if (sessionConfig) {
    return sessionConfig
  }

  sessionConfig = defu(
    {
      password: getRequiredSecret('NUXT_OIDC_SESSION_SECRET'),
      name: resolveSessionName(config),
      // Resolve the secure flag at runtime so a production deployment gets Secure cookies even when
      // the build did not run with a production NODE_ENV. Explicit config still takes precedence.
      cookie: {
        secure: config.cookie?.secure ?? isProductionEnvironment(),
      },
    },
    config,
  )
  return sessionConfig
}

function clearUserSessionFields(
  data: Partial<UserSession>,
  fields: readonly (keyof UserSession)[],
): void {
  for (const field of fields) {
    if (!Reflect.deleteProperty(data, field)) {
      throw new TypeError(`Cannot clear user session field: ${field}`)
    }
  }
}

async function useUserSession(event: H3Event) {
  const runtimeConfig = useRuntimeConfig(event).oidc
  const config = runtimeConfig.session
  const resolvedSessionConfig = resolveSessionConfig(config)
  if (Object.keys(providerSessionConfigs).length === 0) {
    for (const key of Object.keys(runtimeConfig.providers)) {
      if (!isOidcProvider(key)) {
        throw createError({ statusCode: 500, message: `Unknown OIDC provider: ${key}` })
      }
      const runtimeProviderConfig = runtimeConfig.providers[key]
      providerSessionConfigs[key] = resolveProviderSessionConfig(
        runtimeProviderConfig,
        resolveProviderConfig(runtimeProviderConfig, presets[key]).sessionConfiguration,
        config,
      )
    }
  }
  return await useSession<UserSession>(event, resolvedSessionConfig)
}

function resolveSessionId(session: SessionManager<UserSession>): string {
  const id = session.id
  if (id === undefined) {
    throw new Error('User session ID is not available')
  }
  return id
}

function getRequiredSecret(
  name: 'NUXT_OIDC_AUTH_SESSION_SECRET' | 'NUXT_OIDC_SESSION_SECRET' | 'NUXT_OIDC_TOKEN_KEY',
): string {
  const secret = process.env[name]
  if (secret === undefined) {
    throw new Error(`${name} is not configured`)
  }
  return secret
}
