<script setup lang="ts">
import { colorMode } from '@/app/theme';
import { UiThemeSwitcher } from '@bms/ui';
</script>

<template>
  <div class="public">
    <header class="public__top">
      <RouterLink to="/about" class="public__brand">Business Management System</RouterLink>
      <nav class="public__nav" aria-label="Site">
        <RouterLink to="/about">About</RouterLink>
        <RouterLink to="/privacy">Privacy</RouterLink>
        <RouterLink to="/login">Sign in</RouterLink>
        <UiThemeSwitcher v-model="colorMode" />
      </nav>
    </header>
    <main class="public__main"><slot /></main>
  </div>
</template>

<style scoped>
.public { min-height: 100vh; min-height: 100dvh; display: flex; flex-direction: column; }
.public__top { display: flex; align-items: center; justify-content: space-between; gap: var(--space-4); flex-wrap: wrap; padding: var(--space-4) var(--space-6); border-bottom: 1px solid var(--border); }
.public__brand { font-weight: var(--weight-semibold); color: inherit; text-decoration: none; }
/* Wraps on phones: the links stay on one line each and the theme switcher drops below, instead of overflowing. */
.public__nav { display: flex; align-items: center; gap: var(--space-2) var(--space-4); flex-wrap: wrap; font-size: var(--text-sm); }
.public__nav a { white-space: nowrap; }
.public__main { width: 100%; max-width: 760px; margin: 0 auto; padding: var(--space-10) var(--space-6) var(--space-16); line-height: 1.6; }
.public__main :deep(h1) { font-size: var(--text-3xl); letter-spacing: -0.03em; margin-bottom: var(--space-2); }
.public__main :deep(h2) { font-size: var(--text-xl); margin: var(--space-8) 0 var(--space-2); }
.public__main :deep(p), .public__main :deep(ul) { margin: 0 0 var(--space-3); }
.public__main :deep(ul) { padding-left: var(--space-6); }
.public__main :deep(li) { margin-bottom: var(--space-1); }
@media (max-width: 720px) { .public__top, .public__main { padding-left: var(--space-4); padding-right: var(--space-4); } }
</style>
