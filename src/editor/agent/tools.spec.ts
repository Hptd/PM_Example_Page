import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useEditorStore } from '@/editor/core/store'
import { createProject } from '@/editor/core/schema'
import { executeToolCalls } from './tools'
import '@/editor/widgets'

function freshStore() {
  setActivePinia(createPinia())
  const store = useEditorStore()
  store.loadProject(createProject())
  return store
}

describe('agent tools', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('creates frame, widget and comment through tool calls', () => {
    const store = freshStore()
    const frameResults = executeToolCalls(store, [
      {
        id: 'call_1',
        type: 'function',
        function: { name: 'add_frame', arguments: '{"name":"登录页","w":1280,"h":800}' }
      }
    ])
    const framePayload = JSON.parse(frameResults[0]!.content)
    expect(framePayload.ok).toBe(true)
    const frameId = framePayload.result.id as string

    const widgetResults = executeToolCalls(store, [
      {
        id: 'call_2',
        type: 'function',
        function: {
          name: 'add_widget',
          arguments: JSON.stringify({
            frameId,
            type: 'pm-button',
            x: 100,
            y: 200,
            props: { label: '登录' }
          })
        }
      }
    ])
    const widgetPayload = JSON.parse(widgetResults[0]!.content)
    expect(widgetPayload.ok).toBe(true)
    const nodeId = widgetPayload.result.id as string
    expect(store.project.frames[0]?.tree[0]?.props.label).toBe('登录')

    const commentResults = executeToolCalls(store, [
      {
        id: 'call_3',
        type: 'function',
        function: {
          name: 'add_comment',
          arguments: JSON.stringify({ nodeId, text: '主操作按钮' })
        }
      }
    ])
    expect(JSON.parse(commentResults[0]!.content).ok).toBe(true)
    expect(store.project.annotations[nodeId]?.[0]?.text).toBe('主操作按钮')
  })

  it('returns error json for invalid tool or args', () => {
    const store = freshStore()
    const results = executeToolCalls(store, [
      {
        id: 'call_1',
        type: 'function',
        function: { name: 'missing_tool', arguments: '{}' }
      },
      {
        id: 'call_2',
        type: 'function',
        function: { name: 'add_widget', arguments: '{"type":"not-exist","x":0,"y":0}' }
      }
    ])
    expect(JSON.parse(results[0]!.content).ok).toBe(false)
    expect(JSON.parse(results[1]!.content).ok).toBe(false)
    expect(store.project.frames).toHaveLength(0)
  })

  it('collapses multiple mutating calls into one undo step', () => {
    const store = freshStore()
    executeToolCalls(store, [
      {
        id: 'call_1',
        type: 'function',
        function: { name: 'add_frame', arguments: '{"name":"首页"}' }
      },
      {
        id: 'call_2',
        type: 'function',
        function: { name: 'update_project', arguments: '{"name":"演示项目"}' }
      }
    ])
    expect(store.project.frames).toHaveLength(1)
    expect(store.project.name).toBe('演示项目')
    store.undo()
    expect(store.project.frames).toHaveLength(0)
    expect(store.project.name).toBe('未命名项目')
  })

  it('reads and batch-updates selected nodes', () => {
    const store = freshStore()
    const frameId = store.addFrame(0, 0)
    const ids: string[] = []
    store.mutate(() => {
      for (let index = 0; index < 3; index += 1) {
        const id = store.addWidget('pm-rect', frameId, index * 100, 0)
        if (id) ids.push(id)
      }
    })
    store.selectMany(ids)

    const readResult = executeToolCalls(store, [
      { id: 'call_1', type: 'function', function: { name: 'read_selection', arguments: '{}' } }
    ])
    const readPayload = JSON.parse(readResult[0]!.content)
    expect(readPayload.result.selectedCount).toBe(3)
    expect(readPayload.result.nodes.map((node: { id: string }) => node.id)).toEqual(ids)

    const updateResult = executeToolCalls(store, [
      {
        id: 'call_2',
        type: 'function',
        function: {
          name: 'update_selection',
          arguments: JSON.stringify({
            style: { borderRadius: '12px' },
            props: { text: '卡片' },
            moveBy: { dx: 10, dy: 20 }
          })
        }
      }
    ])
    expect(JSON.parse(updateResult[0]!.content).result.updated).toBe(3)
    for (const node of store.project.frames[0]!.tree) {
      expect(node.style.borderRadius).toBe('12px')
      expect(node.props.text).toBe('卡片')
      expect(node.y).toBe(20)
    }

    const commentResult = executeToolCalls(store, [
      {
        id: 'call_3',
        type: 'function',
        function: { name: 'add_selection_comment', arguments: '{"text":"批量标注"}' }
      }
    ])
    expect(JSON.parse(commentResult[0]!.content).result.updated).toBe(3)
    expect(store.project.annotations[ids[0]!]?.[0]?.text).toBe('批量标注')
  })

  it('applies style preset to selection only', () => {
    const store = freshStore()
    const frameId = store.addFrame(0, 0)
    let selectedId = ''
    store.mutate(() => {
      const first = store.addWidget('pm-button', frameId, 0, 0)
      store.addWidget('pm-button', frameId, 100, 0)
      if (first) selectedId = first
    })
    store.select(selectedId)
    const results = executeToolCalls(store, [
      {
        id: 'call_1',
        type: 'function',
        function: {
          name: 'apply_style_preset',
          arguments: '{"preset":"fresh","scope":"selection"}'
        }
      }
    ])
    expect(JSON.parse(results[0]!.content).result.nodes).toBe(1)
    expect(store.project.frames[0]?.tree[0]?.style.background).toBe('#0d9488')
    expect(store.project.frames[0]?.tree[1]?.style.background).toBe('#2563eb')
  })

  it('keeps truncated tool results as valid json', () => {
    const store = freshStore()
    const frameId = store.addFrame(0, 0)
    store.mutate(() => {
      for (let index = 0; index < 150; index += 1) {
        const id = store.addWidget('pm-rect', frameId, 0, 0)
        if (id) store.updateNodeProps(id, { text: 'x'.repeat(220) })
      }
    })
    const results = executeToolCalls(store, [
      {
        id: 'call_1',
        type: 'function',
        function: { name: 'read_project', arguments: '{}' }
      }
    ])
    const payload = JSON.parse(results[0]!.content)
    expect(payload.ok).toBe(true)
    expect(payload.truncated).toBe(true)
  })

  it('updates project custom css and frame style', () => {
    const store = freshStore()
    executeToolCalls(store, [
      {
        id: 'call_1',
        type: 'function',
        function: {
          name: 'update_project',
          arguments: JSON.stringify({ customCss: '.pm-frame{background:#000}' })
        }
      }
    ])
    expect(store.project.customCss).toBe('.pm-frame{background:#000}')

    const frameId = store.addFrame(0, 0)
    executeToolCalls(store, [
      {
        id: 'call_2',
        type: 'function',
        function: {
          name: 'update_frame',
          arguments: JSON.stringify({
            id: frameId,
            style: { backgroundImage: 'linear-gradient(#fff,#000)', boxShadow: '' }
          })
        }
      }
    ])
    expect(store.project.frames[0]?.style?.backgroundImage).toBe('linear-gradient(#fff,#000)')

    const read = executeToolCalls(store, [
      { id: 'call_3', type: 'function', function: { name: 'read_project', arguments: '{}' } }
    ])
    const payload = JSON.parse(read[0]!.content)
    expect(payload.result.customCss).toBe('.pm-frame{background:#000}')
    expect(payload.result.frames[0].style.backgroundImage).toBe('linear-gradient(#fff,#000)')
  })

  it('summarizes project without exposing svg data', () => {
    const store = freshStore()
    const frameId = store.addFrame(0, 0)
    store.mutate(() => {
      const id = store.addWidget('pm-custom', frameId, 0, 0)
      if (id) store.updateNodeProps(id, { svg: 'data:image/svg+xml;charset=utf-8,<svg></svg>' })
    })
    const results = executeToolCalls(store, [
      {
        id: 'call_1',
        type: 'function',
        function: { name: 'read_project', arguments: '{}' }
      }
    ])
    const payload = JSON.parse(results[0]!.content)
    expect(payload.ok).toBe(true)
    expect(results[0]!.content).not.toContain('data:image/svg+xml')
  })
})
