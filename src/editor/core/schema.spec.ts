import { describe, expect, it } from 'vitest'
import { createFrame, createProject, parseProject, serializeProject } from './schema'

describe('schema', () => {
  it('round trips a project through serialization', () => {
    const project = createProject('测试项目')
    const frame = createFrame({ name: '首页', x: 10, y: 20 })
    frame.tree.push({ id: 'n1', type: 'pm-rect', x: 1, y: 2, w: 3, h: 4, props: {}, style: {} })
    project.frames.push(frame)
    project.annotations.n1 = [{ id: 'c1', text: '说明', author: '我', createdAt: 1 }]

    const restored = parseProject(serializeProject(project))

    expect(restored.name).toBe('测试项目')
    expect(restored.frames[0]?.tree[0]?.id).toBe('n1')
    expect(restored.annotations.n1?.[0]?.text).toBe('说明')
  })

  it('rejects payloads without frames', () => {
    expect(() => parseProject('{"name":"x"}')).toThrow()
  })

  it('keeps project custom css and frame style', () => {
    const project = createProject('CSS 项目')
    project.customCss = '.pm-frame[data-frame-id="f1"]{background-image:linear-gradient(#fff,#000)}'
    const frame = createFrame({
      id: 'f1',
      name: '首页',
      style: { backgroundImage: 'linear-gradient(#fff,#000)', boxShadow: '0 0 10px #000' }
    })
    project.frames.push(frame)
    const restored = parseProject(serializeProject(project))
    expect(restored.customCss).toContain('.pm-frame[data-frame-id="f1"]')
    expect(restored.frames[0]?.style?.backgroundImage).toBe('linear-gradient(#fff,#000)')
    expect(parseProject(JSON.stringify({ name: 'x', frames: [] })).customCss).toBe('')
  })

  it('normalizes malformed node values', () => {
    const raw = JSON.stringify({
      name: 'x',
      frames: [{ id: 'f1', tree: [{ id: 'n1', x: 'bad', w: -5, props: 'oops' }] }]
    })
    const project = parseProject(raw)
    const node = project.frames[0]!.tree[0]!
    expect(node.x).toBe(0)
    expect(node.w).toBe(8)
    expect(node.props).toEqual({})
  })
})
