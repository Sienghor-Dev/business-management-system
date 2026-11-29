<script setup lang="ts">
import { Compass } from 'lucide-vue-next';
import { UiEmptyState } from '@bms/ui';
</script>
<template>
  <div class="page"><UiEmptyState :icon="Compass" title="Page not found" description="The page you are looking for doesn't exist or has moved."><RouterLink to="/" class="ui-btn ui-btn--primary">Back to dashboard</RouterLink></UiEmptyState></div>
</template>
