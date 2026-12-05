<template>
  <div class="gsfin-admin-page">
    <div class="admin-wrap">
      <!-- Header -->
      <div class="admin-header-row">
        <div>
          <h1 class="admin-title">Live Chat</h1>
          <p class="admin-subtitle">Reply to website visitors in real time.</p>
        </div>
        <div class="header-actions">
          <div class="agent-pill" v-if="agentDisplayName">
            <i class="mdi mdi-account-tie-outline"></i>
            <span>Replying as: <strong>{{ agentDisplayName }}</strong></span>
            <button
              v-if="canEditAgentName"
              type="button"
              class="agent-edit-btn"
              title="Change Main Admin chat display name"
              @click="openAgentNameEditor"
            >
              <i class="mdi mdi-pencil-outline"></i>
            </button>
          </div>
          <NuxtLink
            v-if="canEditAgentName"
            to="/dashboard/admin/settings/system-users"
            class="btn-glass"
          >
            <i class="mdi mdi-account-multiple-plus-outline"></i> Manage Agents
          </NuxtLink>
          <button type="button" class="btn-glass" @click="fetchConversations">
            <i class="mdi mdi-refresh"></i> Refresh
          </button>
        </div>
      </div>

      <!-- Inline Edit Agent Display Name Bar (Main/Super Admin) -->
      <form v-if="editingAgentName" class="agent-name-bar" @submit.prevent="saveAgentDisplayName">
        <span class="agent-bar-label">Main Admin Chat Display Name:</span>
        <input
          v-model="agentNameDraft"
          type="text"
          class="agent-bar-input"
          placeholder="e.g. Ananya Sharma"
          required
        />
        <button type="submit" class="btn-red btn-sm" :disabled="savingAgentName">
          {{ savingAgentName ? 'Saving...' : 'Save Name' }}
        </button>
        <button type="button" class="btn-glass btn-sm" @click="editingAgentName = false">
          Cancel
        </button>
      </form>

      <!-- Split-Pane Chat Inbox -->
      <div class="chat-inbox-card">
        <!-- Left Pane: Conversations List -->
        <div class="inbox-sidebar">
          <div class="inbox-controls">
            <div class="search-box">
              <i class="mdi mdi-magnify"></i>
              <input
                v-model="searchQuery"
                type="text"
                class="search-input"
                placeholder="Search name, institution, phone, email..."
                @input="debouncedSearch"
              />
            </div>

            <div class="status-pills">
              <button
                v-for="tab in statusTabs"
                :key="tab.value"
                type="button"
                :class="['pill-btn', { active: statusFilter === tab.value }]"
                @click="setStatusFilter(tab.value)"
              >
                {{ tab.label }}
              </button>
            </div>
          </div>

          <div v-if="loadingList" class="inbox-empty">
            <span class="spinner-sm"></span>
            <span>Loading conversations...</span>
          </div>

          <div v-else-if="conversations.length === 0" class="inbox-empty">
            <i class="mdi mdi-chat-outline empty-icon"></i>
            <span>No conversations found.</span>
          </div>

          <div v-else class="conversation-list">
            <button
              v-for="conv in conversations"
              :key="conv.id"
              type="button"
              :class="['conv-item', { selected: selectedConv?.id === conv.id }]"
              @click="selectConversation(conv)"
            >
              <div class="conv-top">
                <span class="conv-name">{{ conv.visitor_name }}</span>
                <span class="conv-time">{{ formatShortTime(conv.last_message_at || conv.created_at) }}</span>
              </div>
              <div v-if="conv.institution_name" class="conv-inst">
                <i class="mdi mdi-domain"></i> {{ conv.institution_name }}
              </div>
              <div class="conv-bottom">
                <span class="conv-preview">{{ conv.last_message_preview || 'No messages yet' }}</span>
                <span v-if="conv.unread_admin_count > 0" class="conv-unread-badge">
                  {{ conv.unread_admin_count }}
                </span>
                <span v-else-if="conv.status === 'closed'" class="conv-closed-tag">Closed</span>
              </div>
            </button>
          </div>
        </div>

        <!-- Right Pane: Active Thread -->
        <div class="inbox-thread">
          <div v-if="!selectedConv" class="thread-placeholder">
            <div class="placeholder-icon">
              <i class="mdi mdi-chat-processing-outline"></i>
            </div>
            <h3>Select a conversation</h3>
            <p>Choose a visitor from the left to view their details and reply.</p>
          </div>

          <template v-else>
            <!-- Visitor Info Bar -->
            <div class="thread-header">
              <div class="visitor-profile">
                <div class="visitor-avatar">{{ getInitials(selectedConv.visitor_name) }}</div>
                <div>
                  <div class="visitor-name-row">
                    <h2>{{ selectedConv.visitor_name }}</h2>
                    <span :class="['status-chip', selectedConv.status]">
                      {{ selectedConv.status === 'open' ? 'Open' : 'Closed' }}
                    </span>
                  </div>
                  <div class="visitor-meta-list">
                    <span v-if="selectedConv.institution_name">
                      <i class="mdi mdi-domain"></i> {{ selectedConv.institution_name }}
                    </span>
                    <span v-if="selectedConv.phone">
                      <i class="mdi mdi-phone-outline"></i> {{ selectedConv.phone }}
                    </span>
                    <span v-if="selectedConv.email">
                      <i class="mdi mdi-email-outline"></i> {{ selectedConv.email }}
                    </span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                class="btn-glass btn-sm"
                @click="toggleStatus"
              >
                <i :class="['mdi', selectedConv.status === 'open' ? 'mdi-check-circle-outline' : 'mdi-restore']"></i>
                <span>{{ selectedConv.status === 'open' ? 'Close Chat' : 'Reopen Chat' }}</span>
              </button>
            </div>

            <!-- Messages List -->
            <div ref="threadScroll" class="thread-messages">
              <div v-if="loadingMessages" class="inbox-empty">
                <span class="spinner-sm"></span>
                <span>Loading messages...</span>
              </div>

              <template v-else>
                <div
                  v-for="msg in activeMessages"
                  :key="msg.id"
                  :class="['msg-row', `msg-${msg.sender_type}`]"
                >
                  <div v-if="msg.sender_type === 'system'" class="system-note">
                    {{ msg.message }}
                  </div>
                  <div v-else class="msg-bubble">
                    <div class="msg-sender">
                      {{ msg.sender_type === 'admin' ? (msg.sender_name || 'GSFIN Admin') : selectedConv.visitor_name }}
                    </div>
                    <div class="msg-text">{{ msg.message }}</div>
                    <div class="msg-time">{{ formatFullTime(msg.created_at) }}</div>
                  </div>
                </div>
              </template>
            </div>

            <!-- Reply Composer -->
            <form class="thread-composer" @submit.prevent="sendReply">
              <textarea
                v-model="replyDraft"
                rows="2"
                class="composer-textarea"
                placeholder="Write a reply... (Press Enter to send, Shift+Enter for new line)"
                :disabled="sendingReply"
                @keydown.enter.exact.prevent="sendReply"
              ></textarea>
              <button
                type="submit"
                class="btn-red"
                :disabled="sendingReply || !replyDraft.trim()"
              >
                <i class="mdi mdi-send"></i>
                <span>{{ sendingReply ? 'Sending...' : 'Send Reply' }}</span>
              </button>
            </form>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, nextTick, onMounted, onUnmounted } from 'vue';
