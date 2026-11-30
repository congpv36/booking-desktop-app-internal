import { SettingLeagueFilter } from '@db/model'

import { MARKET_TYPES } from '@shared/common/constants'
import { SettingLeagueFilterType } from '@shared/common/types'

type RecordWithMarket = { market?: string }

export type FilterLogFn = (message: string) => unknown

const APP_SUPPORTED_MARKETS: string[] = [MARKET_TYPES.BOOKING, MARKET_TYPES.SPECIFIC_15_MINS]

export const PLATFORM_NOT_SUPPORTED_MESSAGE = `Not supported: platform has no ${APP_SUPPORTED_MARKETS.join(' / ')} markets.`

const getSetting = () => SettingLeagueFilter.findAll()[0] as SettingLeagueFilterType | undefined

const getLeagueFilterSignature = (): string => {
  const setting = getSetting()
  if (!setting) return ''

  return JSON.stringify([
    setting.filterType,
    setting.allowBetDefault,
    setting.allowBetBooking,
    setting.allowBet15Min,
    setting.blockBetDefault,
    setting.blockBetBooking,
    setting.blockBet15Min
  ])
}

let leagueFilterVersion = 0
let crawlCycleVersion = 0

export const startCrawlCycle = () => {
  crawlCycleVersion = leagueFilterVersion
}

export const isCrawlCycleCancelled = () => crawlCycleVersion !== leagueFilterVersion

export const watchLeagueFilterChange = (onChange: () => void, intervalMs = 1000) => {
  let lastSignature = getLeagueFilterSignature()

  const timer = setInterval(() => {
    const signature = getLeagueFilterSignature()
    if (signature === lastSignature) return

    lastSignature = signature
    leagueFilterVersion++
    onChange()
  }, intervalMs)
  timer.unref()

  return timer
}

const getMarketsBySetting = (setting: SettingLeagueFilterType, type: 'allow' | 'block') => {
  const flags =
    type === 'allow'
      ? [setting.allowBetBooking, setting.allowBet15Min]
      : [setting.blockBetBooking, setting.blockBet15Min]
  return APP_SUPPORTED_MARKETS.filter((_, index) => flags[index] == 1)
}

export const getLeagueFilterBlockMessage = (supportedMarkets: readonly string[]): string | null => {
  const platformMarkets = supportedMarkets.filter((market) =>
    APP_SUPPORTED_MARKETS.includes(market)
  )
  if (platformMarkets.length === 0) return PLATFORM_NOT_SUPPORTED_MESSAGE

  const setting = getSetting()
  if (!setting) return null

  const noMatchMessage = `League Filter: no matching data (platform only supports ${platformMarkets.join(', ')})`

  if (setting.filterType === 'Allow') {
    if (setting.allowBetDefault == 1) return null
    const allowMarkets = getMarketsBySetting(setting, 'allow')
    if (allowMarkets.length === 0) return 'League Filter: All league are BLOCKED.'
    if (!allowMarkets.some((market) => platformMarkets.includes(market))) return noMatchMessage
    return null
  }

  if (setting.filterType === 'Block') {
    if (setting.blockBetDefault == 1) return 'League Filter: all markets blocked'
    const blockMarkets = getMarketsBySetting(setting, 'block')
    if (platformMarkets.every((market) => blockMarkets.includes(market))) return noMatchMessage
  }

  return null
}

export const filterRecordsByMarket = <T extends RecordWithMarket>(
  records: T[],
  onLog?: FilterLogFn
): T[] => {
  const supportedRecords = records.filter(
    (record) => !!record.market && APP_SUPPORTED_MARKETS.includes(record.market)
  )

  const setting = getSetting()
  if (!setting) return supportedRecords

  if (setting.filterType === 'Allow') {
    if (setting.allowBetDefault == 1) return supportedRecords

    const allowMarkets = getMarketsBySetting(setting, 'allow')

    if (allowMarkets.length === 0) {
      onLog?.('League Filter: All league are BLOCKED.')
      return []
    }

    return supportedRecords.filter((record) => allowMarkets.includes(record.market as string))
  }

  if (setting.filterType === 'Block') {
    if (setting.blockBetDefault == 1) {
      onLog?.('League Filter: all markets blocked')
      return []
    }

    const blockMarkets = getMarketsBySetting(setting, 'block')

    if (blockMarkets.length === 0) return supportedRecords

    return supportedRecords.filter((record) => !blockMarkets.includes(record.market as string))
  }

  return supportedRecords
}
