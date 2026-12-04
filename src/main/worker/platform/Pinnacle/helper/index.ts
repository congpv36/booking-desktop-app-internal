import crypto from 'crypto'

import { HttpsProxyAgent } from 'https-proxy-agent'

import { AccountType } from '@shared/common/types'
import { OPTIONS_PROXY } from '@shared/main/constants'

import { isProxyConfigValid } from '@/worker/lib/isProxyConfigValid'
import {
  API_VERSION,
  buildHeadersPinnacle,
  DEFAULT_CLIENT_VERSION
} from '@/worker/platform/Pinnacle/common/contants'
import {
  PinnacleAppConfig,
  PinnacleMatchup,
  PinnacleParticipant,
  PinnacleProblem,
  PinnacleSession,
  PinnacleSite
} from '@/worker/platform/Pinnacle/common/types'

export function buildProxyAgent(account: AccountType): {
  status: boolean
  proxyAgent: HttpsProxyAgent<string> | undefined
} {
  const { status, data } = isProxyConfigValid(account)
  const { newIpAddress, newPort, newUsername, newPassword } = data

  const proxyUrl =
    status && account.proxyScope !== OPTIONS_PROXY.NONE
      ? `http://${newUsername}:${newPassword}@${newIpAddress}:${newPort}`
      : undefined

  return { status, proxyAgent: proxyUrl ? new HttpsProxyAgent(proxyUrl) : undefined }
}

export function buildBrowserProxy(account: AccountType) {
  const { status, data } = isProxyConfigValid(account)
  if (!status || account.proxyScope === OPTIONS_PROXY.NONE) return null
  return {
    host: data.newIpAddress,
    port: data.newPort,
    username: data.newUsername,
    password: data.newPassword
  }
}

export function generateDeviceUuid(): string {
  return (crypto.randomBytes(16).toString('hex').match(/.{8}/g) ?? []).join('-')
}

export function parseSession(token?: string | null): PinnacleSession | null {
  if (!token) return null
  try {
    const parsed = JSON.parse(token) as Partial<PinnacleSession>
    if (!parsed.apiRoot || !parsed.apiKey || !parsed.deviceUuid) return null
    return {
      siteUrl: parsed.siteUrl ?? '',
      apiRoot: parsed.apiRoot,
      guestRoot: parsed.guestRoot ?? parsed.apiRoot,
      apiKey: parsed.apiKey,
      recaptchaSiteKey: parsed.recaptchaSiteKey ?? null,
      recaptchaV2SiteKey: parsed.recaptchaV2SiteKey ?? null,
      recaptchaLoginEnabled: Boolean(parsed.recaptchaLoginEnabled),
      clientVersion: parsed.clientVersion ?? DEFAULT_CLIENT_VERSION,
      deviceUuid: parsed.deviceUuid,
      sessionToken: parsed.sessionToken ?? '',
      trustCode: parsed.trustCode ?? '',
      expiresAt: parsed.expiresAt ?? ''
    }
  } catch {
    return null
  }
}

export function buildApiUrl(site: { apiRoot: string }, path: string): string {
  return `${site.apiRoot.replace(/\/$/, '')}/${API_VERSION}/${path.replace(/^\//, '')}`
}

export function buildSessionHeaders(session: PinnacleSession, account: AccountType) {
  return buildHeadersPinnacle(session, account)
}

