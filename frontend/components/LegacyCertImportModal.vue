<template>
  <v-dialog v-model="isOpen" max-width="760" persistent scrollable>
    <v-card class="legacy-modal-card">
      <!-- Header -->
      <div class="legacy-modal-header">
        <div>
          <h2 class="legacy-modal-title">Bulk Import Legacy Certificates</h2>
          <p class="legacy-modal-sub">
            Import old certificate records for public verification only. Does not create student or batch entries.
          </p>
        </div>
        <button type="button" class="legacy-close-btn" @click="closeModal" aria-label="Close">
          <i class="mdi mdi-close"></i>
        </button>
      </div>

      <div class="legacy-modal-body">
        <!-- Format Info & Sample Download -->
        <div class="legacy-info-bar">
          <div class="info-text">
            <i class="mdi mdi-information-outline"></i>
            <span>Required CSV columns: <code>student_name,qualification,score,certificate_id</code> (optional: <code>certificate_created_date</code> / <code>issued_at</code>; <code>score</code> can be blank)</span>
          </div>
          <button type="button" class="sample-dl-btn" @click="downloadSampleCsv">
            <i class="mdi mdi-download-outline"></i> Sample CSV
          </button>
        </div>

        <!-- File Dropzone -->
        <div
          class="dropzone-box"
          :class="{ 'has-file': fileName }"
          @click="fileInput?.click()"
        >
          <input
            ref="fileInput"
            type="file"
            accept=".csv,text/csv"
            class="hidden-input"
            @change="handleFileChange"
          />
          <i :class="['mdi', fileName ? 'mdi-file-check-outline text-emerald' : 'mdi-cloud-upload-outline text-red', 'dropzone-icon']"></i>
          <div class="dropzone-title">
            {{ fileName ? fileName : 'Click to select your Legacy Certificates CSV file' }}
          </div>
          <div class="dropzone-sub">
            {{ fileName ? `${validRows.length} valid row(s) ready to import` : 'Supports UTF-8 CSV files with 100s or 1,000s of rows' }}
          </div>
        </div>

        <!-- Validation Summary & Duplicate Mode -->
        <div v-if="parsedRows.length > 0" class="summary-strip">
          <div class="stat-pill">
            <span>Total Parsed:</span>
            <strong>{{ parsedRows.length }}</strong>
          </div>
          <div class="stat-pill valid">
            <span>Valid:</span>
            <strong>{{ validRows.length }}</strong>
          </div>
          <div v-if="invalidRows.length > 0" class="stat-pill invalid">
            <span>Missing Fields:</span>
            <strong>{{ invalidRows.length }}</strong>
          </div>

          <div class="dup-select-wrap">
            <label for="dupMode">If Certificate ID exists:</label>
            <select id="dupMode" v-model="duplicateMode" class="dup-select">
              <option value="skip">Skip existing</option>
              <option value="update">Update existing</option>
            </select>
          </div>
        </div>

        <!-- Preview Table (first 8 valid rows) -->
        <div v-if="validRows.length > 0 && !importResult" class="preview-table-wrap">
          <div class="preview-caption">Preview (first {{ Math.min(8, validRows.length) }} of {{ validRows.length }} rows)</div>
          <table class="preview-table">
            <thead>
              <tr>
                <th>Certificate ID</th>
                <th>Student Name</th>
                <th>Qualification</th>
                <th>Issue Date</th>
                <th>Score</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, idx) in validRows.slice(0, 8)" :key="idx">
                <td class="mono-cell">{{ row.certificate_id }}</td>
                <td>{{ row.student_name }}</td>
                <td>{{ row.qualification }}</td>
                <td class="mono-cell">{{ row.issued_at || '-' }}</td>
                <td>{{ row.score || '-' }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- Import Progress -->
        <div v-if="importing" class="progress-wrap">
          <div class="progress-label">Importing batch {{ currentBatch }} of {{ totalBatches }}...</div>
          <div class="progress-track">
            <div class="progress-fill" :style="{ width: `${progressPercent}%` }"></div>
          </div>
        </div>

        <!-- Final Import Summary -->
        <div v-if="importResult" class="result-banner">
          <div class="result-title">
            <i class="mdi mdi-check-circle-outline"></i>
            <span>Legacy Import Completed</span>
          </div>
          <div class="result-stats">
            <span>Inserted: <strong>{{ importResult.inserted }}</strong></span>
            <span>Updated: <strong>{{ importResult.updated }}</strong></span>
            <span>Skipped: <strong>{{ importResult.skipped }}</strong></span>
            <span v-if="importResult.errors.length > 0">Errors: <strong>{{ importResult.errors.length }}</strong></span>
          </div>
        </div>

        <div v-if="errorMsg" class="error-banner">
          <i class="mdi mdi-alert-circle-outline"></i>
          <span>{{ errorMsg }}</span>
        </div>
      </div>

      <!-- Footer Actions -->
      <div class="legacy-modal-footer">
        <button type="button" class="btn-glass" :disabled="importing" @click="closeModal">
          {{ importResult ? 'Close' : 'Cancel' }}
        </button>
        <button
          v-if="!importResult"
          type="button"
          class="btn-red"
          :disabled="importing || validRows.length === 0"
          @click="runImport"
        >
          <i class="mdi mdi-database-import-outline"></i>
          <span>{{ importing ? 'Importing...' : `Import ${validRows.length} Certificates` }}</span>
        </button>
      </div>
    </v-card>
  </v-dialog>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue';
import Papa from 'papaparse';
import { useApi } from '@/composables/useApi';

const props = defineProps<{
  modelValue: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'imported'): void;
}>();

