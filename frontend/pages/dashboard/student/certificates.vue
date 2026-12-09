<template>
  <v-container fluid class="student-certs-page pa-4 pa-md-6">
    <!-- Header -->
    <div class="d-flex flex-wrap align-center justify-space-between ga-4 mb-6">
      <div>
        <h1 class="page-title">My Certificates</h1>
        <p class="page-subtitle mb-0">
          View, preview, and download your official GSFIN Qualifications certificates.
        </p>
      </div>
      <v-btn
        variant="outlined"
        color="secondary"
        prepend-icon="mdi-refresh"
        :loading="loading"
        @click="fetchCertificates"
      >
        Refresh
      </v-btn>
    </div>

    <!-- Error State -->
    <v-alert v-if="errorMsg" type="error" variant="tonal" class="mb-6" closable @click:close="errorMsg = ''">
      {{ errorMsg }}
    </v-alert>

    <!-- Loading Skeleton -->
    <v-row v-if="loading">
      <v-col v-for="n in 3" :key="n" cols="12" md="6" lg="4">
        <v-skeleton-loader type="card" class="cert-card" />
      </v-col>
    </v-row>

    <!-- Empty State -->
    <v-card v-else-if="certificates.length === 0" class="empty-card text-center pa-10">
      <v-icon size="56" color="grey-lighten-1" class="mb-3">mdi-certificate-outline</v-icon>
      <h3 class="empty-title mb-2">No Certificates Yet</h3>
      <p class="empty-subtitle mb-0">
        Your issued GSFIN qualifications and CPD certificates will appear here once awarded.
      </p>
    </v-card>

    <!-- Certificates Grid -->
    <v-row v-else>
      <v-col v-for="cert in certificates" :key="cert.id" cols="12" md="6" lg="4">
        <v-card class="cert-card h-100 d-flex flex-column justify-space-between pa-5">
          <div>
            <div class="d-flex align-center justify-space-between ga-2 mb-3">
              <span class="cert-number-pill">{{ cert.certificateNumber }}</span>
              <v-chip
                size="small"
                :color="cert.status === 'revoked' ? 'error' : 'success'"
                variant="tonal"
                class="status-chip"
              >
                {{ cert.status === 'revoked' ? 'Revoked' : 'Active' }}
              </v-chip>
            </div>

            <h2 class="cert-qual-title mb-1">{{ cert.qualificationTitle }}</h2>
            <p v-if="cert.qualificationSubtitle" class="cert-qual-sub mb-3">
              {{ cert.qualificationSubtitle }}
            </p>

            <div class="cert-meta-list mt-3">
              <div class="meta-row">
                <span class="meta-label">Qualification No.</span>
                <span class="meta-value">{{ cert.qualificationNumber || '—' }}</span>
              </div>
              <div class="meta-row">
                <span class="meta-label">Award Date</span>
                <span class="meta-value">{{ formatDate(cert.awardDate) }}</span>
              </div>
              <div class="meta-row">
                <span class="meta-label">Achievement</span>
                <span class="meta-value">{{ cert.achievement || 'PASS' }}</span>
              </div>
              <div class="meta-row">
                <span class="meta-label">CPD Points</span>
                <span class="meta-value">{{ cert.cpdPoints }} Points</span>
              </div>
            </div>
          </div>

          <div class="d-flex ga-2 mt-5 pt-3 cert-actions-border">
            <v-btn
              variant="outlined"
              class="flex-grow-1 btn-preview"
              prepend-icon="mdi-eye-outline"
              :disabled="cert.status === 'revoked'"
              :loading="previewLoadingId === cert.id"
              @click="openPreview(cert)"
            >
              Preview
            </v-btn>
            <v-btn
              class="flex-grow-1 btn-red"
              prepend-icon="mdi-download-outline"
              :disabled="cert.status === 'revoked'"
              :loading="downloadLoadingId === cert.id"
              @click="downloadPdf(cert)"
            >
              Download PDF
            </v-btn>
          </div>
        </v-card>
      </v-col>
    </v-row>

    <!-- A4 Portrait PDF Preview Modal -->
    <v-dialog v-model="previewOpen" max-width="920" scrollable>
      <v-card class="preview-modal-card">
        <div class="preview-toolbar d-flex flex-wrap align-center justify-space-between ga-3 px-5 py-3">
          <div>
            <div class="preview-title">{{ activeCert?.qualificationTitle }}</div>
            <div class="preview-sub">Certificate No: {{ activeCert?.certificateNumber }}</div>
          </div>

          <div class="d-flex align-center ga-2">
            <v-btn-group density="compact" variant="outlined">
              <v-btn icon="mdi-magnify-minus-outline" @click="zoomOut" :disabled="zoom <= 0.75" />
              <v-btn class="zoom-label" disabled>{{ Math.round(zoom * 100) }}%</v-btn>
              <v-btn icon="mdi-magnify-plus-outline" @click="zoomIn" :disabled="zoom >= 1.5" />
            </v-btn-group>

            <v-btn
              v-if="activeCert"
              class="btn-red"
              prepend-icon="mdi-download-outline"
              :loading="downloadLoadingId === activeCert.id"
              @click="downloadPdf(activeCert)"
            >
              Download PDF
            </v-btn>
            <v-btn icon="mdi-close" variant="text" @click="closePreview" />
          </div>
        </div>

        <v-card-text class="preview-viewport pa-4 pa-md-6">
          <div
            v-if="previewPdfBytes"
            class="a4-frame-wrapper"
            :style="{ width: `${Math.round(595 * zoom)}px` }"
          >
            <div class="a4-aspect-box">
              <PdfCanvasPreview :pdf-data="previewPdfBytes" />
            </div>
          </div>
          <div v-else class="d-flex align-center justify-center py-12">
            <v-progress-circular indeterminate color="primary" />
          </div>
        </v-card-text>
      </v-card>
    </v-dialog>
  </v-container>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { useApi } from '@/composables/useApi';
