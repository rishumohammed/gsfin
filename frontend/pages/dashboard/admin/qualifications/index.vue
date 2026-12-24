<template>
  <div class="gsfin-admin-page">
    <div class="admin-wrap">

      <!-- ═══ TOP HEADER ═══ -->
      <div class="admin-header-row">
        <div>
          <h1 class="admin-title">Certifications</h1>
        </div>

        <div class="header-actions">
          <NuxtLink to="/#schemes" target="_blank" class="btn-glass">
            <i class="mdi mdi-open-in-new"></i> View on Website
          </NuxtLink>
          <button class="btn-red" @click="openDialog()">
            <i class="mdi mdi-plus"></i> Add Certification
          </button>
        </div>
      </div>

      <!-- Alert Banner -->
      <Transition name="fade">
        <div v-if="error" class="error-banner">
          <i class="mdi mdi-alert-circle-outline"></i>
          <span>{{ error }}</span>
          <button class="close-alert-btn" @click="error = null"><i class="mdi mdi-close"></i></button>
        </div>
      </Transition>

      <!-- ═══ DATA TABLE CONTAINER ═══ -->
      <div class="panel-card mt-4">
        <div class="panel-card-header">
          <div class="panel-filter-row">
            <div class="search-input-wrap">
              <i class="mdi mdi-magnify search-icon"></i>
              <input
                v-model="searchQuery"
                type="text"
                placeholder="Search qualifications..."
                class="table-search-input"
              />
            </div>

            <select v-model="statusFilter" class="table-select-filter">
              <option value="All">All Statuses</option>
              <option value="active">Active</option>
              <option value="draft">Draft</option>
            </select>
          </div>

          <span class="total-count-badge">Total: {{ filteredQualifications.length }} Qualifications</span>
        </div>

        <div class="table-responsive">
          <table class="gsfin-table">
            <thead>
              <tr>
                <th>Qualification Standard</th>
                <th>Certificate (CPD / Color)</th>
                <th>Status</th>
                <th>Display Order</th>
                <th class="th-actions">Actions</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="loading">
                <td colspan="5" class="text-center py-8 text-slate-500">
                  <span class="spinner-sm-red"></span> Loading Qualifications...
                </td>
              </tr>
              <tr v-else-if="filteredQualifications.length === 0">
                <td colspan="5" class="text-center py-8 text-slate-500">
                  <i class="mdi mdi-certificate-outline text-3xl block mb-2 text-slate-400"></i>
                  No Qualifications Found
                </td>
              </tr>
              <tr v-for="q in paginatedQualifications" :key="q.id">
                <td>
                  <div class="qual-cell-row">
                    <div class="qual-thumb">
                      <img :src="q.image_url || '/hero-bk.png'" :alt="q.name" />
                    </div>
                    <div>
                      <div class="qual-name">{{ q.name }}</div>
                      <div class="qual-sub text-slate-500">{{ q.subtitle || q.short_description }}</div>
                    </div>
                  </div>
                </td>
                <td>
                  <div class="cert-meta-cell">
                    <span class="cpd-pill">{{ q.cpd_points ?? 18 }} CPD</span>
                    <span class="color-dot-pill" :title="q.certificate_accent_color || '#8DC63F (Default)'">
                      <span
                        class="color-dot-swatch"
                        :style="{ backgroundColor: q.certificate_accent_color || '#8DC63F' }"
                      ></span>
                      <span class="color-dot-code">{{ q.certificate_accent_color || 'Default' }}</span>
                    </span>
                  </div>
                </td>
                <td>
                  <button
                    class="badge-chip cursor-pointer border-0"
                    :class="q.is_active ? 'chip-green' : 'chip-slate'"
                    @click="toggleActive(q)"
                  >
                    {{ q.is_active ? 'Active' : 'Draft' }}
                  </button>
                </td>
                <td>
                  <div class="order-adjust-wrap">
                    <span>{{ q.order_index }}</span>
                    <div class="order-btns">
                      <button class="order-btn" @click="changeOrder(q, -1)"><i class="mdi mdi-chevron-up"></i></button>
                      <button class="order-btn" @click="changeOrder(q, 1)"><i class="mdi mdi-chevron-down"></i></button>
                    </div>
                  </div>
                </td>
                <td>
                  <div class="actions-cell">
                    <NuxtLink :to="`/dashboard/admin/qualifications/${q.id}`" class="btn-table-action btn-view" title="View">
                      <i class="mdi mdi-eye-outline"></i>
                    </NuxtLink>
                    <button class="btn-table-action btn-edit" title="Edit" @click="openDialog(q)">
                      <i class="mdi mdi-pencil"></i>
                    </button>
                    <button class="btn-table-action btn-danger" title="Delete" @click="confirmDelete(q)">
                      <i class="mdi mdi-trash-can-outline"></i>
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
          <AppPagination
            v-if="filteredQualifications.length > 0"
            v-model="page"
            v-model:items-per-page="perPage"
            :total-items="filteredQualifications.length"
            :per-page-options="[10, 25, 50, 100]"
          />
        </div>
      </div>

    </div>

    <!-- ═══ VIEW QUALIFICATION DETAIL MODAL ═══ -->
    <Teleport to="body">
      <Transition name="fade">
        <div v-if="viewDialog" class="modal-overlay" @click.self="viewDialog = false">
          <div class="modal-card modal-lg">
            <div class="modal-header">
              <div class="qual-detail-header-flex">
                <div class="qual-thumb-lg">
                  <img :src="itemToView?.image_url || '/hero-bk.png'" :alt="itemToView?.name" />
                </div>
                <div>
                  <h3 class="modal-title-text">{{ itemToView?.name }}</h3>
                  <div class="text-xs text-slate-500 font-mono">Slug: {{ itemToView?.slug }}</div>
                </div>
              </div>
              <button class="modal-close-btn" @click="viewDialog = false"><i class="mdi mdi-close"></i></button>
            </div>

            <div class="modal-body space-y-6">
              <div class="kpi-meta-grid">
                <div class="meta-box">
                  <span class="meta-label">Category</span>
                  <span class="meta-val">{{ itemToView?.category }}</span>
                </div>
                <div class="meta-box">
                  <span class="meta-label">Level</span>
                  <span class="meta-val">{{ itemToView?.level }}</span>
                </div>
                <div class="meta-box">
                  <span class="meta-label">Duration</span>
                  <span class="meta-val">{{ itemToView?.duration }}</span>
                </div>
                <div class="meta-box">
                  <span class="meta-label">Validity</span>
                  <span class="meta-val">{{ itemToView?.validity }}</span>
                </div>
              </div>

              <div v-if="itemToView?.subtitle">
                <h4 class="section-subhead">Subtitle / Tagline</h4>
                <p class="text-slate-700 text-sm font-semibold mb-0">{{ itemToView.subtitle }}</p>
              </div>

              <div>
                <h4 class="section-subhead">Executive Overview &amp; Description</h4>
                <p class="text-slate-600 text-sm leading-relaxed whitespace-pre-line">{{ itemToView?.full_description || itemToView?.short_description || 'No detailed overview available.' }}</p>
              </div>

              <div v-if="itemToView?.key_modules && itemToView.key_modules.length > 0">
                <h4 class="section-subhead">Key Learning Modules ({{ itemToView.key_modules.length }})</h4>
                <ul class="detail-list">
                  <li v-for="(m, idx) in itemToView.key_modules" :key="idx">
                    <i class="mdi mdi-check-circle text-red mr-2"></i> {{ m }}
                  </li>
                </ul>
              </div>

              <div v-if="itemToView?.who_should_attend && itemToView.who_should_attend.length > 0">
                <h4 class="section-subhead">Target Audience / Who Should Attend</h4>
                <div class="badge-flex">
                  <span v-for="(a, idx) in itemToView.who_should_attend" :key="idx" class="audience-badge">
                    <i class="mdi mdi-account-group-outline mr-1"></i> {{ a }}
                  </span>
                </div>
              </div>

              <div v-if="itemToView?.benefits && itemToView.benefits.length > 0">
                <h4 class="section-subhead">Key Qualification Benefits</h4>
                <ul class="detail-list">
                  <li v-for="(b, idx) in itemToView.benefits" :key="idx">
                    <i class="mdi mdi-star-outline text-amber-500 mr-2"></i> {{ b }}
                  </li>
                </ul>
              </div>

              <div v-if="itemToView?.prerequisites && itemToView.prerequisites.length > 0">
                <h4 class="section-subhead">Prerequisites</h4>
                <ul class="detail-list">
                  <li v-for="(p, idx) in itemToView.prerequisites" :key="idx">
                    <i class="mdi mdi-shield-outline text-indigo-500 mr-2"></i> {{ p }}
                  </li>
                </ul>
              </div>
            </div>

            <div class="modal-footer flex justify-between">
              <NuxtLink :to="`/qualifications/${itemToView?.slug}`" target="_blank" class="btn-glass">
                <i class="mdi mdi-open-in-new"></i> Open Public Catalog Page
              </NuxtLink>

              <div class="flex items-center gap-2">
                <button class="btn-glass" @click="viewDialog = false">Close</button>
                <button class="btn-red" @click="switchToEdit">
                  <i class="mdi mdi-pencil-outline"></i> Edit Standard
                </button>
              </div>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>

    <!-- ═══ ADD / EDIT QUALIFICATION MODAL ═══ -->
    <Teleport to="body">
      <Transition name="fade">
        <div v-if="dialog" class="modal-overlay" @click.self="closeDialog">
          <div class="modal-card modal-lg">
            <div class="modal-header">
              <h3>{{ editedItem.id ? 'Edit Qualification Standard' : 'Add New Qualification Standard' }}</h3>
              <button class="modal-close-btn" @click="closeDialog"><i class="mdi mdi-close"></i></button>
            </div>

            <!-- Tab Navigation inside Modal -->
            <div class="modal-tabs-bar">
              <button class="modal-tab-btn" :class="{ 'active': modalTab === 'basic' }" @click="modalTab = 'basic'">
                1. Basic Metadata
              </button>
              <button class="modal-tab-btn" :class="{ 'active': modalTab === 'curriculum' }" @click="modalTab = 'curriculum'">
                2. Curriculum &amp; Modules
              </button>
              <button class="modal-tab-btn" :class="{ 'active': modalTab === 'audience' }" @click="modalTab = 'audience'">
                3. Audience &amp; Benefits
              </button>
            </div>

            <div class="modal-body">
              <!-- TAB 1: BASIC METADATA -->
              <div v-if="modalTab === 'basic'" class="modal-tab-content">
                <div class="form-row-2 mb-3">
                  <div class="form-group">
                    <label class="form-label">Qualification Name *</label>
                    <input v-model="editedItem.name" type="text" placeholder="CODEX HACCP" class="modal-input" @input="autoGenerateSlug" />
                  </div>
                  <div class="form-group">
                    <label class="form-label">URL Slug *</label>
                    <input v-model="editedItem.slug" type="text" placeholder="codex-haccp" class="modal-input" />
                  </div>
                </div>

                <div class="form-group mb-3">
                  <label class="form-label">Subtitle Header</label>
                  <input v-model="editedItem.subtitle" type="text" placeholder="Hazard Analysis &amp; Critical Control Points..." class="modal-input" />
                </div>

                <div class="form-group mb-3">
                  <label class="form-label">Short Description</label>
                  <textarea v-model="editedItem.short_description" rows="2" placeholder="Brief summary for catalog cards..." class="modal-textarea"></textarea>
                </div>

                <div class="form-row-2 mb-3">
                  <div class="form-group">
                    <label class="form-label">Category</label>
                    <select v-model="editedItem.category" class="modal-select">
                      <option value="Food Safety">Food Safety</option>
                      <option value="Quality Management">Quality Management</option>
                      <option value="Food Science">Food Science</option>
                    </select>
                  </div>
                  <div class="form-group">
                    <label class="form-label">Level Tag</label>
                    <input v-model="editedItem.level" type="text" placeholder="Advanced Level" class="modal-input" />
                  </div>
                </div>

                <div class="form-row-2 mb-3">
                  <div class="form-group">
                    <label class="form-label">Duration</label>
                    <input v-model="editedItem.duration" type="text" placeholder="35 Hours Self-Paced + Exam" class="modal-input" />
                  </div>
                  <div class="form-group">
                    <label class="form-label">Assessment Type</label>
                    <input v-model="editedItem.assessment_type" type="text" placeholder="Online Exam (Proctored)" class="modal-input" />
                  </div>
                </div>

                <div class="form-row-2 mb-3">
                  <div class="form-group">
                    <label class="form-label">Validity Period</label>
                    <input v-model="editedItem.validity" type="text" placeholder="3 Years International Recognition" class="modal-input" />
                  </div>
                  <div class="form-group">
                    <label class="form-label">Red Badge Tag (Optional)</label>
                    <input v-model="editedItem.badge_tag" type="text" placeholder="Global Standard" class="modal-input" />
                  </div>
                </div>

                <div class="form-group mb-3">
                  <label class="form-label">Banner Image URL</label>
                  <input v-model="editedItem.image_url" type="text" placeholder="/img/course-haccp.jpg" class="modal-input" />
                </div>

                <div class="cert-settings-box mt-4">
                  <div class="cert-settings-title">Certificate &amp; CPD Settings</div>
                  <div class="form-row-2 mb-3">
                    <div class="form-group">
                      <label class="form-label">CPD Points</label>
                      <input v-model.number="editedItem.cpd_points" type="number" min="0" max="999" placeholder="18" class="modal-input" />
                    </div>
                    <div class="form-group">
                      <label class="form-label">Qualification Number</label>
                      <input v-model="editedItem.qualification_number" type="text" placeholder="e.g. GBIA7301/3" class="modal-input" />
                    </div>
                  </div>
                  <div class="form-group">
                    <label class="form-label">Certificate Ribbon Color</label>
                    <CertificateAccentColorPicker v-model="editedItem.certificate_accent_color" />
                  </div>
                </div>
              </div>

              <!-- TAB 2: CURRICULUM & MODULES -->
              <div v-else-if="modalTab === 'curriculum'" class="modal-tab-content">
                <div class="form-group mb-4">
                  <label class="form-label">Executive Overview / Full Description</label>
                  <textarea v-model="editedItem.full_description" rows="4" placeholder="Comprehensive detail narrative..." class="modal-textarea"></textarea>
                </div>

                <div class="list-editor-wrap mb-4">
                  <div class="list-editor-head">
                    <label class="form-label">Key Learning Modules</label>
                    <button type="button" class="btn-add-sm" @click="addModule"><i class="mdi mdi-plus"></i> Add Module</button>
                  </div>
                  <div v-for="(m, idx) in editedItem.key_modules" :key="idx" class="list-editor-row mb-2">
                    <input v-model="editedItem.key_modules[idx]" type="text" placeholder="Module Title (e.g. Module 1: Hazard Analysis)" class="modal-input" />
                    <button type="button" class="btn-del-icon" @click="removeModule(idx)"><i class="mdi mdi-close"></i></button>
                  </div>
                </div>
              </div>

              <!-- TAB 3: AUDIENCE & BENEFITS -->
              <div v-else-if="modalTab === 'audience'" class="modal-tab-content">
                <div class="list-editor-wrap mb-4">
                  <div class="list-editor-head">
                    <label class="form-label">Who Should Attend</label>
                    <button type="button" class="btn-add-sm" @click="addAttendee"><i class="mdi mdi-plus"></i> Add Target Role</button>
                  </div>
                  <div v-for="(att, idx) in editedItem.who_should_attend" :key="idx" class="list-editor-row mb-2">
                    <input v-model="editedItem.who_should_attend[idx]" type="text" placeholder="Target Role (e.g. Food Safety Managers)" class="modal-input" />
                    <button type="button" class="btn-del-icon" @click="removeAttendee(idx)"><i class="mdi mdi-close"></i></button>
                  </div>
                </div>

                <div class="list-editor-wrap mb-4">
                  <div class="list-editor-head">
                    <label class="form-label">Key Benefits</label>
                    <button type="button" class="btn-add-sm" @click="addBenefit"><i class="mdi mdi-plus"></i> Add Benefit</button>
                  </div>
                  <div v-for="(b, idx) in editedItem.benefits" :key="idx" class="list-editor-row mb-2">
                    <input v-model="editedItem.benefits[idx]" type="text" placeholder="Benefit (e.g. GFSI Alignment)" class="modal-input" />
                    <button type="button" class="btn-del-icon" @click="removeBenefit(idx)"><i class="mdi mdi-close"></i></button>
                  </div>
                </div>

                <div class="list-editor-wrap mb-4">
                  <div class="list-editor-head">
                    <label class="form-label">Prerequisites</label>
                    <button type="button" class="btn-add-sm" @click="addPrereq"><i class="mdi mdi-plus"></i> Add Prerequisite</button>
                  </div>
                  <div v-for="(p, idx) in editedItem.prerequisites" :key="idx" class="list-editor-row mb-2">
                    <input v-model="editedItem.prerequisites[idx]" type="text" placeholder="Prerequisite (e.g. Basic food hygiene)" class="modal-input" />
                    <button type="button" class="btn-del-icon" @click="removePrereq(idx)"><i class="mdi mdi-close"></i></button>
                  </div>
                </div>
              </div>
            </div>

            <div class="modal-footer">
              <button class="btn-glass" @click="closeDialog">Cancel</button>
              <button class="btn-red" :disabled="saving" @click="saveItem">
                {{ saving ? 'Saving...' : (editedItem.id ? 'Update Qualification' : 'Save Qualification') }}
              </button>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>

    <!-- Delete Confirmation Modal -->
    <Teleport to="body">
      <Transition name="fade">
        <div v-if="deleteDialog" class="modal-overlay" @click.self="deleteDialog = false">
          <div class="modal-card modal-sm text-center pa-6">
            <i class="mdi mdi-alert-circle-outline text-red text-5xl mb-2"></i>
            <h3 class="font-semibold text-slate-900 text-xl mb-2" style="font-weight: 600;">Delete Qualification?</h3>
            <p class="text-slate-500 text-sm mb-6">
              Are you sure you want to delete <strong>{{ itemToDelete?.name }}</strong>?
            </p>
            <div class="modal-footer-center">
              <button class="btn-glass" @click="deleteDialog = false">Cancel</button>
              <button class="btn-red" :disabled="deleting" @click="deleteItem">
                {{ deleting ? 'Deleting...' : 'Confirm Delete' }}
              </button>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>

  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { useApi } from '@/composables/useApi';
