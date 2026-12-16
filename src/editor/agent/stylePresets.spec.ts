import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useEditorStore } from '@/editor/core/store'
import { createProject } from '@/editor/core/schema'
import { applyPresetToFrames, STYLE_PRESETS } from './stylePresets'
import '@/editor/widgets'

function freshStore() {
  setActivePinia(createPinia())
  const store = useEditorStore()
  store.loadProject(createProject())
  return store
}

describe('style presets', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('applies preset styles to frames and widgets', () => {
    const store = freshStore()
    const frameId = store.addFrame(0, 0)
    store.mutate(() => {
      store.addWidget('pm-button', frameId, 10, 10)
      store.addWidget('pm-text', frameId, 10, 60)
    })
    const preset = STYLE_PRESETS.find((item) => item.id === 'business')!
    const info = store.mutate(() => applyPresetToFrames(store, preset.id))
    expect(info.frames).toBe(1)
    expect(info.nodes).toBe(2)
    expect(store.project.frames[0]?.background).toBe(preset.colors.surfaceAlt)
    const button = store.project.frames[0]?.tree[0]
    const text = store.project.frames[0]?.tree[1]
    expect(button?.style.background).toBe(preset.colors.accent)
    expect(text?.style.color).toBe(preset.colors.text)
    expect(store.dirty).toBe(true)
  })

  it('can be undone as one history step', () => {
    const store = freshStore()
    const frameId = store.addFrame(0, 0)
    store.mutate(() => store.addWidget('pm-button', frameId, 10, 10))
    store.mutate(() => applyPresetToFrames(store, 'fresh'))
    expect(store.project.frames[0]?.tree[0]?.style.background).toBe('#0d9488')
    store.undo()
    expect(store.project.frames[0]?.tree[0]?.style.background).toBe('#2563eb')
  })

  it('rejects unknown presets', () => {
    const store = freshStore()
    store.addFrame(0, 0)
    expect(() => applyPresetToFrames(store, 'missing')).toThrow('未知风格预设')
  })
})
