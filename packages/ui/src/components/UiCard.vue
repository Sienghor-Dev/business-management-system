<script setup lang="ts">
withDefaults(defineProps<{ title?: string; description?: string; padded?: boolean; flush?: boolean }>(), { padded: true });
</script>
<template>
  <section class="ui-card card" :class="{ padded, flush }">
    <header v-if="title || $slots.actions || $slots.header" class="card__head">
      <slot name="header">
        <div>
          <h3 class="card__title">{{ title }}</h3>
          <p v-if="description" class="card__desc">{{ description }}</p>
        </div>
      </slot>
      <div v-if="$slots.actions" class="card__actions"><slot name="actions" /></div>
    </header>
    <div class="card__body"><slot /></div>
    <footer v-if="$slots.footer" class="card__foot"><slot name="footer" /></footer>
  </section>
</template>
<style scoped>
.card { display: flex; flex-direction: column; min-width: 0; }
.card__head { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--space-3); padding: var(--space-4) var(--space-5) 0; }
.card__title { font-size: var(--text-md); }
.card__desc { margin-top: 2px; color: var(--text-muted); font-size: var(--text-sm); }
.card__actions { display: flex; gap: var(--space-2); flex-shrink: 0; flex-wrap: wrap; justify-content: flex-end; }
/* Phones: header actions go under the title and wrap, instead of pushing the page wider than the screen. */
@media (max-width: 640px) {
  .card__head { flex-wrap: wrap; }
  .card__actions { flex-shrink: 1; justify-content: flex-start; width: 100%; }
}
.padded .card__body { padding: var(--space-4) var(--space-5) var(--space-5); }
.flush .card__body { padding: 0; }
.flush .card__head { padding-bottom: var(--space-4); border-bottom: 1px solid var(--border); }
.card__foot { padding: var(--space-3) var(--space-5); border-top: 1px solid var(--border); background: var(--surface-sunken); border-radius: 0 0 var(--radius-lg) var(--radius-lg); }
</style>
