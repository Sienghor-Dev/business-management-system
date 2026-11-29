<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { MODULES } from '@bms/contracts';
import { UiFeatureGate, UiPageHeader } from '@bms/ui';
const route = useRoute();
const feature = computed(() => String(route.query.feature ?? ''));
const mod = computed(() => MODULES.find((m) => m.features.some((f) => f.code === feature.value)));
const name = computed(() => mod.value?.features.find((f) => f.code === feature.value)?.name ?? 'This feature');
</script>
<template>
  <div class="page page--narrow">
    <UiPageHeader :title="name" :description="mod?.name" />
    <UiFeatureGate :feature="feature" level="write" :title="`${name} is part of ${mod?.name ?? 'a paid module'}`" :description="`${mod?.description ?? ''} Add it to your subscription — your existing products, stock and sales stay exactly as they are.`">
      <p class="muted">You already have access. <RouterLink :to="String(route.query.from ?? '/')">Continue</RouterLink></p>
    </UiFeatureGate>
  </div>
</template>
