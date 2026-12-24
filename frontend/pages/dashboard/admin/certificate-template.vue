<template>
  <div class="gsfin-admin-page">
    <div class="admin-wrap">

      <!-- ═══ TOP HEADER ROW ═══ -->
      <div class="admin-header-row">
        <div>
          <h1 class="admin-title">Certificate Template Configuration</h1>
        </div>

        <div class="header-actions">
          <NuxtLink to="/dashboard/admin/certificates" class="btn-glass">
            <i class="mdi mdi-arrow-left"></i> Back to Certificates
          </NuxtLink>
        </div>
      </div>

      <div class="grid-2col">
        <!-- ═══ CONFIG & SAMPLE PREVIEW FORM PANEL ═══ -->
        <div class="panel-card pa-6">
          <div class="panel-header mb-6">
            <div class="flex items-center gap-2">
              <i class="mdi mdi-file-certificate-outline text-red text-xl"></i>
              <h3 class="panel-title">Master PDF Preview &amp; Settings</h3>
            </div>
            <p class="panel-desc">Preview the official GSFIN A4 PDF master template and configure registry defaults.</p>
          </div>

          <div class="form-grid">
            <div class="section-divider first-divider">
              <span>Live PDF Preview Sample Data</span>
            </div>

            <div v-if="certPresets.length > 0" class="form-group mb-3">
              <label class="form-label">Preview Certification Preset</label>
              <select v-model="selectedPresetId" class="form-input" @change="applyPreset">
                <option value="">-- Custom Sample Preview --</option>
                <option v-for="p in certPresets" :key="p.id" :value="p.id">
                  {{ p.name }} ({{ p.cpd_points ?? 18 }} CPD)
                </option>
              </select>
            </div>

            <div class="form-group mb-3">
              <label class="form-label">Student Name</label>
              <input
                v-model="previewSample.studentName"
                type="text"
                placeholder="e.g. Rishu Mohammed"
                class="form-input"
              />
            </div>

            <div class="form-group mb-3">
              <label class="form-label">Qualification Prefix</label>
              <input
                v-model="previewSample.qualificationPrefix"
                type="text"
                placeholder="e.g. GSFIN International Award in"
                class="form-input"
              />
            </div>

            <div class="form-group mb-3">
              <label class="form-label">Qualification Title</label>
              <input
                v-model="previewSample.qualificationTitle"
                type="text"
                placeholder="e.g. Codex HACCP"
                class="form-input"
              />
            </div>

            <div class="form-group mb-3">
              <label class="form-label">Qualification Subtitle</label>
              <input
                v-model="previewSample.qualificationSubtitle"
                type="text"
                placeholder="e.g. (Level 3 Food Safety Management)"
                class="form-input"
              />
            </div>

            <div class="form-row-2 mb-3">
              <div class="form-group">
                <label class="form-label">Qualification Number</label>
                <input
                  v-model="previewSample.qualificationNumber"
                  type="text"
                  placeholder="GBIA7301/3"
                  class="form-input"
                />
              </div>
              <div class="form-group">
                <label class="form-label">Certificate Number</label>
                <input
                  v-model="previewSample.certificateNumber"
                  type="text"
                  placeholder="GFQ7301502"
                  class="form-input"
                />
              </div>
            </div>

            <div class="form-row-2 mb-5">
              <div class="form-group">
                <label class="form-label">Achievement</label>
                <input
                  v-model="previewSample.achievement"
                  type="text"
                  placeholder="DISTINCTION"
                  class="form-input"
                />
              </div>
              <div class="form-group">
                <label class="form-label">CPD Points</label>
                <input
                  v-model.number="previewSample.cpdPoints"
                  type="number"
                  min="0"
                  max="999"
                  placeholder="18"
                  class="form-input"
                />
              </div>
            </div>

            <div class="form-group mb-5">
              <label class="form-label">Preview Ribbon Color</label>
              <CertificateAccentColorPicker
                v-model="previewSample.accentColor"
                :default-color="config.certificate_default_accent_color || '#8DC63F'"
              />
            </div>

            <div class="section-divider">
              <span>Registry &amp; Governance Settings</span>
            </div>

            <div class="form-group mb-4">
              <label class="form-label">Default Certificate Ribbon Color</label>
              <CertificateAccentColorPicker
                v-model="config.certificate_default_accent_color"
                default-color="#8DC63F"
              />
              <span class="field-hint">Fallback ribbon color when a certification does not specify its own color.</span>
            </div>

            <div class="form-group mb-4">
              <label class="form-label">Signatory 1 Name (Legacy / Config)</label>
              <input
                v-model="config.certificate_sig1_name"
                type="text"
                placeholder="e.g. Dr. Ameer Faisal"
                class="form-input"
              />
            </div>

            <div class="form-group mb-4">
              <label class="form-label">Signatory 1 Title (Legacy / Config)</label>
              <input
                v-model="config.certificate_sig1_title"
                type="text"
                placeholder="e.g. Chairman, Certification Governance Board"
                class="form-input"
              />
            </div>

            <div class="form-group mb-4">
              <label class="form-label">Default Accredited Center</label>
              <input
                v-model="config.certificate_default_center"
                type="text"
                placeholder="e.g. London Academy of Food Safety"
                class="form-input"
              />
              <span class="field-hint">Shown when certificate is issued directly (not via a Partner Center).</span>
            </div>

            <div class="form-group mb-4">
              <label class="form-label">Certificate Validity (Years)</label>
              <input
                v-model.number="config.certificate_validity_years"
                type="number"
                min="1"
                max="20"
                placeholder="3"
                class="form-input"
              />
            </div>

            <div class="form-group mb-5">
              <label class="form-label">Verification URL Base</label>
              <input
                v-model="config.certificate_verify_base_url"
                type="text"
                placeholder="e.g. https://www.gsfin.uk/verify"
                class="form-input"
              />
            </div>

            <button
              class="btn-red w-full mb-3"
              :disabled="saving"
              @click="saveConfig"
            >
              <span v-if="saving" class="spinner-sm-white"></span>
              <i v-else class="mdi mdi-content-save-outline"></i>
              <span>Save Configuration</span>
            </button>

            <NuxtLink
              to="/dashboard/admin/settings"
              class="btn-glass w-full text-center flex items-center justify-center gap-2"
            >
              <i class="mdi mdi-image-outline text-red"></i>
              <span>Upload Logo, Seal &amp; Signature Assets</span>
            </NuxtLink>
          </div>
        </div>

        <!-- ═══ LIVE PREVIEW PANEL ═══ -->
        <div class="panel-card pa-6 flex flex-col">
          <div class="panel-header mb-4 flex items-center justify-between flex-wrap gap-3">
            <div class="flex items-center gap-2">
              <i class="mdi mdi-eye-outline text-emerald text-xl"></i>
              <h3 class="panel-title">Official Digital Certificate Preview</h3>
            </div>
            <div class="flex items-center gap-2">
              <span class="preview-badge">A4 Portrait Master PDF</span>
              <button
                class="btn-glass btn-sm-compact"
                :disabled="downloadingSample"
                @click="downloadSamplePdf"
              >
                <span v-if="downloadingSample" class="spinner-sm-dark"></span>
                <i v-else class="mdi mdi-download-outline"></i>
                <span>Download Sample PDF</span>
              </button>
            </div>
          </div>

          <div class="preview-frame flex-1 flex items-center justify-center">
            <div class="a4-pdf-preview-wrap">
              <PdfCanvasPreview v-if="previewPdfBytes" :pdf-data="previewPdfBytes" />
              <div v-else class="preview-loading-state">
                <v-progress-circular v-if="previewLoading" indeterminate color="#E31B23" size="32" />
                <span>{{ previewError || 'Rendering official A4 certificate preview...' }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Toast Notification -->
      <div v-if="toast.show" :class="['toast-notification', toast.type]">
        <i :class="['mdi', toast.type === 'success' ? 'mdi-check-circle' : 'mdi-alert-circle']"></i>
        <span>{{ toast.text }}</span>
      </div>

    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, onMounted, onBeforeUnmount } from 'vue';
