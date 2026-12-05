<template>
  <div class="gsfin-chat-root">
    <!-- Chat Window -->
    <transition name="chat-pop">
      <div v-if="isOpen" class="chat-panel" role="dialog" aria-label="GSFIN Live Chat">
        <!-- Header -->
        <div class="chat-header">
          <div class="chat-header-info">
            <div class="chat-avatar">GS</div>
            <div>
              <div class="chat-header-title">GSFIN Support</div>
              <div class="chat-header-sub">
                <span class="chat-status-dot"></span>
                <span>{{ conversation ? 'Connected with Support' : 'We typically reply promptly' }}</span>
              </div>
            </div>
          </div>
          <div class="chat-header-actions">
            <button
              v-if="conversation"
              type="button"
              class="chat-icon-btn"
              title="Start a new chat"
              @click="resetSession"
            >
              <i class="mdi mdi-refresh"></i>
            </button>
            <button
              type="button"
              class="chat-icon-btn"
              aria-label="Close chat"
              @click="isOpen = false"
            >
              <i class="mdi mdi-close"></i>
            </button>
          </div>
        </div>

        <!-- Step 1: Pre-Chat Intake Form -->
        <form v-if="!conversation" class="chat-intake-form" @submit.prevent="startChat">
          <p class="chat-intake-intro">
            Please enter your details before starting a live chat with our team.
          </p>

          <div class="chat-field">
            <label class="chat-label" for="chat-visitor-name">
              Name <span class="chat-req">*</span>
            </label>
            <input
              id="chat-visitor-name"
              v-model="form.name"
              type="text"
              required
              class="chat-input"
              placeholder="Your full name"
            />
          </div>

          <div class="chat-field">
            <label class="chat-label" for="chat-visitor-inst">Institution Name</label>
            <input
              id="chat-visitor-inst"
              v-model="form.institution_name"
              type="text"
              class="chat-input"
              placeholder="Organization or center name"
            />
          </div>

          <div class="chat-field-row">
            <div class="chat-field">
              <label class="chat-label" for="chat-visitor-phone">Phone</label>
              <input
                id="chat-visitor-phone"
                v-model="form.phone"
                type="tel"
                class="chat-input"
                placeholder="+971 50 000 0000"
              />
            </div>
            <div class="chat-field">
              <label class="chat-label" for="chat-visitor-email">Email</label>
              <input
                id="chat-visitor-email"
                v-model="form.email"
                type="email"
                class="chat-input"
                placeholder="you@domain.com"
              />
            </div>
          </div>

          <div v-if="formError" class="chat-error-box">
            <i class="mdi mdi-alert-circle-outline"></i>
            <span>{{ formError }}</span>
          </div>

          <button type="submit" class="chat-start-btn" :disabled="starting">
            <span v-if="starting">Starting Chat...</span>
            <span v-else>Start Chat</span>
            <i v-if="!starting" class="mdi mdi-arrow-right"></i>
          </button>
        </form>

        <!-- Step 2: Active Chat Thread -->
        <div v-else class="chat-thread-wrap">
          <div ref="messagesContainer" class="chat-messages">
            <div
              v-for="msg in messages"
              :key="msg.id"
              :class="['chat-msg-row', `chat-msg-${msg.sender_type}`]"
            >
              <div v-if="msg.sender_type === 'system'" class="chat-system-pill">
                {{ msg.message }}
              </div>
              <div v-else class="chat-bubble">
                <div v-if="msg.sender_type === 'admin'" class="chat-sender-label">
                  {{ msg.sender_name || 'GSFIN Support' }}
                </div>
                <div class="chat-bubble-text">{{ msg.message }}</div>
                <div class="chat-bubble-time">{{ formatTime(msg.created_at) }}</div>
              </div>
            </div>
          </div>

          <div v-if="conversation.status === 'closed'" class="chat-closed-banner">
            <span>This conversation was closed by support.</span>
            <button type="button" class="chat-reopen-link" @click="resetSession">Start New Chat</button>
          </div>

          <div v-if="sendError" class="chat-error-box" style="margin: 0 12px 8px;">
            <i class="mdi mdi-alert-circle-outline"></i>
            <span>{{ sendError }}</span>
          </div>

          <form class="chat-composer" @submit.prevent="sendMessage">
            <input
              v-model="draftMessage"
              type="text"
              class="chat-composer-input"
              placeholder="Type your message..."
              :disabled="sending"
            />
            <button
              type="submit"
              class="chat-send-btn"
              :disabled="sending || !draftMessage.trim()"
              aria-label="Send message"
            >
              <i class="mdi mdi-send"></i>
            </button>
          </form>
        </div>
      </div>
    </transition>

    <!-- Floating Launcher Button (only shown when chat is closed) -->
    <button
      v-if="!isOpen"
      type="button"
      class="chat-launcher"
      aria-label="Open live chat"
      @click="toggleOpen"
    >
      <span class="chat-launcher-icon-wrap">
        <i class="mdi mdi-chat-processing-outline"></i>
        <span class="chat-launcher-live"></span>
      </span>
      <span class="chat-launcher-text">Chat with us</span>
      <span v-if="hasUnreadReply" class="chat-unread-dot"></span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { ref, nextTick, onMounted, onUnmounted } from 'vue';