import { io, type Socket } from 'socket.io-client';
import { useAuthStore } from '@/stores/auth';
import { useNavStore } from '@/stores/nav';
import { useApi } from '@/composables/useApi';

definePageMeta({
  layout: 'dashboard',
  middleware: ['auth', 'role'],
  role: ['super_admin', 'main_admin', 'sub_admin', 'support_agent']
});

const api = useApi();
const authStore = useAuthStore();
const navStore = useNavStore();
const runtimeConfig = useRuntimeConfig();
const socketUrl = (runtimeConfig.public.apiBase || 'http://localhost:5000/api').replace(/\/api\/?$/, '');

const statusTabs = [
  { label: 'All', value: 'all' },
  { label: 'Open', value: 'open' },
  { label: 'Closed', value: 'closed' }
];

const loadingList = ref(true);
const loadingMessages = ref(false);
const sendingReply = ref(false);
const statusFilter = ref<'all' | 'open' | 'closed'>('all');
const searchQuery = ref('');
const conversations = ref<any[]>([]);
const selectedConv = ref<any>(null);
const activeMessages = ref<any[]>([]);
const replyDraft = ref('');
const threadScroll = ref<HTMLElement | null>(null);
const agentDisplayName = ref('');
const canEditAgentName = ref(false);
const editingAgentName = ref(false);
const agentNameDraft = ref('');
const savingAgentName = ref(false);

