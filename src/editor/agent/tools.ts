import { registry, displayName } from '@/editor/core/registry'
import { findFrame, findNode } from '@/editor/core/tree'
import type { PMNode } from '@/editor/core/schema'
import { nextFramePosition } from '@/editor/core/framePresets'
import type { AiToolCall } from '@/api/ai'
import {
  applyPresetToFrames,
  applyPresetToSelection,
  STYLE_PRESETS,
  type EditorStore
} from './stylePresets'

export interface AgentToolDef {
  name: string
  description: string
  parameters: Record<string, unknown>
  mutating: boolean
  execute(args: Record<string, unknown>, store: EditorStore): unknown
}

function obj(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function optionalNumber(value: unknown): number | undefined {
  const num = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(num) ? num : undefined
}

function requireString(args: Record<string, unknown>, key: string): string {
  const value = optionalString(args[key])
  if (!value) throw new Error(`缺少参数 ${key}`)
  return value
}

function requireNode(store: EditorStore, id: string): PMNode {
  const location = findNode(store.project.frames, id)
  if (!location) throw new Error(`组件不存在：${id}`)
  return location.node
}

function compactValue(value: unknown): unknown {
  if (typeof value === 'string') {
    if (value.startsWith('data:image/') || value.length > 200) {
      return `${value.slice(0, 120)}…（已截断，长度 ${value.length}）`
    }
    return value
  }
  return value
}

function summarizeNode(node: PMNode): Record<string, unknown> {
  const props: Record<string, unknown> = {}
  if ('svg' in node.props) props.svg = '[SVG 数据已省略]'
  for (const [key, value] of Object.entries(node.props)) {
    if (key === 'svg') continue
    props[key] = compactValue(value)
  }
  return {
    id: node.id,
    type: node.type,
    name: displayName(node),
    x: node.x,
    y: node.y,
    w: node.w,
    h: node.h,
    ...(node.locked ? { locked: true } : {}),
    ...(node.hidden ? { hidden: true } : {}),
    props,
    style: node.style,
    ...(node.children?.length ? { children: node.children.map(summarizeNode) } : {})
  }
}

function summarizeProject(store: EditorStore): Record<string, unknown> {
  const project = store.project
  return {
    id: project.id,
    name: project.name,
    viewport: project.viewport,
    activeFrameId: store.activeFrameId,
    selectedIds: store.selectedIds,
    customCss: project.customCss ?? '',
    frames: project.frames.map((frame) => ({
      id: frame.id,
      name: frame.name,
      x: frame.x,
      y: frame.y,
      w: frame.w,
      h: frame.h,
      background: frame.background,
      style: frame.style ?? {},
      nodes: frame.tree.map(summarizeNode)
    })),
    annotations: Object.fromEntries(
      Object.entries(project.annotations).map(([nodeId, comments]) => [
        nodeId,
        comments.map((comment) => ({
          id: comment.id,
          text: compactValue(comment.text),
          author: comment.author,
          resolved: Boolean(comment.resolved)
        }))
      ])
    ),
    stylePresets: STYLE_PRESETS.map((preset) => ({ id: preset.id, name: preset.name }))
  }
}

function selectedLocations(store: EditorStore) {
  const seen = new Set<string>()
  const result: Array<{ frameId: string; node: PMNode }> = []
  for (const id of store.selectedIds) {
    if (seen.has(id)) continue
    const location = findNode(store.project.frames, id)
    if (!location) continue
    seen.add(id)
    result.push({ frameId: location.frame.id, node: location.node })
  }
  return result
}

export function selectionContext(store: EditorStore, maxNodes = 30): string {
  const selections = selectedLocations(store)
  if (!selections.length) return '当前画布没有选中任何元素。'
  const lines = selections.slice(0, maxNodes).map(({ frameId, node }) => {
    const props = node.props
    const briefProps = Object.entries(props)
      .filter(([key]) => key !== 'svg')
      .slice(0, 6)
      .map(([key, value]) => `${key}=${JSON.stringify(compactValue(value)).slice(0, 80)}`)
      .join(', ')
    return `- id=${node.id} type=${node.type} name=${displayName(node)} frame=${frameId} rect=(${node.x},${node.y},${node.w}x${node.h})${briefProps ? ` props={${briefProps}}` : ''}`
  })
  const more = selections.length > maxNodes ? `\n- 其余 ${selections.length - maxNodes} 个选中元素可用 read_selection 查看` : ''
  return `当前用户选中了 ${selections.length} 个元素：\n${lines.join('\n')}${more}`
}

function readSelection(_args: Record<string, unknown>, store: EditorStore): unknown {
  const selections = selectedLocations(store)
  return {
    selectedCount: selections.length,
    nodes: selections.map(({ frameId, node }) => ({
      frameId,
      ...summarizeNode(node)
    }))
  }
}

function updateSelection(args: Record<string, unknown>, store: EditorStore): unknown {
  const selections = selectedLocations(store)
  if (!selections.length) throw new Error('当前没有选中元素')
  const props = obj(args.props)
  const styleRaw = obj(args.style)
  const style: Record<string, string | number> = {}
  for (const [key, value] of Object.entries(styleRaw)) {
    if (typeof value === 'string' || typeof value === 'number') style[key] = value
  }
  const move = obj(args.moveBy)
  const dx = optionalNumber(move.dx)
  const dy = optionalNumber(move.dy)
  const hasMove = dx !== undefined || dy !== undefined
  const hasProps = Object.keys(props).length > 0
  const hasStyle = Object.keys(style).length > 0
  const hasMeta = typeof args.locked === 'boolean' || typeof args.hidden === 'boolean'
  if (!hasMove && !hasProps && !hasStyle && !hasMeta) {
    throw new Error('缺少要批量应用的修改内容')
  }
  const ids: string[] = []
  for (const { node } of selections) {
    if (hasMove) {
      store.updateNodeGeometry(node.id, {
        x: node.x + (dx ?? 0),
        y: node.y + (dy ?? 0)
      })
    }
    if (hasProps) store.updateNodeProps(node.id, props)
    if (hasStyle) store.updateNodeStyle(node.id, style)
    if (hasMeta) {
      const meta: Partial<Pick<PMNode, 'locked' | 'hidden'>> = {}
      if (typeof args.locked === 'boolean') meta.locked = args.locked
      if (typeof args.hidden === 'boolean') meta.hidden = args.hidden
      store.updateNodeMeta(node.id, meta)
    }
    ids.push(node.id)
  }
  return { ok: true, updated: ids.length, ids }
}

function addSelectionComment(args: Record<string, unknown>, store: EditorStore): unknown {
  const selections = selectedLocations(store)
  if (!selections.length) throw new Error('当前没有选中元素')
  const text = requireString(args, 'text')
  const author = optionalString(args.author) ?? 'AI'
  const commentIds: string[] = []
  for (const { node } of selections) {
    const comment = store.addComment(node.id, text, author)
    if (comment) commentIds.push(comment.id)
  }
  if (!commentIds.length) throw new Error('评论内容不能为空')
  return { ok: true, updated: commentIds.length, commentIds }
}

const ALIGN_MODES = ['left', 'hcenter', 'right', 'top', 'vcenter', 'bottom'] as const

function alignSelection(args: Record<string, unknown>, store: EditorStore): unknown {
  const mode = requireString(args, 'mode')
  if (!(ALIGN_MODES as readonly string[]).includes(mode)) {
    throw new Error(`不支持的对齐方式：${mode}`)
  }
  const selections = selectedLocations(store)
  if (!selections.length) throw new Error('当前没有选中元素')
  store.alignSelection(mode as (typeof ALIGN_MODES)[number])
  return { ok: true, mode, aligned: selections.length }
}

function distributeSelection(args: Record<string, unknown>, store: EditorStore): unknown {
  const axis = requireString(args, 'axis')
  if (axis !== 'horizontal' && axis !== 'vertical') {
    throw new Error(`不支持的分布方向：${axis}`)
  }
  const selections = selectedLocations(store)
  if (selections.length < 3) throw new Error('均匀分布至少需要选中 3 个元素')
  store.distributeSelection(axis)
  return { ok: true, axis, distributed: selections.length }
}

function listWidgets(): unknown {
  return registry.list().map((def) => ({
    type: def.type,
    name: def.name,
    category: def.category,
    droppable: Boolean(def.droppable),
    defaultSize: def.defaultSize,
    defaultProps: def.type === 'pm-custom' ? { name: '', svg: '[SVG 数据已省略]' } : def.defaultProps,
    propSchema: def.propSchema.map((field) => ({
      key: field.key,
      label: field.label,
      type: field.type,
      ...(field.options ? { options: field.options } : {})
    }))
  }))
}

function frameStylePatch(frame: { style?: Record<string, string | number> }, raw: unknown): Record<string, string | number> | undefined {
  const styleRaw = obj(raw)
  if (!Object.keys(styleRaw).length) return undefined
  const next: Record<string, string | number> = { ...(frame.style ?? {}) }
  for (const [key, value] of Object.entries(styleRaw)) {
    if (value === '' || value === null || value === undefined) delete next[key]
    else if (typeof value === 'string' || typeof value === 'number') next[key] = value
  }
  return next
}

function addFrame(args: Record<string, unknown>, store: EditorStore): unknown {
  const position = nextFramePosition(store.project.frames)
  const x = optionalNumber(args.x) ?? position.x
  const y = optionalNumber(args.y) ?? position.y
  const w = Math.max(40, optionalNumber(args.w) ?? 1280)
  const h = Math.max(40, optionalNumber(args.h) ?? 800)
  const id = store.addFrame(x, y, { w, h })
  const patch: { name?: string; background?: string; style?: Record<string, string | number> } = {}
  const name = optionalString(args.name)
  const background = optionalString(args.background)
  if (name) patch.name = name
  if (background) patch.background = background
  const styleRaw = obj(args.style)
  if (Object.keys(styleRaw).length) {
    const style: Record<string, string | number> = {}
    for (const [key, value] of Object.entries(styleRaw)) {
      if (typeof value === 'string' || typeof value === 'number') style[key] = value
    }
    patch.style = style
  }
  if (Object.keys(patch).length) store.updateFrame(id, patch)
  return { ok: true, id, name: name ?? '页面', x, y, w, h }
}

function updateFrame(args: Record<string, unknown>, store: EditorStore): unknown {
  const id = requireString(args, 'id')
  const frame = findFrame(store.project.frames, id)
  if (!frame) throw new Error(`页面不存在：${id}`)
  const patch: Record<string, unknown> = {}
  const name = optionalString(args.name)
  const background = optionalString(args.background)
  if (name) patch.name = name
  if (background) patch.background = background
  for (const key of ['x', 'y'] as const) {
    const value = optionalNumber(args[key])
    if (value !== undefined) patch[key] = Math.round(value)
  }
  for (const key of ['w', 'h'] as const) {
    const value = optionalNumber(args[key])
    if (value !== undefined) patch[key] = Math.max(40, Math.round(value))
  }
  const style = frameStylePatch(frame, args.style)
  if (style !== undefined) patch.style = style
  store.updateFrame(id, patch)
  return { ok: true, id, name: frame.name, x: frame.x, y: frame.y, w: frame.w, h: frame.h }
}

function deleteFrame(args: Record<string, unknown>, store: EditorStore): unknown {
  const id = requireString(args, 'id')
  if (!findFrame(store.project.frames, id)) throw new Error(`页面不存在：${id}`)
  store.removeFrame(id)
  return { ok: true, deletedFrameId: id }
}

function addWidget(args: Record<string, unknown>, store: EditorStore): unknown {
  const type = requireString(args, 'type')
  const def = registry.get(type)
  if (!def) throw new Error(`不存在的组件类型：${type}`)
  let frameId = optionalString(args.frameId)
  if (frameId && !findFrame(store.project.frames, frameId)) throw new Error(`页面不存在：${frameId}`)
  if (!frameId) {
    frameId = store.activeFrameId ?? store.project.frames[0]?.id
  }
  if (!frameId) {
    const position = nextFramePosition(store.project.frames)
    frameId = store.addFrame(position.x, position.y)
  }
  const x = optionalNumber(args.x) ?? 40
  const y = optionalNumber(args.y) ?? 40
  const parentId = optionalString(args.parentId) ?? null
  if (parentId) {
    const parent = requireNode(store, parentId)
    if (!registry.get(parent.type)?.droppable) throw new Error('parentId 不是可容纳子组件的容器')
  }
  const id = store.addWidget(type, frameId, x, y, parentId)
  if (!id) throw new Error('创建组件失败')
  const w = optionalNumber(args.w)
  const h = optionalNumber(args.h)
  if (w !== undefined || h !== undefined) {
    store.updateNodeSize(id, w ?? def.defaultSize.w, h ?? def.defaultSize.h)
  }
  const props = obj(args.props)
  if (Object.keys(props).length) store.updateNodeProps(id, props)
  const style = obj(args.style)
  const stylePatch: Record<string, string | number> = {}
  for (const [key, value] of Object.entries(style)) {
    if (typeof value === 'string' || typeof value === 'number') stylePatch[key] = value
  }
  if (Object.keys(stylePatch).length) store.updateNodeStyle(id, stylePatch)
  const name = optionalString(args.name)
  if (name) store.updateNodeMeta(id, { name })
  return { ok: true, id, type, frameId }
}

function updateNode(args: Record<string, unknown>, store: EditorStore): unknown {
  const id = requireString(args, 'id')
  const node = requireNode(store, id)
  const geometry: Record<string, number> = {}
  for (const key of ['x', 'y', 'w', 'h', 'rotation'] as const) {
    const value = optionalNumber(args[key])
    if (value !== undefined) geometry[key] = value
  }
  if (Object.keys(geometry).length) {
    store.updateNodeGeometry(id, geometry)
  }
  const props = obj(args.props)
  if (Object.keys(props).length) store.updateNodeProps(id, props)
  const style = obj(args.style)
  const stylePatch: Record<string, string | number> = {}
  for (const [key, value] of Object.entries(style)) {
    if (typeof value === 'string' || typeof value === 'number') stylePatch[key] = value
  }
  if (Object.keys(stylePatch).length) store.updateNodeStyle(id, stylePatch)
  const meta: Partial<Pick<PMNode, 'name' | 'locked' | 'hidden'>> = {}
  const name = optionalString(args.name)
  if (name) meta.name = name
  if (typeof args.locked === 'boolean') meta.locked = args.locked
  if (typeof args.hidden === 'boolean') meta.hidden = args.hidden
  if (Object.keys(meta).length) store.updateNodeMeta(id, meta)
  return { ok: true, id, type: node.type, x: node.x, y: node.y, w: node.w, h: node.h }
}

function deleteNode(args: Record<string, unknown>, store: EditorStore): unknown {
  const id = requireString(args, 'id')
  requireNode(store, id)
  store.removeNode(id)
  return { ok: true, deletedNodeId: id }
}

function updateProject(args: Record<string, unknown>, store: EditorStore): unknown {
  const name = optionalString(args.name)
  const customCss = typeof args.customCss === 'string' ? args.customCss : undefined
  if (!name && customCss === undefined) {
    throw new Error('缺少要修改的项目字段：name 或 customCss')
  }
  if (name) store.renameProject(name)
  if (customCss !== undefined) store.setProjectCss(customCss)
  store.dirty = true
  return {
    ok: true,
    ...(name ? { name } : {}),
    ...(customCss !== undefined ? { customCssLength: customCss.length } : {})
  }
}

function addComment(args: Record<string, unknown>, store: EditorStore): unknown {
  const nodeId = requireString(args, 'nodeId')
  requireNode(store, nodeId)
  const text = requireString(args, 'text')
  const author = optionalString(args.author) ?? 'AI'
  const comment = store.addComment(nodeId, text, author)
  if (!comment) throw new Error('评论内容不能为空')
  return { ok: true, nodeId, commentId: comment.id, text: comment.text }
}

function applyStylePreset(args: Record<string, unknown>, store: EditorStore): unknown {
  const preset = requireString(args, 'preset')
  const scope = optionalString(args.scope) ?? 'all'
  if (scope === 'selection') {
    return { ok: true, scope, ...applyPresetToSelection(store, preset, store.selectedIds) }
  }
  const frameId = optionalString(args.frameId)
  return { ok: true, scope: frameId ? 'frame' : 'all', ...applyPresetToFrames(store, preset, frameId) }
}

export const AGENT_TOOLS: AgentToolDef[] = [
  {
    name: 'read_project',
    description: '读取当前编辑器项目结构摘要（页面、组件、坐标、属性、评论），在修改前需要了解现状时调用。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    mutating: false,
    execute: (_args, store) => summarizeProject(store)
  },
  {
    name: 'read_selection',
    description: '读取当前画布中选中元素的详细信息（ID、类型、坐标、尺寸、属性、样式、评论）。用户提到“选中的元素”时先调用。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    mutating: false,
    execute: readSelection
  },
  {
    name: 'update_selection',
    description: '批量修改当前选中的所有元素：合并 props/style、整体位移、设置锁定/隐藏。',
    parameters: {
      type: 'object',
      properties: {
        props: { type: 'object', description: '合并到每个选中元素的 props' },
        style: { type: 'object', description: '合并到每个选中元素的 style；值传空字符串可删除该样式' },
        moveBy: {
          type: 'object',
          properties: {
            dx: { type: 'number' },
            dy: { type: 'number' }
          },
          additionalProperties: false
        },
        locked: { type: 'boolean' },
        hidden: { type: 'boolean' }
      },
      additionalProperties: false
    },
    mutating: true,
    execute: updateSelection
  },
  {
    name: 'add_selection_comment',
    description: '给当前选中的所有元素批量添加相同评论说明。',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        author: { type: 'string', description: '可选，默认 AI' }
      },
      required: ['text'],
      additionalProperties: false
    },
    mutating: true,
    execute: addSelectionComment
  },
  {
    name: 'align_selection',
    description: '将当前选中的元素按指定方式对齐。',
    parameters: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: [...ALIGN_MODES]
        }
      },
      required: ['mode'],
      additionalProperties: false
    },
    mutating: true,
    execute: alignSelection
  },
  {
    name: 'distribute_selection',
    description: '将当前选中的至少 3 个元素按水平或垂直方向均匀分布。',
    parameters: {
      type: 'object',
      properties: {
        axis: { type: 'string', enum: ['horizontal', 'vertical'] }
      },
      required: ['axis'],
      additionalProperties: false
    },
    mutating: true,
    execute: distributeSelection
  },
  {
    name: 'list_widgets',
    description: '列出可用组件类型、默认尺寸、默认属性和可编辑属性 schema。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    mutating: false,
    execute: () => listWidgets()
  },
  {
    name: 'update_project',
    description:
      '修改项目名称和/或项目级自定义 CSS。customCss 会整体替换现有项目 CSS，可针对 .pm-frame[data-frame-id="..."]、[data-pm-id="..."] 编写样式；修改前先用 read_project 查看现有 customCss。',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '新的项目名称' },
        customCss: { type: 'string', description: '项目级自定义 CSS 全文，传空字符串可清空' }
      },
      additionalProperties: false
    },
    mutating: true,
    execute: updateProject
  },
  {
    name: 'add_frame',
    description: '新增页面（Frame）。未传 x/y 时自动排在已有页面右侧。',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        x: { type: 'number' },
        y: { type: 'number' },
        w: { type: 'number', description: '页面宽度，默认 1280' },
        h: { type: 'number', description: '页面高度，默认 800' },
        background: { type: 'string' },
        style: { type: 'object', description: '背景层自定义 CSS 属性，如 backgroundImage/boxShadow' }
      },
      additionalProperties: false
    },
    mutating: true,
    execute: addFrame
  },
  {
    name: 'update_frame',
    description: '修改页面的名称、位置、尺寸或背景色。',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        x: { type: 'number' },
        y: { type: 'number' },
        w: { type: 'number' },
        h: { type: 'number' },
        background: { type: 'string' },
        style: { type: 'object', description: '合并到页面背景层的 CSS 属性；传空字符串可删除该属性' }
      },
      required: ['id'],
      additionalProperties: false
    },
    mutating: true,
    execute: updateFrame
  },
  {
    name: 'delete_frame',
    description: '删除指定页面。',
    parameters: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
      additionalProperties: false
    },
    mutating: true,
    execute: deleteFrame
  },
  {
    name: 'add_widget',
    description: '在指定页面添加组件。组件坐标相对页面左上角；可传 parentId 放入容器组件。',
    parameters: {
      type: 'object',
      properties: {
        frameId: { type: 'string', description: '页面 ID，省略时使用当前激活页面' },
        type: { type: 'string', description: '组件类型，如 pm-rect、pm-text、pm-button' },
        x: { type: 'number' },
        y: { type: 'number' },
        w: { type: 'number' },
        h: { type: 'number' },
        parentId: { type: 'string' },
        name: { type: 'string' },
        props: { type: 'object', description: '组件属性，如 text/label/content/title/items 等' },
        style: { type: 'object', description: 'CSS 样式，如 background/color/fontSize/borderRadius' }
      },
      required: ['type', 'x', 'y'],
      additionalProperties: false
    },
    mutating: true,
    execute: addWidget
  },
  {
    name: 'update_node',
    description: '修改组件的位置、尺寸、属性、样式或元信息（名称/锁定/隐藏/旋转）。',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        x: { type: 'number' },
        y: { type: 'number' },
        w: { type: 'number' },
        h: { type: 'number' },
        rotation: { type: 'number' },
        name: { type: 'string' },
        locked: { type: 'boolean' },
        hidden: { type: 'boolean' },
        props: { type: 'object', description: '合并到现有 props' },
        style: { type: 'object', description: '合并到现有 style；值传空字符串可删除该样式' }
      },
      required: ['id'],
      additionalProperties: false
    },
    mutating: true,
    execute: updateNode
  },
  {
    name: 'delete_node',
    description: '删除指定组件（包含子组件和关联评论）。',
    parameters: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
      additionalProperties: false
    },
    mutating: true,
    execute: deleteNode
  },
  {
    name: 'add_comment',
    description: '给指定组件添加评论说明。',
    parameters: {
      type: 'object',
      properties: {
        nodeId: { type: 'string' },
        text: { type: 'string' },
        author: { type: 'string', description: '可选，默认 AI' }
      },
      required: ['nodeId', 'text'],
      additionalProperties: false
    },
    mutating: true,
    execute: addComment
  },
  {
    name: 'apply_style_preset',
    description: '应用一键美化风格预设到全部页面、指定页面或当前选中元素。',
    parameters: {
      type: 'object',
      properties: {
        preset: { type: 'string', enum: STYLE_PRESETS.map((preset) => preset.id) },
        scope: {
          type: 'string',
          enum: ['all', 'selection'],
          description: '默认 all；selection 表示只处理当前选中元素'
        },
        frameId: { type: 'string', description: '指定页面 ID，scope=all 时生效' }
      },
      required: ['preset'],
      additionalProperties: false
    },
    mutating: true,
    execute: applyStylePreset
  }
]

