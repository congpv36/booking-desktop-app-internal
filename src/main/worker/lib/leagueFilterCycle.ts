import { SettingLeagueFilter } from '@db/model'

import { SettingLeagueFilterType } from '@shared/common/types'

export const PLATFORM_NOT_SUPPORTED_MESSAGE = 'Not supported: platform has no Booking markets.'

export const getPlatformBlockMessage = (supportsBooking: boolean): string | null =>
  supportsBooking ? null : PLATFORM_NOT_SUPPORTED_MESSAGE

const getLeagueFilterSignature = (): string => {
  const setting = SettingLeagueFilter.findAll()[0] as SettingLeagueFilterType | undefined
  return setting?.filterType ?? ''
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
