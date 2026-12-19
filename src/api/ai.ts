import { http } from './http'

export interface AiExtra {
  temperature?: number
  topP?: number
  maxTokens?: number
  timeoutMs?: number
}

export type AiExecutionMode = 'proxy' | 'direct'

export interface AiProvider {
  id: string
  name: string
  providerType: string
  baseUrl: string
  model: string
  executionMode: AiExecutionMode
  apiKey?: string | null
  hasApiKey: boolean
  apiKeyHint: string | null
  extra: AiExtra | null
  isDefault: boolean
  createTime: string
  updateTime: string
}

export interface AiProviderPayload {
  name?: string
  providerType?: string
  baseUrl?: string
  model?: string
  executionMode?: AiExecutionMode
  apiKey?: string | null
  clearApiKey?: boolean
  extra?: AiExtra | null
  isDefault?: boolean
}

export interface AiToolCall {
  id: string
  type: 'function'
  function: {
    name: string
    arguments: string
  }
}

export interface AiConversation {
  id: string
  projectId: string | null
  title: string
  providerId: string | null
  model: string
  messageCount: number
  totalTokens: number
  lastMessageAt: string | null
  createTime: string
  updateTime: string
}

export interface AiMessage {
  id: string
  conversationId: string
  role: 'user' | 'assistant' | 'tool'
  content: string | null
  toolCalls: AiToolCall[] | null
  toolCallId: string | null
  toolName: string | null
  tokenCount: number
  meta: Record<string, unknown> | null
  createTime: string
}

export interface AiMessageInput {
  role: 'user' | 'assistant' | 'tool'
  content?: string | null
  toolCalls?: AiToolCall[] | null
  toolCallId?: string | null
  toolName?: string | null
  tokenCount?: number
  meta?: Record<string, unknown> | null
}

export interface AiConversationPayload {
  projectId?: string | null
  title?: string
  providerId?: string | null
  model?: string | null
}

export async function listProviders(): Promise<AiProvider[]> {
  return http<AiProvider[]>({ url: '/ai/providers' })
}

export async function createProvider(payload: AiProviderPayload): Promise<AiProvider> {
  return http<AiProvider>({ method: 'POST', url: '/ai/providers', body: payload })
}

export async function updateProvider(id: string, payload: AiProviderPayload): Promise<AiProvider> {
  return http<AiProvider>({ method: 'PUT', url: `/ai/providers/${id}`, body: payload })
}

export async function deleteProvider(id: string): Promise<void> {
  await http<void>({ method: 'DELETE', url: `/ai/providers/${id}` })
}

export async function setDefaultProvider(id: string): Promise<AiProvider> {
  return http<AiProvider>({ method: 'POST', url: `/ai/providers/${id}/default` })
}

export async function listConversations(
  projectId?: string,
  page = 1,
  size = 50
): Promise<{ items: AiConversation[]; total: number; page: number; size: number }> {
  const query = new URLSearchParams({ page: String(page), size: String(size) })
  if (projectId) query.set('projectId', projectId)
  return http({ url: `/ai/conversations?${query.toString()}` })
}

export async function createConversation(payload: AiConversationPayload): Promise<AiConversation> {
  return http<AiConversation>({ method: 'POST', url: '/ai/conversations', body: payload })
}

export async function updateConversation(
  id: string,
  payload: AiConversationPayload
): Promise<AiConversation> {
  return http<AiConversation>({ method: 'PUT', url: `/ai/conversations/${id}`, body: payload })
}

export async function deleteConversation(id: string): Promise<void> {
  await http<void>({ method: 'DELETE', url: `/ai/conversations/${id}` })
}

export async function listMessages(
  conversationId: string,
  limit = 50,
  beforeId?: string
): Promise<{ items: AiMessage[]; hasMore: boolean; nextBeforeId: string | null }> {
  const query = new URLSearchParams({ limit: String(limit) })
  if (beforeId) query.set('beforeId', beforeId)
  return http({
    url: `/ai/conversations/${conversationId}/messages?${query.toString()}`
  })
}

export async function appendMessages(
  conversationId: string,
  messages: AiMessageInput[]
): Promise<{ items: AiMessage[] }> {
  return http<{ items: AiMessage[] }>({
    method: 'POST',
    url: `/ai/conversations/${conversationId}/messages`,
    body: { messages }
  })
}

const MAX_BATCH_ITEMS = 20
const MAX_BATCH_CONTENT_BYTES = 4 * 1024 * 1024

export function splitMessageBatches(messages: AiMessageInput[]): AiMessageInput[][] {
  const encoder = new TextEncoder()
  const batches: AiMessageInput[][] = []
  let current: AiMessageInput[] = []
  let currentBytes = 0

  for (const message of messages) {
    const bytes = encoder.encode(message.content ?? '').length
    if (
      current.length >= MAX_BATCH_ITEMS ||
      (current.length > 0 && currentBytes + bytes > MAX_BATCH_CONTENT_BYTES)
    ) {
      batches.push(current)
      current = []
      currentBytes = 0
    }
    current.push(message)
    currentBytes += bytes
  }
  if (current.length) batches.push(current)
  return batches
}

export async function appendMessagesInBatches(
  conversationId: string,
  messages: AiMessageInput[]
): Promise<{ items: AiMessage[] }> {
  const items: AiMessage[] = []
  for (const batch of splitMessageBatches(messages)) {
    const result = await appendMessages(conversationId, batch)
    items.push(...result.items)
  }
  return { items }
}
