import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useEditorStore } from '@/editor/core/store'
import { createProject } from '@/editor/core/schema'
import type { AiProvider } from '@/api/ai'
import { runAgentTurn } from './runtime'
import '@/editor/widgets'

const provider: AiProvider = {
  id: '1',
  name: 'Mock',
  providerType: 'openai_compatible',
  baseUrl: 'http://127.0.0.1:9999/v1',
  model: 'mock-model',
  executionMode: 'direct',
  hasApiKey: false,
  apiKeyHint: null,
  extra: { temperature: 0.2 },
  isDefault: true,
  createTime: '2026-12-16T10:00:00',
  updateTime: '2026-12-16T10:00:00'
}

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  })
}

describe('agent runtime', () => {
  beforeEach(() => setActivePinia(createPinia()))
  afterEach(() => vi.unstubAllGlobals())

  it('runs tool calls and returns messages for persistence', async () => {
    const store = useEditorStore()
    store.loadProject(createProject())

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'call_1',
                    type: 'function',
                    function: { name: 'add_frame', arguments: '{"name":"登录页"}' }
                  }
                ]
              }
            }
          ]
        })
      )
      .mockResolvedValueOnce(
        jsonResponse({
          choices: [{ message: { content: '已创建登录页。' } }]
        })
      )
    vi.stubGlobal('fetch', fetchMock)

    const controller = new AbortController()
    const result = await runAgentTurn({
      provider,
      apiKey: '',
      history: [],
      userText: '帮我新建一个登录页',
      store,
      signal: controller.signal
    })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    const firstRequest = fetchMock.mock.calls[0]![1] as RequestInit
    const firstBody = JSON.parse(String(firstRequest.body))
    expect(firstBody.model).toBe('mock-model')
    expect(firstBody.tools.length).toBeGreaterThan(0)
    expect(firstBody.messages[0].role).toBe('system')

    expect(store.project.frames).toHaveLength(1)
    expect(store.project.frames[0]?.name).toBe('登录页')
    expect(result.reply).toBe('已创建登录页。')
    expect(result.newMessages.map((item) => item.role)).toEqual([
      'user',
      'assistant',
      'tool',
      'assistant'
    ])
    expect(result.newMessages[2]?.content).toBeTruthy()
    expect(() => JSON.parse(result.newMessages[2]!.content ?? '')).not.toThrow()
  })

  it('injects current selection into the system prompt', async () => {
    const store = useEditorStore()
    store.loadProject(createProject())
    const frameId = store.addFrame(0, 0)
    const nodeId = store.mutate(() => store.addWidget('pm-rect', frameId, 0, 0))
    if (!nodeId) throw new Error('widget not created')
    store.select(nodeId)
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ choices: [{ message: { content: '收到。' } }] })
    )
    vi.stubGlobal('fetch', fetchMock)
    await runAgentTurn({ provider, apiKey: '', history: [], userText: '处理选中元素', store })
    const body = JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body))
    expect(body.messages[0].content).toContain('选中了 1 个元素')
    expect(body.messages[0].content).toContain(nodeId)
  })

  it('sends previous conversation messages as context', async () => {
    const store = useEditorStore()
    store.loadProject(createProject())
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ choices: [{ message: { content: '记得，你叫小明。' } }] })
    )
    vi.stubGlobal('fetch', fetchMock)
    await runAgentTurn({
      provider,
      apiKey: '',
      history: [
        {
          id: '1',
          conversationId: '1',
          role: 'user',
          content: '我叫小明',
          toolCalls: null,
          toolCallId: null,
          toolName: null,
          tokenCount: 4,
          meta: null,
          createTime: '2026-12-16T10:00:00'
        },
        {
          id: '2',
          conversationId: '1',
          role: 'assistant',
          content: '你好小明',
          toolCalls: null,
          toolCallId: null,
          toolName: null,
          tokenCount: 3,
          meta: null,
          createTime: '2026-12-16T10:00:01'
        }
      ],
      userText: '我叫什么？',
      store
    })
    const body = JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body))
    const contents = body.messages.map((item: { content: string | null }) => item.content)
    expect(contents).toContain('我叫小明')
    expect(contents).toContain('你好小明')
    expect(contents).toContain('我叫什么？')
  })

  it('keeps running tool rounds until the model finishes', async () => {
    const store = useEditorStore()
    store.loadProject(createProject())
    let round = 0
    const fetchMock = vi.fn().mockImplementation(async () => {
      round += 1
      if (round <= 12) {
        return jsonResponse({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  {
                    id: `call_${round}`,
                    type: 'function',
                    function: {
                      name: 'update_project',
                      arguments: JSON.stringify({ name: `项目-${round}` })
                    }
                  }
                ]
              }
            }
          ]
        })
      }
      return jsonResponse({ choices: [{ message: { content: '全部完成了。' } }] })
    })
    vi.stubGlobal('fetch', fetchMock)

    const result = await runAgentTurn({
      provider,
      apiKey: '',
      history: [],
      userText: '连续修改项目名 12 次',
      store
    })
    expect(fetchMock).toHaveBeenCalledTimes(13)
    expect(result.reply).toBe('全部完成了。')
    expect(store.project.name).toBe('项目-12')
  })

  it('surfaces model http errors', async () => {
    const store = useEditorStore()
    store.loadProject(createProject())
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { message: 'bad key' } }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' }
        })
      )
    )
    await expect(
      runAgentTurn({
        provider,
        apiKey: 'bad',
        history: [],
        userText: 'hi',
        store
      })
    ).rejects.toThrow('401')
  })
})
