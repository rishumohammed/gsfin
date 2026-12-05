import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import messageHandler from './messageHandler.js';
import { pool } from '../db/connection.js';

let io;
const ADMIN_CHAT_ROLES = new Set(['super_admin', 'main_admin', 'sub_admin', 'admin', 'support_agent']);

export const initSocket = (server) => {
  io = new Server(server, {
    cors: {
      origin: process.env.FRONTEND_URL || 'http://localhost:3000',
      methods: ['GET', 'POST'],
      credentials: true
    }
  });

  // Authentication Middleware for Socket.io (Admin JWT or Website Visitor Session)
  io.use(async (socket, next) => {
    const { token, visitorToken, conversationId } = socket.handshake.auth || {};

    if (token) {
      return jwt.verify(token, process.env.JWT_ACCESS_SECRET, (err, decoded) => {
        if (err) {
          return next(new Error('Authentication error: Invalid token'));
        }
        socket.user = decoded;
        socket.isVisitor = false;
        return next();
      });
    }

    if (visitorToken && conversationId) {
      try {
        const [rows] = await pool.query(
          'SELECT id, visitor_name FROM chat_conversations WHERE id = ? AND visitor_token = ? LIMIT 1',
          [conversationId, visitorToken]
        );
        if (rows.length === 0) {
          return next(new Error('Authentication error: Invalid chat session'));
        }
        socket.isVisitor = true;
        socket.visitorSession = {
          conversationId: rows[0].id,
          visitorName: rows[0].visitor_name
        };
        return next();
      } catch (dbErr) {
        return next(new Error('Authentication error: Unable to verify chat session'));
      }
    }

    return next(new Error('Authentication error: Missing token'));
  });

  io.on('connection', (socket) => {
    if (socket.isVisitor && socket.visitorSession) {
      socket.join(`chat-conv-${socket.visitorSession.conversationId}`);
      console.log(`Chat visitor connected: ${socket.visitorSession.visitorName} (Conv: ${socket.visitorSession.conversationId})`);
    } else if (socket.user) {
      console.log(`User connected: ${socket.user.email} (ID: ${socket.user.id})`);
      socket.join(`user-${socket.user.id}`);
      if (ADMIN_CHAT_ROLES.has(socket.user.role)) {
        socket.join('admin-chat-inbox');
      }
    }

    // Register Handlers
    messageHandler(io, socket);

    socket.on('disconnect', () => {
      if (socket.isVisitor && socket.visitorSession) {
        console.log(`Chat visitor disconnected: ${socket.visitorSession.conversationId}`);
      } else if (socket.user) {
        console.log(`User disconnected: ${socket.user.email}`);
      }
    });
  });

  return io;
};

export const getIO = () => {
  if (!io) {
    throw new Error('Socket.io not initialized!');
  }
  return io;
};