let socket: Socket | null = null;
let searchTimeout: ReturnType<typeof setTimeout> | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;

function getInitials(name: string) {
  return String(name || 'V')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(p => p[0]?.toUpperCase() || '')
    .join('');
}

function formatShortTime(iso: string) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    const now = new Date();
    if (d.toDateString() === now.toDateString()) {
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

function formatFullTime(iso: string) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return '';
  }
}

async function scrollToBottom() {
  await nextTick();
  if (threadScroll.value) {
    threadScroll.value.scrollTop = threadScroll.value.scrollHeight;
  }
}

function syncNavBadge(totalUnread: number) {
  const item = navStore.navItems.find(i => i.label === 'Live Chat');
  if (item) {
    item.badge = totalUnread > 0 ? String(totalUnread) : undefined;
  }
}

async function fetchConversations(silent = false) {
  if (!silent) loadingList.value = true;
  try {
    const { data } = await api.get('/admin/chat/conversations', {
      params: {
        status: statusFilter.value,
        search: searchQuery.value.trim()
      }
    });
    conversations.value = data?.conversations || [];
    syncNavBadge(Number(data?.totalUnread || 0));

    if (selectedConv.value) {
      const updated = conversations.value.find(c => c.id === selectedConv.value.id);
      if (updated) {
        selectedConv.value = { ...selectedConv.value, ...updated };
      }
    }
  } catch (err) {
    console.error('Failed to fetch chat conversations:', err);
  } finally {
    loadingList.value = false;
  }
}

function setStatusFilter(val: 'all' | 'open' | 'closed') {
  statusFilter.value = val;
  fetchConversations();
}

function debouncedSearch() {
  if (searchTimeout) clearTimeout(searchTimeout);
  searchTimeout = setTimeout(() => {
    fetchConversations();
  }, 250);
}

async function selectConversation(conv: any) {
  if (selectedConv.value?.id && socket) {
    socket.emit('leave_chat_conversation', selectedConv.value.id);
  }
  selectedConv.value = conv;
  loadingMessages.value = true;
  try {
    const { data } = await api.get(`/admin/chat/conversations/${conv.id}/messages`);
    selectedConv.value = data?.conversation || conv;
    activeMessages.value = data?.messages || [];

    const idx = conversations.value.findIndex(c => c.id === conv.id);
    if (idx !== -1) {
      conversations.value[idx] = { ...conversations.value[idx], unread_admin_count: 0 };
    }
    if (socket) {
      socket.emit('join_chat_conversation', conv.id);
    }
    scrollToBottom();
    fetchConversations(true);
  } catch (err) {
    console.error('Failed to load conversation messages:', err);
  } finally {
    loadingMessages.value = false;
  }
}

async function sendReply() {
  const text = replyDraft.value.trim();
  if (!text || !selectedConv.value?.id || sendingReply.value) return;

  sendingReply.value = true;
  replyDraft.value = '';
  try {
    const { data } = await api.post(`/admin/chat/conversations/${selectedConv.value.id}/reply`, {
      message: text
    });
    if (data?.message && !activeMessages.value.some(m => m.id === data.message.id)) {
      activeMessages.value.push(data.message);
      scrollToBottom();
    }
    selectedConv.value.status = 'open';
    fetchConversations(true);
  } catch (err) {
    replyDraft.value = text;
    console.error('Failed to send reply:', err);
  } finally {
    sendingReply.value = false;
  }
}

