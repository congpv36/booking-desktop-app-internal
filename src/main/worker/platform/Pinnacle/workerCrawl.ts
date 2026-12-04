import { setTimeout } from 'timers/promises'
import { parentPort } from 'worker_threads'

import { Account, clearTable, createModel, Setting } from '@db/model'
import dataCrawlByPlatformSchema from '@db/schema/dataCrawlByPlatform'
import { SettingSchemaType } from '@db/schema/setting'
import fetch from 'node-fetch'

import { CONVERT_HDP, GAME_TYPES } from '@shared/common/constants'
import { AccountType } from '@shared/common/types'
import { STATUS_ACCOUNT, STATUS_LOGIN } from '@shared/main/constants'

import { accountLogToFile } from '@/worker/lib/accountLogToFile'
import { isAccountActive } from '@/worker/lib/checkAccount'
import { checkGameType } from '@/worker/lib/checkGameType'
import { logAndNotify, logAndTriggerRelogin, logCrawlError } from '@/worker/lib/exitAccountWithLog'
import { findActiveAccount } from '@/worker/lib/findActiveAccount'
import { findStandardTeam } from '@/worker/lib/findStandardTeam'
import { insertRecords } from '@/worker/lib/insertRecords'
import {
  isCrawlCycleCancelled,
  startCrawlCycle,
  watchLeagueFilterChange
} from '@/worker/lib/leagueFilterCycle'
import { systemLogToFile } from '@/worker/lib/systemLogToFile'
import { toPositiveNumber } from '@/worker/lib/toPositiveNumber'
import { getBalancePinnacle } from '@/worker/platform/Pinnacle/actions/getBalance'
import { keepAlivePinnacle } from '@/worker/platform/Pinnacle/actions/keepAlive'
import {
  BOOKING_UNITS,
  MARKET_CONFIGS,
  SOCCER_SPORT_ID
} from '@/worker/platform/Pinnacle/common/contants'
import {
  PinnacleMarket,
  PinnacleMatchup,
  PinnacleSession
} from '@/worker/platform/Pinnacle/common/types'
import {
  americanToMalayOdds,
  buildApiUrl,
  buildProxyAgent,
  buildSessionHeaders,
  formatBookingLeague,
  formatBookingTeam,
  formatProblem,
  getParticipant,
  isBookingMatchup,
  isSameLocalDay,
  parseLiveInfo,
  parseSession
} from '@/worker/platform/Pinnacle/helper'
import { PLATFORM } from '@/worker/platform/platform.config'

let gameType: string | null = null

const port = parentPort
if (!port) throw new Error('IllegalState')

watchLeagueFilterChange(() => {
  clearTable(PLATFORM.PINNACLE)
  port.postMessage({ type: 'CrawlDone', platformName: PLATFORM.PINNACLE })
})

port.on('message', async (action: string) => {
  if (action == 'Start') {
    try {
      await handleCrawlData()
    } catch (error) {
      await systemLogToFile(`Error Handle Crawl Data Pinnacle: ${JSON.stringify(error)}`, 'Error')
    }
  }
})

const handleCrawlData = async () => {
  for (;;) {
    clearTable(PLATFORM.PINNACLE)

    const account = Account.findOne({
      platformName: PLATFORM.PINNACLE,
      status: STATUS_ACCOUNT.LOGOUT,
      statusLogin: STATUS_LOGIN.SUCCESS,
      orderID: 1
    }) as AccountType

    if (!account) {
      await setTimeout(2000)
      continue
    }

    startCrawlCycle()
    await fnCrawlData(account)
    if (!isCrawlCycleCancelled()) await setTimeout(5000)
  }
}

class SessionExpiredError extends Error {}

const fetchJson = async <T>(
  url: string,
  session: PinnacleSession,
  account: AccountType
): Promise<T> => {
  const { proxyAgent } = buildProxyAgent(account)
  const res = await fetch(url, {
    method: 'GET',
    headers: buildSessionHeaders(session, account),
    ...(proxyAgent && { agent: proxyAgent })
  })

  const raw = await res.text()

  if (res.status === 401 || res.status === 403) {
    throw new SessionExpiredError(formatProblem(raw, res.status))
  }

  if (!res.ok) {
    throw new Error(`Request ${url} failed: ${formatProblem(raw, res.status)}`)
  }

  return JSON.parse(raw) as T
}

