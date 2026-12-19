<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import {
  createProvider,
  deleteProvider,
  listProviders,
  setDefaultProvider,
  updateProvider,
  type AiExtra,
  type AiProvider,
  type AiProviderPayload
} from '@/api/ai'
import { ApiError } from '@/api/http'
import { clearProviderKey, getProviderKey, setProviderKey } from './secrets'
import { friendlyErrorMessage } from './friendlyError'

const props = defineProps<{ selectedId?: string | null }>()
const emit = defineEmits<{
  (e: 'close'): void
  (e: 'changed', providers: AiProvider[], selectedId: string | null): void
}>()

const providers = ref<AiProvider[]>([])
const editingId = ref<string | null>(null)
const loading = ref(false)
const saving = ref(false)
const error = ref('')
const notice = ref('')

const form = reactive({
  name: '',
  baseUrl: '',
  model: '',
  apiKey: '',
  clearKey: false,
  temperature: '',
  maxTokens: '',
  timeoutMs: '',
  isDefault: false
})

const isEditing = computed(() => Boolean(editingId.value))
const localKey = computed(() => (editingId.value ? getProviderKey(editingId.value) : ''))
const selectedProvider = computed(() => providers.value.find((item) => item.id === editingId.value))
const isProxyProvider = computed(() => selectedProvider.value?.executionMode === 'proxy')
const needsLocalKey = computed(
  () =>
    !isProxyProvider.value &&
    Boolean(selectedProvider.value?.hasApiKey) &&
    !selectedProvider.value?.apiKey &&
    !localKey.value
)
const hasStoredKey = computed(
  () => !isProxyProvider.value && (Boolean(selectedProvider.value?.apiKey) || Boolean(localKey.value))
)

function resetForm() {
  editingId.value = null
  form.name = ''
  form.baseUrl = ''
  form.model = ''
  form.apiKey = ''
  form.clearKey = false
  form.temperature = ''
  form.maxTokens = ''
  form.timeoutMs = ''
  form.isDefault = false
  error.value = ''
  notice.value = ''
}

function fillForm(provider: AiProvider) {
  editingId.value = provider.id
  form.name = provider.name
  form.baseUrl = provider.baseUrl
  form.model = provider.model
  form.apiKey = provider.apiKey ?? ''
  form.clearKey = false
  form.temperature =
    provider.extra?.temperature !== undefined ? String(provider.extra.temperature) : ''
  form.maxTokens = provider.extra?.maxTokens !== undefined ? String(provider.extra.maxTokens) : ''
  form.timeoutMs = provider.extra?.timeoutMs !== undefined ? String(provider.extra.timeoutMs) : ''
  form.isDefault = provider.isDefault
  error.value = ''
  notice.value = ''
}

async function load(selectId?: string | null) {
  loading.value = true
  error.value = ''
  try {
    providers.value = await listProviders()
    const preferred =
      selectId && providers.value.some((item) => item.id === selectId)
        ? selectId
        : props.selectedId && providers.value.some((item) => item.id === props.selectedId)
          ? props.selectedId
          : (providers.value.find((item) => item.isDefault)?.id ?? providers.value[0]?.id ?? null)
    emit('changed', providers.value, preferred)
    const target = preferred ? providers.value.find((item) => item.id === preferred) : null
    if (target) fillForm(target)
    else resetForm()
  } catch (err) {
    if (err instanceof ApiError && err.code === 401) return
    error.value = err instanceof Error ? err.message : '加载模型配置失败'
  } finally {
    loading.value = false
  }
}

onMounted(() => void load())

function buildExtra(): AiExtra | null {
  const extra: AiExtra = {}
  if (form.temperature.trim()) {
    const value = Number(form.temperature)
    if (!Number.isFinite(value) || value < 0) throw new Error('temperature 必须是不小于 0 的数字')
    extra.temperature = value
  }
  if (form.maxTokens.trim()) {
    const value = Number(form.maxTokens)
    if (!Number.isInteger(value) || value < 1) throw new Error('maxTokens 必须是正整数')
    extra.maxTokens = value
  }
  if (form.timeoutMs.trim()) {
    const value = Number(form.timeoutMs)
    if (!Number.isInteger(value) || value < 1) throw new Error('timeoutMs 必须是正整数')
    extra.timeoutMs = value
  }
  return Object.keys(extra).length ? extra : null
}

