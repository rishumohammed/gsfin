<template>
  <div class="pdf-canvas-shell">
    <div v-if="rendering" class="pdf-canvas-loading">
      <v-progress-circular indeterminate color="primary" size="28" />
    </div>
    <canvas ref="canvasRef" class="pdf-canvas" />
  </div>
</template>

<script setup lang="ts">
import { ref, watch, onMounted } from 'vue';

const props = defineProps<{
  pdfData: ArrayBuffer | Uint8Array | null;
}>();

const canvasRef = ref<HTMLCanvasElement | null>(null);
const rendering = ref(false);

async function renderPdf() {
  if (typeof window === 'undefined' || !canvasRef.value || !props.pdfData) return;

  rendering.value = true;
  try {
    const pdfjsLib = await import('pdfjs-dist/build/pdf.min.mjs');
    const workerModule = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default;

    const bytes = props.pdfData instanceof Uint8Array
      ? new Uint8Array(props.pdfData)
      : new Uint8Array(props.pdfData);

    const loadingTask = pdfjsLib.getDocument({ data: bytes });
    const pdf = await loadingTask.promise;
    const page = await pdf.getPage(1);

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const renderScale = 2 * dpr;
    const viewport = page.getViewport({ scale: renderScale });

    const canvas = canvasRef.value;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);

    await page.render({
      canvasContext: ctx,
      viewport,
    }).promise;
  } catch (err) {
    console.error('[PdfCanvasPreview] Render error:', err);
  } finally {
    rendering.value = false;
  }
}

watch(() => props.pdfData, () => {
  renderPdf();
});

onMounted(() => {
  if (props.pdfData) renderPdf();
});
</script>

<style scoped>
.pdf-canvas-shell {
  position: relative;
  width: 100%;
  background: #ffffff;
  overflow: hidden;
}

.pdf-canvas {
  width: 100%;
  height: auto;
  display: block;
}

.pdf-canvas-loading {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(255, 255, 255, 0.85);
  z-index: 2;
}
</style>

