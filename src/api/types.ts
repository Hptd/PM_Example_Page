export interface ProjectRecord {
  id: string
  name: string
  description?: string
  cover?: string
  content?: string
  remark?: string
  createTime?: string
  updateTime?: string
}

export interface ListResult {
  rows: ProjectRecord[]
  total: number
}

export interface AuthUser {
  id: string
  email: string
  display_name: string | null
  is_active: boolean
  is_verified: boolean
  must_change_password: boolean
  roles: { code: string; name: string }[]
  permissions: string[]
}

export interface TokenResponse {
  access_token: string
  refresh_token: string
  token_type: string
  expires_in: number
  refresh_expires_in: number
  user: AuthUser
}
