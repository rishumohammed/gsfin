import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import { pool } from '../db/connection.js';
import { authenticateJWT, authorizeRoles } from '../middleware/auth.js';
import { ensureChatTables, safeEmitToRoom } from '../services/chat.service.js';

const router = express.Router();

const DEFAULT_MAIN_ADMIN_CHAT_NAME = 'Ananya';

router.use(authenticateJWT, authorizeRoles('super_admin', 'main_admin', 'sub_admin', 'admin', 'support_agent'));

async function getMainAdminChatDisplayName() {
  try {
    const [rows] = await pool.query(
      `SELECT \`value\` FROM system_config WHERE \`key\` = 'chat_admin_display_name' LIMIT 1`
    );
    const val = String(rows[0]?.value || '').trim();
    if (val && !val.includes('@')) return val;
  } catch (_) { }
  return DEFAULT_MAIN_ADMIN_CHAT_NAME;
}

async function resolveChatSenderName(reqUser) {
  const userId = reqUser?.id;
  let dbName = '';
  let dbRole = reqUser?.role || '';

  if (userId) {
    try {
      const [rows] = await pool.query('SELECT name, role FROM users WHERE id = ? LIMIT 1', [userId]);
      if (rows.length > 0) {
        dbName = String(rows[0].name || '').trim();
        dbRole = rows[0].role || dbRole;
      }
    } catch (_) { }
  }

  // Support agents always use their configured Agent Name
  if (dbRole === 'support_agent') {
    if (dbName && !dbName.includes('@')) return dbName;
    return DEFAULT_MAIN_ADMIN_CHAT_NAME;
  }

  // Main / Super Admin uses configurable Indian display name (defaults to Ananya , never email)
  if (['super_admin', 'main_admin', 'admin'].includes(dbRole)) {
    return await getMainAdminChatDisplayName();
  }

  // Sub-admin uses their personal name if valid, otherwise default display name
  if (dbName && !dbName.includes('@') && !/^system\s+administrator$/i.test(dbName)) {
    return dbName;
  }
  return await getMainAdminChatDisplayName();
}

// GET /api/admin/chat/agent-profile
router.get('/agent-profile', async (req, res) => {
  try {
    const displayName = await resolveChatSenderName(req.user);
    const canEditAdminDisplayName = ['super_admin', 'main_admin', 'admin'].includes(req.user?.role);
    res.json({
      displayName,
      role: req.user?.role,
      canEditAdminDisplayName
    });
  } catch (error) {
    console.error('Error fetching agent profile:', error);
    res.status(500).json({ message: 'Failed to load agent profile.' });
  }
});

// PUT /api/admin/chat/agent-profile
router.put('/agent-profile', authorizeRoles('super_admin', 'main_admin', 'admin'), async (req, res) => {
  try {
    const cleanName = String(req.body?.displayName || '').trim().slice(0, 100);
    if (!cleanName) {
      return res.status(400).json({ message: 'Agent display name cannot be empty.' });
    }
    if (cleanName.includes('@')) {
      return res.status(400).json({ message: 'Please enter a name instead of an email address.' });
    }

    await pool.query(
      `INSERT INTO system_config (\`key\`, \`value\`, \`group\`, is_sensitive)
       VALUES ('chat_admin_display_name', ?, 'general', FALSE)
       ON DUPLICATE KEY UPDATE \`value\` = VALUES(\`value\`)`,
      [cleanName]
    );

    res.json({ displayName: cleanName });
  } catch (error) {
    console.error('Error updating agent display name:', error);
    res.status(500).json({ message: 'Failed to update agent display name.' });
  }
});

// GET /api/admin/chat/conversations
router.get('/conversations', async (req, res) => {
  try {
    await ensureChatTables();
    const { status = 'all', search = '' } = req.query;

    let sql = `
      SELECT id, visitor_name, institution_name, phone, email, status,
             unread_admin_count, last_message_preview, last_message_at, created_at, updated_at
      FROM chat_conversations
      WHERE 1=1
    `;
    const params = [];

    if (status === 'open' || status === 'closed') {
      sql += ' AND status = ?';
      params.push(status);
    }

    const q = String(search || '').trim();
    if (q) {
      sql += ' AND (visitor_name LIKE ? OR institution_name LIKE ? OR email LIKE ? OR phone LIKE ?)';
      const like = `%${q}%`;
      params.push(like, like, like, like);
    }

    sql += ' ORDER BY COALESCE(last_message_at, created_at) DESC LIMIT 200';

    const [conversations] = await pool.query(sql, params);
    const [unreadRows] = await pool.query(
      `SELECT COALESCE(SUM(unread_admin_count), 0) as total_unread FROM chat_conversations WHERE status = 'open'`
    );

    res.json({
      conversations,
      totalUnread: Number(unreadRows[0]?.total_unread || 0)
    });
  } catch (error) {
    console.error('Error fetching admin chat conversations:', error);
    res.status(500).json({ message: 'Failed to fetch chat conversations.' });
  }
});

