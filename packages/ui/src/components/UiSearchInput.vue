<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Search, X } from 'lucide-vue-next';
import { isTouch } from '../composables/overlay';
/** Debounced search box. Press "/" anywhere to focus it (when `hotkey` is set). */
const model = defineModel<string>({ default: '' });
const props = withDefaults(defineProps<{ placeholder?: string; debounce?: number; hotkey?: boolean; autofocus?: boolean }>(), { placeholder: 'Search…', debounce: 250 });
const text = ref(model.value);
const input = ref<HTMLInputElement | null>(null);
let timer: ReturnType<typeof setTimeout> | undefined;
watch(text, (v) => {
  clearTimeout(timer);
  timer = setTimeout(() => (model.value = v.trim()), props.debounce);
});
watch(model, (v) => {
  if (v !== text.value.trim()) text.value = v;
});
function onKey(e: KeyboardEvent) {
  if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement).tagName)) {
    e.preventDefault();
    input.value?.focus();
  }
}
onMounted(() => {
  if (props.hotkey) window.addEventListener('keydown', onKey);
  // Not on touch screens: the keyboard would cover the page before the user asked for it.
  if (props.autofocus && !isTouch()) input.value?.focus();
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey);
  clearTimeout(timer);
});
defineExpose({ focus: () => input.value?.focus() });
</script>
<template>
  <div class="ui-control search">
    <Search class="search__icon" aria-hidden="true" />
    <input ref="input" v-model="text" type="search" :placeholder="placeholder" class="search__el" :aria-label="placeholder" />
    <button v-if="text" type="button" class="search__clear" aria-label="Clear search" @click="text = ''; model = ''"><X /></button>
    <kbd v-else-if="hotkey" class="search__kbd">/</kbd>
  </div>
</template>
<style scoped>
.search { display: flex; align-items: center; gap: var(--space-2); padding: 0 var(--space-3); }
.search__icon { width: 16px; height: 16px; color: var(--text-subtle); flex-shrink: 0; }
.search__el { flex: 1; min-width: 0; height: 100%; border: 0; outline: 0; background: transparent; }
.search__el::-webkit-search-cancel-button { display: none; }
.search__clear { display: grid; place-items: center; width: 22px; height: 22px; border: 0; border-radius: 99px; background: var(--surface-sunken); color: var(--text-muted); cursor: pointer; }
.search__clear svg { width: 12px; height: 12px; }
.search__kbd { font-family: var(--font-mono); font-size: 11px; padding: 1px 6px; border-radius: 4px; border: 1px solid var(--border); color: var(--text-subtle); background: var(--surface-sunken); }
@media (pointer: coarse) { .search__kbd { display: none; } }
</style>
