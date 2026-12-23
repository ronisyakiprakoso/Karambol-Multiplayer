import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { CarromRoomManager } from './server/rooms.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

async function bootstrap() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '16kb' }));
  app.use(
    (
      err: { status?: number; type?: string } | null,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (err && (err.type === 'entity.parse.failed' || err.status === 400)) {
        res.status(400).json({ error: 'Format permintaan tidak valid.' });
        return;
      }
      if (err && err.type === 'entity.too.large') {
        res.status(413).json({ error: 'Ukuran data terlalu besar.' });
        return;
      }
      next(err);
    }
  );

  const server = http.createServer(app);
  const roomManager = new CarromRoomManager();

  // Attach real WebSocket server on same port at /ws
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: 16 * 1024,
  });

  wss.on('connection', (ws) => {
    roomManager.attachSocket(ws);
  });

  // Lightweight health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, activeRooms: roomManager.getRoomCount() });
  });

  // HTTP REST endpoints (instant room creation/join + automatic fallback if WS is blocked by proxy)
  app.post('/api/rooms', (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const result = roomManager.createRoomHttp(body);
    if (!result.ok) {
      res.status(result.status).json({ error: result.message });
      return;
    }
    res.status(201).json(result);
  });

  app.post('/api/rooms/join', (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const result = roomManager.joinRoomHttp(body);
    if (!result.ok) {
      res.status(result.status).json({ error: result.message });
      return;
    }
    res.json(result);
  });

  app.get('/api/rooms/:code/state', (req, res) => {
    const authHeader = req.get('authorization') || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const result = roomManager.getRoomStateHttp(req.params.code, token);
    if (!result.ok) {
      res.status(result.status).json({ error: result.message, kicked: Boolean(result.kicked) });
      return;
    }
    res.json(result);
  });

  app.post('/api/rooms/:code/action', (req, res) => {
    const authHeader = req.get('authorization') || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const body = req.body && typeof req.body === 'object' ? req.body : null;
    if (!body || typeof (body as { type?: unknown }).type !== 'string') {
      res.status(400).json({ error: 'Aksi tidak valid.' });
      return;
    }
    const result = roomManager.handleActionHttp(req.params.code, token, body);
    if (!result.ok) {
      res.status(result.status).json({ error: result.message });
      return;
    }
    res.json(result);
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Karambol server listening on http://0.0.0.0:${PORT}`);
  });

  const shutdown = () => {
    roomManager.destroy();
    wss.close();
    server.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  console.error('Server failed to start:', err);
  process.exit(1);
});
