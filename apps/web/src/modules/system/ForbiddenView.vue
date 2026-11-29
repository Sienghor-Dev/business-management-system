<script setup lang="ts">
import { ShieldOff } from 'lucide-vue-next';
import { UiEmptyState } from '@bms/ui';
</script>
<template>
  <div class="page"><UiEmptyState :icon="ShieldOff" title="You don't have access to this page" description="Ask your business owner or administrator to give your role the required permission."><RouterLink to="/" class="ui-btn">Go home</RouterLink></UiEmptyState></div>
</template>
