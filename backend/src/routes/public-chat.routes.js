import express from 'express';
import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { pool } from '../db/connection.js';
import { ensureChatTables, safeEmitToRoom } from '../services/chat.service.js';

const router = express.Router();

// POST /api/public/chat/start
// Collects Name (mandatory), Institution Name, Phone, Email before starting chat
router.post('/start', async (req, res) => {
  try {
    await ensureChatTables();

    const { name, institution_name, phone, email } = req.body || {};
    const trimmedName = String(name || '').trim();
    if (!trimmedName) {
      return res.status(400).json({ message: 'Name is required to start a chat.' });
    }

    const conversationId = uuidv4();
    const visitorToken = crypto.randomBytes(32).toString('hex');
    const cleanInstitution = institution_name ? String(institution_name).trim().slice(0, 255) : null;
    const cleanPhone = phone ? String(phone).trim().slice(0, 50) : null;
    const cleanEmail = email ? String(email).trim().slice(0, 255) : null;
    const welcomeText = `Welcome ${trimmedName}! How can the GSFIN team help you today?`;

    await pool.query(
      `INSERT INTO chat_conversations (
        id, visitor_token, visitor_name, institution_name, phone, email,
        status, unread_admin_count, last_message_preview, last_message_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'open', 1, ?, NOW())`,
      [conversationId, visitorToken, trimmedName.slice(0, 255), cleanInstitution, cleanPhone, cleanEmail, welcomeText]
    );

    const welcomeMsgId = uuidv4();
    await pool.query(
      `INSERT INTO chat_messages (id, conversation_id, sender_type, sender_name, message, is_read)
       VALUES (?, ?, 'system', 'GSFIN Support', ?, TRUE)`,
      [welcomeMsgId, conversationId, welcomeText]
    );

    const [convRows] = await pool.query(
      `SELECT id, visitor_token, visitor_name, institution_name, phone, email, status,
              unread_admin_count, last_message_preview, last_message_at, created_at
       FROM chat_conversations WHERE id = ?`,
      [conversationId]
    );
    const [msgRows] = await pool.query(
      `SELECT id, conversation_id, sender_type, sender_name, message, is_read, created_at
       FROM chat_messages WHERE id = ?`,
      [welcomeMsgId]
    );

    safeEmitToRoom('admin-chat-inbox', 'chat:new_conversation', convRows[0]);
    safeEmitToRoom('admin-chat-inbox', 'chat:inbox_update', { conversationId });

    res.status(201).json({
      conversation: convRows[0],
      messages: msgRows
    });
  } catch (error) {
    console.error('Error starting public chat:', error);
    res.status(500).json({ message: 'Failed to start chat session.' });
  }
});

// GET /api/public/chat/session/:conversationId
router.get('/session/:conversationId', async (req, res) => {
  try {
    await ensureChatTables();
    const { conversationId } = req.params;
    const visitorToken = req.headers['x-visitor-token'] || req.query.token;

    if (!visitorToken) {
      return res.status(401).json({ message: 'Visitor token is required.' });
    }

    const [convRows] = await pool.query(
      `SELECT id, visitor_name, institution_name, phone, email, status, last_message_preview, last_message_at, created_at
       FROM chat_conversations WHERE id = ? AND visitor_token = ? LIMIT 1`,
      [conversationId, String(visitorToken)]
    );

    if (convRows.length === 0) {
      return res.status(404).json({ message: 'Chat session not found.' });
    }

    const [messages] = await pool.query(
      `SELECT id, conversation_id, sender_type, sender_name, message, is_read, created_at
       FROM chat_messages WHERE conversation_id = ? ORDER BY created_at ASC`,
      [conversationId]
    );

    res.json({
      conversation: convRows[0],
      messages
    });
  } catch (error) {
    console.error('Error fetching public chat session:', error);
    res.status(500).json({ message: 'Failed to load chat session.' });
  }
});

// POST /api/public/chat/session/:conversationId/messages
router.post('/session/:conversationId/messages', async (req, res) => {
  try {
    await ensureChatTables();
    const { conversationId } = req.params;
    const visitorToken = req.headers['x-visitor-token'] || req.body?.visitor_token;
    const messageText = String(req.body?.message || '').trim();

    if (!visitorToken) {
      return res.status(401).json({ message: 'Visitor token is required.' });
    }
    if (!messageText) {
      return res.status(400).json({ message: 'Message cannot be empty.' });
    }

    const [convRows] = await pool.query(
      `SELECT id, visitor_name, status FROM chat_conversations WHERE id = ? AND visitor_token = ? LIMIT 1`,
      [conversationId, String(visitorToken)]
    );

    if (convRows.length === 0) {
      return res.status(404).json({ message: 'Chat session not found.' });
    }

    const conv = convRows[0];
    const messageId = uuidv4();

    await pool.query(
      `INSERT INTO chat_messages (id, conversation_id, sender_type, sender_name, message, is_read)
       VALUES (?, ?, 'visitor', ?, ?, FALSE)`,
      [messageId, conversationId, conv.visitor_name, messageText]
    );

    await pool.query(
      `UPDATE chat_conversations
       SET status = 'open',
           unread_admin_count = unread_admin_count + 1,
           last_message_preview = ?,
           last_message_at = NOW()
       WHERE id = ?`,
      [messageText.slice(0, 500), conversationId]
    );

    const [msgRows] = await pool.query(
      `SELECT id, conversation_id, sender_type, sender_name, message, is_read, created_at
       FROM chat_messages WHERE id = ?`,
      [messageId]
    );

    const savedMessage = msgRows[0];
    safeEmitToRoom(`chat-conv-${conversationId}`, 'chat:new_message', savedMessage);
    safeEmitToRoom('admin-chat-inbox', 'chat:new_message', savedMessage);
    safeEmitToRoom('admin-chat-inbox', 'chat:inbox_update', { conversationId });

    res.status(201).json({ message: savedMessage });
  } catch (error) {
    console.error('Error sending visitor chat message:', error);
    res.status(500).json({ message: 'Failed to send message.' });
  }
});

export default router;