import { io, type Socket } from 'socket.io-client';

const STORAGE_KEY = 'gsfin_live_chat_session';

const runtimeConfig = useRuntimeConfig();
const apiBase = runtimeConfig.public.apiBase || 'http://localhost:5000/api';
const socketUrl = apiBase.replace(/\/api\/?$/, '');

const isOpen = ref(false);
const starting = ref(false);
const sending = ref(false);
const hasUnreadReply = ref(false);
const formError = ref('');
const sendError = ref('');
const draftMessage = ref('');
const messagesContainer = ref<HTMLElement | null>(null);

const form = ref({
  name: '',
  institution_name: '',
  phone: '',
  email: ''
});

const conversation = ref<any>(null);
const visitorToken = ref('');
const messages = ref<any[]>([]);

let socket: Socket | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;

function formatTime(iso: string) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

async function scrollToBottom() {
  await nextTick();
  if (messagesContainer.value) {
    messagesContainer.value.scrollTop = messagesContainer.value.scrollHeight;
  }
}

function appendMessageIfNew(msg: any) {
  if (!msg || !msg.id) return;
  if (messages.value.some(m => m.id === msg.id)) return;
  messages.value.push(msg);
  if (msg.sender_type === 'admin' && !isOpen.value) {
    hasUnreadReply.value = true;
  }
  scrollToBottom();
}

function connectSocket() {
  if (!conversation.value?.id || !visitorToken.value) return;
  if (socket) {
    socket.disconnect();
    socket = null;
  }

  socket = io(socketUrl, {
    auth: {
      visitorToken: visitorToken.value,
      conversationId: conversation.value.id
    },
    transports: ['websocket', 'polling']
  });

  socket.on('chat:new_message', (msg: any) => {
    if (msg.conversation_id === conversation.value?.id) {
      appendMessageIfNew(msg);
    }
  });

  socket.on('chat:status_changed', (payload: any) => {
    if (payload?.conversationId === conversation.value?.id && conversation.value) {
      conversation.value.status = payload.status;
    }
  });
}

async function fetchSession(convId: string, token: string) {
  try {
    const res: any = await $fetch(`${apiBase}/public/chat/session/${convId}`, {
      query: { token }
    });
    if (res?.conversation) {
      conversation.value = res.conversation;
      visitorToken.value = token;
      messages.value = res.messages || [];
      scrollToBottom();
      return true;
    }
  } catch {
    localStorage.removeItem(STORAGE_KEY);
    conversation.value = null;
    visitorToken.value = '';
    messages.value = [];
  }
  return false;
}

async function startChat() {
  formError.value = '';
  if (!form.value.name.trim()) {
    formError.value = 'Please enter your name to start the chat.';
    return;
  }

  starting.value = true;
  try {
    const res: any = await $fetch(`${apiBase}/public/chat/start`, {
      method: 'POST',
      body: {
        name: form.value.name.trim(),
        institution_name: form.value.institution_name.trim(),
        phone: form.value.phone.trim(),
        email: form.value.email.trim()
      }
    });

    conversation.value = res.conversation;
    visitorToken.value = res.conversation.visitor_token;
    messages.value = res.messages || [];

    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        conversationId: res.conversation.id,
        visitorToken: res.conversation.visitor_token
      })
    );

    connectSocket();
    startPolling();
    scrollToBottom();
  } catch (err: any) {
    formError.value = err?.data?.message || 'Could not start chat. Please try again.';
  } finally {
    starting.value = false;
  }
}

