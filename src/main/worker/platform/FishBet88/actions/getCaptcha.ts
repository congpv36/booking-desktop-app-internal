import fetch from 'node-fetch'

import { AccountType } from '@shared/common/types'

import { accountLogToFile } from '@/worker/lib/accountLogToFile'
import {
  buildHeadersApi,
  buildHeadersCaptcha,
  buildHeadersMaintenance,
  MAINTENANCE_CHECK_URL_FISHBET88,
  MAINTENANCE_STATUS_FISHBET88
} from '@/worker/platform/FishBet88/common/constants'
import {
  ApiResponse_FishBet88,
  LoginModelResult_FishBet88,
  SystemStatusResult_FishBet88
} from '@/worker/platform/FishBet88/common/types'
import { buildApiUrl, ProxyAgent_FishBet88 } from '@/worker/platform/FishBet88/helper'

const formatMaintenanceEndTime = (value?: string | null) => {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime()) || date.getUTCFullYear() < 2000) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** Returns a message for the user when the platform is under maintenance, otherwise null. */
export const checkMaintenanceFishBet88 = async (
  account: AccountType,
  proxyAgent: ProxyAgent_FishBet88
): Promise<string | null> => {
  try {
    const res = await fetch(MAINTENANCE_CHECK_URL_FISHBET88, {
      method: 'POST',
      headers: buildHeadersMaintenance(account),
      ...(proxyAgent && { agent: proxyAgent })
    })

    const data = (await res.json()) as ApiResponse_FishBet88<SystemStatusResult_FishBet88>
    if (data?.Result?.Status !== MAINTENANCE_STATUS_FISHBET88) return null

    const endTime = formatMaintenanceEndTime(data.Result.EndTime)
    return [
      'System is under maintenance.',
      ...(endTime ? [`End time: ${endTime}`] : []),
      'Please try again later.'
    ].join(' ')
  } catch {
    return null
  }
}

/** Step 1: request a login token — each token is bound to one captcha image. */
export const getLoginModelFishBet88 = async (
  account: AccountType,
  proxyAgent: ProxyAgent_FishBet88
): Promise<string> => {
  const res = await fetch(buildApiUrl('LOGIN_MODEL'), {
    method: 'GET',
    headers: buildHeadersApi(account),
    ...(proxyAgent && { agent: proxyAgent })
  })

  const raw = await res.text()
  await accountLogToFile(
    account.platformName,
    account.loginID,
    `Response LoginModel: Status ${res.status}, ${raw}`,
    'Program'
  )

  let data: ApiResponse_FishBet88<LoginModelResult_FishBet88> | null = null
  try {
    data = JSON.parse(raw)
  } catch {
    data = null
  }

  const token = data?.Success ? data.Result?.Token : ''
  if (!token) {
    throw new Error(`Unable to get login token (status ${res.status})`)
  }

  return token
}

/** Step 2: download the captcha image for a token, as a data URL the renderer can display. */
export const getCaptchaImageFishBet88 = async (
  account: AccountType,
  captchaToken: string,
  proxyAgent: ProxyAgent_FishBet88
): Promise<string> => {
  const res = await fetch(buildApiUrl('CAPTCHA', captchaToken), {
    method: 'GET',
    headers: buildHeadersCaptcha(account),
    ...(proxyAgent && { agent: proxyAgent })
  })

  const contentType = res.headers.get('content-type') ?? ''
  if (!res.ok || !contentType.startsWith('image/')) {
    throw new Error(`Unable to load captcha image (status ${res.status}, type ${contentType})`)
  }

  const buffer = await res.buffer()
  return `data:${contentType.split(';')[0]};base64,${buffer.toString('base64')}`
}
