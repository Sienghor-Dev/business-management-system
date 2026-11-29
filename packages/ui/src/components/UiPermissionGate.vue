<script setup lang="ts">
import { computed } from 'vue';
import { useUiConfig } from '../composables/config';
/** Renders content only if the user holds any of the permissions (UX only — the API enforces it). */
const props = defineProps<{ permission: string | string[] }>();
const ui = useUiConfig();
const allowed = computed(() => ui.can(props.permission));
</script>
<template>
  <slot v-if="allowed" />
  <slot v-else name="fallback" />
</template>