import PdfCanvasPreview from '@/components/PdfCanvasPreview.vue';

definePageMeta({
  layout: 'dashboard',
  middleware: ['auth', 'role'],
  role: ['student', 'super_admin', 'main_admin'],
});

interface StudentCertificate {
  id: string;
  certificateNumber: string;
  studentName: string;
  qualificationTitle: string;
  qualificationSubtitle?: string;
  qualificationNumber?: string;
  awardDate: string;
  achievement?: string;
  cpdPoints: number;
  status: 'active' | 'revoked';
  verifyUrl: string;
}

const api = useApi();
const loading = ref(true);
const errorMsg = ref('');
const certificates = ref<StudentCertificate[]>([]);

const previewOpen = ref(false);
const activeCert = ref<StudentCertificate | null>(null);
const previewPdfBytes = ref<ArrayBuffer | null>(null);
const previewLoadingId = ref<string | null>(null);
const downloadLoadingId = ref<string | null>(null);
const zoom = ref(1);

function formatDate(dateVal: string) {
  if (!dateVal) return '—';
  const d = new Date(dateVal);
  if (Number.isNaN(d.getTime())) return dateVal;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

async function fetchCertificates() {
  loading.value = true;
  errorMsg.value = '';
  try {
    const { data } = await api.get('/student/certificates');
    certificates.value = data?.certificates || [];
  } catch (err: any) {
    errorMsg.value = err?.response?.data?.message || 'Unable to load your certificates.';
  } finally {
    loading.value = false;
  }
}

async function openPreview(cert: StudentCertificate) {
  previewLoadingId.value = cert.id;
  errorMsg.value = '';
  try {
    previewPdfBytes.value = null;
    const response = await api.get(`/student/certificates/${cert.id}/preview`, {
      responseType: 'arraybuffer',
    });
    previewPdfBytes.value = response.data;
    activeCert.value = cert;
    zoom.value = 1;
    previewOpen.value = true;
  } catch (err: any) {
    errorMsg.value = err?.response?.data?.message || 'Failed to load certificate preview.';
  } finally {
    previewLoadingId.value = null;
  }
}

function closePreview() {
  previewOpen.value = false;
  previewPdfBytes.value = null;
}

function zoomIn() {
  zoom.value = Math.min(1.5, Number((zoom.value + 0.25).toFixed(2)));
}

function zoomOut() {
  zoom.value = Math.max(0.75, Number((zoom.value - 0.25).toFixed(2)));
}

async function downloadPdf(cert: StudentCertificate) {
  downloadLoadingId.value = cert.id;
  errorMsg.value = '';
  try {
    const response = await api.get(`/student/certificates/${cert.id}/download`, {
      responseType: 'blob',
    });
    const blob = new Blob([response.data], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `GSFIN-Certificate-${cert.certificateNumber}.pdf`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  } catch (err: any) {
    errorMsg.value = err?.response?.data?.message || 'Failed to download certificate PDF.';
  } finally {
    downloadLoadingId.value = null;
  }
}

onMounted(fetchCertificates);
</script>

<style scoped>
.student-certs-page {
  background: #f8fafc;
  min-height: 100%;
}

.page-title {
  font-size: 26px;
  font-weight: 600;
  color: #0f172a;
  line-height: 1.25;
}

.page-subtitle {
  font-size: 14px;
  color: #64748b;
  font-weight: 400;
}

.cert-card,
.empty-card {
  background: #ffffff;
  border: 1px solid rgba(15, 23, 42, 0.08);
  border-radius: 16px;
  box-shadow: 0 4px 16px rgba(15, 23, 42, 0.02);
}

.empty-title {
  font-size: 18px;
  font-weight: 600;
  color: #0f172a;
}

.empty-subtitle {
  font-size: 14px;
  color: #64748b;
}

.cert-number-pill {
  display: inline-block;
  padding: 4px 10px;
  border-radius: 8px;
  background: rgba(227, 27, 35, 0.08);
  border: 1px solid rgba(227, 27, 35, 0.2);
  color: #e31b23;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.03em;
}

.status-chip {
  font-weight: 600;
}

.cert-qual-title {
  font-size: 17px;
  font-weight: 600;
  color: #0f172a;
  line-height: 1.35;
}

.cert-qual-sub {
  font-size: 13px;
  color: #64748b;
}

.cert-meta-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border-radius: 12px;
  background: #f8fafc;
  border: 1px solid rgba(15, 23, 42, 0.06);
}

.meta-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}

