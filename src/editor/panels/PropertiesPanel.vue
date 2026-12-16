<script setup lang="ts">
import { computed } from 'vue'
import { useEditorStore, type AlignMode } from '@/editor/core/store'
import { registry, type PropField as PropFieldDef } from '@/editor/core/registry'
import PropField from '@/editor/components/PropField.vue'
import IconColorControl from '@/editor/panels/IconColorControl.vue'

const store = useEditorStore()

const node = computed(() => store.selectedNode)
const frame = computed(() => store.activeFrame)
const def = computed(() => (node.value ? registry.get(node.value.type) : undefined))
const selectionCount = computed(() => store.selectedIds.length)

const appearanceFields: PropFieldDef[] = [
  { key: 'background', label: '填充', type: 'color' },
  { key: 'border', label: '边框', type: 'text', placeholder: '1px solid #cbd5e1' },
  { key: 'borderRadius', label: '圆角', type: 'text', placeholder: '8px' },
  { key: 'color', label: '文字颜色', type: 'color' },
  { key: 'fontSize', label: '字号', type: 'text', placeholder: '14px' },
  {
    key: 'fontWeight',
    label: '字重',
    type: 'select',
    options: [
      { label: '常规', value: '400' },
      { label: '中等', value: '500' },
      { label: '加粗', value: '600' }
    ]
  },
  {
    key: 'textAlign',
    label: '对齐',
    type: 'select',
    options: [
      { label: '左对齐', value: 'left' },
      { label: '居中', value: 'center' },
      { label: '右对齐', value: 'right' }
    ]
  },
  { key: 'opacity', label: '透明度', type: 'number', min: 0, max: 1, step: 0.1 },
  { key: 'boxShadow', label: '阴影', type: 'text', placeholder: '0 2px 8px rgba(0,0,0,.1)' }
]

function commitGeometry(key: 'x' | 'y' | 'w' | 'h' | 'rotation', value: number) {
  const current = node.value
  if (!current) return
  store.mutate(() => store.updateNodeGeometry(current.id, { [key]: value }))
}

function commitStyle(key: string, value: string | number) {
  const current = node.value
  if (!current) return
  store.mutate(() => store.updateNodeStyle(current.id, { [key]: value }))
}

function commitProp(key: string, value: unknown) {
  const current = node.value
  if (!current) return
  store.mutate(() => store.updateNodeProps(current.id, { [key]: value }))
}

function onGeometryInput(key: 'x' | 'y' | 'w' | 'h' | 'rotation', event: Event) {
  const parsed = Number((event.target as HTMLInputElement).value)
  commitGeometry(key, Number.isFinite(parsed) ? parsed : 0)
}

function commitFrame(patch: { name?: string; w?: number; h?: number; background?: string }) {
  const current = frame.value
  if (!current) return
  store.mutate(() => store.updateFrame(current.id, patch))
}

function onFrameName(event: Event) {
  const value = (event.target as HTMLInputElement).value.trim()
  if (value) commitFrame({ name: value })
}

function onFrameSize(key: 'w' | 'h', event: Event) {
  const parsed = Number((event.target as HTMLInputElement).value)
  commitFrame({ [key]: Number.isFinite(parsed) ? Math.max(40, parsed) : 100 })
}

function onFrameBackground(event: Event) {
  commitFrame({ background: (event.target as HTMLInputElement).value })
}

function onLayer(direction: 'front' | 'back' | 'up' | 'down') {
  const current = node.value
  if (!current) return
  store.mutate(() => store.reorderNode(current.id, direction))
}

function onAlign(mode: AlignMode) {
  store.alignSelection(mode)
}

function onProjectCss(event: Event) {
  const value = (event.target as HTMLTextAreaElement).value
  store.mutate(() => store.setProjectCss(value))
}
</script>

<template>
  <div class="panel properties">
    <template v-if="!node">
      <p v-if="!frame" class="panel-empty">选中画布中的组件后，可在此编辑属性</p>
      <section v-else class="prop-section">
        <h4>页面设置</h4>
        <label class="field">
          <span class="field__label">名称</span>
          <input class="field__control" :value="frame.name" @change="onFrameName" />
        </label>
        <div class="prop-grid">
          <label>宽<input type="number" :value="frame.w" @change="onFrameSize('w', $event)" /></label>
          <label>高<input type="number" :value="frame.h" @change="onFrameSize('h', $event)" /></label>
        </div>
        <label class="field">
          <span class="field__label">背景</span>
          <input class="field__control field__control--color" type="color" :value="frame.background" @input="onFrameBackground" />
        </label>
      </section>
      <section class="prop-section">
        <h4>项目 CSS</h4>
        <textarea
          class="field__control project-css-input"
          rows="8"
          placeholder=".pm-frame[data-frame-id=&quot;...&quot;] { background-image: linear-gradient(...); }"
          :value="store.project.customCss ?? ''"
          @change="onProjectCss"
        ></textarea>
        <p class="project-css-hint">
          作用于全部页面和导出 HTML。建议使用 .pm-frame、[data-frame-id]、[data-pm-id] 选择器，避免影响编辑器界面。
        </p>
      </section>
    </template>

    <template v-else>
      <section class="prop-section">
        <h4>几何</h4>
        <div class="prop-grid">
          <label>X<input type="number" :value="node.x" @change="onGeometryInput('x', $event)" /></label>
          <label>Y<input type="number" :value="node.y" @change="onGeometryInput('y', $event)" /></label>
          <label>宽<input type="number" :value="node.w" @change="onGeometryInput('w', $event)" /></label>
          <label>高<input type="number" :value="node.h" @change="onGeometryInput('h', $event)" /></label>
          <label>旋转<input type="number" :value="node.rotation ?? 0" @change="onGeometryInput('rotation', $event)" /></label>
        </div>
        <div class="prop-layer">
          <button @click="onLayer('back')">置底</button>
          <button @click="onLayer('down')">下移</button>
          <button @click="onLayer('up')">上移</button>
          <button @click="onLayer('front')">置顶</button>
        </div>
      </section>

      <section v-if="selectionCount === 1" class="prop-section">
        <h4>对齐（相对页面）</h4>
        <div class="prop-layer">
          <button title="左对齐" @click="onAlign('left')">左</button>
          <button title="垂直居中" @click="onAlign('hcenter')">垂直</button>
          <button title="右对齐" @click="onAlign('right')">右</button>
        </div>
        <div class="prop-layer">
          <button title="顶对齐" @click="onAlign('top')">上</button>
          <button title="水平居中" @click="onAlign('vcenter')">水平</button>
          <button title="底对齐" @click="onAlign('bottom')">下</button>
        </div>
      </section>

      <section class="prop-section">
        <h4>外观</h4>
        <prop-field
          v-for="field in appearanceFields"
          :key="field.key"
          :field="field"
          :value="node.style[field.key]"
          @update="commitStyle(field.key, $event as string | number)"
        />
      </section>

      <section v-if="node.type === 'pm-custom'" class="prop-section">
        <h4>图标颜色</h4>
        <icon-color-control :node="node" />
      </section>

      <section v-if="def && def.propSchema.length" class="prop-section">
        <h4>组件属性</h4>
        <prop-field
          v-for="field in def.propSchema"
          :key="field.key"
          :field="field"
          :value="node.props[field.key]"
          @update="commitProp(field.key, $event)"
        />
      </section>
    </template>
  </div>
</template>
