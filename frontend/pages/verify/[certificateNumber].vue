<template>
  <div class="verify-page py-10 px-4">
    <v-container max-width="760">
      <div class="text-center mb-8">
        <h1 class="verify-heading mb-2">Certificate Verification</h1>
        <p class="verify-subheading mb-6">
          Verify official GSFIN Qualifications &amp; CPD credentials.
        </p>

        <form class="search-bar mx-auto" @submit.prevent="searchCertificate">
          <input
            v-model="searchCode"
            type="text"
            placeholder="Enter Certificate Number (e.g. GFQ7301502)"
            class="search-input"
          />
          <v-btn type="submit" class="btn-red search-btn" :loading="loading">
            Verify
          </v-btn>
        </form>
      </div>

      <!-- Loading -->
      <v-card v-if="loading" class="result-card pa-8 text-center">
        <v-progress-circular indeterminate color="primary" class="mb-3" />
        <div class="text-body-2 text-medium-emphasis">Verifying certificate record...</div>
      </v-card>

      <!-- Valid Certificate -->
      <v-card v-else-if="result && result.valid" class="result-card result-valid pa-6 pa-md-8">
        <div class="d-flex flex-wrap align-center justify-space-between ga-3 mb-6 pb-4 status-divider">
          <div class="d-flex align-center ga-3">
            <div class="status-icon valid-icon">
              <v-icon color="success" size="28">mdi-check-decagram</v-icon>
            </div>
            <div>
              <div class="status-title text-success">Verified Valid Certificate</div>
              <div class="status-sub">This credential is active and officially issued by GSFIN.</div>
            </div>
          </div>
          <v-chip color="success" variant="tonal" class="font-weight-medium">ACTIVE</v-chip>
        </div>

        <v-row dense>
          <v-col cols="12" sm="6" class="mb-3">
            <div class="field-label">Student Name</div>
            <div class="field-value">{{ result.studentName }}</div>
          </v-col>
          <v-col cols="12" sm="6" class="mb-3">
            <div class="field-label">Certificate Number</div>
            <div class="field-value">{{ result.certificateNumber }}</div>
          </v-col>
          <v-col cols="12" class="mb-3">
            <div class="field-label">Qualification Title</div>
            <div class="field-value">
              {{ result.qualificationTitle }}
              <span v-if="result.qualificationSubtitle" class="field-sub">
                {{ result.qualificationSubtitle }}
              </span>
            </div>
          </v-col>
          <v-col cols="12" sm="6" class="mb-3">
            <div class="field-label">Qualification Number</div>
            <div class="field-value">{{ result.qualificationNumber || '—' }}</div>
          </v-col>
          <v-col cols="12" sm="6" class="mb-3">
            <div class="field-label">Award Date</div>
            <div class="field-value">{{ formatDate(result.awardDate) }}</div>
          </v-col>
          <v-col cols="12" sm="6" class="mb-2">
            <div class="field-label">Achievement</div>
            <div class="field-value">{{ result.achievement || 'PASS' }}</div>
          </v-col>
          <v-col cols="12" sm="6" class="mb-2">
            <div class="field-label">CPD Points</div>
            <div class="field-value">{{ result.cpdPoints }} Points</div>
          </v-col>
        </v-row>
      </v-card>

      <!-- Revoked Certificate -->
      <v-card v-else-if="result && result.status === 'revoked'" class="result-card result-revoked pa-6 pa-md-8">
        <div class="d-flex flex-wrap align-center justify-space-between ga-3 mb-4">
          <div class="d-flex align-center ga-3">
            <div class="status-icon revoked-icon">
              <v-icon color="error" size="28">mdi-alert-octagon-outline</v-icon>
            </div>
            <div>
              <div class="status-title text-error">Certificate Revoked</div>
              <div class="status-sub">
                Certificate <strong>{{ result.certificateNumber }}</strong> has been revoked and is no longer valid.
              </div>
            </div>
          </div>
          <v-chip color="error" variant="tonal" class="font-weight-medium">REVOKED</v-chip>
        </div>
      </v-card>

      <!-- Not Found -->
      <v-card v-else-if="notFound" class="result-card pa-8 text-center">
        <v-icon size="48" color="error" class="mb-3">mdi-file-remove-outline</v-icon>
        <h2 class="status-title mb-2">Certificate Not Found</h2>
        <p class="status-sub mb-0">
          No certificate matching <strong>{{ currentCode }}</strong> was found in the GSFIN registry.
        </p>
      </v-card>
    </v-container>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useApi } from '@/composables/useApi';