const api = useApi();

const isOpen = computed({
  get: () => props.modelValue,
  set: (val: boolean) => emit('update:modelValue', val)
});

const fileInput = ref<HTMLInputElement | null>(null);
const fileName = ref('');
const parsedRows = ref<any[]>([]);
const validRows = ref<any[]>([]);
const invalidRows = ref<any[]>([]);
const duplicateMode = ref<'skip' | 'update'>('skip');
const importing = ref(false);
const currentBatch = ref(0);
const totalBatches = ref(0);
const importResult = ref<any>(null);
const errorMsg = ref('');

const progressPercent = computed(() => {
  if (!totalBatches.value) return 0;
  return Math.round((currentBatch.value / totalBatches.value) * 100);
});

function normalizeHeader(h: string) {
  return String(h || '').replace(/^\uFEFF/, '').trim().toLowerCase().replace(/\s+/g, '_');
}

function handleFileChange(e: Event) {
  const target = e.target as HTMLInputElement;
  const file = target.files?.[0];
  if (!file) return;

  errorMsg.value = '';
  importResult.value = null;
  fileName.value = file.name;

  Papa.parse(file, {
    header: true,
    skipEmptyLines: true,
    transformHeader: normalizeHeader,
    complete: (results: any) => {
      const rows = Array.isArray(results.data) ? results.data : [];
      parsedRows.value = rows;
      const valid: any[] = [];
      const invalid: any[] = [];

      for (const r of rows) {
        const studentName = String(r.student_name || r.name || '').trim();
        const qualification = String(r.qualification || '').trim();
        const certificateId = String(r.certificate_id || r.cert_number || r.id || '').trim();
        const score = r.score !== undefined && r.score !== null ? String(r.score).trim() : '';
        const issuedAtRaw = r.certificate_created_date || r.issued_at || r.issue_date || r.issued_date || r.created_date || '';
        const issuedAt = String(issuedAtRaw).trim();

        if (studentName && qualification && certificateId) {
          valid.push({
            student_name: studentName,
            qualification,
            score,
            issued_at: issuedAt || null,
            certificate_id: certificateId
          });
        } else {
          invalid.push(r);
        }
      }

      validRows.value = valid;
      invalidRows.value = invalid;
      if (valid.length === 0) {
        errorMsg.value = 'No valid rows found. Ensure columns are student_name,qualification,score,certificate_id.';
      }
    },
    error: (err: any) => {
      errorMsg.value = `Failed to parse CSV: ${err?.message || 'Unknown error'}`;
    }
  });
}

