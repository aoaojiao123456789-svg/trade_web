<script setup lang="ts">
import { computed, ref } from 'vue'
import { MIN_DATE, toUtcDate, utcDaysAgo } from '@/utils/format'

defineProps<{ loading?: boolean }>()
const emit = defineEmits<{ search: [] }>()

const symbol = defineModel<string>('symbol', { required: true })
const startDate = defineModel<string>('startDate', { required: true })
const endDate = defineModel<string>('endDate', { required: true })

const presets = [
  { label: '近7天', days: 7 },
  { label: '近30天', days: 30 },
  { label: '近90天', days: 90 },
  { label: '全部', days: 0 },
]
const activePreset = ref<number | null>(null)
const today = computed(() => toUtcDate(Date.now()))

function applyPreset(days: number) {
  activePreset.value = days
  const start = days === 0 ? MIN_DATE : utcDaysAgo(days - 1)
  startDate.value = start < MIN_DATE ? MIN_DATE : start
  endDate.value = today.value
  emit('search')
}

function onDateChange() {
  activePreset.value = null
  emit('search')
}

defineExpose({ applyPreset })
</script>

<template>
  <header class="toolbar">
    <div class="field">
      <label for="symbol">交易对</label>
      <input
        id="symbol"
        v-model="symbol"
        class="input symbol"
        spellcheck="false"
        @change="emit('search')"
      />
    </div>
    <div class="field">
      <label for="start">开始日期</label>
      <input
        id="start"
        v-model="startDate"
        class="input"
        type="date"
        :min="MIN_DATE"
        :max="endDate || today"
        @change="onDateChange"
      />
    </div>
    <div class="field">
      <label for="end">结束日期</label>
      <input
        id="end"
        v-model="endDate"
        class="input"
        type="date"
        :min="startDate || MIN_DATE"
        :max="today"
        @change="onDateChange"
      />
    </div>
    <slot />
    <div class="presets" role="group" aria-label="快捷时间段">
      <button
        v-for="p in presets"
        :key="p.days"
        type="button"
        class="preset"
        :class="{ active: activePreset === p.days }"
        @click="applyPreset(p.days)"
      >
        {{ p.label }}
      </button>
    </div>
    <button type="button" class="refresh" :disabled="loading" @click="emit('search')">
      {{ loading ? '加载中…' : '刷新' }}
    </button>
  </header>
</template>

<style scoped>
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 12px;
}
.field,
.toolbar :slotted(.field) {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.field label,
.toolbar :slotted(label) {
  font-size: 12px;
  color: var(--text-muted);
}
.input,
.toolbar :slotted(.input) {
  height: 34px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--text);
  font: inherit;
  color-scheme: light dark;
}
.input.symbol {
  width: 120px;
  text-transform: uppercase;
}
.presets {
  display: flex;
  border: 1px solid var(--border);
  border-radius: 6px;
  overflow: hidden;
}
.preset,
.refresh {
  height: 34px;
  padding: 0 12px;
  border: none;
  background: var(--surface);
  color: var(--text);
  font: inherit;
  cursor: pointer;
}
.preset + .preset {
  border-left: 1px solid var(--border);
}
.preset.active {
  background: var(--accent);
  color: #fff;
}
.refresh {
  border: 1px solid var(--border);
  border-radius: 6px;
}
.refresh:disabled {
  opacity: 0.6;
  cursor: default;
}
</style>
