import type { AiExtra, AiProvider, AiToolCall } from '@/api/ai'
import { apiUrl, getToken } from '@/api/http'

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_calls?: AiToolCall[]
  tool_call_id?: string
  name?: string
}

export interface LlmDelta {
  content?: string
  reasoning?: string
}

export interface LlmResponse {
  content: string
  reasoning: string
  toolCalls: AiToolCall[]
  usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number }
}

interface ChatRequestParams {
  provider: AiProvider
  apiKey?: string | null
  messages: LlmMessage[]
  tools?: Array<Record<string, unknown>>
  signal?: AbortSignal
  onDelta?: (delta: LlmDelta) => void
  stream?: boolean
}

function endpointOf(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '')
  if (trimmed.endsWith('/chat/completions')) return trimmed
  return `${trimmed}/chat/completions`
}

function normalizeToolCalls(raw: unknown): AiToolCall[] {
  if (!Array.isArray(raw)) return []
  const calls: AiToolCall[] = []
  for (const item of raw) {
    const record = item as Record<string, unknown>
    const fn = record?.function as Record<string, unknown> | undefined
    if (!record || !fn || typeof fn.name !== 'string') continue
    const rawArgs = fn.arguments
    const args = typeof rawArgs === 'string' ? rawArgs : JSON.stringify(rawArgs ?? {})
    calls.push({
      id: typeof record.id === 'string' ? record.id : `call_${calls.length + 1}`,
      type: 'function',
      function: { name: fn.name, arguments: args }
    })
  }
  return calls
}

function normalizeContent(raw: unknown): string {
  if (typeof raw === 'string') return raw
  if (Array.isArray(raw)) {
    return raw
      .map((part) => {
        if (typeof part === 'string') return part
        if (part && typeof part === 'object') {
          const text = (part as Record<string, unknown>).text
          return typeof text === 'string' ? text : ''
        }
        return ''
      })
      .join('')
  }
  return ''
}

function extractReasoning(record: Record<string, unknown>): string {
  const raw = record.reasoning_content ?? record.reasoning ?? record.thinking
  return normalizeContent(raw)
}

function normalizeUsage(usageRaw: unknown): LlmResponse['usage'] {
  if (!usageRaw || typeof usageRaw !== 'object') return undefined
  const usage = usageRaw as Record<string, unknown>
  return {
    promptTokens: typeof usage.prompt_tokens === 'number' ? usage.prompt_tokens : undefined,
    completionTokens: typeof usage.completion_tokens === 'number' ? usage.completion_tokens : undefined,
    totalTokens: typeof usage.total_tokens === 'number' ? usage.total_tokens : undefined
  }
}

function parseJsonResponse(payload: Record<string, unknown>): LlmResponse {
  const choices = payload.choices
  if (!Array.isArray(choices) || !choices.length) {
    throw new Error('模型接口响应缺少 choices，请确认接口兼容 OpenAI Chat Completions')
  }
  const message = (choices[0] as Record<string, unknown>).message as
    | Record<string, unknown>
    | undefined
  if (!message) throw new Error('模型接口响应缺少 message')

  return {
    content: normalizeContent(message.content),
    reasoning: extractReasoning(message),
    toolCalls: normalizeToolCalls(message.tool_calls),
    usage: normalizeUsage(payload.usage)
  }
}

function errorMessageFrom(payload: Record<string, unknown>, text: string, status: number): string {
  const errorObj = payload.error as Record<string, unknown> | undefined
  return (
    (typeof errorObj?.message === 'string' && errorObj.message) ||
    (typeof payload.detail === 'string' && payload.detail) ||
    (typeof payload.message === 'string' && payload.message) ||
    text.slice(0, 300) ||
    `请求失败（${status}）`
  )
}

interface StreamAccumulator {
  content: string
  reasoning: string
  tools: Map<number, { id: string; name: string; arguments: string }>
  usage?: LlmResponse['usage']
}

function applyDeltaChunk(acc: StreamAccumulator, chunk: Record<string, unknown>, onDelta?: (delta: LlmDelta) => void) {
  const usage = normalizeUsage(chunk.usage)
  if (usage) acc.usage = usage
  const choices = chunk.choices
  if (!Array.isArray(choices) || !choices.length) return
  const choice = choices[0] as Record<string, unknown>
  const delta = (choice.delta ?? choice.message) as Record<string, unknown> | undefined
  if (!delta) return

  const reasoning = extractReasoning(delta)
  if (reasoning) {
    acc.reasoning += reasoning
    onDelta?.({ reasoning })
  }
  const content = normalizeContent(delta.content)
  if (content) {
    acc.content += content
    onDelta?.({ content })
  }
  const rawToolCalls = delta.tool_calls
  if (Array.isArray(rawToolCalls)) {
    for (const raw of rawToolCalls) {
      const record = raw as Record<string, unknown>
      if (!record || typeof record !== 'object') continue
      const rawIndex = record.index
      const index = typeof rawIndex === 'number' ? rawIndex : acc.tools.size
      let entry = acc.tools.get(index)
      if (!entry) {
        entry = { id: '', name: '', arguments: '' }
        acc.tools.set(index, entry)
      }
      if (typeof record.id === 'string' && record.id) entry.id = record.id
      const fn = record.function as Record<string, unknown> | undefined
      if (fn) {
        if (typeof fn.name === 'string' && fn.name && !entry.name) entry.name = fn.name
        const args = fn.arguments
        if (typeof args === 'string') entry.arguments += args
        else if (args && typeof args === 'object') entry.arguments += JSON.stringify(args)
      }
    }
  }
}

