import { Router } from 'express';
import { renderAiPage, askAi } from './aiController';

const aiRouter = Router();

aiRouter.get('/', renderAiPage);
aiRouter.post('/ask', askAi);

export default aiRouter;