definePageMeta({
  layout: 'default',
});

interface VerifyResult {
  valid: boolean;
  status: 'active' | 'revoked' | 'not_found';
  certificateNumber: string;
  studentName: string;
  qualificationTitle: string;
  qualificationSubtitle?: string;
  qualificationNumber?: string;
  awardDate: string;
  achievement?: string;
  cpdPoints: number;
}

const route = useRoute();
const router = useRouter();
const api = useApi();

const currentCode = ref(String(route.params.certificateNumber || '').trim());
const searchCode = ref(currentCode.value);
const loading = ref(false);
const result = ref<VerifyResult | null>(null);
const notFound = ref(false);

function formatDate(dateVal: string) {
  if (!dateVal) return '—';
  const d = new Date(dateVal);
  if (Number.isNaN(d.getTime())) return dateVal;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

async function verifyCode(code: string) {
  const clean = code.trim();
  if (!clean) return;
  loading.value = true;
  result.value = null;
  notFound.value = false;
  currentCode.value = clean;

  try {
    const { data } = await api.get(`/verify/${encodeURIComponent(clean)}`);
    result.value = data;
  } catch (err: any) {
    if (err?.response?.status === 404) {
      notFound.value = true;
    } else if (err?.response?.data) {
      result.value = err.response.data;
    } else {
      notFound.value = true;
    }
  } finally {
    loading.value = false;
  }
}

function searchCertificate() {
  const clean = searchCode.value.trim();
  if (!clean) return;
  if (clean !== currentCode.value) {
    router.push(`/verify/${encodeURIComponent(clean)}`);
  } else {
    verifyCode(clean);
  }
}

watch(
  () => route.params.certificateNumber,
  (val) => {
    const next = String(val || '').trim();
    if (next) {
      searchCode.value = next;
      verifyCode(next);
    }
  }
);

onMounted(() => {
  if (currentCode.value) {
    verifyCode(currentCode.value);
  }
});
</script>

<style scoped>
.verify-page {
  min-height: 75vh;
  background: #f8fafc;
}

.verify-heading {
  font-size: 30px;
  font-weight: 600;
  color: #0f172a;
}

.verify-subheading {
  font-size: 15px;
  color: #64748b;
}

.search-bar {
  display: flex;
  align-items: center;
  max-width: 520px;
  background: #ffffff;
  border: 1px solid rgba(15, 23, 42, 0.12);
  border-radius: 999px;
  padding: 5px 6px 5px 18px;
  box-shadow: 0 4px 16px rgba(15, 23, 42, 0.04);
}

.search-input {
  flex: 1;
  border: none;
  outline: none;
  font-size: 14px;
  color: #0f172a;
  background: transparent;
}

.btn-red {
  background: #e31b23 !important;
  color: #ffffff !important;
  font-weight: 600;
  text-transform: none;
}

.search-btn {
  border-radius: 999px;
  padding: 0 22px;
}

.result-card {
  background: #ffffff;
  border: 1px solid rgba(15, 23, 42, 0.08);
  border-radius: 18px;
  box-shadow: 0 4px 16px rgba(15, 23, 42, 0.03);
}

.result-revoked {
  border-color: rgba(227, 27, 35, 0.3);
}

.status-divider {
  border-bottom: 1px solid rgba(15, 23, 42, 0.08);
}

.status-icon {
  width: 48px;
  height: 48px;
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.valid-icon {
  background: rgba(22, 163, 74, 0.1);
}

.revoked-icon {
  background: rgba(227, 27, 35, 0.1);
}

.status-title {
  font-size: 18px;
  font-weight: 600;
  color: #0f172a;
}

.status-sub {
  font-size: 13px;
  color: #64748b;
}

.field-label {
  font-size: 12px;
  color: #64748b;
  font-weight: 500;
  margin-bottom: 2px;
}

.field-value {
  font-size: 15px;
  font-weight: 600;
  color: #0f172a;
}

.field-sub {
  display: block;
  font-size: 13px;
  font-weight: 400;
  color: #475569;
}
</style>

