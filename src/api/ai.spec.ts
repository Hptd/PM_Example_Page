import { describe, expect, it } from 'vitest'
import { splitMessageBatches, type AiMessageInput } from './ai'

function userMessage(index: number, content = `消息 ${index}`): AiMessageInput {
  return { role: 'user', content, tokenCount: 4 }
}

describe('splitMessageBatches', () => {
  it('splits messages into batches of at most 20', () => {
    const messages = Array.from({ length: 45 }, (_, index) => userMessage(index))
    const batches = splitMessageBatches(messages)
    expect(batches.map((batch) => batch.length)).toEqual([20, 20, 5])
    expect(batches.flat()).toEqual(messages)
  })

  it('splits by total content bytes', () => {
    const huge = 'x'.repeat(3 * 1024 * 1024)
    const batches = splitMessageBatches([
      userMessage(1, huge),
      userMessage(2, huge),
      userMessage(3, huge)
    ])
    expect(batches.map((batch) => batch.length)).toEqual([1, 1, 1])
  })

  it('returns no batches for empty input', () => {
    expect(splitMessageBatches([])).toEqual([])
  })
})
