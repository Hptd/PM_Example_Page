import type { AiMessage, AiMessageInput, AiProvider, AiToolCall } from '@/api/ai'
import { displayName } from '@/editor/core/registry'
import type { PMNode } from '@/editor/core/schema'
import { chatCompletion, type LlmDelta, type LlmMessage } from './llm'
import {
  executeToolCalls,
  getOpenAiTools,
  selectionContext,
  type ToolExecutionResult
} from './tools'
import type { EditorStore } from './stylePresets'

export const DEFAULT_CONTEXT_WINDOW = 128000

export function estimateTokens(text: string): number {
  if (!text) return 0
  let ascii = 0
  let other = 0
  for (const char of text) {
    if (char.charCodeAt(0) <= 0x7f) ascii += 1
    else other += 1
  }
  return Math.max(1, Math.ceil(ascii / 4 + other * 0.75))
}

function briefProps(node: PMNode): string {
  return Object.entries(node.props)
    .filter(([key]) => key !== 'svg')
    .slice(0, 4)
    .map(([key, value]) => {
      const text = typeof value === 'string' ? value : JSON.stringify(value)
      return `${key}=${text.length > 60 ? `${text.slice(0, 60)}…` : text}`
    })
    .join(', ')
}

function projectContext(store: EditorStore, maxNodes = 120): string {
  const project = store.project
  const lines: string[] = [
    `当前画布项目「${project.name}」，共 ${project.frames.length} 个页面。${
      project.customCss ? `项目已配置自定义 CSS（${project.customCss.length} 字符）。` : ''
    }`
  ]
  let count = 0
  let truncated = false
  const walk = (nodes: PMNode[], depth: number) => {
    for (const node of nodes) {
      if (count >= maxNodes) {
        truncated = true
        return
      }
      count += 1
      const props = briefProps(node)
      lines.push(
        `${'  '.repeat(depth)}- id=${node.id} type=${node.type} name=${displayName(node)} rect=(${node.x},${node.y},${node.w}x${node.h})${props ? ` props={${props}}` : ''}`
      )
      if (node.children?.length) walk(node.children, depth + 1)
    }
  }
  for (const frame of project.frames) {
    lines.push(
      `页面 id=${frame.id} name=${frame.name} rect=(${frame.x},${frame.y},${frame.w}x${frame.h}) 背景=${frame.background}`
    )
    walk(frame.tree, 1)
  }
  if (truncated) lines.push('（组件较多，以上为部分摘要，完整结构请调用 read_project）')
  return lines.join('\n')
}

function systemPrompt(store: EditorStore): string {
  return [
    '你是 PM Canvas 原型设计助手，通过工具直接操作当前正在编辑的项目。',
    projectContext(store),
    selectionContext(store),
    '规则：',
    '1. 只能通过提供的工具读取或修改项目，不要输出可执行 HTML/JavaScript，也不要生成 script、on* 事件属性。',
    '2. 不确定页面或组件 ID 时先调用 read_project；不确定组件类型和属性时调用 list_widgets。',
    '3. 用户说“选中的元素/选中的组件”时，必须优先使用 read_selection 查看当前选中详情，并用 update_selection、add_selection_comment、align_selection、distribute_selection 或 apply_style_preset(scope=selection) 处理选中元素。',
    '4. 组件坐标相对页面左上角；页面尺寸通常为 1280x800，布局不要超出页面范围。',
    '5. 新增页面/组件时按工具返回的 ID 继续后续操作，禁止编造 ID。',
    '6. 用户要求美化时可调用 apply_style_preset，可选预设见 read_project 返回的 stylePresets。',
    '7. 评论说明要简洁、具体，用于导出原型标注。',
    '8. 项目级自定义 CSS 通过 update_project(customCss) 修改，可针对 .pm-frame[data-frame-id="..."] 设置页面/背景层样式，针对 [data-pm-id="..."] 设置元素样式；优先使用这些选择器，不要写 body/html 等会影响编辑器界面的全局规则。页面背景层也可以用 update_frame(style)。',
    '9. 修改完成后用中文简短总结做了什么，不要重复贴出整个项目结构。'
  ].join('\n')
}

let cachedToolSchemaTokens: number | null = null

function toolSchemaTokens(): number {
  if (cachedToolSchemaTokens === null) {
    cachedToolSchemaTokens = estimateTokens(JSON.stringify(getOpenAiTools()))
  }
  return cachedToolSchemaTokens
}

function llmMessageTokens(message: LlmMessage): number {
  let total = estimateTokens(message.content ?? '') + 4
  if (message.name) total += estimateTokens(message.name)
  if (message.tool_calls) total += estimateTokens(JSON.stringify(message.tool_calls))
  if (message.tool_call_id) total += estimateTokens(message.tool_call_id)
  return total
}