import { useApi } from '@/composables/useApi';
import PdfCanvasPreview from '@/components/PdfCanvasPreview.vue';
import CertificateAccentColorPicker from '@/components/admin/CertificateAccentColorPicker.vue';

definePageMeta({ layout: 'dashboard', middleware: ['auth', 'role'], role: ['super_admin', 'main_admin', 'sub_admin'] });

const api = useApi();
const config = ref<any>({
  certificate_logo: '',
  certificate_seal: '',
  certificate_sig1_image: '',
  certificate_sig1_name: '',
  certificate_sig1_title: '',
  certificate_default_center: 'London Academy of Food Safety',
  certificate_validity_years: 3,
  certificate_verify_base_url: 'https://www.gsfin.uk/verify',
  certificate_default_accent_color: '#8DC63F',
});

const certPresets = ref<any[]>([]);
const selectedPresetId = ref('');

const previewSample = ref({
  studentName: 'Rishu Mohammed',
  qualificationPrefix: 'GSFIN International Award in',
  qualificationTitle: 'Codex HACCP',
  qualificationSubtitle: '(Level 3 Food Safety Management)',
  qualificationNumber: 'GBIA7301/3',
  certificateNumber: 'GFQ7301502',
  achievement: 'DISTINCTION',
  cpdPoints: 18,
  accentColor: '',
});