import AppPagination from '@/components/common/AppPagination.vue';
import CertificateAccentColorPicker from '@/components/admin/CertificateAccentColorPicker.vue';

definePageMeta({
  layout: 'dashboard',
  middleware: ['auth']
});

const api = useApi();
const loading = ref(true);
const saving = ref(false);
const deleting = ref(false);
const qualifications = ref<any[]>([]);
const error = ref<string | null>(null);

const searchQuery = ref('');
const statusFilter = ref('All');
const modalTab = ref('basic');

const dialog = ref(false);
const deleteDialog = ref(false);
const viewDialog = ref(false);
const itemToView = ref<any>(null);

const defaultItem = {
  id: null,
  slug: '',
  name: '',
  subtitle: '',
  short_description: '',
  full_description: '',
  category: 'Food Safety',
  level: 'Advanced',
  duration: '35 Hours Self-Paced + Exam',
  assessment_type: 'Online Examination',
  validity: '3 Years International Recognition',
  prerequisites: [] as string[],
  key_modules: [] as string[],
  who_should_attend: [] as string[],
  benefits: [] as string[],
  badge_tag: '',
  image_url: '',
  icon_name: 'mdi-certificate',
  order_index: 0,
  is_active: true,
  qualification_number: '',
  cpd_points: 18,
  certificate_accent_color: ''
};

