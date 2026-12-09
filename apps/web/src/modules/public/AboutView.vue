<script setup lang="ts">
import PublicPage from './PublicPage.vue';
import { CONTACT_EMAIL } from './contact';
</script>

<template>
  <PublicPage>
    <h1>Business Management System</h1>
    <p class="lead">Stock, sales and accounting for small shops and restaurants in Cambodia, in US dollars and riel.</p>

    <h2>What it does</h2>
    <ul>
      <li>Point of sale with cash in dollars and riel, receipts, tables and kitchen tickets.</li>
      <li>Products, stock counts, transfers and low-stock alerts.</li>
      <li>Customers and loyalty, purchases, expenses and bookkeeping.</li>
      <li>Payroll with Cambodian tax and NSSF contributions.</li>
      <li>Staff accounts with roles, so each person sees only what their job needs.</li>
    </ul>

    <h2>Plans</h2>
    <p>Free to start. Pro ($9 a month) adds every feature. Multi-branch ($19 a month) adds unlimited branches.</p>

    <h2>Signing in</h2>
    <p>Owners and staff sign in with an email and password, or with their Google account. Google sign-in only shares your name, email address and profile picture with us. See the <RouterLink to="/privacy">privacy policy</RouterLink>.</p>

    <p class="cta">
      <RouterLink to="/register">Create a free business account</RouterLink> ·
      <RouterLink to="/login">Sign in</RouterLink>
    </p>
    <p class="muted">Questions: <a :href="`mailto:${CONTACT_EMAIL}`">{{ CONTACT_EMAIL }}</a></p>
  </PublicPage>
</template>

<style scoped>
.lead { font-size: var(--text-lg); color: var(--text-muted); }
.cta { margin-top: var(--space-8); font-weight: var(--weight-semibold); }
</style>