.meta-label {
  color: #64748b;
  font-weight: 500;
}

.meta-value {
  color: #0f172a;
  font-weight: 600;
  text-align: right;
}

.cert-actions-border {
  border-top: 1px solid rgba(15, 23, 42, 0.08);
}

.btn-red {
  background: #e31b23 !important;
  color: #ffffff !important;
  font-weight: 600;
  text-transform: none;
  border-radius: 10px;
}

.btn-preview {
  border-color: rgba(15, 23, 42, 0.16);
  color: #0f172a;
  font-weight: 600;
  text-transform: none;
  border-radius: 10px;
}

.preview-modal-card {
  border-radius: 16px;
  overflow: hidden;
}

.preview-toolbar {
  background: #ffffff;
  border-bottom: 1px solid rgba(15, 23, 42, 0.08);
}

.preview-title {
  font-size: 16px;
  font-weight: 600;
  color: #0f172a;
}

.preview-sub {
  font-size: 12px;
  color: #64748b;
}

.zoom-label {
  font-size: 12px;
  font-weight: 600;
  color: #0f172a !important;
}

.preview-viewport {
  background: #e2e8f0;
  overflow: auto;
  max-height: 78vh;
  display: flex;
  justify-content: center;
}

.a4-frame-wrapper {
  max-width: 100%;
  transition: width 0.18s ease;
}

.a4-aspect-box {
  position: relative;
  width: 100%;
  aspect-ratio: 210 / 297;
  background: #ffffff;
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.18);
  border-radius: 6px;
  overflow: hidden;
}

.a4-pdf-iframe {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  border: 0;
}
</style>

