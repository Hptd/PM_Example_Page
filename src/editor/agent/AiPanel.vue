<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useEditorStore } from '@/editor/core/store'
import {
  appendMessagesInBatches,
  createConversation,
  deleteConversation,
  listConversations,
  listMessages,
  listProviders,
  updateConversation,
  type AiConversation,
  type AiMessage,
  type AiProvider,
  type AiToolCall
} from '@/api/ai'
import { ApiError } from '@/api/http'
import { getProviderKey } from './secrets'
import { DEFAULT_CONTEXT_WINDOW, estimateContextTokens, estimateTokens, runAgentTurn } from './runtime'
import { friendlyErrorMessage } from './friendlyError'
import { STYLE_PRESETS, applyPresetToFrames } from './stylePresets'
import AiProviderDialog from './AiProviderDialog.vue'

const props = defineProps<{ projectId: string }>()

const store = useEditorStore()
const SELECTED_PROVIDER_KEY = 'pm_ai_selected_provider'

const providers = ref<AiProvider[]>([])
const selectedProviderId = ref<string>('')
const conversations = ref<AiConversation[]>([])
const currentConversationId = ref<string | null>(null)
const messages = ref<AiMessage[]>([])
const hasMore = ref(false)
const nextBeforeId = ref<string | null>(null)
const loadingConversations = ref(false)
const loadingMessages = ref(false)
const dialogOpen = ref(false)

const input = ref('')
const sending = ref(false)
const status = ref('')
const error = ref('')
const pendingUserText = ref('')
const liveMessages = ref<LiveMessage[]>([])
let abortController: AbortController | null = null

interface LiveMessage {
  key: string
  role: 'assistant' | 'tool'
  round?: number
  content: string
  reasoning: string
  toolCalls: AiToolCall[]
  toolName?: string
  toolCallId?: string
}

function resetLive() {
  liveMessages.value = []
  pendingUserText.value = ''
}

function ensureLiveAssistant(round: number): LiveMessage {
  const existing = [...liveMessages.value].reverse().find((item) => item.role === 'assistant' && item.round === round)
  if (existing) return existing
  const entry: LiveMessage = {
    key: `live-assistant-${round}-${Date.now()}`,
    role: 'assistant',
    round,
    content: '',
    reasoning: '',
    toolCalls: []
  }
  liveMessages.value.push(entry)
  return liveMessages.value[liveMessages.value.length - 1]!
}

const presetId = ref(STYLE_PRESETS[0]!.id)
const styleNotice = ref('')
const messageListRef = ref<HTMLElement | null>(null)

const selectedProvider = computed(() =>
  providers.value.find((item) => item.id === selectedProviderId.value)
)
const currentConversation = computed(
  () => conversations.value.find((item) => item.id === currentConversationId.value) ?? null
)
const selectedProviderMissingKey = computed(() => {
  const provider = selectedProvider.value
  if (!provider?.hasApiKey) return false
  return !provider.apiKey && !getProviderKey(provider.id)
})

const liveTokens = computed(() =>
  liveMessages.value.reduce(
    (sum, item) =>
      sum +
      estimateTokens(item.content) +
      estimateTokens(item.reasoning) +
      (item.toolName ? estimateTokens(item.toolName) : 0),
    0
  )
)

const contextTokens = computed(() => {
  const usage = estimateContextTokens(store, messages.value, input.value || pendingUserText.value)
  return usage.total + liveTokens.value
})

const contextWindow = computed(() => {
  const configured = selectedProvider.value?.extra?.maxTokens
  if (typeof configured === 'number' && configured > 0) return configured
  return DEFAULT_CONTEXT_WINDOW
})

const contextPercent = computed(() =>
  Math.min(999, Math.round((contextTokens.value / contextWindow.value) * 100))
)

const contextLevel = computed(() => {
  if (contextPercent.value >= 95) return 'danger'
  if (contextPercent.value >= 80) return 'warn'
  return ''
})

