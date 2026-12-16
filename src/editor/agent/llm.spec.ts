import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AiProvider } from '@/api/ai'
import { chatCompletion, type LlmDelta } from './llm'

const provider: AiProvider = {
  id: '1',
  name: 'Mock',
  providerType: 'openai_compatible',
  baseUrl: 'http://127.0.0.1:9999/v1',
  model: 'mock-model',
  hasApiKey: false,
  apiKeyHint: null,
  extra: null,
  isDefault: true,
  createTime: '2026-12-16T10:00:00',
  updateTime: '2026-12-16T10:00:00'
}

function sseResponse(events: string[]): Response {
  const body = events.map((event) => `data: ${event}\n\n`).join('')
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' }
  })
}

describe('llm streaming', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('streams reasoning and content deltas', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        sseResponse([
          JSON.stringify({ choices: [{ delta: { reasoning_content: '先思考' } }] }),
          JSON.stringify({ choices: [{ delta: { content: '你好' } }] }),
          JSON.stringify({ choices: [{ delta: { content: '世界' } }] }),
          '[DONE]'
        ])
      )
    )
    const deltas: LlmDelta[] = []
    const result = await chatCompletion({
      provider,
      apiKey: '',
      messages: [{ role: 'user', content: 'hi' }],
      onDelta: (delta) => deltas.push(delta)
    })
    expect(result.content).toBe('你好世界')
    expect(result.reasoning).toBe('先思考')
    expect(result.toolCalls).toHaveLength(0)
    expect(deltas.map((item) => item.content ?? '').join('')).toBe('你好世界')
    expect(deltas.map((item) => item.reasoning ?? '').join('')).toBe('先思考')
  })

  it('assembles streamed tool calls', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        sseResponse([
          JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: 'call_1',
                      type: 'function',
                      function: { name: 'add_frame', arguments: '{"name":' }
                    }
                  ]
                }
              }
            ]
          }),
          JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [{ index: 0, function: { arguments: '"首页"}' } }]
                }
              }
            ]
          }),
          '[DONE]'
        ])
      )
    )
    const result = await chatCompletion({
      provider,
      apiKey: '',
      messages: [{ role: 'user', content: 'hi' }]
    })
    expect(result.toolCalls).toHaveLength(1)
    expect(result.toolCalls[0]?.id).toBe('call_1')
    expect(result.toolCalls[0]?.function.name).toBe('add_frame')
    expect(result.toolCalls[0]?.function.arguments).toBe('{"name":"首页"}')
  })
})