const applyPreset = () => {
  const match = certPresets.value.find((p: any) => String(p.id) === String(selectedPresetId.value));
  if (!match) return;
  previewSample.value.qualificationTitle = match.name || 'Codex HACCP';
  previewSample.value.qualificationSubtitle = match.qualification_subtitle || match.subtitle || '';
  previewSample.value.qualificationNumber = match.qualification_number || 'GBIA7301/3';
  previewSample.value.cpdPoints = match.cpd_points ?? 18;
  previewSample.value.accentColor = match.certificate_accent_color || '';
};

const previewPdfBytes = ref<ArrayBuffer | null>(null);
const previewLoading = ref(false);
const previewError = ref('');
const downloadingSample = ref(false);
let previewDebounceTimer: ReturnType<typeof setTimeout> | null = null;

const loadPdfPreview = async () => {
  previewLoading.value = true;
  previewError.value = '';
  try {
    const effectiveAccent = previewSample.value.accentColor || config.value.certificate_default_accent_color || '#8DC63F';
    const res = await api.post('/admin/config/certificate-preview', {
      ...previewSample.value,
      accentColor: effectiveAccent,
      awardDate: new Date().toISOString(),
    }, {
      responseType: 'arraybuffer',
    });
    previewPdfBytes.value = res.data;
  } catch (error) {
    console.error('Failed to render certificate PDF preview', error);
    previewError.value = 'Unable to load A4 certificate PDF preview.';
  } finally {
    previewLoading.value = false;
  }
};