const TOOL_MAP = new Map(AGENT_TOOLS.map((tool) => [tool.name, tool]))

export function getOpenAiTools(): Array<Record<string, unknown>> {
  return AGENT_TOOLS.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters
    }
  }))
}

function safeJsonResult(result: unknown, max = 20000): string {
  const raw = JSON.stringify({ ok: true, result })
  if (raw.length <= max) return raw
  return JSON.stringify({
    ok: true,
    truncated: true,
    note: '工具结果过长，已截断预览',
    preview: raw.slice(0, max)
  })
}

export interface ToolExecutionResult {
  toolCallId: string
  toolName: string
  content: string
  failed: boolean
}

function executeOne(toolCall: AiToolCall, store: EditorStore): ToolExecutionResult {
  const name = toolCall.function.name
  const tool = TOOL_MAP.get(name)
  if (!tool) {
    return {
      toolCallId: toolCall.id,
      toolName: name,
      content: JSON.stringify({ ok: false, error: `未知工具：${name}` }),
      failed: true
    }
  }
  try {
    let parsed: unknown = {}
    const raw = toolCall.function.arguments?.trim()
    if (raw) parsed = JSON.parse(raw)
    const args = obj(parsed)
    const result = tool.execute(args, store)
    return {
      toolCallId: toolCall.id,
      toolName: name,
      content: safeJsonResult(result),
      failed: false
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : '工具执行失败'
    return {
      toolCallId: toolCall.id,
      toolName: name,
      content: JSON.stringify({ ok: false, error: message }),
      failed: true
    }
  }
}

export function executeToolCalls(store: EditorStore, calls: AiToolCall[]): ToolExecutionResult[] {
  if (!calls.length) return []
  const hasMutating = calls.some((call) => TOOL_MAP.get(call.function.name)?.mutating)
  const run = () => calls.map((call) => executeOne(call, store))
  return hasMutating ? store.mutate(run) : run()
}
