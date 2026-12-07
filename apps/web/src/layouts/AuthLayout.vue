<script setup lang="ts">
import { colorMode } from '@/app/theme';
import { UiThemeSwitcher } from '@bms/ui';
</script>
<template>
  <div class="auth">
    <div class="auth__art" aria-hidden="true">
      <svg viewBox="0 0 600 600" class="auth__svg">
        <defs>
          <linearGradient id="ag" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="var(--primary-400)" /><stop offset="1" stop-color="var(--accent-400)" /></linearGradient>
          <pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse"><path d="M32 0H0V32" fill="none" stroke="currentColor" stroke-opacity="0.08" /></pattern>
        </defs>
        <rect width="600" height="600" fill="url(#grid)" />
        <circle class="auth__orb" cx="420" cy="170" r="150" fill="url(#ag)" opacity="0.22" />
        <circle class="auth__orb auth__orb--2" cx="170" cy="430" r="110" fill="url(#ag)" opacity="0.16" />
        <g transform="translate(120 170)" fill="none" stroke="url(#ag)" stroke-width="2.5" stroke-linecap="round">
          <rect x="0" y="0" width="360" height="230" rx="22" stroke-opacity="0.65" />
          <path class="auth__line" pathLength="1" d="M30 180 L95 128 L150 150 L220 82 L285 104 L330 52" stroke-width="4" />
          <path d="M30 205 H330" stroke-opacity="0.35" />
        </g>
      </svg>
      <div class="auth__pitch">
        <p class="auth__kicker">Modular business platform</p>
        <h2>Stock, sales and accounting that grow with you.</h2>
        <p>Start free with stock management and point of sale. Add Finance & Accounting the moment you need it — no migration, ever.</p>
      </div>
    </div>
    <main class="auth__main">
      <div class="auth__top"><UiThemeSwitcher v-model="colorMode" /></div>
      <div class="auth__card"><slot /></div>
    </main>
  </div>
</template>
<style scoped>
.auth { min-height: 100vh; min-height: 100dvh; display: grid; grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr); }
.auth__art { position: relative; overflow: hidden; background: linear-gradient(160deg, var(--neutral-900), var(--neutral-950)); color: #fff; display: flex; flex-direction: column; justify-content: flex-end; padding: var(--space-12); }
.auth__svg { position: absolute; inset: 0; width: 100%; height: 100%; color: #fff; }
.auth__pitch { position: relative; max-width: 460px; animation: ui-rise 700ms var(--ease-out) 200ms backwards; }
/* The chart line draws itself, the orbs drift: a quiet sign of life on the sign-in screen. */
.auth__line { stroke-dasharray: 1; stroke-dashoffset: 1; animation: auth-draw 1600ms var(--ease-out) 300ms forwards; }
@keyframes auth-draw { to { stroke-dashoffset: 0; } }
.auth__orb { transform-box: fill-box; transform-origin: center; animation: auth-drift 14s ease-in-out infinite alternate; }
.auth__orb--2 { animation-duration: 18s; animation-direction: alternate-reverse; }
@keyframes auth-drift { from { transform: translate(0, 0) scale(1); } to { transform: translate(-18px, 14px) scale(1.06); } }
.auth__card > :deep(*) { animation: ui-rise 480ms var(--ease-out) backwards; }
.auth__kicker { text-transform: uppercase; letter-spacing: 0.12em; font-size: var(--text-xs); color: var(--primary-200); font-weight: var(--weight-semibold); margin-bottom: var(--space-3); }
.auth__pitch h2 { font-size: var(--text-3xl); letter-spacing: -0.03em; margin-bottom: var(--space-3); }
.auth__pitch p:last-child { color: var(--neutral-300); }
.auth__main { display: flex; flex-direction: column; padding: calc(var(--space-6) + env(safe-area-inset-top)) calc(var(--space-6) + env(safe-area-inset-right)) calc(var(--space-6) + env(safe-area-inset-bottom)) calc(var(--space-6) + env(safe-area-inset-left)); }
@media (max-width: 720px) { .auth__main { padding-left: calc(var(--space-4) + env(safe-area-inset-left)); padding-right: calc(var(--space-4) + env(safe-area-inset-right)); } }
.auth__top { display: flex; justify-content: flex-end; }
.auth__card { flex: 1; display: flex; align-items: center; justify-content: center; }
.auth__card > :deep(*) { width: 100%; max-width: 420px; }
@media (max-width: 960px) { .auth { grid-template-columns: minmax(0, 1fr); } .auth__art { display: none; } }
</style>