const editedItem = ref({ ...defaultItem });
const itemToDelete = ref<any>(null);

const openViewModal = (item: any) => {
  itemToView.value = item;
  viewDialog.value = true;
};

const switchToEdit = () => {
  const item = itemToView.value;
  viewDialog.value = false;
  openDialog(item);
};

const availableCategories = computed(() => {
  const cats = new Set<string>();
  qualifications.value.forEach((q) => {
    if (q.category) cats.add(q.category);
  });
  return ['All Categories', ...Array.from(cats).sort()];
});

const filteredQualifications = computed(() => {
  return qualifications.value.filter((q) => {
    const matchesSearch =
      !searchQuery.value ||
      q.name.toLowerCase().includes(searchQuery.value.toLowerCase()) ||
      q.slug.toLowerCase().includes(searchQuery.value.toLowerCase()) ||
      (q.subtitle && q.subtitle.toLowerCase().includes(searchQuery.value.toLowerCase())) ||
      (q.category && q.category.toLowerCase().includes(searchQuery.value.toLowerCase()));

    const matchesStatus =
      statusFilter.value === 'All' ||
      (statusFilter.value === 'active' && Boolean(q.is_active)) ||
      (statusFilter.value === 'draft' && !q.is_active);

    return matchesSearch && matchesStatus;
  });
});