async function toggleStatus() {
  if (!selectedConv.value?.id) return;
  const nextStatus = selectedConv.value.status === 'open' ? 'closed' : 'open';
  try {
    await api.patch(`/admin/chat/conversations/${selectedConv.value.id}/status`, {
      status: nextStatus
    });
    selectedConv.value.status = nextStatus;
    fetchConversations(true);
  } catch (err) {
    console.error('Failed to update status:', err);
  }
}

function connectSocket() {
  if (!authStore.accessToken) return;
  socket = io(socketUrl, {
    auth: { token: authStore.accessToken },
    transports: ['websocket', 'polling']
  });

  socket.on('chat:new_conversation', () => {
    fetchConversations(true);
  });

  socket.on('chat:inbox_update', () => {
    fetchConversations(true);
  });

  socket.on('chat:new_message', (msg: any) => {
    if (selectedConv.value?.id === msg.conversation_id) {
      if (!activeMessages.value.some(m => m.id === msg.id)) {
        activeMessages.value.push(msg);
        scrollToBottom();
      }
      if (msg.sender_type === 'visitor') {
        api.get(`/admin/chat/conversations/${msg.conversation_id}/messages`).catch(() => {});
      }
    }
    fetchConversations(true);
  });
}

async function fetchAgentProfile() {
  try {
    const { data } = await api.get('/admin/chat/agent-profile');
    agentDisplayName.value = data?.displayName || '';
    canEditAgentName.value = !!data?.canEditAdminDisplayName;
  } catch (err) {
    console.error('Failed to fetch agent profile:', err);
  }
}

function openAgentNameEditor() {
  agentNameDraft.value = agentDisplayName.value;
  editingAgentName.value = true;
}

async function saveAgentDisplayName() {
  const name = agentNameDraft.value.trim();
  if (!name || savingAgentName.value) return;
  savingAgentName.value = true;
  try {
    const { data } = await api.put('/admin/chat/agent-profile', { displayName: name });
    agentDisplayName.value = data?.displayName || name;
    editingAgentName.value = false;
  } catch (err: any) {
    alert(err?.response?.data?.message || 'Failed to update display name.');
  } finally {
    savingAgentName.value = false;
  }
}

onMounted(() => {
  fetchAgentProfile();
  fetchConversations();
  connectSocket();
  pollTimer = setInterval(() => {
    fetchConversations(true);
  }, 15000);
});

onUnmounted(() => {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (searchTimeout) {
    clearTimeout(searchTimeout);
  }
});
</script>

<style scoped>
.gsfin-admin-page {
  background: #F8FAFC;
  min-height: calc(100vh - 56px);
  padding: 28px 24px;
}

.admin-wrap {
  max-width: 1320px;
  margin: 0 auto;
}

.admin-header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 20px;
}

.admin-title {
  font-size: 24px;
  font-weight: 600;
  color: #0F172A;
  margin: 0;
}

.admin-subtitle {
  font-size: 13.5px;
  color: #64748B;
  margin: 4px 0 0;
}

.header-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}

.agent-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 7px 12px;
  border-radius: 10px;
  background: #FEF2F2;
  border: 1px solid rgba(227, 27, 35, 0.25);
  color: #0F172A;
  font-size: 13px;
}

.agent-pill i {
  color: #E31B23;
}

.agent-pill strong {
  font-weight: 600;
  color: #E31B23;
}

.agent-edit-btn {
  border: none;
  background: transparent;
  color: #64748B;
  cursor: pointer;
  padding: 2px 4px;
  border-radius: 6px;
}

.agent-edit-btn:hover {
  color: #E31B23;
  background: rgba(227, 27, 35, 0.08);
}