const fetchSoccerData = async (session: PinnacleSession, account: AccountType) => {
  const isRunning = gameType === GAME_TYPES.RUNNING
  const base = `sports/${SOCCER_SPORT_ID}`

  const matchupsPath = isRunning
    ? `${base}/matchups/live?withSpecials=false`
    : `${base}/matchups?withSpecials=false&brandId=0`
  const marketsPath = isRunning
    ? `${base}/markets/live/straight?primaryOnly=false&withSpecials=false`
    : `${base}/markets/straight?primaryOnly=false&withSpecials=false`

  const [matchups, markets] = await Promise.all([
    fetchJson<PinnacleMatchup[]>(buildApiUrl(session, matchupsPath), session, account),
    fetchJson<PinnacleMarket[]>(buildApiUrl(session, marketsPath), session, account)
  ])

  return { matchups, markets }
}

const isMatchupInGameType = (matchup: PinnacleMatchup, now: Date) => {
  if (matchup.type !== 'matchup') return false
  if (!isBookingMatchup(matchup, BOOKING_UNITS)) return false

  if (!getParticipant(matchup, 'home') || !getParticipant(matchup, 'away')) return false

  if (gameType === GAME_TYPES.RUNNING) return matchup.isLive

  if (matchup.isLive) return false

  const start = new Date(matchup.startTime)
  if (gameType === GAME_TYPES.TODAY) return isSameLocalDay(start, now)
  if (gameType === GAME_TYPES.EARLY)
    return start.getTime() > now.getTime() && !isSameLocalDay(start, now)

  return false
}

const fnCrawlData = async (account: AccountType) => {
  const settings = Setting.findAll() as SettingSchemaType[]
  if (!settings.length) return

  gameType = settings[0].gameType
  if (!gameType || gameType === GAME_TYPES.NONE) return

  const accountInfo = findActiveAccount(account.id)
  if (!accountInfo) return

  if (accountInfo.typeCrawl !== gameType) {
    await accountLogToFile(
      account.platformName,
      account.loginID,
      `[Crawl] GameType changed (account ${accountInfo.typeCrawl} -> setting ${gameType}), account set to Exit.`,
      'Program'
    )
    await logAndNotify(port, account, 'GameType changed, check box refresh to sync.', {
      fields: { status: STATUS_ACCOUNT.EXIT }
    })

    clearTable(PLATFORM.PINNACLE)
    return
  }

  const session = parseSession(accountInfo.token)
  if (!session?.sessionToken) {
    await logAndTriggerRelogin(port, account, 'Pinnacle session not found.')
    return
  }

  const keepAlive = await keepAlivePinnacle(accountInfo)
  if (keepAlive.ErrorCode === 107) {
    await logAndTriggerRelogin(port, account, keepAlive.Message)
    return
  }

  const { ErrorCode, Message, cashBalance, outstanding, givenCredit, credit, currency } =
    await getBalancePinnacle(accountInfo)

  if (ErrorCode !== 0) {
    await logAndTriggerRelogin(port, account, `Get balance failed: ${Message}`)
    return
  }

  await logAndNotify(port, account, `Balance updated: ${cashBalance} ${currency}`, {
    fields: { cashBalance, outstanding, givenCredit, credit, currency }
  })

  try {
    if (
      !(await logAndNotify(port, account, `Get Soccer ${gameType} Bookings...`, {
        strictMatch: { orderID: 1, platformName: PLATFORM.PINNACLE }
      }))
    )
      return

    const { matchups, markets } = await fetchSoccerData(session, accountInfo)

    const now = new Date()
    const validMatchups = matchups.filter((matchup) => isMatchupInGameType(matchup, now))

    if (isCrawlCycleCancelled()) return

    if (!validMatchups.length) {
      await logAndNotify(port, account, `Soccer ${gameType} Bookings: No data.`, {
        strictMatch: { orderID: 1, platformName: PLATFORM.PINNACLE }
      })

      clearTable(PLATFORM.PINNACLE)

      port.postMessage({
        type: 'CrawlDone',
        platformName: PLATFORM.PINNACLE
      })
      return
    }

    const matchupById = new Map(matchups.map((matchup) => [matchup.id, matchup]))

    await handleData({ matchups: validMatchups, matchupById, markets, account })
  } catch (error) {
    if (error instanceof SessionExpiredError) {
      await logAndTriggerRelogin(port, account, `Session expired: ${error.message}`)
      return
    }

    await logCrawlError(port, account, error, 'Crawl Data Pinnacle', {
      clearTablePlatform: PLATFORM.PINNACLE
    })
  }
}

const isStillValid = (account: AccountType) =>
  !!gameType &&
  isAccountActive(account.id) &&
  !isCrawlCycleCancelled() &&
  checkGameType(account.platformName, gameType)