const page = ref(1);
const perPage = ref(10);

const paginatedQualifications = computed(() => {
  const start = (page.value - 1) * perPage.value;
  return filteredQualifications.value.slice(start, start + perPage.value);
});

watch([searchQuery, statusFilter], () => {
  page.value = 1;
});

const fetchQualifications = async () => {
  loading.value = true;
  error.value = null;
  try {
    const { data } = await api.get('/admin/qualifications');
    qualifications.value = data;
  } catch (err: any) {
    error.value = err.message || 'Failed to fetch qualifications';
  } finally {
    loading.value = false;
  }
};

const route = useRoute();

onMounted(async () => {
  await fetchQualifications();
  if (route.query.edit) {
    const target = qualifications.value.find(q => String(q.id) === String(route.query.edit));
    if (target) {
      openDialog(target);
    }
  }
});

const autoGenerateSlug = () => {
  if (!editedItem.value.id && editedItem.value.name) {
    editedItem.value.slug = editedItem.value.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
  }
};

const openDialog = (item?: any) => {
  modalTab.value = 'basic';
  if (item) {
    editedItem.value = {
      ...item,
      cpd_points: item.cpd_points ?? 18,
      qualification_number: item.qualification_number || '',
      certificate_accent_color: item.certificate_accent_color || '',
      prerequisites: Array.isArray(item.prerequisites) ? [...item.prerequisites] : [],
      key_modules: Array.isArray(item.key_modules) ? [...item.key_modules] : [],
      who_should_attend: Array.isArray(item.who_should_attend) ? [...item.who_should_attend] : [],
      benefits: Array.isArray(item.benefits) ? [...item.benefits] : []
    };
  } else {
    editedItem.value = { ...defaultItem, order_index: qualifications.value.length + 1 };
  }
  dialog.value = true;
};