.agent-name-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding: 12px 16px;
  margin-bottom: 16px;
  background: #FFFFFF;
  border: 1px solid rgba(15, 23, 42, 0.08);
  border-radius: 14px;
}

.agent-bar-label {
  font-size: 13px;
  font-weight: 600;
  color: #0F172A;
}

.agent-bar-input {
  flex: 1;
  min-width: 200px;
  padding: 7px 12px;
  border-radius: 8px;
  border: 1px solid rgba(15, 23, 42, 0.14);
  background: #F8FAFC;
  font-size: 13px;
  color: #0F172A;
  outline: none;
}

.agent-bar-input:focus {
  background: #FFFFFF;
  border-color: #E31B23;
}

.btn-glass {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 9px 16px;
  border-radius: 10px;
  background: #FFFFFF;
  border: 1px solid rgba(15, 23, 42, 0.1);
  color: #0F172A;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: border-color 0.2s, background 0.2s;
}

.btn-glass:hover {
  border-color: rgba(227, 27, 35, 0.3);
  background: #FEF2F2;
  color: #E31B23;
}

.btn-sm {
  padding: 7px 12px;
  font-size: 12.5px;
}

.btn-red {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 10px 20px;
  border-radius: 12px;
  border: none;
  background: #E31B23;
  color: #FFFFFF;
  font-size: 13.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}

.btn-red:hover:not(:disabled) {
  background: #C4131B;
}

.btn-red:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.chat-inbox-card {
  display: grid;
  grid-template-columns: 360px 1fr;
  background: #FFFFFF;
  border: 1px solid rgba(15, 23, 42, 0.08);
  border-radius: 20px;
  box-shadow: 0 4px 16px rgba(15, 23, 42, 0.02);
  overflow: hidden;
  height: calc(100vh - 180px);
  min-height: 540px;
}