function downloadSampleCsv() {
  const sample = [
    'student_name,qualification,score,certificate_created_date,certificate_id',
    'Rishu Mohammed,ISO,,2024-11-01,01234',
    'AADHIL P K,GSFIN International Award in ISO 22000:2018 Internal Auditor,,2024-11-25,GFQ34112401'
  ].join('\n');
  const blob = new Blob([sample], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'legacy-certificates-sample.csv';
  a.click();
  URL.revokeObjectURL(url);
}

async function runImport() {
  if (validRows.value.length === 0 || importing.value) return;
  importing.value = true;
  errorMsg.value = '';

  const CHUNK_SIZE = 400;
  const chunks: any[][] = [];
  for (let i = 0; i < validRows.value.length; i += CHUNK_SIZE) {
    chunks.push(validRows.value.slice(i, i + CHUNK_SIZE));
  }

  totalBatches.value = chunks.length;
  currentBatch.value = 0;

  const totals = { inserted: 0, updated: 0, skipped: 0, errors: [] as any[] };

  try {
    for (let i = 0; i < chunks.length; i++) {
      currentBatch.value = i + 1;
      const { data } = await api.post('/main-admin/legacy-certificates/bulk-import', {
        rows: chunks[i],
        duplicateMode: duplicateMode.value
      });
      totals.inserted += Number(data?.inserted || 0);
      totals.updated += Number(data?.updated || 0);
      totals.skipped += Number(data?.skipped || 0);
      if (Array.isArray(data?.errors)) {
        totals.errors.push(...data.errors);
      }
    }
    importResult.value = totals;
    emit('imported');
  } catch (err: any) {
    errorMsg.value = err?.response?.data?.message || err?.message || 'Bulk import failed.';
  } finally {
    importing.value = false;
  }
}

function resetState() {
  fileName.value = '';
  parsedRows.value = [];
  validRows.value = [];
  invalidRows.value = [];
  importResult.value = null;
  errorMsg.value = '';
  currentBatch.value = 0;
  totalBatches.value = 0;
  if (fileInput.value) fileInput.value.value = '';
}

function closeModal() {
  if (importing.value) return;
  resetState();
  isOpen.value = false;
}
</script>

<style scoped>
.legacy-modal-card {
  background: #FFFFFF;
  border-radius: 20px;
  overflow: hidden;
  border: 1px solid rgba(15, 23, 42, 0.08);
}

.legacy-modal-header {
  padding: 20px 24px;
  border-bottom: 1px solid rgba(15, 23, 42, 0.08);
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

.legacy-modal-title {
  font-size: 18px;
  font-weight: 600;
  color: #0F172A;
  margin: 0;
}

.legacy-modal-sub {
  font-size: 13px;
  color: #64748B;
  margin: 4px 0 0;
}

.legacy-close-btn {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  border: 1px solid rgba(15, 23, 42, 0.08);
  background: #F8FAFC;
  color: #64748B;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.legacy-modal-body {
  padding: 20px 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.legacy-info-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 10px 14px;
  border-radius: 12px;
  background: #F8FAFC;
  border: 1px solid rgba(15, 23, 42, 0.08);
  font-size: 12.5px;
  color: #475569;
}

.info-text {
  display: flex;
  align-items: center;
  gap: 8px;
}

.info-text code {
  background: #FFFFFF;
  padding: 2px 6px;
  border-radius: 6px;
  border: 1px solid rgba(15, 23, 42, 0.08);
  font-size: 11.5px;
  color: #0F172A;
}

.sample-dl-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border-radius: 8px;
  border: 1px solid rgba(227, 27, 35, 0.25);
  background: #FEF2F2;
  color: #E31B23;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.dropzone-box {
  border: 2px dashed rgba(15, 23, 42, 0.16);
  border-radius: 16px;
  padding: 26px 20px;
  text-align: center;
  background: #F8FAFC;
  cursor: pointer;
  transition: border-color 0.2s, background 0.2s;
}

.dropzone-box:hover,
.dropzone-box.has-file {
  border-color: rgba(227, 27, 35, 0.35);
  background: #FFFFFF;
}

.hidden-input {
  display: none;
}

.dropzone-icon {
  font-size: 32px;
  display: block;
  margin-bottom: 6px;
}

.text-red {
  color: #E31B23;
}

.text-emerald {
  color: #10B981;
}

.dropzone-title {
  font-size: 14px;
  font-weight: 600;
  color: #0F172A;
}

.dropzone-sub {
  font-size: 12px;
  color: #64748B;
  margin-top: 4px;
}

.summary-strip {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}

.stat-pill {
  padding: 6px 12px;
  border-radius: 10px;
  background: #F8FAFC;
  border: 1px solid rgba(15, 23, 42, 0.08);
  font-size: 12.5px;
  color: #475569;
  display: inline-flex;
  gap: 6px;
}

.stat-pill.valid {
  background: #ECFDF5;
  border-color: rgba(16, 185, 129, 0.25);
  color: #065F46;
}

.stat-pill.invalid {
  background: #FEF2F2;
  border-color: rgba(227, 27, 35, 0.25);
  color: #991B1B;
}

.dup-select-wrap {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  color: #475569;
}

.dup-select {
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid rgba(15, 23, 42, 0.14);
  background: #FFFFFF;
  color: #0F172A;
  font-size: 12.5px;
  font-weight: 500;
}

.preview-table-wrap {
  border: 1px solid rgba(15, 23, 42, 0.08);
  border-radius: 12px;
  overflow: hidden;
}

.preview-caption {
  padding: 8px 12px;
  font-size: 11.5px;
  font-weight: 600;
  color: #64748B;
  background: #F8FAFC;
  border-bottom: 1px solid rgba(15, 23, 42, 0.08);
}

.preview-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}

