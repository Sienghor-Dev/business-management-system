<script setup lang="ts">
const model = defineModel<string | null | undefined>();
defineProps<{ invalid?: boolean; rows?: number }>();
</script>
<template>
  <textarea class="ui-control" :rows="rows ?? 3" :value="model ?? ''" :aria-invalid="invalid || undefined" @input="model = ($event.target as HTMLTextAreaElement).value" />
</template>
