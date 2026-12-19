import { ref } from 'vue'

export const TOKEN_KEY = 'pm_token'
export const REFRESH_KEY = 'pm_refresh'
export const USER_KEY = 'pm_user'

const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '/dev-api'

export function apiUrl(path: string): string {
  return BASE + path
}

export const USE_LOCAL = (import.meta.env.VITE_USE_LOCAL as string | undefined) !== 'false'

export const sessionExpired = ref(false)

export class ApiError extends Error {
  code: number

  constructor(code: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.code = code
  }
}

export function getToken(): string {
  return localStorage.getItem(TOKEN_KEY) ?? ''
}

export function getRefreshToken(): string {
  return localStorage.getItem(REFRESH_KEY) ?? ''
}

export function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token)
}

export function setTokens(accessToken: string, refreshToken?: string): void {
  setToken(accessToken)
  if (refreshToken) localStorage.setItem(REFRESH_KEY, refreshToken)
}

export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem(REFRESH_KEY)
  localStorage.removeItem(USER_KEY)
}

function handleUnauthorized(): void {
  clearToken()
  sessionExpired.value = true
}

export function getStoredUser(): string {
  return localStorage.getItem(USER_KEY) ?? ''
}

export function setStoredUser(name: string): void {
  localStorage.setItem(USER_KEY, name)
}

interface HttpOptions {
  method?: string
  url: string
  body?: unknown
  auth?: boolean
  _retried?: boolean
}

const REQUEST_TIMEOUT = 15000

function errorMessage(payload: Record<string, unknown>, fallback: string): string {
  const detail = payload.detail
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail) && detail.length > 0) {
    const first = detail[0] as Record<string, unknown> | undefined
    if (first && typeof first.msg === 'string') {
      const loc = Array.isArray(first.loc) ? first.loc.slice(1).join('.') : ''
      return loc ? `${loc}: ${first.msg}` : first.msg
    }
  }
  if (typeof payload.msg === 'string') return payload.msg
  return fallback
}

async function send(options: HttpOptions): Promise<Response> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (options.auth !== false) {
    const token = getToken()
    if (token) headers.Authorization = `Bearer ${token}`
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT)
  try {
    return await fetch(BASE + options.url, {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiError(-1, '请求超时，请稍后重试')
    }
    throw new ApiError(-1, '无法连接后端服务，请确认后端已启动')
  } finally {
    clearTimeout(timer)
  }
}

let refreshTask: Promise<boolean> | null = null

async function refreshAccessToken(): Promise<boolean> {
  const refreshToken = getRefreshToken()
  if (!refreshToken) return false
  if (!refreshTask) {
    refreshTask = (async () => {
      try {
        const response = await fetch(BASE + '/auth/refresh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: refreshToken })
        })
        if (!response.ok) return false
        const data = (await response.json()) as {
          access_token?: string
          refresh_token?: string
        }
        if (!data.access_token) return false
        setTokens(data.access_token, data.refresh_token)
        return true
      } catch {
        return false
      } finally {
        refreshTask = null
      }
    })()
  }
  return refreshTask
}

export async function http<T>(options: HttpOptions): Promise<T> {
  let response = await send(options)

  if (response.status === 401 && options.auth !== false && !options._retried) {
    if (await refreshAccessToken()) {
      response = await send({ ...options, _retried: true })
    }
  }

  if (response.status === 401 && options.auth !== false) {
    handleUnauthorized()
    throw new ApiError(401, '登录状态已失效，请重新登录')
  }

  if (response.status === 204) return {} as T

  const text = await response.text()
  let payload: Record<string, unknown> = {}
  if (text) {
    try {
      payload = JSON.parse(text) as Record<string, unknown>
    } catch {
      payload = {}
    }
  }

  if (!response.ok) {
    throw new ApiError(
      response.status,
      errorMessage(payload, `请求失败（${response.status}）`)
    )
  }

  return payload as T
}