.preview-table th,
.preview-table td {
  padding: 8px 12px;
  text-align: left;
  border-bottom: 1px solid rgba(15, 23, 42, 0.06);
}

.preview-table th {
  font-weight: 600;
  color: #475569;
  background: #FFFFFF;
}

.mono-cell {
  font-family: monospace;
  font-weight: 600;
  color: #0F172A;
}

.progress-wrap {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.progress-label {
  font-size: 12.5px;
  font-weight: 600;
  color: #0F172A;
}

.progress-track {
  height: 8px;
  border-radius: 9999px;
  background: #E2E8F0;
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  background: #E31B23;
  transition: width 0.25s ease;
}

.result-banner {
  padding: 14px 16px;
  border-radius: 12px;
  background: #ECFDF5;
  border: 1px solid rgba(16, 185, 129, 0.3);
  color: #065F46;
}

.result-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 600;
  margin-bottom: 6px;
}

.result-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  font-size: 13px;
}

.error-banner {
  padding: 10px 14px;
  border-radius: 10px;
  background: #FEF2F2;
  border: 1px solid rgba(227, 27, 35, 0.25);
  color: #991B1B;
  font-size: 13px;
  display: flex;
  align-items: center;
  gap: 8px;
}

.legacy-modal-footer {
  padding: 16px 24px;
  border-top: 1px solid rgba(15, 23, 42, 0.08);
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}

.btn-glass {
  padding: 9px 16px;
  border-radius: 10px;
  background: #FFFFFF;
  border: 1px solid rgba(15, 23, 42, 0.12);
  color: #0F172A;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.btn-red {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 9px 18px;
  border-radius: 10px;
  border: none;
  background: #E31B23;
  color: #FFFFFF;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.btn-red:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
</style>