export function estimateContextTokens(
  store: EditorStore,
  history: AiMessage[],
  draft = ''
): { system: number; tools: number; history: number; draft: number; total: number } {
  const system = estimateTokens(systemPrompt(store))
  const tools = toolSchemaTokens()
  const historyTokens = buildHistory(history).reduce((sum, item) => sum + llmMessageTokens(item), 0)
  const draftTokens = draft ? estimateTokens(draft) + 4 : 0
  return {
    system,
    tools,
    history: historyTokens,
    draft: draftTokens,
    total: system + tools + historyTokens + draftTokens
  }
}

function buildHistory(history: AiMessage[]): LlmMessage[] {
  let recent = [...history]
  while (recent.length && recent[0]!.role === 'tool') recent = recent.slice(1)
  const messages: LlmMessage[] = []
  for (const message of recent) {
    if (message.role === 'user') {
      messages.push({ role: 'user', content: message.content ?? '' })
    } else if (message.role === 'assistant') {
      if (message.toolCalls?.length) {
        messages.push({
          role: 'assistant',
          content: message.content || null,
          tool_calls: message.toolCalls
        })
      } else if (message.content) {
        messages.push({ role: 'assistant', content: message.content })
      }
    } else if (message.role === 'tool') {
      messages.push({
        role: 'tool',
        tool_call_id: message.toolCallId ?? '',
        name: message.toolName ?? undefined,
        content: message.content ?? '{}'
      })
    }
  }
  return messages
}

export interface AssistantSnapshot {
  content: string
  reasoning: string
  toolCalls: AiToolCall[]
}

export interface AgentTurnParams {
  provider: AiProvider
  apiKey: string
  history: AiMessage[]
  userText: string
  store: EditorStore
  signal?: AbortSignal
  onStatus?: (status: string) => void
  onAssistantStart?: (round: number) => void
  onAssistantDelta?: (round: number, delta: LlmDelta) => void
  onAssistantDone?: (round: number, snapshot: AssistantSnapshot) => void
  onToolResult?: (result: ToolExecutionResult) => void
}

export interface AgentTurnResult {
  reply: string
  newMessages: AiMessageInput[]
}

export async function runAgentTurn(params: AgentTurnParams): Promise<AgentTurnResult> {
  const {
    provider,
    apiKey,
    history,
    userText,
    store,
    signal,
    onStatus,
    onAssistantStart,
    onAssistantDelta,
    onAssistantDone,
    onToolResult
  } = params
  const messages: LlmMessage[] = [
    { role: 'system', content: systemPrompt(store) },
    ...buildHistory(history),
    { role: 'user', content: userText }
  ]
  const newMessages: AiMessageInput[] = [
    { role: 'user', content: userText, tokenCount: estimateTokens(userText) }
  ]
  const tools = getOpenAiTools()
  let toolCount = 0
  let round = 0

  while (true) {
    if (signal?.aborted) throw new Error('已取消本次请求')
    round += 1
    onStatus?.(round === 1 ? '模型思考中...' : `模型继续处理（第 ${round} 轮）...`)
    onAssistantStart?.(round)

    const response = await chatCompletion({
      provider,
      apiKey,
      messages,
      tools,
      signal,
      onDelta: (delta) => onAssistantDelta?.(round, delta)
    })
    onAssistantDone?.(round, {
      content: response.content,
      reasoning: response.reasoning,
      toolCalls: response.toolCalls
    })

    if (response.toolCalls.length) {
      const assistantContent = response.content.trim()
      messages.push({
        role: 'assistant',
        content: assistantContent || null,
        tool_calls: response.toolCalls
      })
      newMessages.push({
        role: 'assistant',
        content: assistantContent,
        toolCalls: response.toolCalls,
        tokenCount:
          estimateTokens(assistantContent) +
          estimateTokens(response.reasoning) +
          estimateTokens(JSON.stringify(response.toolCalls))
      })

      const toolNames = response.toolCalls.map((call) => call.function.name).join('、')
      onStatus?.(`执行工具：${toolNames}`)
      const results = executeToolCalls(store, response.toolCalls)
      toolCount += results.length
      for (const result of results) {
        onToolResult?.(result)
        messages.push({
          role: 'tool',
          tool_call_id: result.toolCallId,
          name: result.toolName,
          content: result.content
        })
        newMessages.push({
          role: 'tool',
          content: result.content,
          toolCallId: result.toolCallId,
          toolName: result.toolName,
          tokenCount: estimateTokens(result.content)
        })
      }
      continue
    }

    const reply =
      response.content.trim() || (toolCount > 0 ? '已完成操作。' : '模型没有返回内容，请重试。')
    if (!response.content.trim() && toolCount === 0) {
      throw new Error('模型返回了空内容，请检查模型是否支持对话/工具调用')
    }
    newMessages.push({
      role: 'assistant',
      content: reply,
      tokenCount: estimateTokens(reply) + estimateTokens(response.reasoning)
    })
    return { reply, newMessages }
  }
}