async function save() {
  error.value = ''
  notice.value = ''
  const name = form.name.trim()
  const baseUrl = form.baseUrl.trim()
  const model = form.model.trim()
  if (!name) {
    error.value = '请输入配置名称'
    return
  }
  if (!/^https?:\/\//i.test(baseUrl)) {
    error.value = '接口地址必须以 http:// 或 https:// 开头'
    return
  }
  if (!model) {
    error.value = '请输入模型名称'
    return
  }
  let extra: AiExtra | null
  try {
    extra = buildExtra()
  } catch (err) {
    error.value = err instanceof Error ? err.message : '参数格式错误'
    return
  }

  saving.value = true
  const wasEditing = isEditing.value
  try {
    const payload: AiProviderPayload = {
      name,
      providerType: 'openai_compatible',
      baseUrl,
      model,
      extra,
      isDefault: form.isDefault
    }
    const apiKey = form.apiKey.trim()
    if (!form.clearKey && apiKey) payload.apiKey = apiKey
    if (isEditing.value && form.clearKey) payload.clearApiKey = true

    let saved: AiProvider
    if (editingId.value) {
      saved = await updateProvider(editingId.value, payload)
      if (saved.executionMode === 'direct' && apiKey && !form.clearKey) {
        setProviderKey(saved.id, apiKey)
      } else {
        clearProviderKey(saved.id)
      }
    } else {
      saved = await createProvider(payload)
      if (saved.executionMode === 'direct' && apiKey) setProviderKey(saved.id, apiKey)
    }
    await load(saved.id)
    fillForm(providers.value.find((item) => item.id === saved.id) ?? saved)
    notice.value = wasEditing ? '配置已保存' : '配置已创建'
  } catch (err) {
    if (err instanceof ApiError && err.code === 401) return
    error.value = friendlyErrorMessage(err, '保存配置失败')
  } finally {
    saving.value = false
  }
}

function startNew() {
  resetForm()
  form.baseUrl = 'http://127.0.0.1:11434/v1'
  form.model = 'qwen2.5:7b'
}

function selectProvider(provider: AiProvider) {
  fillForm(provider)
  emit('changed', providers.value, provider.id)
}

async function removeSelected() {
  if (!editingId.value) return
  if (!window.confirm('确认删除该模型配置？')) return
  error.value = ''
  try {
    const id = editingId.value
    await deleteProvider(id)
    clearProviderKey(id)
    notice.value = '配置已删除'
    await load(null)
  } catch (err) {
    if (err instanceof ApiError && err.code === 401) return
    error.value = err instanceof Error ? err.message : '删除失败'
  }
}

async function makeDefault() {
  if (!editingId.value) return
  error.value = ''
  try {
    const saved = await setDefaultProvider(editingId.value)
    await load(saved.id)
    fillForm(providers.value.find((item) => item.id === saved.id) ?? saved)
    notice.value = '已设为默认配置'
  } catch (err) {
    if (err instanceof ApiError && err.code === 401) return
    error.value = err instanceof Error ? err.message : '设置默认失败'
  }
}
</script>