.inbox-sidebar {
  border-right: 1px solid rgba(15, 23, 42, 0.08);
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.inbox-controls {
  padding: 16px;
  border-bottom: 1px solid rgba(15, 23, 42, 0.08);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.search-box {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 10px;
  background: #F8FAFC;
  border: 1px solid rgba(15, 23, 42, 0.08);
  color: #64748B;
}

.search-input {
  border: none;
  background: transparent;
  outline: none;
  width: 100%;
  font-size: 13px;
  color: #0F172A;
}

.status-pills {
  display: flex;
  gap: 6px;
}

.pill-btn {
  flex: 1;
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid rgba(15, 23, 42, 0.08);
  background: #F8FAFC;
  color: #64748B;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.pill-btn.active {
  background: #FEF2F2;
  color: #E31B23;
  border-color: rgba(227, 27, 35, 0.25);
}

.conversation-list {
  flex: 1;
  overflow-y: auto;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.conv-item {
  width: 100%;
  text-align: left;
  padding: 12px;
  border-radius: 12px;
  border: 1px solid transparent;
  background: transparent;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s;
}

.conv-item:hover {
  background: #F8FAFC;
}

.conv-item.selected {
  background: #FEF2F2;
  border-color: rgba(227, 27, 35, 0.25);
}

.conv-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.conv-name {
  font-size: 13.5px;
  font-weight: 600;
  color: #0F172A;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.conv-time {
  font-size: 11px;
  color: #64748B;
  flex-shrink: 0;
}

.conv-inst {
  font-size: 12px;
  color: #64748B;
  margin-top: 2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.conv-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 5px;
}

.conv-preview {
  font-size: 12px;
  color: #64748B;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.conv-unread-badge {
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  border-radius: 9999px;
  background: #E31B23;
  color: #FFFFFF;
  font-size: 11px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.conv-closed-tag {
  font-size: 10.5px;
  font-weight: 600;
  color: #64748B;
  background: #F1F5F9;
  padding: 2px 7px;
  border-radius: 6px;
  flex-shrink: 0;
}

.inbox-thread {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.thread-placeholder {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 32px;
  color: #64748B;
}

.placeholder-icon {
  width: 56px;
  height: 56px;
  border-radius: 16px;
  background: #FEF2F2;
  color: #E31B23;
  font-size: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 14px;
}

.thread-placeholder h3 {
  font-size: 17px;
  font-weight: 600;
  color: #0F172A;
  margin: 0 0 6px;
}

.thread-placeholder p {
  font-size: 13.5px;
  margin: 0;
}

.thread-header {
  padding: 16px 20px;
  border-bottom: 1px solid rgba(15, 23, 42, 0.08);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.visitor-profile {
  display: flex;
  align-items: center;
  gap: 12px;
}

.visitor-avatar {
  width: 42px;
  height: 42px;
  border-radius: 12px;
  background: #FEF2F2;
  color: #E31B23;
  border: 1px solid rgba(227, 27, 35, 0.2);
  font-weight: 600;
  font-size: 14px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.visitor-name-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.visitor-name-row h2 {
  font-size: 16px;
  font-weight: 600;
  color: #0F172A;
  margin: 0;
}

.status-chip {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 9999px;
}

.status-chip.open {
  background: #DCFCE7;
  color: #166534;
}

.status-chip.closed {
  background: #F1F5F9;
  color: #475569;
}

.visitor-meta-list {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  font-size: 12px;
  color: #64748B;
  margin-top: 3px;
}

.visitor-meta-list span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.thread-messages {
  flex: 1;
  overflow-y: auto;
  padding: 20px;
  background: #F8FAFC;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.msg-row {
  display: flex;
  width: 100%;
}

.msg-admin {
  justify-content: flex-end;
}

.msg-visitor {
  justify-content: flex-start;
}

.msg-system {
  justify-content: center;
}

.system-note {
  font-size: 12px;
  color: #64748B;
  background: #FFFFFF;
  border: 1px solid rgba(15, 23, 42, 0.08);
  padding: 6px 14px;
  border-radius: 9999px;
}

.msg-bubble {
  max-width: 72%;
  padding: 11px 14px;
  border-radius: 16px;
  font-size: 13.5px;
  line-height: 1.5;
  word-break: break-word;
}

.msg-admin .msg-bubble {
  background: #E31B23;
  color: #FFFFFF;
  border-bottom-right-radius: 4px;
}

.msg-visitor .msg-bubble {
  background: #FFFFFF;
  color: #0F172A;
  border: 1px solid rgba(15, 23, 42, 0.08);
  border-bottom-left-radius: 4px;
}

.msg-sender {
  font-size: 11px;
  font-weight: 600;
  opacity: 0.85;
  margin-bottom: 3px;
}

.msg-time {
  font-size: 10.5px;
  opacity: 0.72;
  margin-top: 5px;
  text-align: right;
}

.thread-composer {
  padding: 14px 18px;
  border-top: 1px solid rgba(15, 23, 42, 0.08);
  background: #FFFFFF;
  display: flex;
  align-items: flex-end;
  gap: 12px;
}

.composer-textarea {
  flex: 1;
  padding: 10px 14px;
  border-radius: 12px;
  border: 1px solid rgba(15, 23, 42, 0.12);
  background: #F8FAFC;
  font-size: 13.5px;
  color: #0F172A;
  font-family: inherit;
  resize: none;
  outline: none;
}

.composer-textarea:focus {
  background: #FFFFFF;
  border-color: #E31B23;
}

.inbox-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 24px;
  color: #64748B;
  font-size: 13px;
}

.empty-icon {
  font-size: 28px;
  color: #94A3B8;
}

.spinner-sm {
  width: 20px;
  height: 20px;
  border: 2px solid rgba(227, 27, 35, 0.2);
  border-top-color: #E31B23;
  border-radius: 50%;
  animation: spin 0.7s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 960px) {
  .chat-inbox-card {
    grid-template-columns: 1fr;
    height: auto;
  }

  .inbox-sidebar {
    border-right: none;
    border-bottom: 1px solid rgba(15, 23, 42, 0.08);
    max-height: 320px;
  }

  .thread-messages {
    min-height: 300px;
    max-height: 400px;
  }
}
</style>

