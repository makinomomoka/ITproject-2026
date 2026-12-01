import { Router } from 'express';
import {
  checkV2Enabled,
  renderAiV2Page,
  getConversations,
  postConversation,
  getConversationDetail,
  postConversationTurn,
} from './aiV2Controller';

// 画面用ルーター (/ai/v2)
export const aiV2PageRouter = Router();
aiV2PageRouter.use(checkV2Enabled);
aiV2PageRouter.get('/', renderAiV2Page);

// API用ルーター (/api/ai/v2/conversations)
export const aiV2ApiRouter = Router();
aiV2ApiRouter.use(checkV2Enabled);
aiV2ApiRouter.get('/', getConversations);
aiV2ApiRouter.post('/', postConversation);
aiV2ApiRouter.get('/:id', getConversationDetail);
aiV2ApiRouter.post('/:id/turns', postConversationTurn);