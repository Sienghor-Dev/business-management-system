<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { UiAlert, UiButton, UiModal, UiSpinner } from '@bms/ui';
import { cameraError, getDetector, scanFeedback } from './camera-scan';

/**
 * Scan barcodes with the camera. `continuous` (the till) keeps reading, one item after another, until Done;
 * otherwise the first code read closes it (filling a product's barcode).
 */
const open = defineModel<boolean>('open', { required: true });
const props = withDefaults(defineProps<{ title?: string; continuous?: boolean }>(), { title: 'Scan with the camera' });
const emit = defineEmits<{ scan: [code: string] }>();

const video = ref<HTMLVideoElement | null>(null);
const starting = ref(false);
const error = ref<string | null>(null);
const lastCode = ref<string | null>(null);
let stream: MediaStream | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let running = false;
/** The same code is read many times a second while it is in view: once per 1.5 s, or after another code. */
let seen = { code: '', at: 0 };

async function start() {
  error.value = null;
  lastCode.value = null;
  starting.value = true;
  running = true;
  try {
    const [s, detector] = await Promise.all([
      navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }),
      getDetector(),
    ]);
    if (!running) return s.getTracks().forEach((t) => t.stop());
    stream = s;
    await nextTick();
    const v = video.value!;
    v.srcObject = s;
    await v.play();
    starting.value = false;
    const tick = async () => {
      if (!running) return;
      try {
        if (v.readyState >= 2) {
          const code = (await detector.detect(v))[0]?.rawValue?.trim();
          const t = Date.now();
          if (code && running && (code !== seen.code || t - seen.at > 1500)) {
            seen = { code, at: t };
            scanFeedback();
            lastCode.value = code;
            emit('scan', code);
            if (!props.continuous) return void (open.value = false);
          } else if (code === seen.code) seen.at = t;
        }
      } catch {
        /* a frame that could not be read: try the next */
      }
      timer = setTimeout(tick, 120);
    };
    void tick();
  } catch (e) {
    starting.value = false;
    error.value = cameraError(e);
  }
}
function stop() {
  running = false;
  clearTimeout(timer);
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  seen = { code: '', at: 0 };
}
watch(open, (o) => (o ? void start() : stop()), { immediate: true });
onBeforeUnmount(stop);
</script>
<template>
  <UiModal v-model:open="open" :title="title" description="Hold the barcode inside the frame, about a hand's width from the camera." size="sm" elevated>
    <UiAlert v-if="error" tone="warning" title="The camera did not start">{{ error }}</UiAlert>
    <div v-else class="cam">
      <video ref="video" class="cam__video" muted playsinline aria-label="Camera" />
      <div class="cam__frame" aria-hidden="true" />
      <div v-if="starting" class="cam__wait"><UiSpinner /> Starting the camera…</div>
    </div>
    <p v-if="continuous" class="cam__last" role="status">{{ lastCode ? `Read ${lastCode}` : 'Each item read goes into the sale.' }}</p>
    <template #footer>
      <UiButton v-if="error" @click="start">Try again</UiButton>
      <UiButton variant="primary" @click="open = false">Done</UiButton>
    </template>
  </UiModal>
</template>
<style scoped>
.cam { position: relative; aspect-ratio: 4 / 3; background: #000; border-radius: var(--radius-lg); overflow: hidden; }
.cam__video { width: 100%; height: 100%; object-fit: cover; display: block; }
.cam__frame { position: absolute; inset: 28% 10%; border: 2px solid rgba(255, 255, 255, 0.9); border-radius: var(--radius-md); box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.35); }
.cam__wait { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; gap: var(--space-2); color: #fff; }
.cam__last { margin: var(--space-3) 0 0; color: var(--text-muted); font-size: var(--text-sm); text-align: center; }
</style>
