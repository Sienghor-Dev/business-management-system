# UX/UI design system

## Principles

Premium, calm, dense-but-readable business UI for long working sessions. No raster imagery — every visual is CSS, inline SVG or Lucide icons. Motion explains change (drawers slide, toasts stack, tab indicators glide) and never decorates data-heavy screens. `prefers-reduced-motion` disables animation globally (CSS) and in motion-v (`MotionConfig reduced-motion="user"`).

## Tokens (`packages/design-tokens`)

* `tokens.css` — type scale (Inter Variable + Khmer system fallbacks), spacing (4-px grid), radii, shadows, z-layers, motion durations/easing, and light-theme defaults for first paint.
* `theme.ts` — `themeVariables(config, mode)` turns a business theme `{ primary, accent, neutral, radius, density }` into ~80 CSS variables for light or dark mode. Palettes are generated in **OKLCH** (perceptually even 50–950 ramps). Interactive colors are *chosen*, not assumed: `--primary` is the first shade that gives ≥ 4.5:1 with its label; `--primary-text` the first shade with ≥ 4.5:1 on the surface. Tests assert AA for arbitrary brand colors (yellow, cyan, lime…) in both modes.
* Dark mode is designed (its own surface and text steps), not inverted.
* Density (`comfortable`/`compact`) changes control and row heights through variables.

Business admins set branding in Settings → Branding (live preview, contrast warnings). Each member's light/dark/system preference is saved per business and restored on login; a pre-paint script avoids theme flash.

## Components (`packages/ui`)

Layout: `UiSidebar`, `UiTopNavigation`, `UiBreadcrumb`, `UiPageHeader`, `UiCard`.
Data: `UiDataTable` (sortable, keyboard-activatable rows, skeletons, responsive column hiding), `UiPagination`, `UiFilterPanel` (collapses on mobile), `UiSearchInput` (debounced, `/` hotkey), `UiMetricCard` + `UiAnimatedNumber`, `UiBarChart` (single-series, hover tooltips, screen-reader table), `UiStatusBadge` (shared status→tone vocabulary), `UiEmptyState`, `UiSkeleton`.
Forms: `UiFormField` (label/hint/error wiring, a11y ids), `UiTextInput`, `UiTextarea`, `UiNumberInput`, `UiCurrencyInput` (exact decimal strings, currency affixes), `UiDatePicker`, `UiSelect`, `UiCheckbox`, `UiSwitch`, `UiThemeSwitcher`.
Overlays & feedback: `UiModal`, `UiDrawer` (focus trap, Escape, scroll lock, focus restore), `UiConfirmHost` + `useConfirm()` (promise-based, optional required reason for audited actions), `UiToastViewport` + `useToast()`, `UiDropdown` (keyboard navigation), `UiTabs` (animated indicator), `UiAlert`.
Access: `UiPermissionGate`, `UiFeatureGate` (upgrade prompt or read-only notice).

The library is router- and store-agnostic: the app provides `UI_CONFIG` (`linkComponent`, `can`, `feature`, `onUpgrade`).

## Patterns

* Page = `UiPageHeader` (title, description, breadcrumbs, primary actions right-aligned) + cards.
* Create/edit = right `UiDrawer`; short forms = `UiModal`; destructive/audited actions = `useConfirm({ requireReason })`.
* Lists = card with `UiFilterPanel` + `UiDataTable` + `UiPagination`; every list has an empty state with the next action.
* Numbers right-aligned with tabular figures; positive/negative stock deltas colored with sign; money formatted by currency minor units (KHR 0 dp, USD 2 dp).
* Locked modules appear in navigation with a lock and lead to an upgrade explanation, never to a broken page.
