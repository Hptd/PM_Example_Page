import {
  clearToken,
  getRefreshToken,
  http,
  setStoredUser,
  setToken,
  setTokens,
  USE_LOCAL
} from './http'
import * as local from './local'
import type { AuthUser, TokenResponse } from './types'

function applySession(data: TokenResponse): AuthUser {
  setTokens(data.access_token, data.refresh_token)
  setStoredUser(data.user.display_name || data.user.email)
  return data.user
}

export async function login(email: string, password: string): Promise<AuthUser | null> {
  if (USE_LOCAL) {
    if (!local.localLogin(email, password)) throw new Error('账号或密码错误')
    setToken(`local-${email}`)
    setStoredUser(email)
    return null
  }
  const data = await http<TokenResponse>({
    method: 'POST',
    url: '/auth/login',
    body: { email, password },
    auth: false
  })
  return applySession(data)
}

export async function requestRegisterOtp(email: string): Promise<void> {
  if (USE_LOCAL) throw new Error('本地模式不支持注册')
  await http<void>({
    method: 'POST',
    url: '/auth/otp/request',
    body: { email, purpose: 'register' },
    auth: false
  })
}

export async function register(
  email: string,
  password: string,
  code: string
): Promise<AuthUser> {
  if (USE_LOCAL) throw new Error('本地模式不支持注册')
  const data = await http<TokenResponse>({
    method: 'POST',
    url: '/auth/register',
    body: { email, password, code },
    auth: false
  })
  return applySession(data)
}

export async function fetchMe(): Promise<AuthUser> {
  const data = await http<AuthUser>({ url: '/auth/me' })
  setStoredUser(data.display_name || data.email)
  return data
}

export async function requestPasswordResetOtp(email: string): Promise<void> {
  if (USE_LOCAL) throw new Error('本地模式不支持找回密码')
  await http<void>({
    method: 'POST',
    url: '/auth/password/forgot',
    body: { email },
    auth: false
  })
}

export async function resetPassword(
  email: string,
  code: string,
  newPassword: string
): Promise<void> {
  if (USE_LOCAL) throw new Error('本地模式不支持找回密码')
  await http<void>({
    method: 'POST',
    url: '/auth/password/reset',
    body: { email, code, new_password: newPassword },
    auth: false
  })
}

export async function changePassword(oldPassword: string, newPassword: string): Promise<void> {
  if (USE_LOCAL) throw new Error('本地模式不支持修改密码')
  const data = await http<TokenResponse>({
    method: 'POST',
    url: '/auth/password/change',
    body: { old_password: oldPassword, new_password: newPassword }
  })
  applySession(data)
}

export async function logout(): Promise<void> {
  if (!USE_LOCAL) {
    const refreshToken = getRefreshToken()
    if (refreshToken) {
      try {
        await http<void>({
          method: 'POST',
          url: '/auth/logout',
          body: { refresh_token: refreshToken }
        })
      } catch {
        // 忽略登出接口异常，本地令牌仍需清理
      }
    }
  }
  clearToken()
}