const handleData = async ({
  matchups,
  matchupById,
  markets,
  account
}: {
  matchups: PinnacleMatchup[]
  matchupById: Map<number, PinnacleMatchup>
  markets: PinnacleMarket[]
  account: AccountType
}) => {
  clearTable(PLATFORM.PINNACLE)

  if (!gameType || gameType === GAME_TYPES.NONE) return
  const Pinnacle = createModel(PLATFORM.PINNACLE, dataCrawlByPlatformSchema)

  const timeStart = new Date().getTime()
  const records: Record<string, unknown>[] = []

  const marketsByMatchup = new Map<number, PinnacleMarket[]>()
  for (const market of markets) {
    if (market.status !== 'open') continue
    const list = marketsByMatchup.get(market.matchupId)
    if (list) list.push(market)
    else marketsByMatchup.set(market.matchupId, [market])
  }

  const isRunning = gameType === GAME_TYPES.RUNNING

  for (const matchup of matchups) {
    if (!isStillValid(account)) {
      if (!isCrawlCycleCancelled())
        await logAndNotify(port, account, 'GameType changed during crawl, stop processing.')
      return
    }

    const matchupMarkets = marketsByMatchup.get(matchup.id)
    if (!matchupMarkets?.length) continue

    const home = getParticipant(matchup, 'home')?.name.trim() ?? ''
    const away = getParticipant(matchup, 'away')?.name.trim() ?? ''
    const leagueId = matchup.league.id
    const leagueName = matchup.league.name

    const dateEvent = new Date(matchup.startTime)
    const date = dateEvent.toLocaleDateString('en-US', { month: '2-digit', day: '2-digit' })
    const time = dateEvent.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

    const parent = matchup.parentId ? matchupById.get(matchup.parentId) : undefined
    const ownLiveInfo = isRunning ? parseLiveInfo(matchup) : null
    const parentLiveInfo = isRunning && parent ? parseLiveInfo(parent) : null

    const score = ownLiveInfo?.score ?? parentLiveInfo?.score ?? null
    const redCard = parentLiveInfo?.redCard ?? ownLiveInfo?.redCard ?? null
    const stat = ownLiveInfo?.stat ?? parentLiveInfo?.stat ?? null

    if (isRunning && !score && !stat) continue

    const baseHome = formatBookingTeam(home)
    const baseAway = formatBookingTeam(away)
    const baseLeague = formatBookingLeague(leagueName)

    const standardHomeName = findStandardTeam({
      nameTeam: baseHome,
      nameLeague: baseLeague,
      platform: PLATFORM.PINNACLE
    })

    const standardAwayName = findStandardTeam({
      nameTeam: baseAway,
      nameLeague: baseLeague,
      platform: PLATFORM.PINNACLE
    })

    for (const config of MARKET_CONFIGS) {
      const firstPoint = (m: PinnacleMarket) =>
        Number(m.prices.find((p) => p.designation === config.sides[0])?.points ?? 0)

      const lines = matchupMarkets
        .filter((m) => m.type === config.marketType && m.period === config.period)
        .sort(
          (a, b) => Number(a.isAlternate) - Number(b.isAlternate) || firstPoint(a) - firstPoint(b)
        )

      for (const line of lines) {
        const first = line.prices.find((p) => p.designation === config.sides[0])
        const second = line.prices.find((p) => p.designation === config.sides[1])
        if (!first || !second || first.points === undefined) continue

        const homeOver = americanToMalayOdds(first.price)
        const awayUnder = americanToMalayOdds(second.price)

        if (homeOver === 0 || awayUnder === 0) continue

        const hdpPoint = Number(first.points)

        records.push({
          gameType,
          date,
          time,
          platform: PLATFORM.PINNACLE,
          idLeague: leagueId,
          nameLeague: leagueName,
          idEvent: matchup.id,
          nameHome: home,
          nameAway: away,
          number: config.number,
          score,
          redCard,
          stat,
          type: config.type,
          altLineId: line.version,
          hdp_point: hdpPoint,
          home_over: homeOver,
          away_under: awayUnder,
          typeOdd: config.typeOdd,
          league: standardHomeName?.league || baseLeague,
          home: standardHomeName?.team || baseHome,
          away: standardAwayName?.team || baseAway,
          specialOdd: line.isAlternate ? 0 : 1,
          betType: config.betType,
          HDP: CONVERT_HDP[toPositiveNumber(hdpPoint)]
        })
      }
    }
  }

  if (!isStillValid(account)) return

  if (records.length > 0) {
    insertRecords(records, Pinnacle)
  }

  port.postMessage({
    type: 'CrawlDone',
    platformName: PLATFORM.PINNACLE
  })

  const timeEnd = new Date().getTime()
  await logAndNotify(
    port,
    account,
    `Handle Data Event Done All. Total (${matchups.length} booking matches, ${records.length} lines / ${timeEnd - timeStart}ms)`,
    { strictMatch: { orderID: 1, platformName: PLATFORM.PINNACLE } }
  )
}
