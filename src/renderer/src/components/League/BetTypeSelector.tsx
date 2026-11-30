import React, { useContext } from 'react'
import { useTranslation } from 'react-i18next'

import { DEFAULT_BET_TYPE_CONFIG, LeagueFilterContext } from '@renderer/context/LeagueFilterContext'

import { BetTypeConfigByFilter, BetTypeKey } from '@shared/common/types'

interface BetTypeSelectorProps {
  filterType: string
}

const BetTypeSelector = ({ filterType }: BetTypeSelectorProps) => {
  const { t } = useTranslation(['main'])
  const context = useContext(LeagueFilterContext)
  if (!context) return null

  const { betTypeConfig, setBetTypeConfig } = context.betType
  const filterKey: keyof BetTypeConfigByFilter = filterType === 'Block' ? 'Block' : 'Allow'
  const currentBetType = betTypeConfig[filterKey] ?? DEFAULT_BET_TYPE_CONFIG[filterKey]
  const isBlock = filterKey === 'Block'

  const betTypeOptions: { key: BetTypeKey; label: string; desc: string }[] = [
    {
      key: 'isBetDefault',
      label: t('main:bet_type_default'),
      desc: t('main:bet_type_default_desc')
    },
    {
      key: 'isBetBooking',
      label: t('main:bet_type_booking'),
      desc: t('main:bet_type_booking_desc')
    },
    { key: 'isBet15Min', label: t('main:bet_type_15min'), desc: t('main:bet_type_15min_desc') }
  ]

  const handleToggleBetType = (key: BetTypeKey) => {
    setBetTypeConfig((prev) => {
      const current = prev[filterKey] ?? DEFAULT_BET_TYPE_CONFIG[filterKey]
      const nextValue = !current[key]

      if (key === 'isBetDefault') {
        return {
          ...prev,
          [filterKey]: {
            isBetDefault: nextValue,
            isBetBooking: nextValue,
            isBet15Min: nextValue
          }
        }
      }

      const next = { ...current, [key]: nextValue }
      next.isBetDefault = next.isBetBooking && next.isBet15Min
      return { ...prev, [filterKey]: next }
    })
  }

  const activeClass = isBlock
    ? 'border-red-300 bg-red-50 text-red-600'
    : 'border-green-300 bg-green-50 text-green-700'

  return (
    <div className="w-full">
      <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
        {t('main:bet_type_title')}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {betTypeOptions.map((option) => {
          const checked = currentBetType[option.key]
          return (
            <label
              key={option.key}
              title={option.desc}
              className={`flex items-center gap-2 px-3 py-2 border rounded-md cursor-pointer select-none text-sm transition-colors duration-150 ${
                checked
                  ? `${activeClass} font-semibold`
                  : 'border-border-default bg-white text-text-default hover:bg-gray-50'
              }`}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => handleToggleBetType(option.key)}
                className={`w-4 h-4 flex-shrink-0 rounded cursor-pointer ${
                  isBlock ? 'accent-red-500' : 'accent-green-600'
                }`}
              />
              <span className="truncate">{option.label}</span>
            </label>
          )
        })}
      </div>
    </div>
  )
}

export default React.memo(BetTypeSelector)