const downloadSamplePdf = async () => {
  downloadingSample.value = true;
  try {
    const effectiveAccent = previewSample.value.accentColor || config.value.certificate_default_accent_color || '#8DC63F';
    const res = await api.post('/admin/config/certificate-preview?download=1', {
      ...previewSample.value,
      accentColor: effectiveAccent,
      awardDate: new Date().toISOString(),
    }, {
      responseType: 'arraybuffer',
    });
    const blob = new Blob([res.data], { type: 'application/pdf' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `GSFIN-Certificate-${previewSample.value.certificateNumber || 'Preview'}.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  } catch (error) {
    showToast('Failed to download sample PDF', 'error');
  } finally {
    downloadingSample.value = false;
  }
};

watch([previewSample, () => config.value.certificate_default_accent_color], () => {
  if (previewDebounceTimer) clearTimeout(previewDebounceTimer);
  previewDebounceTimer = setTimeout(() => {
    loadPdfPreview();
  }, 350);
}, { deep: true });

onBeforeUnmount(() => {
  if (previewDebounceTimer) clearTimeout(previewDebounceTimer);
});

const saving = ref(false);
const toast = ref({ show: false, text: '', type: 'success' });

const showToast = (msg: string, type: string = 'success') => {
  toast.value = { show: true, text: msg, type };
  setTimeout(() => { toast.value.show = false; }, 3500);
};

onMounted(async () => {
  loadPdfPreview();
  try {
    const [cfgRes, examsRes] = await Promise.allSettled([
      api.get('/admin/config'),
      api.get('/admin/public-exams'),
    ]);
    if (cfgRes.status === 'fulfilled') {
      const data = cfgRes.value.data || cfgRes.value;
      if (Array.isArray(data)) {
        const mapped: Record<string, any> = {};
        data.forEach((item: any) => {
          if (item && item.key) mapped[item.key] = item.value;
        });
        config.value = { ...config.value, ...mapped };
      } else if (data && typeof data === 'object') {
        config.value = { ...config.value, ...data };
      }
    }
    if (examsRes.status === 'fulfilled') {
      const examsData = examsRes.value.data || examsRes.value;
      if (Array.isArray(examsData)) {
        certPresets.value = examsData;
      }
    }
  } catch (error) {
    console.error('Failed to load config', error);
  }
});

const saveConfig = async () => {
  saving.value = true;
  try {
    await api.put('/admin/config', {
      certificate_sig1_name: config.value.certificate_sig1_name,
      certificate_sig1_title: config.value.certificate_sig1_title,
      certificate_default_center: config.value.certificate_default_center,
      certificate_validity_years: config.value.certificate_validity_years,
      certificate_verify_base_url: config.value.certificate_verify_base_url,
      certificate_default_accent_color: config.value.certificate_default_accent_color || '#8DC63F',
    });
    showToast('Certificate template configuration saved successfully!');
  } catch (error) {
    showToast('Failed to save configuration', 'error');
  } finally {
    saving.value = false;
  }
};
</script>

<style scoped>
.gsfin-admin-page {
  padding: 24px 32px;
  background: #FAFAFD;
  min-height: 100vh;
  box-sizing: border-box;
}
.admin-wrap {
  max-width: 1440px;
  margin: 0 auto;
}

.admin-header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  margin-bottom: 20px;
  flex-wrap: wrap;
}

.eyebrow-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.74rem;
  font-weight: 600;
  color: #E31B23;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.admin-title {
  font-size: 1.95rem;
  font-weight: 600;
  color: #0F172A;
  margin: 0 0 6px 0;
  letter-spacing: -0.02em;
}

.admin-subtitle {
  font-size: 0.94rem;
  color: #64748B;
  margin: 0;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 14px;
}

.btn-red {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  background: #E31B23;
  color: #FFFFFF;
  border: none;
  padding: 12px 22px;
  border-radius: 14px;
  font-weight: 600;
  font-size: 0.88rem;
  box-shadow: 0 3px 10px rgba(227, 27, 35, 0.2);
  transition: all 0.2s ease;
  cursor: pointer;
}
.btn-red:hover:not(:disabled) {
  background: #C4131B;
  transform: translateY(-1px);
}
.btn-red:disabled { opacity: 0.6; cursor: not-allowed; }

.btn-glass {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  background: #FFFFFF;
  color: #334155;
  border: 1px solid rgba(15, 23, 42, 0.12);
  padding: 12px 22px;
  border-radius: 14px;
  font-weight: 600;
  font-size: 0.88rem;
  text-decoration: none;
  cursor: pointer;
  transition: all 0.2s;
  box-shadow: 0 2px 6px rgba(15, 23, 42, 0.02);
}
.btn-glass:hover {
  background: #F8FAFC;
  color: #E31B23;
  border-color: rgba(227, 27, 35, 0.3);
}

.grid-2col {
  display: grid;
  grid-template-columns: 480px 1fr;
  gap: 28px;
}
@media (max-width: 1100px) {
  .grid-2col { grid-template-columns: 1fr; }
}

.panel-card {
  background: #FFFFFF;
  border: 1px solid rgba(15, 23, 42, 0.08);
  border-radius: 24px;
  box-shadow: 0 4px 20px rgba(15, 23, 42, 0.03);
}

.panel-header {
  border-bottom: 1px solid rgba(15, 23, 42, 0.06);
  padding-bottom: 16px;
}

.panel-title {
  font-size: 1.1rem;
  font-weight: 600;
  color: #0F172A;
  margin: 0;
}

.panel-desc {
  font-size: 0.82rem;
  color: #64748B;
  margin: 4px 0 0 0;
}

.text-red { color: #E31B23; }
.text-emerald { color: #059669; }

.form-group { display: flex; flex-direction: column; }
.form-row-2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
@media (max-width: 560px) {
  .form-row-2 { grid-template-columns: 1fr; }
}
.form-label { font-size: 0.82rem; font-weight: 600; color: #334155; margin-bottom: 8px; }
.field-hint { font-size: 0.72rem; color: #64748B; margin-top: 5px; display: block; }
.section-divider {
  border-top: 1px solid rgba(15, 23, 42, 0.08);
  padding-top: 16px;
  margin-top: 4px;
  margin-bottom: 14px;
  font-size: 0.76rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: #64748B;
}
.section-divider.first-divider {
  border-top: none;
  padding-top: 0;
  margin-top: 0;
}

.form-input {
  width: 100%;
  padding: 12px 16px;
  border-radius: 14px;
  border: 1px solid rgba(15, 23, 42, 0.12);
  background: #FFFFFF;
  font-size: 0.9rem;
  color: #0F172A;
  outline: none;
  box-sizing: border-box;
  transition: border-color 0.2s;
}
.form-input:focus { border-color: #E31B23; }

.preview-badge {
  padding: 4px 12px;
  border-radius: 50px;
  font-size: 0.75rem;
  font-weight: 600;
  background: rgba(16, 185, 129, 0.1);
  color: #059669;
}

.preview-frame {
  background: #F8FAFC;
  border: 1px solid rgba(15, 23, 42, 0.08);
  border-radius: 18px;
  padding: 24px;
  overflow: auto;
  min-height: 520px;
}

.a4-pdf-preview-wrap {
  width: 100%;
  max-width: 640px;
  margin: 0 auto;
  border-radius: 10px;
  overflow: hidden;
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.12);
  border: 1px solid rgba(15, 23, 42, 0.08);
  background: #FFFFFF;
}

.preview-loading-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  min-height: 460px;
  color: #64748B;
  font-size: 0.88rem;
  font-weight: 500;
}

.btn-sm-compact {
  padding: 8px 14px;
  font-size: 0.8rem;
  border-radius: 12px;
}

.spinner-sm-dark {
  width: 13px;
  height: 13px;
  border: 2px solid rgba(15, 23, 42, 0.2);
  border-top-color: #0F172A;
  border-radius: 50%;
  animation: spin 0.75s linear infinite;
  display: inline-block;
}

.toast-notification {
  position: fixed;
  bottom: 32px;
  right: 32px;
  padding: 14px 24px;
  border-radius: 16px;
  font-weight: 600;
  font-size: 0.88rem;
  display: flex;
  align-items: center;
  gap: 10px;
  box-shadow: 0 10px 25px rgba(15, 23, 42, 0.12);
  z-index: 9999;
}
.toast-notification.success { background: #059669; color: #FFFFFF; }
.toast-notification.error { background: #DC2626; color: #FFFFFF; }

.spinner-sm-white {
  width: 14px; height: 14px;
  border: 2px solid rgba(255, 255, 255, 0.4);
  border-top-color: #FFFFFF;
  border-radius: 50%;
  animation: spin 0.75s linear infinite;
  display: inline-block;
}
@keyframes spin { to { transform: rotate(360deg); } }
</style>

