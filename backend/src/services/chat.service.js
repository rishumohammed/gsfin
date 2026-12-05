import { pool } from '../db/connection.js';
import { getIO } from '../socket/index.js';

let chatTablesEnsured = false;

/**
 * Ensure chat_conversations and chat_messages tables exist (idempotent).
 */
export async function ensureChatTables() {
  if (chatTablesEnsured) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS chat_conversations (
      id CHAR(36) PRIMARY KEY,
      visitor_token VARCHAR(128) NOT NULL,
      visitor_name VARCHAR(255) NOT NULL,
      institution_name VARCHAR(255) NULL,
      phone VARCHAR(50) NULL,
      email VARCHAR(255) NULL,
      status ENUM('open', 'closed') DEFAULT 'open',
      unread_admin_count INT DEFAULT 0,
      last_message_preview VARCHAR(500) NULL,
      last_message_at TIMESTAMP NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_chat_status_last_msg (status, last_message_at),
      INDEX idx_chat_visitor_token (visitor_token)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS chat_messages (
      id CHAR(36) PRIMARY KEY,
      conversation_id CHAR(36) NOT NULL,
      sender_type ENUM('visitor', 'admin', 'system') NOT NULL,
      sender_name VARCHAR(255) NULL,
      admin_user_id CHAR(36) NULL,
      message TEXT NOT NULL,
      is_read BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_chat_msg_conv_created (conversation_id, created_at),
      CONSTRAINT fk_chat_messages_conv
        FOREIGN KEY (conversation_id) REFERENCES chat_conversations(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  chatTablesEnsured = true;
}

/**
 * Safely emit a Socket.IO event to a room without failing REST requests if IO is not initialized.
 */
export function safeEmitToRoom(room, event, payload) {
  try {
    const io = getIO();
    io.to(room).emit(event, payload);
  } catch (_) {
    // Socket.IO may not be initialized in isolated test/CLI runs
  }
}

