import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { APP_CONFIG } from './server/config.ts';
import { registerApiRoutes } from './server/routes.ts';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

registerApiRoutes(app);

async function startServer(): Promise<void> {
  if (!APP_CONFIG.isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(APP_CONFIG.projectRoot, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir, { maxAge: '1h' }));
      app.get('*', (req: Request, res: Response, next: NextFunction) => {
        if (req.path.startsWith('/api/')) {
          next();
          return;
        }
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(APP_CONFIG.port, '0.0.0.0', () => {
    console.log(
      `Server listening on http://localhost:${APP_CONFIG.port} (upstreams: ${APP_CONFIG.fxBaseUrls.length}, outboundProxy: ${APP_CONFIG.outboundProxyUrl ? 'on' : 'off'}, mediaProxy: ${APP_CONFIG.mediaProxyEnabled ? 'on' : 'off'})`
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
