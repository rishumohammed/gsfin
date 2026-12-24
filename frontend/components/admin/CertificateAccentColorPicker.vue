<template>
  <div class="accent-picker-wrap">
    <div class="accent-input-row">
      <input
        type="color"
        :value="displayHex"
        class="accent-color-native"
        title="Pick certificate ribbon color"
        @input="onColorInput($event)"
      />
      <input
        :value="modelValue || ''"
        type="text"
        :placeholder="`Default (${defaultColor})`"
        maxlength="7"
        class="accent-hex-input"
        @input="onTextInput($event)"
      />
      <button
        v-if="allowReset && modelValue && modelValue.toUpperCase() !== defaultColor.toUpperCase()"
        type="button"
        class="accent-reset-btn"
        title="Reset to default"
        @click="$emit('update:modelValue', '')"
      >
        Reset
      </button>
    </div>

    <div class="accent-swatch-row">
      <button
        v-for="preset in presets"
        :key="preset.hex"
        type="button"
        class="accent-swatch-btn"
        :class="{ active: isPresetActive(preset.hex) }"
        :style="{ backgroundColor: preset.hex }"
        :title="`${preset.label} (${preset.hex})`"
        @click="$emit('update:modelValue', preset.hex)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';

const props = withDefaults(defineProps<{
  modelValue?: string | null;
  defaultColor?: string;
  allowReset?: boolean;
}>(), {
  modelValue: '',
  defaultColor: '#8DC63F',
  allowReset: true,
});

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void;
}>();

const presets = [
  { label: 'Default Green', hex: '#8DC63F' },
  { label: 'GSFIN Red', hex: '#E31B23' },
  { label: 'Royal Blue', hex: '#2563EB' },
  { label: 'Emerald', hex: '#059669' },
  { label: 'Amber Gold', hex: '#D97706' },
  { label: 'Deep Teal', hex: '#0D9488' },
  { label: 'Slate Navy', hex: '#0F172A' },
];

const displayHex = computed(() => {
  const val = String(props.modelValue || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(val) ? val : props.defaultColor;
});

function isPresetActive(hex: string): boolean {
  const current = String(props.modelValue || '').trim().toUpperCase();
  if (!current) return hex.toUpperCase() === props.defaultColor.toUpperCase();
  return current === hex.toUpperCase();
}

function onColorInput(e: Event) {
  const val = (e.target as HTMLInputElement).value.toUpperCase();
  emit('update:modelValue', val);
}

function onTextInput(e: Event) {
  let val = (e.target as HTMLInputElement).value.trim().toUpperCase();
  if (val && !val.startsWith('#')) val = `#${val}`;
  emit('update:modelValue', val);
}
</script>

<style scoped>
.accent-picker-wrap {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.accent-input-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.accent-color-native {
  width: 42px;
  height: 40px;
  padding: 2px;
  border-radius: 10px;
  border: 1px solid rgba(15, 23, 42, 0.14);
  background: #FFFFFF;
  cursor: pointer;
  flex-shrink: 0;
}

.accent-hex-input {
  flex: 1;
  min-width: 0;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid rgba(15, 23, 42, 0.12);
  background: #F8FAFC;
  font-family: 'JetBrains Mono', monospace;
  font-size: 0.85rem;
  color: #0F172A;
  outline: none;
  box-sizing: border-box;
}

.accent-hex-input:focus {
  border-color: #E31B23;
  background: #FFFFFF;
}

.accent-reset-btn {
  padding: 8px 12px;
  border-radius: 10px;
  border: 1px solid rgba(15, 23, 42, 0.12);
  background: #FFFFFF;
  color: #475569;
  font-size: 0.78rem;
  font-weight: 600;
  cursor: pointer;
  flex-shrink: 0;
}

.accent-reset-btn:hover {
  border-color: #E31B23;
  color: #E31B23;
}

.accent-swatch-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.accent-swatch-btn {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  border: 2px solid #FFFFFF;
  box-shadow: 0 0 0 1px rgba(15, 23, 42, 0.18);
  cursor: pointer;
  transition: transform 0.15s ease, box-shadow 0.15s ease;
}

.accent-swatch-btn:hover {
  transform: scale(1.1);
}

.accent-swatch-btn.active {
  box-shadow: 0 0 0 2px #0F172A;
  transform: scale(1.1);
}
</style>