// GET /api/admin/chat/conversations/:id/messages
router.get('/conversations/:id/messages', async (req, res) => {
  try {
    await ensureChatTables();
    const { id } = req.params;

    const [convRows] = await pool.query(
      `SELECT id, visitor_name, institution_name, phone, email, status,
              unread_admin_count, last_message_preview, last_message_at, created_at, updated_at
       FROM chat_conversations WHERE id = ? LIMIT 1`,
      [id]
    );
    if (convRows.length === 0) {
      return res.status(404).json({ message: 'Conversation not found.' });
    }

    await pool.query(
      `UPDATE chat_conversations SET unread_admin_count = 0 WHERE id = ?`,
      [id]
    );
    await pool.query(
      `UPDATE chat_messages SET is_read = TRUE WHERE conversation_id = ? AND sender_type = 'visitor' AND is_read = FALSE`,
      [id]
    );

    const [messages] = await pool.query(
      `SELECT id, conversation_id, sender_type, sender_name, admin_user_id, message, is_read, created_at
       FROM chat_messages WHERE conversation_id = ? ORDER BY created_at ASC`,
      [id]
    );

    safeEmitToRoom('admin-chat-inbox', 'chat:inbox_update', { conversationId: id });

    res.json({
      conversation: { ...convRows[0], unread_admin_count: 0 },
      messages
    });
  } catch (error) {
    console.error('Error fetching conversation messages:', error);
    res.status(500).json({ message: 'Failed to load conversation messages.' });
  }
});

// POST /api/admin/chat/conversations/:id/reply
router.post('/conversations/:id/reply', async (req, res) => {
  try {
    await ensureChatTables();
    const { id } = req.params;
    const messageText = String(req.body?.message || '').trim();

    if (!messageText) {
      return res.status(400).json({ message: 'Reply message cannot be empty.' });
    }

    const [convRows] = await pool.query(
      `SELECT id FROM chat_conversations WHERE id = ? LIMIT 1`,
      [id]
    );
    if (convRows.length === 0) {
      return res.status(404).json({ message: 'Conversation not found.' });
    }

    const messageId = uuidv4();
    const senderName = await resolveChatSenderName(req.user);

    await pool.query(
      `INSERT INTO chat_messages (id, conversation_id, sender_type, sender_name, admin_user_id, message, is_read)
       VALUES (?, ?, 'admin', ?, ?, ?, TRUE)`,
      [messageId, id, senderName, req.user?.id || null, messageText]
    );

    await pool.query(
      `UPDATE chat_conversations
       SET status = 'open',
           unread_admin_count = 0,
           last_message_preview = ?,
           last_message_at = NOW()
       WHERE id = ?`,
      [messageText.slice(0, 500), id]
    );

    const [msgRows] = await pool.query(
      `SELECT id, conversation_id, sender_type, sender_name, admin_user_id, message, is_read, created_at
       FROM chat_messages WHERE id = ?`,
      [messageId]
    );

    const savedMessage = msgRows[0];
    safeEmitToRoom(`chat-conv-${id}`, 'chat:new_message', savedMessage);
    safeEmitToRoom('admin-chat-inbox', 'chat:new_message', savedMessage);
    safeEmitToRoom('admin-chat-inbox', 'chat:inbox_update', { conversationId: id });

    res.status(201).json({ message: savedMessage });
  } catch (error) {
    console.error('Error sending admin reply:', error);
    res.status(500).json({ message: 'Failed to send reply.' });
  }
});

// PATCH /api/admin/chat/conversations/:id/status
router.patch('/conversations/:id/status', async (req, res) => {
  try {
    await ensureChatTables();
    const { id } = req.params;
    const { status } = req.body || {};

    if (status !== 'open' && status !== 'closed') {
      return res.status(400).json({ message: 'Status must be "open" or "closed".' });
    }

    const [result] = await pool.query(
      `UPDATE chat_conversations SET status = ? WHERE id = ?`,
      [status, id]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Conversation not found.' });
    }

    safeEmitToRoom(`chat-conv-${id}`, 'chat:status_changed', { conversationId: id, status });
    safeEmitToRoom('admin-chat-inbox', 'chat:inbox_update', { conversationId: id });

    res.json({ id, status });
  } catch (error) {
    console.error('Error updating conversation status:', error);
    res.status(500).json({ message: 'Failed to update conversation status.' });
  }
});

export default router;