export function buildPinnacleSite(siteUrl: string, config: PinnacleAppConfig): PinnacleSite {
  const haywire = config.api?.haywire
  const routes = haywire?.routes ?? {}
  const route =
    routes.nolicense ?? routes.anjouan ?? routes.curacao ?? Object.values(routes)[0] ?? {}
  const apiRoot = route.root ?? route.guestRoot
  const guestRoot = route.guestRoot ?? route.root

  if (!haywire?.apiKey || !apiRoot || !guestRoot) {
    throw new Error('Pinnacle config is missing apiKey or API root')
  }

  const recaptcha = config.features?.recaptcha
  const recaptchaLoginEnabled = Boolean(
    recaptcha?.v3SiteKey &&
      recaptcha.enabled?.global !== false &&
      recaptcha.enabled?.versions?.v3 !== false &&
      recaptcha.enabled?.targetFeatures?.login !== false
  )

  return {
    siteUrl: siteUrl.replace(/\/$/, ''),
    apiRoot,
    guestRoot,
    apiKey: haywire.apiKey,
    recaptchaSiteKey: recaptcha?.v3SiteKey ?? null,
    recaptchaV2SiteKey: recaptcha?.v2SiteKey ?? null,
    recaptchaLoginEnabled,
    clientVersion: config.version ?? DEFAULT_CLIENT_VERSION
  }
}

export function americanToMalayOdds(american: number): number {
  if (!american || Math.abs(american) < 100) return 0
  const malay = american > 0 ? -100 / american : 100 / -american
  return Math.trunc(malay * 1000) / 1000
}

export function formatProblem(raw: string, status: number): string {
  try {
    const parsed = JSON.parse(raw) as PinnacleProblem
    const text = [parsed.title, parsed.detail].filter(Boolean).join(': ')
    if (text) return text
  } catch {
    return `HTTP ${status}: ${raw.slice(0, 200)}`
  }
  return `HTTP ${status}`
}

export function getParticipant(matchup: PinnacleMatchup, alignment: 'home' | 'away') {
  return matchup.participants.find((p) => p.alignment === alignment)
}

function readStat(participant: PinnacleParticipant | undefined, key: 'score' | 'redCards') {
  if (!participant) return undefined
  const fromState = participant.state?.[key]
  if (typeof fromState === 'number') return fromState
  const fromStats = participant.stats?.find((s) => s.period === 0)?.[key]
  return typeof fromStats === 'number' ? fromStats : undefined
}

const LIVE_STATE_LABEL: Record<number, string> = {
  1: '1H',
  2: 'HT',
  3: '2H'
}

export function parseLiveInfo(matchup: PinnacleMatchup) {
  const home = getParticipant(matchup, 'home')
  const away = getParticipant(matchup, 'away')

  const homeScore = readStat(home, 'score')
  const awayScore = readStat(away, 'score')
  const homeRed = readStat(home, 'redCards')
  const awayRed = readStat(away, 'redCards')

  const score =
    homeScore !== undefined && awayScore !== undefined ? `${homeScore}-${awayScore}` : null
  const redCard = `${homeRed ?? 0}-${awayRed ?? 0}`

  const stateLabel =
    matchup.state?.state !== undefined ? (LIVE_STATE_LABEL[matchup.state.state] ?? '') : ''
  const minutes = matchup.state?.minutes !== undefined ? `${matchup.state.minutes}'` : ''
  const stat = stateLabel === 'HT' ? 'HT' : stateLabel ? `${stateLabel} ${minutes}`.trim() : null

  return { score, redCard, stat }
}

export function isSameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

const BOOKING_REGEX = /bookings?/i
const BOOKING_TEAM_SUFFIX_REGEX = /\s*\(\s*(?:Total\s+)?Bookings?\s*\)\s*$/i
const BOOKING_LEAGUE_SUFFIX_REGEX = /\s*-?\s*Bookings?\s*$/i

export function isBookingMatchup(matchup: PinnacleMatchup, bookingUnits: string): boolean {
  if (matchup.units) return matchup.units.toLowerCase() === bookingUnits.toLowerCase()
  return (
    BOOKING_REGEX.test(matchup.league?.name ?? '') ||
    matchup.participants.some((p) => BOOKING_TEAM_SUFFIX_REGEX.test(p.name))
  )
}

export const formatBookingTeam = (name: string) =>
  name.replace(BOOKING_TEAM_SUFFIX_REGEX, '').trim()

export const formatBookingLeague = (name: string) =>
  name.replace(BOOKING_LEAGUE_SUFFIX_REGEX, '').trim()
