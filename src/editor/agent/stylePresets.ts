import { registry } from '@/editor/core/registry'
import type { Frame, PMNode } from '@/editor/core/schema'
import type { useEditorStore } from '@/editor/core/store'
import { findNode } from '@/editor/core/tree'

export type EditorStore = ReturnType<typeof useEditorStore>

export interface StylePreset {
  id: string
  name: string
  description: string
  colors: {
    surface: string
    surfaceAlt: string
    border: string
    text: string
    accent: string
    accentText: string
    radius: string
  }
}

export const STYLE_PRESETS: StylePreset[] = [
  {
    id: 'minimal',
    name: '极简灰',
    description: '黑白灰、低对比、细边框，适合后台与工具型原型',
    colors: {
      surface: '#ffffff',
      surfaceAlt: '#f8fafc',
      border: '#e2e8f0',
      text: '#0f172a',
      accent: '#111827',
      accentText: '#ffffff',
      radius: '6px'
    }
  },
  {
    id: 'business',
    name: '商务蓝',
    description: '蓝色主色、白色卡片、清晰层级，适合企业系统',
    colors: {
      surface: '#ffffff',
      surfaceAlt: '#f1f5f9',
      border: '#dbeafe',
      text: '#0f172a',
      accent: '#2563eb',
      accentText: '#ffffff',
      radius: '8px'
    }
  },
  {
    id: 'fresh',
    name: '清新绿',
    description: '青绿主色、柔和边框、较大圆角，适合消费类产品',
    colors: {
      surface: '#ffffff',
      surfaceAlt: '#f0fdfa',
      border: '#ccfbf1',
      text: '#134e4a',
      accent: '#0d9488',
      accentText: '#ffffff',
      radius: '10px'
    }
  }
]

const FONT_FAMILY = 'system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif'

export function findStylePreset(id: string): StylePreset | undefined {
  return STYLE_PRESETS.find((preset) => preset.id === id)
}

function applyToNode(node: PMNode, preset: StylePreset): void {
  const c = preset.colors
  const def = registry.get(node.type)
  const category = def?.category
  const style = node.style
  const isCircle = style.borderRadius === '50%'
  const isPill = style.borderRadius === '999px'

  if (node.type === 'pm-button') {
    style.background = c.accent
    style.color = c.accentText
    style.border = 'none'
    style.borderRadius = c.radius
    style.fontWeight = '500'
    style.fontFamily = FONT_FAMILY
  } else if (node.type === 'pm-line') {
    if ('color' in node.props) node.props.color = c.accent
  } else if (node.type === 'pm-progress') {
    if ('color' in node.props) node.props.color = c.accent
    if (style.background) style.background = c.surfaceAlt
  } else if (node.type === 'pm-tag' || node.type === 'pm-alert') {
    style.background = c.surfaceAlt
    style.color = c.accent
    if (style.border) style.border = `1px solid ${c.border}`
    if (style.borderRadius && !isCircle && !isPill) style.borderRadius = c.radius
    style.fontFamily = FONT_FAMILY
  } else {
    if (style.background && style.background !== 'transparent') {
      const isButtonLike = node.type === 'pm-avatar'
      style.background = isButtonLike ? c.accent : c.surface
    }
    if (style.color) style.color = c.text
    if (style.border) style.border = `1px solid ${c.border}`
    if (style.borderRadius && !isCircle && !isPill) style.borderRadius = c.radius
    style.fontFamily = FONT_FAMILY
  }

  if (node.type === 'pm-rect' || node.type === 'pm-ellipse') {
    if (style.background && style.background !== 'transparent') style.background = c.surfaceAlt
    if (style.border) style.border = `1px solid ${c.border}`
  }
  if (category === 'form' && node.type !== 'pm-button') {
    if (style.background && style.background !== 'transparent') style.background = c.surface
    if (style.color) style.color = c.text
    if (style.border) style.border = `1px solid ${c.border}`
    if (style.borderRadius && !isCircle && !isPill) style.borderRadius = c.radius
    style.fontFamily = FONT_FAMILY
  }
  if (node.type === 'pm-icon' || node.type === 'pm-logo') {
    if (style.color) style.color = c.accent
  }
  if (node.type === 'pm-text') {
    style.color = c.text
    style.fontFamily = FONT_FAMILY
  }

  for (const child of node.children ?? []) applyToNode(child, preset)
}

function applyToFrame(frame: Frame, preset: StylePreset): void {
  if (frame.background && frame.background !== 'transparent') {
    frame.background = preset.colors.surfaceAlt
  }
  for (const node of frame.tree) applyToNode(node, preset)
}

export function applyPresetToSelection(
  store: EditorStore,
  presetId: string,
  ids: string[]
): { preset: string; nodes: number } {
  const preset = findStylePreset(presetId)
  if (!preset) throw new Error(`未知风格预设：${presetId}`)
  const seen = new Set<string>()
  for (const id of ids) {
    if (seen.has(id)) continue
    const location = findNode(store.project.frames, id)
    if (!location) continue
    applyToNode(location.node, preset)
    seen.add(id)
  }
  if (!seen.size) throw new Error('当前没有可应用的选中组件')
  store.dirty = true
  return { preset: preset.id, nodes: seen.size }
}

export function applyPresetToFrames(
  store: EditorStore,
  presetId: string,
  frameId?: string
): { preset: string; frames: number; nodes: number } {
  const preset = findStylePreset(presetId)
  if (!preset) throw new Error(`未知风格预设：${presetId}`)
  const frames = frameId
    ? store.project.frames.filter((frame) => frame.id === frameId)
    : store.project.frames
  if (!frames.length) throw new Error(frameId ? '页面不存在' : '当前项目还没有页面')

  const countNodes = (nodes: PMNode[]): number =>
    nodes.reduce((sum, node) => sum + 1 + countNodes(node.children ?? []), 0)

  let nodeCount = 0
  for (const frame of frames) {
    const before = countNodes(frame.tree)
    applyToFrame(frame, preset)
    nodeCount += before
  }
  store.dirty = true
  return { preset: preset.id, frames: frames.length, nodes: nodeCount }
}
