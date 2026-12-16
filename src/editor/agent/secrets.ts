const KEY_PREFIX = 'pm_ai_provider_key:'

export function getProviderKey(providerId: string): string {
  try {
    return localStorage.getItem(KEY_PREFIX + providerId) ?? ''
  } catch {
    return ''
  }
}

export function setProviderKey(providerId: string, apiKey: string): void {
  try {
    if (apiKey) localStorage.setItem(KEY_PREFIX + providerId, apiKey)
    else localStorage.removeItem(KEY_PREFIX + providerId)
  } catch {
    // 本地存储不可用时仅保留当前内存中的密钥
  }
}

export function clearProviderKey(providerId: string): void {
  setProviderKey(providerId, '')
}
