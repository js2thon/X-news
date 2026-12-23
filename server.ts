import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { APP_CONFIG } from './server/config.ts';
import { ensureNetworkProfile } from './server/proxyAutoDetect.ts';
import { registerApiRoutes } from './server/routes.ts';

function getNewestMtime(targetPath: string): number {
  let newest = 0;
  try {
    if (!fs.existsSync(targetPath)) return 0;
    const stat = fs.statSync(targetPath);
    if (!stat.isDirectory()) return stat.mtimeMs;

    for (const entry of fs.readdirSync(targetPath)) {
      if (entry === 'node_modules' || entry === 'dist' || entry === 'data') continue;
      const mtime = getNewestMtime(path.join(targetPath, entry));
      if (mtime > newest) newest = mtime;
    }
  } catch {
    return 0;
  }
  return newest;
}

function isDistStale(distIndex: string): boolean {
  if (!fs.existsSync(distIndex)) return true;
  const distTime = fs.statSync(distIndex).mtimeMs;
  const srcNewest = Math.max(
    getNewestMtime(path.join(APP_CONFIG.projectRoot, 'src')),
    getNewestMtime(path.join(APP_CONFIG.projectRoot, 'index.html'))
  );
  return srcNewest > distTime;
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

registerApiRoutes(app);

// Serve standalone single-page PPT HTML & editable PPTX directly before Vite SPA fallback
app.get('/slide19-ontology-data.html', (_req: Request, res: Response, next: NextFunction) => {
  const slidePath = path.resolve(APP_CONFIG.projectRoot, 'public', 'slide19-ontology-data.html');
  if (!fs.existsSync(slidePath)) {
    next();
    return;
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.sendFile(slidePath);
});

app.get('/slide19-ontology-data.pptx', (_req: Request, res: Response, next: NextFunction) => {
  const pptxPath = path.resolve(APP_CONFIG.projectRoot, 'public', 'slide19-ontology-data.pptx');
  if (!fs.existsSync(pptxPath)) {
    next();
    return;
  }
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  );
  res.setHeader('Content-Disposition', 'attachment; filename="slide19-ontology-data.pptx"');
  res.sendFile(pptxPath);
});

app.get('/ontology-data-v2.html', (_req: Request, res: Response, next: NextFunction) => {
  const slidePath = path.resolve(APP_CONFIG.projectRoot, 'public', 'ontology-data-v2.html');
  if (!fs.existsSync(slidePath)) {
    next();
    return;
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.sendFile(slidePath);
});

app.get('/ontology-data-v2.pptx', (_req: Request, res: Response, next: NextFunction) => {
  const pptxPath = path.resolve(APP_CONFIG.projectRoot, 'public', 'ontology-data-v2.pptx');
  if (!fs.existsSync(pptxPath)) {
    next();
    return;
  }
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  );
  res.setHeader('Content-Disposition', 'attachment; filename="ontology-data-v2.pptx"');
  res.sendFile(pptxPath);
});

app.get('/ontology-petrinet-demo.html', (req: Request, res: Response, next: NextFunction) => {
  const demoPath = path.resolve(APP_CONFIG.projectRoot, 'public', 'ontology-petrinet-demo.html');
  if (!fs.existsSync(demoPath)) {
    next();
    return;
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  if (req.query.download === '1') {
    res.setHeader('Content-Disposition', 'attachment; filename="ontology-petrinet-demo.html"');
  }
  res.sendFile(demoPath);
});

async function startServer(): Promise<void> {
  const distDir = path.resolve(APP_CONFIG.projectRoot, 'dist');
  const distIndex = path.join(distDir, 'index.html');

  if (!APP_CONFIG.isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    // Zero-config self-build whenever dist/ is missing or older than src/ (e.g. right after git pull)
    if (isDistStale(distIndex)) {
      console.log('检测到前端源码更新或缺少 dist/，正在自动执行构建...');
      const { build: viteBuild } = await import('vite');
      await viteBuild({ root: APP_CONFIG.projectRoot });
    }

    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir, { maxAge: '1h' }));
      app.get('*', (req: Request, res: Response, next: NextFunction) => {
        if (req.path.startsWith('/api/')) {
          next();
          return;
        }
        res.sendFile(distIndex);
      });
    }
  }

  app.listen(APP_CONFIG.port, '0.0.0.0', () => {
    console.log(
      `Server listening on http://localhost:${APP_CONFIG.port} (upstreams: ${APP_CONFIG.fxBaseUrls.length}, mediaProxy: ${APP_CONFIG.mediaProxyEnabled ? 'on' : 'off'})`
    );

    // Warm up network/proxy auto-detection in the background without blocking startup
    void ensureNetworkProfile().then((profile) => {
      console.log(`[network] ${profile.label}`);
    });
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