async function sendMessage() {
  const text = draftMessage.value.trim();
  if (!text || !conversation.value?.id || sending.value) return;

  sendError.value = '';
  sending.value = true;
  draftMessage.value = '';
  try {
    const res: any = await $fetch(`${apiBase}/public/chat/session/${conversation.value.id}/messages`, {
      method: 'POST',
      body: {
        message: text,
        visitor_token: visitorToken.value
      }
    });
    if (res?.message) {
      appendMessageIfNew(res.message);
      conversation.value.status = 'open';
    }
  } catch (err: any) {
    draftMessage.value = text;
    sendError.value = err?.data?.message || 'Failed to send message. Please try again.';
  } finally {
    sending.value = false;
  }
}

function startPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    if (conversation.value?.id && visitorToken.value) {
      try {
        const res: any = await $fetch(`${apiBase}/public/chat/session/${conversation.value.id}`, {
          query: { token: visitorToken.value }
        });
        if (res?.messages) {
          for (const m of res.messages) {
            appendMessageIfNew(m);
          }
        }
        if (res?.conversation && conversation.value) {
          conversation.value.status = res.conversation.status;
        }
      } catch {
        // ignore transient poll errors
      }
    }
  }, 10000);
}

function resetSession() {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  localStorage.removeItem(STORAGE_KEY);
  conversation.value = null;
  visitorToken.value = '';
  messages.value = [];
  formError.value = '';
  hasUnreadReply.value = false;
}

function toggleOpen() {
  isOpen.value = !isOpen.value;
  if (isOpen.value) {
    hasUnreadReply.value = false;
    scrollToBottom();
  }
}

onMounted(async () => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed?.conversationId && parsed?.visitorToken) {
        const ok = await fetchSession(parsed.conversationId, parsed.visitorToken);
        if (ok) {
          connectSocket();
          startPolling();
        }
      }
    }
  } catch {
    // ignore storage errors
  }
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
});
</script>

<style scoped>
.gsfin-chat-root {
  position: fixed;
  bottom: 24px;
  right: 24px;
  z-index: 1200;
  font-family: 'Inter', system-ui, -apple-system, sans-serif;
}

.chat-launcher {
  height: 50px;
  padding: 0 20px 0 16px;
  border-radius: 9999px;
  background: #E31B23;
  color: #FFFFFF;
  border: 1px solid rgba(255, 255, 255, 0.18);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  font-size: 20px;
  cursor: pointer;
  box-shadow: 0 10px 28px rgba(227, 27, 35, 0.35);
  transition: transform 0.2s ease, background 0.2s ease, box-shadow 0.2s ease;
  position: relative;
  margin-left: auto;
  white-space: nowrap;
}

.chat-launcher.is-open {
  width: 50px;
  padding: 0;
  border-radius: 50%;
}

.chat-launcher:hover {
  background: #C4131B;
  transform: translateY(-2px);
  box-shadow: 0 14px 32px rgba(227, 27, 35, 0.42);
}

.chat-launcher-icon-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 21px;
}

.chat-launcher-live {
  position: absolute;
  top: -1px;
  right: -2px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #10B981;
  border: 1.5px solid #E31B23;
}

.chat-launcher-text {
  font-size: 13.5px;
  font-weight: 600;
  letter-spacing: -0.01em;
  line-height: 1;
}

.chat-unread-dot {
  position: absolute;
  top: 4px;
  right: 4px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: #10B981;
  border: 2px solid #FFFFFF;
}

