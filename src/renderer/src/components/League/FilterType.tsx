import React, { useContext, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { LeagueFilterContext } from '@renderer/context/LeagueFilterContext'

import BetTypeSelector from './BetTypeSelector'

const FilterType = () => {
  const context = useContext(LeagueFilterContext)
  const { t } = useTranslation(['main', 'layout'])
  const [isOpen, setIsOpen] = useState(false)
  if (!context) return null

  const { filterType, setFilterType } = context.filterType
  const filterOptions = [
    { value: 'Block', label: t('main:block_list') },
    { value: 'Allow', label: t('main:allow_list') }
  ]

  const selectedOption = filterOptions.find((option) => option.value === filterType)

  const handleSelect = (value: string) => {
    setFilterType(value)
    setIsOpen(false)
  }

  return (
    <div className="flex flex-col gap-3 py-3 px-4">
      <div className="relative self-start">
        <button
          onClick={() => setIsOpen(!isOpen)}
          className={`flex items-center gap-2 w-44 px-3 py-1.5 border rounded-md text-sm font-semibold whitespace-nowrap shadow-sm focus:outline-none focus:ring-2 transition-colors duration-200 ${
            filterType === 'Block'
              ? 'bg-red-50 border-red-300 text-red-600 hover:bg-red-100 focus:ring-red-200'
              : 'bg-green-50 border-green-300 text-green-700 hover:bg-green-100 focus:ring-green-200'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full flex-shrink-0 ${
              filterType === 'Block' ? 'bg-red-500' : 'bg-green-500'
            }`}
          />
          <span className="flex-1 text-left whitespace-nowrap">{selectedOption?.label}</span>
          <svg
            className={`w-4 h-4 opacity-70 transition-transform duration-200 flex-shrink-0 ${isOpen ? 'rotate-180' : ''}`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </button>

        {isOpen && (
          <div className="absolute bg-white left-0 top-full mt-1 w-44 p-1 border border-border-default rounded-md shadow-lg z-10">
            {filterOptions.map((option) => {
              const isSelected = filterType === option.value
              const isBlock = option.value === 'Block'
              return (
                <button
                  key={option.value}
                  onClick={() => handleSelect(option.value)}
                  className={`flex items-center gap-2 w-full px-3 py-2 text-left text-sm rounded transition-colors duration-150 ${
                    isSelected
                      ? isBlock
                        ? 'bg-red-50 text-red-600 font-semibold'
                        : 'bg-green-50 text-green-700 font-semibold'
                      : 'text-text-default hover:bg-gray-100'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full flex-shrink-0 ${isBlock ? 'bg-red-500' : 'bg-green-500'}`}
                  />
                  <span className="flex-1">{option.label}</span>
                  {isSelected && (
                    <svg
                      className="w-4 h-4 flex-shrink-0"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2.5}
                        d="M5 13l4 4L19 7"
                      />
                    </svg>
                  )}
                </button>
              )
            })}
          </div>
        )}
      </div>
      <BetTypeSelector filterType={filterType} />
    </div>
  )
}

export default React.memo(FilterType)
