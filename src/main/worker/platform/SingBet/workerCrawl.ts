/* eslint-disable no-constant-condition */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { setTimeout } from 'timers/promises'
import { parentPort } from 'worker_threads'

import { Account, clearTable, createModel, Setting } from '@db/model'
import dataCrawlByPlatformSchema from '@db/schema/dataCrawlByPlatform'
import { SettingSchemaType } from '@db/schema/setting'

import { GAME_TYPES, MARKET_TYPES } from '@shared/common/constants'
import { AccountType } from '@shared/common/types'
import { STATUS_ACCOUNT, STATUS_LOGIN } from '@shared/main/constants'

import { isAccountActive } from '@/worker/lib/checkAccount'
import { checkGameType } from '@/worker/lib/checkGameType'
import { logAndNotify, logCrawlError } from '@/worker/lib/exitAccountWithLog'
import {
  filterRecordsByMarket,
  getLeagueFilterBlockMessage,
  isCrawlCycleCancelled,
  startCrawlCycle,
  watchLeagueFilterChange
} from '@/worker/lib/filterRecordsByMarket'
import { findStandardTeam } from '@/worker/lib/findStandardTeam'
import { insertRecords } from '@/worker/lib/insertRecords'
import { systemLogToFile } from '@/worker/lib/systemLogToFile'
import { PLATFORM } from '@/worker/platform/platform.config'
import { getBalanceSingBet } from '@/worker/platform/SingBet/actions/getBalance'
import { getDataSingBet } from '@/worker/platform/SingBet/actions/getData'
import { MARKET_CONFIG, PREFIXES } from '@/worker/platform/SingBet/common/constants'
import { parseTimeText, pushRecord } from '@/worker/platform/SingBet/helper'

let gameType: string | null = null

const SUPPORTED_MARKETS: string[] = [MARKET_TYPES.BOOKING]

const port = parentPort
if (!port) throw new Error('IllegalState')

watchLeagueFilterChange(() => {
  clearTable(PLATFORM.SINGBET)
  port.postMessage({ type: 'CrawlDone', platformName: PLATFORM.SINGBET })
})

port.on('message', async (action: string) => {
  if (action == 'Start') {
    try {
      await handleCrawlData()
    } catch (error) {
      await systemLogToFile(`Error Handle Crawl Data SingBet: ${JSON.stringify(error)}`, 'Error')
    }
  }
})

