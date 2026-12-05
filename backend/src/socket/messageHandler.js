const ADMIN_CHAT_ROLES = new Set(['super_admin', 'main_admin', 'sub_admin', 'admin', 'support_agent']);

export default (io, socket) => {
  // Join a conversation room
  socket.on('join_conversation', (conversationId) => {
    if (socket.user) {
      socket.join(`conv-${conversationId}`);
    }
  });

  // Leave a conversation room
  socket.on('leave_conversation', (conversationId) => {
    socket.leave(`conv-${conversationId}`);
  });

  // Join a website live chat conversation room (admin or verified visitor)
  socket.on('join_chat_conversation', (conversationId) => {
    if (!conversationId) return;
    if (socket.user && ADMIN_CHAT_ROLES.has(socket.user.role)) {
      socket.join(`chat-conv-${conversationId}`);
    } else if (socket.isVisitor && socket.visitorSession?.conversationId === conversationId) {
      socket.join(`chat-conv-${conversationId}`);
    }
  });

  socket.on('leave_chat_conversation', (conversationId) => {
    if (!conversationId) return;
    socket.leave(`chat-conv-${conversationId}`);
  });
};
