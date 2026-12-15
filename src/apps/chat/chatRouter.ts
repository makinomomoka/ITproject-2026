import { Router } from 'express';
import { chatController, chatErrorHandler } from './chatController';

export const chatRouter = Router();

chatRouter.get('/chat', chatController.renderPage);
chatRouter.post('/api/chat/join', chatController.joinRoom);
chatRouter.get('/api/chat/messages', chatController.listMessages);
chatRouter.post('/api/chat/messages', chatController.postMessage);
chatRouter.post('/api/chat/heartbeat', chatController.heartbeat);
chatRouter.post('/api/chat/leave', chatController.leaveRoom);

export { chatErrorHandler };