.chat-panel {
  width: 370px;
  max-width: calc(100vw - 32px);
  background: #FFFFFF;
  border: 1px solid rgba(15, 23, 42, 0.08);
  border-radius: 20px;
  box-shadow: 0 20px 50px rgba(15, 23, 42, 0.16);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.chat-header {
  background: #0F172A;
  color: #FFFFFF;
  padding: 16px 18px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 3px solid #E31B23;
}

.chat-header-info {
  display: flex;
  align-items: center;
  gap: 12px;
}

.chat-avatar {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: #E31B23;
  color: #FFFFFF;
  font-weight: 600;
  font-size: 13px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.chat-header-title {
  font-size: 15px;
  font-weight: 600;
  line-height: 1.2;
}

.chat-header-sub {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: #CBD5E1;
  margin-top: 2px;
}

.chat-status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #10B981;
}

.chat-header-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.chat-icon-btn {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  border: none;
  background: rgba(255, 255, 255, 0.1);
  color: #FFFFFF;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  font-size: 16px;
}

.chat-icon-btn:hover {
  background: rgba(255, 255, 255, 0.2);
}

.chat-intake-form {
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.chat-intake-intro {
  font-size: 13px;
  color: #64748B;
  margin: 0 0 2px;
  line-height: 1.5;
}

.chat-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.chat-field-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.chat-label {
  font-size: 12px;
  font-weight: 600;
  color: #0F172A;
}

.chat-req {
  color: #E31B23;
}

.chat-input {
  width: 100%;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid rgba(15, 23, 42, 0.12);
  background: #F8FAFC;
  font-size: 13px;
  color: #0F172A;
  outline: none;
  box-sizing: border-box;
  transition: border-color 0.2s, box-shadow 0.2s;
}

.chat-input:focus {
  background: #FFFFFF;
  border-color: #E31B23;
  box-shadow: 0 0 0 3px rgba(227, 27, 35, 0.1);
}

.chat-error-box {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  border-radius: 10px;
  background: #FEF2F2;
  border: 1px solid rgba(227, 27, 35, 0.25);
  color: #991B1B;
  font-size: 12px;
  font-weight: 500;
}

.chat-start-btn {
  width: 100%;
  padding: 11px 16px;
  border-radius: 12px;
  border: none;
  background: #E31B23;
  color: #FFFFFF;
  font-size: 13.5px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  cursor: pointer;
  margin-top: 4px;
  transition: background 0.2s;
}

.chat-start-btn:hover:not(:disabled) {
  background: #C4131B;
}

.chat-start-btn:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.chat-thread-wrap {
  display: flex;
  flex-direction: column;
  height: 360px;
}

.chat-messages {
  flex: 1;
  padding: 14px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  background: #F8FAFC;
}

.chat-msg-row {
  display: flex;
  width: 100%;
}

.chat-msg-visitor {
  justify-content: flex-end;
}

.chat-msg-admin {
  justify-content: flex-start;
}

.chat-msg-system {
  justify-content: center;
}

.chat-system-pill {
  font-size: 11.5px;
  color: #64748B;
  background: #FFFFFF;
  border: 1px solid rgba(15, 23, 42, 0.08);
  padding: 6px 12px;
  border-radius: 9999px;
  text-align: center;
}

.chat-bubble {
  max-width: 82%;
  padding: 10px 13px;
  border-radius: 16px;
  font-size: 13px;
  line-height: 1.45;
  word-break: break-word;
}

.chat-msg-visitor .chat-bubble {
  background: #E31B23;
  color: #FFFFFF;
  border-bottom-right-radius: 4px;
}

.chat-msg-admin .chat-bubble {
  background: #FFFFFF;
  color: #0F172A;
  border: 1px solid rgba(15, 23, 42, 0.08);
  border-bottom-left-radius: 4px;
}

.chat-sender-label {
  font-size: 11px;
  font-weight: 600;
  color: #E31B23;
  margin-bottom: 2px;
}

.chat-bubble-time {
  font-size: 10px;
  opacity: 0.72;
  margin-top: 4px;
  text-align: right;
}

.chat-closed-banner {
  padding: 8px 14px;
  background: #FEF2F2;
  border-top: 1px solid rgba(227, 27, 35, 0.15);
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: #64748B;
}

.chat-reopen-link {
  background: none;
  border: none;
  color: #E31B23;
  font-weight: 600;
  font-size: 12px;
  cursor: pointer;
}

.chat-composer {
  padding: 10px 12px;
  background: #FFFFFF;
  border-top: 1px solid rgba(15, 23, 42, 0.08);
  display: flex;
  gap: 8px;
}

.chat-composer-input {
  flex: 1;
  padding: 9px 12px;
  border-radius: 10px;
  border: 1px solid rgba(15, 23, 42, 0.12);
  background: #F8FAFC;
  font-size: 13px;
  color: #0F172A;
  outline: none;
}

.chat-composer-input:focus {
  background: #FFFFFF;
  border-color: #E31B23;
}

.chat-send-btn {
  width: 38px;
  height: 38px;
  border-radius: 10px;
  border: none;
  background: #E31B23;
  color: #FFFFFF;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  font-size: 16px;
}

.chat-send-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.chat-pop-enter-active,
.chat-pop-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.chat-pop-enter-from,
.chat-pop-leave-to {
  opacity: 0;
  transform: translateY(12px) scale(0.97);
}
</style>

