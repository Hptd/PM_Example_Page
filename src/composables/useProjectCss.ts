import { onBeforeUnmount, watch } from 'vue'
import { useEditorStore } from '@/editor/core/store'

const STYLE_ID = 'pm-project-custom-css'

export function useProjectCss(): void {
  const store = useEditorStore()
  let styleEl: HTMLStyleElement | null = null

  function apply(css: string) {
    if (!css.trim()) {
      styleEl?.remove()
      styleEl = null
      return
    }
    if (!styleEl) {
      styleEl = document.createElement('style')
      styleEl.id = STYLE_ID
      document.head.appendChild(styleEl)
    }
    styleEl.textContent = css
  }

  watch(() => store.project.customCss ?? '', apply, { immediate: true })
  onBeforeUnmount(() => {
    styleEl?.remove()
    styleEl = null
  })
}