<template>
  <div class="ai-dialog__mask" @click.self="emit('close')">
    <div class="ai-dialog">
      <header class="ai-dialog__header">
        <h3>AI 模型配置</h3>
        <button class="ai-icon-btn" title="关闭" @click="emit('close')">×</button>
      </header>

      <div class="ai-dialog__body">
        <aside class="ai-provider-list">
          <button class="ai-btn ai-btn--primary ai-btn--sm" @click="startNew">＋ 新增配置</button>
          <p v-if="loading" class="ai-hint">加载中...</p>
          <p v-else-if="!providers.length" class="ai-hint">还没有配置</p>
          <button
            v-for="provider in providers"
            :key="provider.id"
            class="ai-provider-item"
            :class="{ active: provider.id === editingId }"
            @click="selectProvider(provider)"
          >
            <span class="ai-provider-item__name">
              {{ provider.name }}
              <em v-if="provider.isDefault">默认</em>
            </span>
            <span class="ai-provider-item__meta">
              {{ provider.executionMode === 'proxy' ? '代理' : '直连' }} · {{ provider.model }}
            </span>
          </button>
        </aside>

        <form class="ai-provider-form" @submit.prevent="save">
          <label class="ai-field">
            <span>配置名称</span>
            <input v-model="form.name" placeholder="例如：DeepSeek / 本地 Ollama" />
          </label>
          <label class="ai-field">
            <span>接口地址（OpenAI 兼容）</span>
            <input v-model="form.baseUrl" placeholder="https://api.deepseek.com/v1" />
          </label>
          <p v-if="isEditing && selectedProvider" class="ai-hint">
            调用方式：{{ selectedProvider.executionMode === 'proxy' ? '后端代理（公网模型）' : '前端直连（本地/内网模型）' }}，由接口地址自动判定。
          </p>
          <label class="ai-field">
            <span>模型名称</span>
            <input v-model="form.model" placeholder="deepseek-chat / qwen2.5:7b" />
          </label>
          <label class="ai-field">
            <span>API Key</span>
            <input
              v-model="form.apiKey"
              type="password"
              autocomplete="off"
              :placeholder="
                isEditing
                  ? selectedProvider?.hasApiKey
                    ? `已保存（尾号 ${selectedProvider.apiKeyHint ?? '****'}），留空保持服务器密钥`
                    : '无需密钥可留空'
                  : '无需密钥可留空'
              "
            />
          </label>
          <p v-if="needsLocalKey" class="ai-warn">
            服务器未返回可读取的 API Key，请在配置中重新输入以启用直连调用。
          </p>
          <p v-if="isEditing && hasStoredKey" class="ai-hint">
            已保存密钥，跨设备登录后可直接读取使用。
          </p>
          <p v-if="isEditing && selectedProvider?.hasApiKey" class="ai-hint">
            {{
              isProxyProvider
                ? '代理模式密钥由后端保存，前端无需读取。'
                : '服务器已返回完整密钥，换设备登录后可直接使用。'
            }}
          </p>
          <label v-if="isEditing" class="ai-check">
            <input v-model="form.clearKey" type="checkbox" />
            <span>清除服务器和本机保存的 API Key</span>
          </label>

          <div class="ai-field-row">
            <label class="ai-field">
              <span>temperature</span>
              <input v-model="form.temperature" placeholder="如 0.2" />
            </label>
            <label class="ai-field">
              <span>maxTokens（最大上下文）</span>
              <input v-model="form.maxTokens" placeholder="如 128000，留空按 128k" />
            </label>
            <label class="ai-field">
              <span>timeoutMs</span>
              <input v-model="form.timeoutMs" placeholder="如 120000" />
            </label>
          </div>
          <label class="ai-check">
            <input v-model="form.isDefault" type="checkbox" />
            <span>设为默认配置</span>
          </label>

          <p v-if="needsLocalKey" class="ai-hint">提示：本机密钥只保存在当前浏览器，用于直接请求模型。</p>
          <p v-if="notice" class="ai-notice">{{ notice }}</p>
          <p v-if="error" class="ai-error">{{ error }}</p>

          <div class="ai-form-actions">
            <button class="ai-btn" type="button" :disabled="saving" @click="emit('close')">
              关闭
            </button>
            <button
              v-if="isEditing"
              class="ai-btn"
              type="button"
              :disabled="saving"
              @click="makeDefault"
            >
              设为默认
            </button>
            <button
              v-if="isEditing"
              class="ai-btn ai-btn--danger"
              type="button"
              :disabled="saving"
              @click="removeSelected"
            >
              删除
            </button>
            <button class="ai-btn ai-btn--primary" type="submit" :disabled="saving">
              {{ saving ? '保存中...' : '保存配置' }}
            </button>
          </div>
        </form>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ai-dialog__mask {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgba(15, 23, 42, 0.35);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.ai-dialog {
  width: 720px;
  max-width: 100%;
  max-height: 88vh;
  background: #fff;
  border-radius: 10px;
  box-shadow: 0 18px 50px rgba(15, 23, 42, 0.25);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.ai-dialog__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid #e2e8f0;
}

.ai-dialog__header h3 {
  margin: 0;
  font-size: 15px;
}

.ai-icon-btn {
  border: none;
  background: transparent;
  font-size: 20px;
  line-height: 1;
  color: #64748b;
  cursor: pointer;
}

.ai-dialog__body {
  display: flex;
  min-height: 0;
  overflow: hidden;
}

.ai-provider-list {
  width: 200px;
  flex: 0 0 auto;
  border-right: 1px solid #e2e8f0;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  overflow: auto;
  background: #f8fafc;
}

.ai-provider-item {
  border: 1px solid #e2e8f0;
  background: #fff;
  border-radius: 6px;
  padding: 8px;
  text-align: left;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ai-provider-item.active {
  border-color: #2563eb;
  box-shadow: 0 0 0 1px #2563eb;
}

.ai-provider-item__name {
  font-size: 13px;
  color: #0f172a;
  display: flex;
  align-items: center;
  gap: 6px;
}

.ai-provider-item__name em {
  font-style: normal;
  font-size: 11px;
  color: #2563eb;
  background: #eff6ff;
  padding: 1px 5px;
  border-radius: 4px;
}

.ai-provider-item__meta {
  font-size: 12px;
  color: #64748b;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-provider-form {
  flex: 1;
  min-width: 0;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  overflow: auto;
}

.ai-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: #475569;
  min-width: 0;
}

.ai-field input {
  height: 34px;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  padding: 0 9px;
  font-size: 13px;
  color: #0f172a;
  outline: none;
}

.ai-field input:focus {
  border-color: #2563eb;
}

.ai-field-row {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.ai-check {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: #475569;
}

.ai-hint {
  margin: 0;
  font-size: 12px;
  color: #64748b;
}

.ai-warn {
  margin: 0;
  font-size: 12px;
  color: #b45309;
  background: #fffbeb;
  border: 1px solid #fde68a;
  border-radius: 6px;
  padding: 6px 8px;
}

.ai-notice {
  margin: 0;
  font-size: 12px;
  color: #15803d;
}

.ai-error {
  margin: 0;
  font-size: 12px;
  color: #dc2626;
}

.ai-form-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: auto;
  padding-top: 6px;
}

.ai-btn {
  height: 32px;
  padding: 0 12px;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  background: #fff;
  color: #334155;
  font-size: 13px;
  cursor: pointer;
}

.ai-btn:disabled {
  opacity: 0.6;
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

.ai-btn--sm {
  height: 28px;
  font-size: 12px;
}
</style>
