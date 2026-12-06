import { createApp } from 'vue';
import { createPinia } from 'pinia';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { RouterLink } from 'vue-router';
import '@fontsource-variable/inter';
import '@bms/design-tokens/tokens.css';
import { UI_CONFIG } from '@bms/ui';
import App from './App.vue';
import { router } from './router';
import { useSession } from './app/session';
import { setApiHandlers, ApiError } from './app/api';
import { initTheme } from './app/theme';
import { initMonitoring } from './app/monitoring';
import './styles/app.css';

const app = createApp(App);
// Error monitoring before anything else can fail (no-op without VITE_SENTRY_DSN).
initMonitoring(app, router);
const pinia = createPinia();
app.use(pinia);
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: true,
      retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
    },
  },
});
app.use(VueQueryPlugin, { queryClient });
app.use(router);

const session = useSession();
app.provide(UI_CONFIG, {
  linkComponent: RouterLink,
  can: (p) => session.can(p),
  feature: (f) => session.feature(f),
  onUpgrade: (feature) => router.push({ path: '/settings/subscription', query: { feature } }),
});
setApiHandlers({
  unauthenticated: () => {
    session.user = null;
    if (!router.currentRoute.value.meta.public) router.push({ path: '/login', query: { redirect: router.currentRoute.value.fullPath } });
  },
  passwordChange: () => router.push('/change-password'),
});

initTheme();
app.mount('#app');