const router = useRouter();

const closeDialog = () => {
  dialog.value = false;
  editedItem.value = { ...defaultItem };
  if (route.query.edit) {
    router.replace({ path: '/dashboard/admin/qualifications' });
  }
};

const addModule = () => editedItem.value.key_modules.push('');
const removeModule = (i: number) => editedItem.value.key_modules.splice(i, 1);

const addAttendee = () => editedItem.value.who_should_attend.push('');
const removeAttendee = (i: number) => editedItem.value.who_should_attend.splice(i, 1);

const addBenefit = () => editedItem.value.benefits.push('');
const removeBenefit = (i: number) => editedItem.value.benefits.splice(i, 1);

const addPrereq = () => editedItem.value.prerequisites.push('');
const removePrereq = (i: number) => editedItem.value.prerequisites.splice(i, 1);

const saveItem = async () => {
  if (!editedItem.value.name || !editedItem.value.slug) {
    error.value = 'Name and slug are required.';
    return;
  }
  saving.value = true;
  error.value = null;

  try {
    const payload = {
      ...editedItem.value,
      key_modules: editedItem.value.key_modules.filter((m) => m.trim()),
      who_should_attend: editedItem.value.who_should_attend.filter((a) => a.trim()),
      benefits: editedItem.value.benefits.filter((b) => b.trim()),
      prerequisites: editedItem.value.prerequisites.filter((p) => p.trim())
    };

    if (editedItem.value.id) {
      await api.put(`/admin/qualifications/${editedItem.value.id}`, payload);
    } else {
      await api.post('/admin/qualifications', payload);
    }

    closeDialog();
    await fetchQualifications();
  } catch (err: any) {
    error.value = err.response?.data?.message || err.message || 'Failed to save qualification';
  } finally {
    saving.value = false;
  }
};

