import { describe, expect, it } from 'vitest'
import { friendlyErrorMessage } from './friendlyError'

describe('friendlyErrorMessage', () => {
  it('hides backend message list validation details', () => {
    expect(
      friendlyErrorMessage(
        new Error('messages: List should have at most 20 items after validation, not 160')
      )
    ).toBe('对话记录保存失败，请稍后重试')
  })

  it('hides raw schema validation details', () => {
    expect(friendlyErrorMessage(new Error('name: String should have at least 1 character'))).toBe(
      '请求参数校验失败，请检查填写内容后重试'
    )
  })

  it('keeps meaningful business errors', () => {
    expect(friendlyErrorMessage(new Error('邮箱或密码错误'))).toBe('邮箱或密码错误')
  })
})
