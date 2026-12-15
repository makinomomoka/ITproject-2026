import 'dotenv/config';
import express, { Request, Response } from 'express';
import path from 'path';
import { pool } from './db';
import aiRouter from './src/apps/ai/aiRouter';
import { aiV2PageRouter, aiV2ApiRouter } from './src/apps/ai/v2/aiV2Router';
import http from 'http';
import { chatRouter, chatErrorHandler } from './src/apps/chat/chatRouter';
import { initChatSocket } from './src/apps/chat/chatService';
const app = express();
const port: number = 3000;
const server = http.createServer(app);

// ------------------------------
// Expressの基本設定
// ------------------------------
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(path.join(process.cwd(), 'public')));
app.set('view engine', 'ejs');
app.set('views', path.join(process.cwd(), 'views'));

// ------------------------------
// ルーティング
// ------------------------------
app.get('/api/db-check', async (_req, res) => {
  try {
    const result = await pool.query('SELECT 1 AS connection_test');
    res.json({
      status: 'ok',
      database: result.rows[0].connection_test === 1 ? 'connected' : 'error',
    });
  } catch (error) {
    console.error('DB接続確認に失敗しました', error);
    res.status(503).json({ status: 'error', database: 'unavailable' });
  }
});

// TOP画面
app.get('/', (req: Request, res: Response): void => {
  res.send('Hello World!!!!!!!!!123');
});

// AI質問アプリ V1
app.use('/ai', aiRouter);

// AI質問アプリ V2
app.use('/ai/v2', aiV2PageRouter);
app.use('/api/ai/v2/conversations', aiV2ApiRouter);

// ------------------------------
// チャットアプリ ルーティング・エラー処理
// ------------------------------
app.use(chatRouter);
app.use(chatErrorHandler);

// ------------------------------
// サーバー起動（HTTP + Socket.IO）
// ------------------------------
const httpServer = http.createServer(app);
initChatSocket(httpServer);

httpServer.listen(port, (): void => {
  console.log(`Server started: http://localhost:${port}`);
});