const toggleActive = async (item: any) => {
  try {
    await api.patch(`/admin/qualifications/${item.id}/active`, {
      is_active: !item.is_active
    });
    item.is_active = !item.is_active;
  } catch (err: any) {
    error.value = err.message || 'Failed to update status';
  }
};

const changeOrder = async (item: any, delta: number) => {
  const newOrder = Math.max(0, (item.order_index || 0) + delta);
  try {
    await api.patch(`/admin/qualifications/${item.id}/reorder`, {
      order_index: newOrder
    });
    await fetchQualifications();
  } catch (err: any) {
    error.value = err.message || 'Failed to reorder';
  }
};

const confirmDelete = (item: any) => {
  itemToDelete.value = item;
  deleteDialog.value = true;
};

const deleteItem = async () => {
  if (!itemToDelete.value) return;
  deleting.value = true;
  try {
    await api.delete(`/admin/qualifications/${itemToDelete.value.id}`);
    deleteDialog.value = false;
    itemToDelete.value = null;
    await fetchQualifications();
  } catch (err: any) {
    error.value = err.message || 'Failed to delete qualification';
  } finally {
    deleting.value = false;
  }
};
</script>

<style scoped>
/* Page-specific styles for Qualifications */

.qual-cell-row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.qual-thumb {
  width: 44px;
  height: 44px;
  border-radius: 10px;
  overflow: hidden;
  background: #F1F5F9;
  flex-shrink: 0;
}
.qual-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.qual-name { font-weight: 600; color: #0F172A; }
.qual-sub { font-size: 0.78rem; line-height: 1.3; max-width: 300px; }

.cert-meta-cell {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.cpd-pill {
  display: inline-flex;
  align-items: center;
  padding: 3px 10px;
  border-radius: 999px;
  background: #FEF2F2;
  border: 1px solid rgba(227, 27, 35, 0.2);
  color: #E31B23;
  font-size: 0.72rem;
  font-weight: 600;
}
.color-dot-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  border-radius: 999px;
  background: #F8FAFC;
  border: 1px solid rgba(15, 23, 42, 0.1);
  font-size: 0.72rem;
  font-weight: 500;
  color: #334155;
}
.color-dot-swatch {
  width: 11px;
  height: 11px;
  border-radius: 50%;
  border: 1px solid rgba(15, 23, 42, 0.2);
  flex-shrink: 0;
}
.color-dot-code {
  font-family: 'JetBrains Mono', monospace;
}
.cert-settings-box {
  background: #F8FAFC;
  border: 1px solid rgba(15, 23, 42, 0.08);
  border-radius: 14px;
  padding: 14px 16px;
}
.cert-settings-title {
  font-size: 0.76rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: #475569;
  margin-bottom: 12px;
}

.badge-chip {
  display: inline-block;
  padding: 4px 12px;
  border-radius: 50px;
  font-size: 0.72rem;
  font-weight: 600;
  text-transform: uppercase;
}

.chip-green { background: rgba(16, 185, 129, 0.1); color: #059669; }
.chip-slate { background: rgba(100, 116, 139, 0.1); color: #64748B; }
.chip-red-sm { background: rgba(227, 27, 35, 0.1); color: #E31B23; font-size: 0.68rem; font-weight: 600; padding: 2px 8px; border-radius: 4px; display: inline-block; }

.order-adjust-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 600;
}
.order-btns { display: flex; flex-direction: column; }
.order-btn {
  background: none;
  border: none;
  font-size: 1rem;
  color: #64748B;
  cursor: pointer;
  padding: 0;
  line-height: 1;
}
.order-btn:hover { color: #E31B23; }


.qual-detail-header-flex { display: flex; align-items: center; gap: 14px; }
.qual-thumb-lg { width: 48px; height: 48px; border-radius: 12px; overflow: hidden; background: #F1F5F9; flex-shrink: 0; }
.qual-thumb-lg img { width: 100%; height: 100%; object-fit: cover; }
.modal-title-text { font-size: 1.25rem; font-weight: 600; color: #0F172A; margin: 0; }

.kpi-meta-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 20px; }
@media (max-width: 640px) { .kpi-meta-grid { grid-template-columns: repeat(2, 1fr); } }
.meta-box { background: #F8FAFC; border: 1px solid rgba(15, 23, 42, 0.08); border-radius: 12px; padding: 12px 14px; display: flex; flex-direction: column; }
.meta-label { font-size: 0.68rem; font-weight: 600; color: #64748B; text-transform: uppercase; letter-spacing: 0.05em; }
.meta-val { font-size: 0.88rem; font-weight: 600; color: #0F172A; margin-top: 2px; }

.section-subhead { font-size: 0.84rem; font-weight: 600; color: #0F172A; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 8px; border-left: 3px solid #E31B23; padding-left: 8px; }
.detail-list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 6px; }
.detail-list li { font-size: 0.88rem; color: #334155; display: flex; align-items: center; }

.badge-flex { display: flex; flex-wrap: wrap; gap: 8px; }
.audience-badge { padding: 6px 14px; border-radius: 50px; background: rgba(15, 23, 42, 0.06); color: #1E293B; font-size: 0.8rem; font-weight: 600; display: inline-flex; align-items: center; }

/* Modal & Tabs */
.modal-overlay {
  position: fixed;
  inset: 0;
  z-index: 9999;
  background: rgba(15, 23, 42, 0.4);
  backdrop-filter: blur(8px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.modal-card {
  background: #FFFFFF;
  border-radius: 20px;
  width: 100%;
  max-width: 540px;
  box-shadow: 0 20px 40px rgba(15, 23, 42, 0.15);
  overflow: hidden;
  max-height: 90vh;
  display: flex;
  flex-direction: column;
}
.modal-lg { max-width: 720px; }
.modal-sm { max-width: 400px; }

.modal-header {
  padding: 20px 24px;
  border-bottom: 1px solid rgba(15, 23, 42, 0.08);
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.modal-header h3 { font-size: 1.2rem; font-weight: 600; color: #0F172A; margin: 0; }
.modal-close-btn { background: #F1F5F9; border: none; width: 32px; height: 32px; border-radius: 50%; color: #64748B; cursor: pointer; }

.modal-tabs-bar {
  display: flex;
  background: #FAFAFD;
  border-bottom: 1px solid rgba(15, 23, 42, 0.08);
  padding: 4px 16px;
  gap: 6px;
}
.modal-tab-btn {
  background: none;
  border: none;
  padding: 10px 16px;
  font-size: 0.82rem;
  font-weight: 600;
  color: #64748B;
  cursor: pointer;
  border-bottom: 2px solid transparent;
}
.modal-tab-btn.active {
  color: #E31B23;
  border-bottom-color: #E31B23;
}

.modal-body { padding: 24px; overflow-y: auto; flex: 1; }

.form-group { display: flex; flex-direction: column; gap: 6px; }
.form-label { font-size: 0.8rem; font-weight: 600; color: #334155; }
.modal-input, .modal-select, .modal-textarea {
  width: 100%;
  padding: 10px 14px;
  border-radius: 10px;
  border: 1px solid rgba(15, 23, 42, 0.12);
  background: #F8FAFC;
  font-size: 0.9rem;
  color: #0F172A;
  outline: none;
  font-family: inherit;
  box-sizing: border-box;
}
.modal-input:focus, .modal-select:focus, .modal-textarea:focus { border-color: #E31B23; background: #FFFFFF; }

.form-row-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }

.list-editor-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
.btn-add-sm {
  background: rgba(227, 27, 35, 0.1);
  color: #E31B23;
  border: none;
  padding: 4px 10px;
  border-radius: 6px;
  font-size: 0.76rem;
  font-weight: 600;
  cursor: pointer;
}
.list-editor-row { display: flex; align-items: center; gap: 8px; }
.btn-del-icon { background: none; border: none; color: #DC2626; cursor: pointer; font-size: 1.1rem; }

.modal-footer {
  padding: 16px 24px;
  background: #FAFAFD;
  border-top: 1px solid rgba(15, 23, 42, 0.06);
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
}
.modal-footer-center { display: flex; gap: 12px; justify-content: center; margin-top: 16px; }

.fade-enter-active, .fade-leave-active { transition: opacity 0.25s; }
.fade-enter-from, .fade-leave-to { opacity: 0; }
.spinner-sm-red {
  width: 16px;
  height: 16px;
  border: 2px solid rgba(227, 27, 35, 0.2);
  border-top-color: #E31B23;
  border-radius: 50%;
  animation: spin 0.75s linear infinite;
  display: inline-block;
}
@keyframes spin { to { transform: rotate(360deg); } }
</style>
