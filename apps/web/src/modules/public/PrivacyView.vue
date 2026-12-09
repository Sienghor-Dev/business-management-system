<script setup lang="ts">
import PublicPage from './PublicPage.vue';
import { CONTACT_EMAIL, PRIVACY_UPDATED } from './contact';
</script>

<template>
  <PublicPage>
    <h1>Privacy policy</h1>
    <p class="muted">Last updated {{ PRIVACY_UPDATED }}</p>
    <p>
      This policy explains what Business Management System ("we") collects when you use the app, why, and what you can do about it.
      We do not sell your data and we do not show ads.
    </p>

    <h2>What we collect</h2>
    <ul>
      <li><strong>Your account:</strong> your name, email address and password. Passwords are stored only as a secure hash.</li>
      <li><strong>Google sign-in:</strong> if you choose Continue with Google, Google shares your name, email address, profile picture and Google account ID. Google also returns sign-in tokens, which are stored with your account. We ask for nothing else and do not use them to reach any other Google data.</li>
      <li><strong>Sessions:</strong> when you sign in we record your IP address and browser type, to keep your session safe. A session lasts up to 7 days.</li>
      <li><strong>Your business data:</strong> what you and your staff enter, such as products, stock, sales, customers, suppliers, accounts, employees and payroll. This data belongs to your business.</li>
      <li><strong>An activity log:</strong> who changed what and when, so owners can review changes.</li>
    </ul>

    <h2>How we use it</h2>
    <ul>
      <li>To sign you in and keep your account and business secure.</li>
      <li>To run the features you use, such as sales, stock, accounting and payroll.</li>
      <li>To find and fix errors.</li>
    </ul>
    <p>
      Our use of information received from Google APIs follows the
      <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noopener">Google API Services User Data Policy</a>,
      including the Limited Use requirements.
    </p>

    <h2>Who can see it</h2>
    <ul>
      <li>People in your business see only what their role allows. The owner decides the roles.</li>
      <li>Businesses cannot see each other's data.</li>
      <li>We look at your data only to support you or keep the service running.</li>
    </ul>

    <h2>Where it is stored</h2>
    <p>
      The app runs on Cloudflare. Data is stored in a PostgreSQL database run by Neon in Singapore.
      Error reports may be sent to Sentry, after passwords, tokens, salaries, bank details and PINs are removed.
    </p>

    <h2>On your device</h2>
    <p>
      We use one sign-in cookie. The browser also keeps your settings and, if you sell offline, the sales waiting to sync.
      We use no advertising or tracking cookies.
    </p>

    <h2>Keeping and deleting data</h2>
    <p>
      We keep your data while your account or business is active. Accounting and payroll records may need to be kept for the period the law requires.
      To delete your account or your business data, write to us. We will reply within 30 days.
    </p>

    <h2>Contact</h2>
    <p>Questions or requests: <a :href="`mailto:${CONTACT_EMAIL}`">{{ CONTACT_EMAIL }}</a></p>
    <p>If this policy changes, we will update the date at the top of this page.</p>
  </PublicPage>
</template>
