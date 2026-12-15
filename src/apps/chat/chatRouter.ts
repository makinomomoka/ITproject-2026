import { Router } from 'express';
import { chatController, chatErrorHandler } from './chatController';

export const chatRouter = Router();

chatRouter.get('/chat', chatController.renderPage);
chatRouter.get('/api/chat/messages', chatController.listMessages);

export { chatErrorHandler };