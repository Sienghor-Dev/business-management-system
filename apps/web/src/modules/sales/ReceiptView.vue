<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { Printer } from 'lucide-vue-next';
import ReceiptPanel from './ReceiptPanel.vue';
const route = useRoute();
const print = () => window.print();
const panel = ref<{ loaded: boolean } | null>(null);
onMounted(() => {
  if (route.query.print) watch(() => panel.value?.loaded, (v) => v && setTimeout(() => window.print(), 150), { immediate: true });
});
</script>
<template>
  <div class="receipt-page">
    <div class="no-print bar"><button type="button" class="ui-btn ui-btn--primary" @click="print"><Printer /> Print</button></div>
    <ReceiptPanel ref="panel" :sale-id="String(route.params.id)" />
  </div>
</template>
<style scoped>
.receipt-page { padding: var(--space-8) var(--space-4); }
.bar { display: flex; justify-content: center; margin-bottom: var(--space-4); }
@media print { .receipt-page { padding: 0; } }
</style>
