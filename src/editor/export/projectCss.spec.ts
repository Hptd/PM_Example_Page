import { describe, expect, it } from 'vitest'
import { exportFrame } from './exportFrame'
import { createFrame, createProject } from '@/editor/core/schema'
import '@/editor/widgets'

describe('export custom css', () => {
  it('injects project custom css and frame style', async () => {
    const project = createProject('CSS')
    project.customCss = '.pm-node[data-pm-id="n1"]{border-radius:12px}'
    const frame = createFrame({
      name: '首页',
      style: { backgroundImage: 'linear-gradient(red, blue)' }
    })
    frame.tree.push({
      id: 'n1',
      type: 'pm-rect',
      x: 0,
      y: 0,
      w: 100,
      h: 50,
      props: { text: '矩形' },
      style: {}
    })
    project.frames.push(frame)
    const result = await exportFrame(frame, project)
    expect(result.cleanHtml).toContain(`data-frame-id="${frame.id}"`)
    expect(result.cleanHtml).toContain('background-image:linear-gradient(red, blue)')
    expect(result.cleanHtml).toContain('.pm-node[data-pm-id="n1"]{border-radius:12px}')
    expect(result.annotatedHtml).toContain('.pm-node[data-pm-id="n1"]{border-radius:12px}')
  })

  it('prevents custom css from closing the style tag', async () => {
    const project = createProject('CSS')
    project.customCss = '</style><script>alert(1)</script>'
    const frame = createFrame({ id: 'f1', name: '首页' })
    project.frames.push(frame)
    const result = await exportFrame(frame, project)
    expect(result.cleanHtml).not.toContain('</style><script>alert(1)</script>')
    expect(result.cleanHtml).toContain('<\\/style>')
  })
})