const handleCrawlData = async () => {
  while (true) {
    clearTable(PLATFORM.SINGBET)

    const account = Account.findOne({
      platformName: PLATFORM.SINGBET,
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

const fnCrawlData = async (account: AccountType) => {
  try {
    const settings = Setting.findAll() as SettingSchemaType[]
    if (!settings.length) return

    gameType = settings[0].gameType
    if (!gameType || gameType === GAME_TYPES.NONE) return

    const accountInfo = Account.findOne({
      id: account.id,
      orderID: 1,
      status: STATUS_ACCOUNT.LOGOUT,
      statusLogin: STATUS_LOGIN.SUCCESS
    }) as AccountType
    if (!accountInfo) return

    if (accountInfo.typeCrawl !== gameType) {
      await logAndNotify(port, account, 'GameType changed, check box refresh to sync.', {
        fields: { status: STATUS_ACCOUNT.EXIT }
      })

      clearTable(PLATFORM.SINGBET)
      return
    }

    const { ErrorCode, Message, credit, cashBalance, outstanding, givenCredit, currency } =
      await getBalanceSingBet(account)

    if (ErrorCode != 0) throw new Error(`Get balance failed: ${Message}`)

    await logAndNotify(port, account, `Balance updated: ${credit} ${currency}`, {
      fields: { credit, cashBalance, outstanding, givenCredit, currency }
    })

    if (!isAccountActive(account.id) || isCrawlCycleCancelled()) return

    const leagueFilterBlockMessage = getLeagueFilterBlockMessage(SUPPORTED_MARKETS)
    if (leagueFilterBlockMessage) {
      await logAndNotify(port, account, leagueFilterBlockMessage)
      clearTable(PLATFORM.SINGBET)
      port.postMessage({ type: 'CrawlDone', platformName: PLATFORM.SINGBET })
      return
    }

    const markets = SUPPORTED_MARKETS.filter(
      (market) => filterRecordsByMarket([{ market }]).length > 0
    )

    const data: any[] = []
    const noDataMessages: string[] = []

    for (const market of markets) {
      if (!isAccountActive(account.id) || isCrawlCycleCancelled()) return

      const label = `${gameType} Bookings`

      await logAndNotify(port, account, `Get Soccer ${label}...`, {
        strictMatch: { orderID: 1, platformName: PLATFORM.SINGBET }
      })

      const { code, message, data: events } = await getDataSingBet(account, gameType)

      if (code == 1) {
        noDataMessages.push(message)
        continue
      }

      if (code != 0) throw new Error(`Request Get Data SingBet (${label}) Failed ${message}`)

      data.push(...events.map((event) => ({ ...event, market })))
    }

    if (!data.length) {
      await logAndNotify(port, account, noDataMessages.join(' ') || `Soccer ${gameType}: No data.`)

      clearTable(PLATFORM.SINGBET)

      port.postMessage({
        type: 'CrawlDone',
        platformName: PLATFORM.SINGBET
      })
      return
    }

    await logAndNotify(port, account, 'Data received. Processing started...')

    await handleData({ data, account })
  } catch (error) {
    await logCrawlError(port, account, error, 'Crawl Data SingBet', {
      clearTablePlatform: PLATFORM.SINGBET
    })
  }
}

const handleData = async ({ data, account }) => {
  clearTable(PLATFORM.SINGBET)

  if (!gameType || gameType === GAME_TYPES.NONE) return
  const SingBet = createModel(PLATFORM.SINGBET, dataCrawlByPlatformSchema)

  const timeStart = new Date().getTime()
  const records: any[] = []
  const eventsLength = data.length

  for (const [eventIndex, event] of data.entries()) {
    if (!isAccountActive(account.id) || isCrawlCycleCancelled()) return
    if (!checkGameType(account.platformName, gameType)) {
      await logAndNotify(port, account, 'GameType changed during crawl, stop processing.')
      return
    }

    const timeEventStart = new Date().getTime()

    const game = event?.game
    if (!game || !game.LEAGUE || !game.TEAM_H || !game.TEAM_C) {
      console.log('SingBet Invalid event structure...')
      continue
    }

    const league = game.LEAGUE?.trim()
    if (!league) continue

    if (league.includes('EFootball -')) continue

    const nameLeague = league
    const nameHome = game.TEAM_H.trim()
    const nameAway = game.TEAM_C.trim()

    const isRunning = gameType === GAME_TYPES.RUNNING

    const standardHomeName = findStandardTeam({
      nameTeam: nameHome,
      nameLeague: nameLeague,
      platform: PLATFORM.SINGBET
    })

    const standardAwayName = findStandardTeam({
      nameTeam: nameAway,
      nameLeague: nameLeague,
      platform: PLATFORM.SINGBET
    })

    const [md, rawTime] = game.DATETIME.split(' ')
    const [month, day] = md.split('-')
    const [h, m] = rawTime.match(/\d+/g).map(Number)

    const hour = rawTime.endsWith('p') ? (h % 12) + 12 : h % 12

    const date = `${month}/${day}`
    const time = `${String(hour).padStart(2, '0')}:${String(m).padStart(2, '0')}`

    const base = {
      market: event.market ?? MARKET_TYPES.BOOKING,

      gameType,
      date,
      time,
      platform: PLATFORM.SINGBET,
      idLeague: game.LID,
      nameLeague,
      idEvent: game.GIDM,
      nameHome,
      nameAway,
      isHomeStrong: Number(game.STRONG === 'H'),
      score: isRunning ? `${game.SCORE_H}-${game.SCORE_C}` : null,
      redCard: isRunning ? `${game.REDCARD_H}-${game.REDCARD_C}` : null,
      stat: isRunning ? parseTimeText(game.RETIMESET) : null,
      league: standardHomeName?.league || nameLeague,
      home: standardHomeName?.team || nameHome,
      away: standardAwayName?.team || nameAway
    }

    const mode = isRunning ? MARKET_CONFIG.RUNNING : MARKET_CONFIG.NORMAL

    for (const [typeOdd, markets] of Object.entries(mode)) {
      for (const market of markets) {
        for (const prefix of PREFIXES) {
          pushRecord({
            records,
            base,
            game,
            gid: `${prefix}${market.gid}`,
            ratioKey: `${prefix}${market.ratio}`,
            rh: `${prefix}${market.rh}`,
            rc: `${prefix}${market.rc}`,
            rs: market.rs == '' ? '' : `${prefix}${market.rs}`,
            number: market.number,
            typeOdd
          })
        }
      }
    }

    if (records.length) {
      insertRecords(records, SingBet, (message) => logAndNotify(port, account, message))
    }

    const timeEventEnd = new Date().getTime()
    await logAndNotify(
      port,
      account,
      `Handle Data Event. (${eventIndex + 1}/${eventsLength}, ${timeEventEnd - timeEventStart}ms)`
    )
  }

  port.postMessage({
    type: 'CrawlDone',
    platformName: PLATFORM.SINGBET
  })
  const timeEnd = new Date().getTime()
  await logAndNotify(
    port,
    account,
    `Event processing completed. (${eventsLength}, ${timeEnd - timeStart}ms)`,
    { strictMatch: { orderID: 1, platformName: PLATFORM.SINGBET } }
  )
}
