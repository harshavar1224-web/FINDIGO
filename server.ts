import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { apiRouter, serveUploadHandler } from './src/server/routes.ts';
import { seedDemoDatabase } from './src/server/seed.ts';
import { processPendingJobs, startBackgroundScheduler } from './src/server/jobs.ts';
import { attachConnectWebSocketServer } from './src/server/ws.ts';

async function startServer() {
  seedDemoDatabase();
  void processPendingJobs();
  startBackgroundScheduler();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '25mb' }));

  // Mount API routes
  app.use('/api', apiRouter);
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Serve validated user-uploaded images safely
  app.get('/uploads/:filename', (req, res) => {
    const safePath = serveUploadHandler(req.params.filename);
    if (!safePath) {
      res.status(404).json({ error: 'File not found' });
      return;
    }
    res.sendFile(safePath);
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  // Global error handler — never expose internal stack traces to clients
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('Unhandled server error:', err);
    res.status(500).json({ error: 'An internal server error occurred. Please try again.' });
  });

  const port = Number(process.env.PORT) || 3000;
  const httpServer = http.createServer(app);
  attachConnectWebSocketServer(httpServer);
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`FINDIGO server running on http://0.0.0.0:${port}`);
  });
}

void startServer();