function finishStreamAccumulator(acc: StreamAccumulator): LlmResponse {
  const toolCalls: AiToolCall[] = [...acc.tools.entries()]
    .sort((a, b) => a[0] - b[0])
    .filter(([, entry]) => entry.name)
    .map(([index, entry]) => ({
      id: entry.id || `call_${index + 1}`,
      type: 'function',
      function: { name: entry.name, arguments: entry.arguments || '{}' }
    }))
  return {
    content: acc.content,
    reasoning: acc.reasoning,
    toolCalls,
    usage: acc.usage
  }
}

async function readEventStream(
  response: Response,
  onDelta?: (delta: LlmDelta) => void
): Promise<LlmResponse> {
  const acc: StreamAccumulator = { content: '', reasoning: '', tools: new Map() }
  if (!response.body) return finishStreamAccumulator(acc)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let done = false

  const processLine = (rawLine: string): boolean => {
    const line = rawLine.trim()
    if (!line || line.startsWith(':')) return false
    const data = line.startsWith('data:') ? line.slice(5).trim() : line
    if (!data) return false
    if (data === '[DONE]') return true
    try {
      const chunk = JSON.parse(data) as Record<string, unknown>
      if (chunk && typeof chunk === 'object') applyDeltaChunk(acc, chunk, onDelta)
    } catch {
      // 忽略无法解析的心跳或注释行
    }
    return false
  }

  while (!done) {
    const result = await reader.read()
    if (result.done) break
    buffer += decoder.decode(result.value, { stream: true })
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      if (processLine(line)) {
        done = true
        break
      }
    }
  }
  buffer += decoder.decode()
  if (!done && buffer) {
    for (const line of buffer.split(/\r?\n/)) {
      if (processLine(line)) break
    }
  }
  if (done) {
    try {
      await reader.cancel()
    } catch {
      // 忽略取消流异常
    }
  }
  return finishStreamAccumulator(acc)
}

export async function chatCompletion(params: ChatRequestParams): Promise<LlmResponse> {
  const { provider, apiKey, messages, tools, signal, onDelta } = params
  const streamEnabled = params.stream !== false
  const extra: AiExtra = provider.extra ?? {}
  const isProxy = provider.executionMode === 'proxy'
  let body: Record<string, unknown>
  if (isProxy) {
    body = {
      providerId: provider.id,
      model: provider.model,
      messages,
      stream: streamEnabled
    }
    if (extra.temperature !== undefined) body.temperature = extra.temperature
    if (extra.topP !== undefined) body.topP = extra.topP
    if (extra.maxTokens !== undefined) body.maxTokens = extra.maxTokens
    if (tools?.length) {
      body.tools = tools
      body.toolChoice = 'auto'
    }
  } else {
    body = {
      model: provider.model,
      messages,
      stream: streamEnabled
    }
    if (extra.temperature !== undefined) body.temperature = extra.temperature
    if (extra.topP !== undefined) body.top_p = extra.topP
    if (tools?.length) {
      body.tools = tools
      body.tool_choice = 'auto'
    }
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (isProxy) {
    const token = getToken()
    if (token) headers.Authorization = `Bearer ${token}`
  } else if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`
  }

  const controller = new AbortController()
  let timedOut = false
  const timeout = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, extra.timeoutMs ?? 180000)
  const onAbort = () => controller.abort()
  if (signal) {
    if (signal.aborted) controller.abort()
    else signal.addEventListener('abort', onAbort, { once: true })
  }

  let response: Response
  try {
    response = await fetch(isProxy ? apiUrl('/ai/chat') : endpointOf(provider.baseUrl), {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal
    })
  } catch (error) {
    clearTimeout(timeout)
    if (signal) signal.removeEventListener('abort', onAbort)
    if (signal?.aborted) throw new Error('已取消本次请求')
    if (timedOut) throw new Error('模型请求超时，请检查网络或增大超时配置')
    const detail = error instanceof Error ? error.message : '未知网络错误'
    throw new Error(`无法连接模型接口（请检查地址、网络或 CORS 配置）：${detail}`)
  }

  let text = ''
  if (!response.ok) {
    text = await response.text()
    clearTimeout(timeout)
    if (signal) signal.removeEventListener('abort', onAbort)
    if (!isProxy && streamEnabled && [400, 422, 501].includes(response.status)) {
      return chatCompletion({ ...params, stream: false })
    }
    let payload: Record<string, unknown> = {}
    if (text) {
      try {
        payload = JSON.parse(text) as Record<string, unknown>
      } catch {
        payload = {}
      }
    }
    throw new Error(`模型接口返回 ${response.status}：${errorMessageFrom(payload, text, response.status)}`)
  }

  const contentType = response.headers.get('content-type') ?? ''
  const isEventStream =
    contentType.includes('text/event-stream') ||
    contentType.includes('application/x-ndjson') ||
    contentType.includes('stream')

  try {
    if (isEventStream) {
      return await readEventStream(response, onDelta)
    }
    text = await response.text()
    let payload: Record<string, unknown> = {}
    if (text) {
      try {
        payload = JSON.parse(text) as Record<string, unknown>
      } catch {
        payload = {}
      }
    }
    if (!Object.keys(payload).length) {
      throw new Error('模型接口返回内容无法解析为 JSON')
    }
    return parseJsonResponse(payload)
  } catch (error) {
    if (signal?.aborted) throw new Error('已取消本次请求')
    if (timedOut) throw new Error('模型请求超时，请检查网络或增大超时配置')
    throw error
  } finally {
    clearTimeout(timeout)
    if (signal) signal.removeEventListener('abort', onAbort)
  }
}