function formatTokens(value: number): string {
  if (value >= 1000000) return `${(value / 1000000).toFixed(2)}M`
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k`
  return String(value)
}

function rememberProvider(id: string) {
  selectedProviderId.value = id
  try {
    if (id) localStorage.setItem(SELECTED_PROVIDER_KEY, id)
  } catch {
    // 忽略本地存储异常
  }
}

function pickProviderId(list: AiProvider[]): string {
  if (selectedProviderId.value && list.some((item) => item.id === selectedProviderId.value)) {
    return selectedProviderId.value
  }
  let stored = ''
  try {
    stored = localStorage.getItem(SELECTED_PROVIDER_KEY) ?? ''
  } catch {
    stored = ''
  }
  if (stored && list.some((item) => item.id === stored)) return stored
  return list.find((item) => item.isDefault)?.id ?? list[0]?.id ?? ''
}

async function loadProviders() {
  try {
    const list = await listProviders()
    providers.value = list
    rememberProvider(pickProviderId(list))
  } catch (err) {
    if (err instanceof ApiError && err.code === 401) return
    error.value = err instanceof Error ? err.message : '加载模型配置失败'
  }
}

function onProvidersChanged(list: AiProvider[], selectedId: string | null) {
  providers.value = list
  if (selectedId && list.some((item) => item.id === selectedId)) rememberProvider(selectedId)
  else rememberProvider(pickProviderId(list))
}

async function loadMessages(conversationId: string, beforeId?: string) {
  loadingMessages.value = true
  error.value = ''
  try {
    const result = await listMessages(conversationId, 50, beforeId)
    if (beforeId) messages.value = [...result.items, ...messages.value]
    else messages.value = result.items
    hasMore.value = result.hasMore
    nextBeforeId.value = result.nextBeforeId
  } catch (err) {
    if (err instanceof ApiError && err.code === 401) return
    error.value = friendlyErrorMessage(err, '加载对话记录失败')
  } finally {
    loadingMessages.value = false
  }
}

async function loadOlder() {
  if (!currentConversationId.value || !hasMore.value || !nextBeforeId.value || loadingMessages.value) return
  await loadMessages(currentConversationId.value, nextBeforeId.value)
}

async function loadAllMessages(conversationId: string) {
  let more = hasMore.value
  let before = nextBeforeId.value
  let collected = [...messages.value]
  let guard = 0
  while (more && before && guard < 200) {
    guard += 1
    const result = await listMessages(conversationId, 200, before)
    collected = [...result.items, ...collected]
    more = result.hasMore
    before = result.nextBeforeId
    if (!result.items.length) break
  }
  messages.value = collected
  hasMore.value = false
  nextBeforeId.value = null
}

async function selectConversation(conversation: AiConversation) {
  if (sending.value) return
  resetLive()
  currentConversationId.value = conversation.id
  messages.value = []
  hasMore.value = false
  nextBeforeId.value = null
  error.value = ''
  await loadMessages(conversation.id)
}

async function loadConversations() {
  loadingConversations.value = true
  try {
    const result = await listConversations(props.projectId, 1, 50)
    conversations.value = result.items
    if (!result.items.length) {
      currentConversationId.value = null
      messages.value = []
      return
    }
    const existing = result.items.find((item) => item.id === currentConversationId.value)
    const target = existing ?? result.items[0]!
    currentConversationId.value = target.id
    await loadMessages(target.id)
  } catch (err) {
    if (err instanceof ApiError && err.code === 401) return
    error.value = friendlyErrorMessage(err, '加载对话列表失败')
  } finally {
    loadingConversations.value = false
  }
}

function newConversation() {
  if (sending.value) return
  resetLive()
  currentConversationId.value = null
  messages.value = []
  hasMore.value = false
  nextBeforeId.value = null
  error.value = ''
  status.value = ''
}

async function removeCurrentConversation() {
  if (!currentConversation.value || sending.value) return
  const target = currentConversation.value
  if (!window.confirm(`确认删除对话「${target.title}」？`)) return
  try {
    await deleteConversation(target.id)
    conversations.value = conversations.value.filter((item) => item.id !== target.id)
    currentConversationId.value = null
    messages.value = []
    const next = conversations.value[0]
    if (next) await selectConversation(next)
  } catch (err) {
    if (err instanceof ApiError && err.code === 401) return
    error.value = err instanceof Error ? err.message : '删除对话失败'
  }
}

async function send() {
  const text = input.value.trim()
  if (!text || sending.value) return
  error.value = ''
  styleNotice.value = ''
  const provider = selectedProvider.value
  if (!provider) {
    error.value = '请先新增并选择模型配置'
    dialogOpen.value = true
    return
  }
  const apiKey = provider.apiKey ?? getProviderKey(provider.id)
  if (provider.hasApiKey && !apiKey) {
    error.value = '服务器配置缺少可读取的 API Key，请打开配置重新保存一次密钥'
    dialogOpen.value = true
    return
  }

  resetLive()
  pendingUserText.value = text
  input.value = ''
  sending.value = true
  status.value = '准备中...'
  const controller = new AbortController()
  abortController = controller
  try {
    let conversation = currentConversation.value
    if (!conversation) {
      conversation = await createConversation({
        projectId: props.projectId,
        title: text.slice(0, 30),
        providerId: provider.id,
        model: provider.model
      })
      conversations.value = [conversation, ...conversations.value]
      currentConversationId.value = conversation.id
      messages.value = []
      hasMore.value = false
      nextBeforeId.value = null
    } else if (conversation.providerId !== provider.id || conversation.model !== provider.model) {
      conversation = await updateConversation(conversation.id, {
        providerId: provider.id,
        model: provider.model
      })
      replacements(conversation)
    }

    if (hasMore.value) await loadAllMessages(conversation.id)

    const result = await runAgentTurn({
      provider,
      apiKey,
      history: messages.value,
      userText: text,
      store,
      signal: controller.signal,
      onStatus: (value) => {
        status.value = value
      },
      onAssistantStart: (round) => {
        ensureLiveAssistant(round)
      },
      onAssistantDelta: (round, delta) => {
        const entry = ensureLiveAssistant(round)
        if (delta.reasoning) entry.reasoning += delta.reasoning
        if (delta.content) entry.content += delta.content
      },
      onAssistantDone: (round, snapshot) => {
        const entry = ensureLiveAssistant(round)
        entry.content = snapshot.content
        entry.reasoning = snapshot.reasoning || entry.reasoning
        entry.toolCalls = snapshot.toolCalls
      },
      onToolResult: (toolResult) => {
        liveMessages.value.push({
          key: `live-tool-${toolResult.toolCallId}-${Date.now()}-${liveMessages.value.length}`,
          role: 'tool',
          content: toolResult.content,
          reasoning: '',
          toolCalls: [],
          toolName: toolResult.toolName,
          toolCallId: toolResult.toolCallId
        })
      }
    })
    const saved = await appendMessagesInBatches(conversation.id, result.newMessages)
    messages.value = [...messages.value, ...saved.items]
    const latest = saved.items[saved.items.length - 1]
    const nextConversation: AiConversation = {
      ...conversation,
      messageCount: conversation.messageCount + saved.items.length,
      totalTokens:
        conversation.totalTokens +
        result.newMessages.reduce((sum, item) => sum + (item.tokenCount ?? 0), 0),
      lastMessageAt: latest?.createTime ?? conversation.lastMessageAt,
      updateTime: latest?.createTime ?? conversation.updateTime
    }
    replacements(nextConversation)
    resetLive()
  } catch (err) {
    if (err instanceof ApiError && err.code === 401) return
    error.value = friendlyErrorMessage(err, '请求失败')
  } finally {
    sending.value = false
    status.value = ''
    abortController = null
  }
}

function replacements(next: AiConversation) {
  conversations.value = conversations.value.map((item) => (item.id === next.id ? next : item))
  currentConversationId.value = next.id
}

function stop() {
  abortController?.abort()
}

function applyPreset() {
  error.value = ''
  styleNotice.value = ''
  if (!store.project.frames.length) {
    error.value = '当前项目还没有页面，无法应用风格'
    return
  }
  try {
    const info = store.mutate(() => applyPresetToFrames(store, presetId.value))
    const presetName = STYLE_PRESETS.find((item) => item.id === info.preset)?.name ?? info.preset
    styleNotice.value = `已应用「${presetName}」到 ${info.frames} 个页面 / ${info.nodes} 个组件`
  } catch (err) {
    error.value = err instanceof Error ? err.message : '应用风格失败'
  }
}

function roleLabel(role: AiMessage['role']): string {
  if (role === 'user') return '我'
  if (role === 'assistant') return 'AI'
  return '工具'
}

function formatToolCalls(message: AiMessage): string {
  return (message.toolCalls ?? []).map((call) => call.function.name).join('、')
}

watch(
  () =>
    [
      messages.value.length,
      liveMessages.value.length,
      liveMessages.value.map((item) => `${item.content.length}-${item.reasoning.length}`).join(','),
      sending.value,
      status.value,
      pendingUserText.value
    ] as const,
  async () => {
    await nextTick()
    messageListRef.value?.scrollTo({ top: messageListRef.value.scrollHeight })
  },
  { deep: true }
)

onMounted(() => {
  void loadProviders()
  void loadConversations()
})
</script>

<template>
  <div class="ai-panel">
    <div class="ai-panel__top">
      <div class="ai-panel__row">
        <select
          class="ai-select"
          :value="selectedProviderId"
          aria-label="选择模型配置"
          @change="rememberProvider(($event.target as HTMLSelectElement).value)"
        >
          <option v-if="!providers.length" value="">未配置模型</option>
          <option v-for="provider in providers" :key="provider.id" :value="provider.id">
            {{ provider.name }}（{{ provider.model }}）
          </option>
        </select>
        <button class="ai-mini-btn" title="模型配置" @click="dialogOpen = true">配置</button>
      </div>
      <p v-if="selectedProviderMissingKey" class="ai-hint ai-hint--warn">
        该配置的 API Key 未保存到本机，点「配置」重新输入一次即可直连模型。
      </p>

      <div class="ai-panel__row">
        <select
          class="ai-select"
          :value="currentConversationId ?? ''"
          aria-label="选择历史对话"
          :disabled="sending"
          @change="
            (event) => {
              const id = (event.target as HTMLSelectElement).value
              if (!id) {
                newConversation()
                return
              }
              const target = conversations.find((item) => item.id === id)
              if (target) void selectConversation(target)
            }
          "
        >
          <option value="">{{ conversations.length ? '新对话' : '暂无历史对话' }}</option>
          <option v-for="item in conversations" :key="item.id" :value="item.id">
            {{ item.title }}
          </option>
        </select>
        <button class="ai-mini-btn" :disabled="sending" @click="newConversation">新对话</button>
        <button
          v-if="currentConversation"
          class="ai-mini-btn ai-mini-btn--danger"
          :disabled="sending"
          title="删除当前对话"
          @click="removeCurrentConversation"
        >
          删除
        </button>
      </div>

      <div class="ai-panel__row ai-style-row">
        <select v-model="presetId" class="ai-select" aria-label="选择风格预设">
          <option v-for="preset in STYLE_PRESETS" :key="preset.id" :value="preset.id">
            {{ preset.name }}
          </option>
        </select>
        <button class="ai-mini-btn ai-mini-btn--primary" @click="applyPreset">一键美化</button>
      </div>
      <p v-if="styleNotice" class="ai-hint ai-hint--ok">{{ styleNotice }}</p>
    </div>

    <div ref="messageListRef" class="ai-messages">
      <p v-if="loadingConversations || loadingMessages" class="ai-empty">加载中...</p>
      <template v-else>
        <button v-if="hasMore" class="ai-load-older" :disabled="loadingMessages" @click="loadOlder">
          加载更早消息
        </button>
        <p v-if="!messages.length && !sending" class="ai-empty">
          用自然语言描述页面需求，AI 会通过工具直接修改当前项目，修改可撤销并自动保存。
        </p>
        <div
          v-for="message in messages"
          :key="message.id"
          class="ai-msg"
          :class="`ai-msg--${message.role}`"
        >
          <span class="ai-msg__role">{{ roleLabel(message.role) }}</span>
          <div class="ai-msg__body">
            <template v-if="message.role === 'tool'">
              <details class="ai-tool">
                <summary>{{ message.toolName || '工具调用' }}</summary>
                <pre>{{ message.content }}</pre>
              </details>
            </template>
            <template v-else>
              <p v-if="message.content" class="ai-msg__text">{{ message.content }}</p>
              <p v-if="message.toolCalls?.length" class="ai-msg__tools">
                调用工具：{{ formatToolCalls(message) }}
              </p>
            </template>
          </div>
        </div>
        <div v-if="pendingUserText" class="ai-msg ai-msg--user">
          <span class="ai-msg__role">我</span>
          <div class="ai-msg__body">
            <p class="ai-msg__text">{{ pendingUserText }}</p>
          </div>
        </div>
        <div
          v-for="item in liveMessages"
          :key="item.key"
          class="ai-msg"
          :class="item.role === 'tool' ? 'ai-msg--tool' : 'ai-msg--assistant'"
        >
          <span class="ai-msg__role">{{ item.role === 'tool' ? '工具' : 'AI' }}</span>
          <div class="ai-msg__body">
            <template v-if="item.role === 'tool'">
              <details class="ai-tool" open>
                <summary>{{ item.toolName || '工具调用' }}</summary>
                <pre>{{ item.content }}</pre>
              </details>
            </template>
            <template v-else>
              <details v-if="item.reasoning" class="ai-thinking" open>
                <summary>思考过程</summary>
                <pre>{{ item.reasoning }}</pre>
              </details>
              <p v-if="item.content" class="ai-msg__text">{{ item.content }}</p>
              <p v-if="item.toolCalls.length" class="ai-msg__tools">
                调用工具：{{ item.toolCalls.map((call) => call.function.name).join('、') }}
              </p>
              <p v-if="!item.content && !item.reasoning && !item.toolCalls.length" class="ai-msg__typing">
                等待模型响应...
              </p>
            </template>
          </div>
        </div>
        <p v-if="sending || status" class="ai-status">{{ status || '处理中...' }}</p>
      </template>
    </div>

    <div class="ai-composer">
      <div
        class="ai-context"
        :title="`估算 ${contextTokens} tokens / ${contextWindow} tokens（使用配置 maxTokens，未配置时按默认 128k 估算）`"
      >
        <div class="ai-context__head">
          <span>上下文占用（估算）</span>
          <span>
            {{ formatTokens(contextTokens) }} / {{ formatTokens(contextWindow) }} · {{ contextPercent }}%
          </span>
        </div>
        <div class="ai-context__track">
          <div
            class="ai-context__bar"
            :class="contextLevel"
            :style="{ width: `${Math.min(100, contextPercent)}%` }"
          ></div>
        </div>
      </div>
      <p v-if="error" class="ai-error">{{ error }}</p>
      <p v-if="store.selectedIds.length" class="ai-selection">
        已选中 {{ store.selectedIds.length }} 个组件，可直接要求 AI 处理选中元素
      </p>
      <textarea
        v-model="input"
        class="ai-input"
        rows="3"
        placeholder="例如：新建一个登录页，包含标题、邮箱、密码输入框和登录按钮"
        :disabled="sending"
        @keydown.enter.exact.prevent="send"
      ></textarea>
      <div class="ai-composer__actions">
        <span class="ai-hint">Enter 发送，Shift+Enter 换行</span>
        <button v-if="sending" class="ai-btn ai-btn--danger" @click="stop">停止</button>
        <button v-else class="ai-btn ai-btn--primary" :disabled="!input.trim()" @click="send">
          发送
        </button>
      </div>
    </div>

    <ai-provider-dialog
      v-if="dialogOpen"
      :selected-id="selectedProviderId"
      @close="dialogOpen = false"
      @changed="onProvidersChanged"
    />
  </div>
</template>

<style scoped>
.ai-panel {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.ai-panel__top {
  padding: 10px 10px 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  border-bottom: 1px solid #e2e8f0;
  background: #f8fafc;
}

.ai-panel__row {
  display: flex;
  gap: 6px;
  align-items: center;
}

.ai-select {
  flex: 1;
  min-width: 0;
  height: 28px;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  padding: 0 6px;
  font-size: 12px;
  color: #0f172a;
  background: #fff;
}

.ai-mini-btn {
  height: 28px;
  padding: 0 8px;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  background: #fff;
  color: #334155;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}

.ai-mini-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.ai-mini-btn--primary {
  background: #2563eb;
  border-color: #2563eb;
  color: #fff;
}

.ai-mini-btn--danger {
  color: #dc2626;
  border-color: #fecaca;
}

.ai-messages {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  background: #fff;
}

.ai-empty {
  margin: 12px 4px;
  color: #64748b;
  font-size: 12px;
  line-height: 1.6;
}

.ai-load-older {
  align-self: center;
  border: 1px solid #cbd5e1;
  background: #fff;
  border-radius: 12px;
  padding: 2px 10px;
  font-size: 11px;
  color: #475569;
  cursor: pointer;
}

.ai-msg {
  display: flex;
  gap: 6px;
  align-items: flex-start;
}

.ai-msg__role {
  flex: 0 0 auto;
  min-width: 26px;
  height: 20px;
  line-height: 20px;
  border-radius: 4px;
  text-align: center;
  font-size: 11px;
  color: #fff;
  background: #64748b;
}

.ai-msg--user .ai-msg__role {
  background: #2563eb;
}

.ai-msg--assistant .ai-msg__role {
  background: #0f766e;
}

.ai-msg--tool .ai-msg__role {
  background: #94a3b8;
}

.ai-msg__body {
  flex: 1;
  min-width: 0;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  padding: 6px 8px;
}

.ai-msg--user .ai-msg__body {
  background: #eff6ff;
  border-color: #bfdbfe;
}

.ai-msg__text {
  margin: 0;
  font-size: 12px;
  line-height: 1.55;
  color: #0f172a;
  white-space: pre-wrap;
  word-break: break-word;
}

.ai-msg__tools {
  margin: 4px 0 0;
  font-size: 11px;
  color: #64748b;
}

.ai-msg__typing {
  margin: 0;
  font-size: 11px;
  color: #94a3b8;
}

.ai-thinking {
  margin-bottom: 5px;
  padding: 4px 6px;
  border-radius: 4px;
  background: #f1f5f9;
  border: 1px solid #e2e8f0;
}

.ai-thinking summary {
  font-size: 11px;
  color: #64748b;
  cursor: pointer;
}

.ai-thinking pre {
  margin: 4px 0 0;
  font-size: 11px;
  color: #475569;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 180px;
  overflow: auto;
}

.ai-tool summary {
  font-size: 11px;
  color: #475569;
  cursor: pointer;
}

.ai-tool pre {
  margin: 4px 0 0;
  font-size: 11px;
  max-height: 160px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-all;
  color: #334155;
}

.ai-status {
  margin: 0;
  font-size: 12px;
  color: #2563eb;
}

.ai-composer {
  border-top: 1px solid #e2e8f0;
  padding: 8px 10px 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  background: #fff;
}

.ai-input {
  width: 100%;
  box-sizing: border-box;
  resize: vertical;
  min-height: 64px;
  max-height: 160px;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  padding: 7px 8px;
  font-size: 12px;
  line-height: 1.5;
  font-family: inherit;
  color: #0f172a;
  outline: none;
}

.ai-input:focus {
  border-color: #2563eb;
}

.ai-composer__actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.ai-hint {
  margin: 0;
  font-size: 11px;
  color: #64748b;
  flex: 1;
}

.ai-hint--warn {
  color: #b45309;
}

.ai-hint--ok {
  color: #15803d;
}

.ai-error {
  margin: 0;
  font-size: 12px;
  color: #dc2626;
}

.ai-selection {
  margin: 0;
  font-size: 11px;
  color: #2563eb;
  background: #eff6ff;
  border: 1px solid #bfdbfe;
  border-radius: 4px;
  padding: 3px 6px;
}

.ai-context {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.ai-context__head {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  color: #64748b;
}

.ai-context__track {
  height: 4px;
  border-radius: 999px;
  background: #e2e8f0;
  overflow: hidden;
}

.ai-context__bar {
  height: 100%;
  border-radius: 999px;
  background: #2563eb;
  transition: width 0.2s ease;
}

.ai-context__bar.warn {
  background: #d97706;
}

.ai-context__bar.danger {
  background: #dc2626;
}

.ai-btn {
  height: 30px;
  padding: 0 12px;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  background: #fff;
  color: #334155;
  font-size: 12px;
  cursor: pointer;
}

.ai-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.ai-btn--primary {
  background: #2563eb;
  border-color: #2563eb;
  color: #fff;
}

.ai-btn--danger {
  color: #dc2626;
  border-color: #fecaca;
}
</style>
