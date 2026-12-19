import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AiProvider } from '@/api/ai'
import { chatCompletion, type LlmDelta } from './llm'

const provider: AiProvider = {
  id: '1',
  name: 'Mock',
  providerType: 'openai_compatible',
  baseUrl: 'http://127.0.0.1:9999/v1',
  model: 'mock-model',
  executionMode: 'direct',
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

  it('routes proxy providers through /api/ai/chat with the access token', async () => {
    vi.stubGlobal('localStorage', { getItem: () => 'access-token' })
    const fetchMock = vi.fn().mockResolvedValue(
      sseResponse([
        JSON.stringify({ choices: [{ delta: { content: '代理回复' } }] }),
        '[DONE]'
      ])
    )
    vi.stubGlobal('fetch', fetchMock)
    const proxyProvider: AiProvider = {
      ...provider,
      id: '42',
      executionMode: 'proxy',
      baseUrl: 'https://api.deepseek.com/v1',
      extra: { temperature: 0.2, topP: 0.9, maxTokens: 4096 }
    }
    const result = await chatCompletion({
      provider: proxyProvider,
      apiKey: null,
      messages: [{ role: 'user', content: '你好' }],
      tools: [{ type: 'function', function: { name: 'add_frame' } }]
    })
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/dev-api/ai/chat')
    expect(init.headers).toMatchObject({ Authorization: 'Bearer access-token' })
    const body = JSON.parse(String(init.body))
    expect(body.providerId).toBe('42')
    expect(body.model).toBe('mock-model')
    expect(body.temperature).toBe(0.2)
    expect(body.topP).toBe(0.9)
    expect(body.maxTokens).toBe(4096)
    expect(body.toolChoice).toBe('auto')
    expect(result.content).toBe('代理回复')
  })

  it('keeps direct providers on baseUrl/chat/completions', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: '直连回复' } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    )
    vi.stubGlobal('fetch', fetchMock)
    const result = await chatCompletion({
      provider,
      apiKey: 'local-key',
      messages: [{ role: 'user', content: '你好' }]
    })
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('http://127.0.0.1:9999/v1/chat/completions')
    expect(init.headers).toMatchObject({ Authorization: 'Bearer local-key' })
    expect(result.content).toBe('直连回复')
  })
})
