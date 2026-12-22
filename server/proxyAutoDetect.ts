import { execFile } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import { promisify } from 'node:util';
import { ProxyAgent, fetch as undiciFetch } from 'undici';
import { APP_CONFIG } from './config.ts';

const execFileAsync = promisify(execFile);

export type ProxyMode = 'env' | 'direct' | 'os-proxy' | 'local-port' | 'unresolved';

export interface ActiveNetworkProfile {
  mode: ProxyMode;
  proxyUrl: string | null;
  dispatcher: ProxyAgent | undefined;
  checkedAt: number;
  label: string;
}

const COMMON_LOCAL_PROXY_PORTS = [
  7890,  // Clash / ClashX / Mihomo
  7897,  // Clash Verge Rev
  10809, // v2rayN / Xray HTTP
  1087,  // ShadowsocksX-NG / V2RayU HTTP
  6152,  // Surge HTTP
  1082,  // Shadowrocket HTTP
  7891,  // Clash alternate
  7893,  // Clash mixed alternate
  8118,  // Privoxy
  10808, // v2rayN mixed
  8888,  // Generic HTTP proxy
  8080,  // Generic HTTP proxy
];

const RECHECK_INTERVAL_MS = 5 * 60 * 1000;
const FAILURE_COOLDOWN_MS = 12 * 1000;
const PORT_PROBE_TIMEOUT_MS = 600;
const CONNECTIVITY_PROBE_TIMEOUT_MS = 7_500;
const PROBE_PATH = '/2/profile/id:44196397';

let currentProfile: ActiveNetworkProfile | null = null;
let lastFailureReprobeAt = 0;
let pendingResolution: Promise<ActiveNetworkProfile> | null = null;
const dispatcherCache = new Map<string, ProxyAgent>();

function isValidHttpProxyUrl(raw: string | null | undefined): string | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function getOrCreateDispatcher(proxyUrl: string): ProxyAgent {
  const existing = dispatcherCache.get(proxyUrl);
  if (existing) return existing;
  const agent = new ProxyAgent(proxyUrl);
  dispatcherCache.set(proxyUrl, agent);
  return agent;
}

function isRunningInsideDocker(): boolean {
  try {
    if (fs.existsSync('/.dockerenv')) return true;
    if (fs.existsSync('/proc/1/cgroup')) {
      const text = fs.readFileSync('/proc/1/cgroup', 'utf8');
      return text.includes('docker') || text.includes('containerd') || text.includes('kubepods');
    }
  } catch {
    // Ignore detection errors
  }
  return false;
}

function probeTcpPort(host: string, port: number, timeoutMs = PORT_PROBE_TIMEOUT_MS): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;

    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
    socket.connect(port, host);
  });
}

async function detectOsSystemProxyUrls(): Promise<string[]> {
  const found: string[] = [];

  try {
    if (process.platform === 'darwin') {
      const { stdout } = await execFileAsync('scutil', ['--proxy'], { timeout: 2_000 });
      const getVal = (key: string) => {
        const match = new RegExp(`^\\s*${key}\\s*:\\s*(.+?)\\s*$`, 'm').exec(stdout);
        return match?.[1]?.trim() ?? '';
      };

      if (getVal('HTTPSEnable') === '1') {
        const host = getVal('HTTPSProxy');
        const port = Number.parseInt(getVal('HTTPSPort'), 10);
        if (host && Number.isFinite(port) && port > 0 && port < 65536) {
          found.push(`http://${host}:${port}`);
        }
      }
      if (getVal('HTTPEnable') === '1') {
        const host = getVal('HTTPProxy');
        const port = Number.parseInt(getVal('HTTPPort'), 10);
        if (host && Number.isFinite(port) && port > 0 && port < 65536) {
          found.push(`http://${host}:${port}`);
        }
      }
    } else if (process.platform === 'win32') {
      const { stdout } = await execFileAsync(
        'reg',
        ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
        { timeout: 2_000 }
      );
      const enableMatch = /ProxyEnable\s+REG_DWORD\s+0x([0-9a-fA-F]+)/i.exec(stdout);
      const serverMatch = /ProxyServer\s+REG_SZ\s+([^\r\n]+)/i.exec(stdout);
      if (enableMatch && Number.parseInt(enableMatch[1], 16) === 1 && serverMatch) {
        const rawServer = serverMatch[1].trim();
        if (rawServer.includes('=')) {
          const parts = rawServer.split(';');
          const httpsPart = parts.find((p) => p.toLowerCase().startsWith('https='))?.slice(6);
          const httpPart = parts.find((p) => p.toLowerCase().startsWith('http='))?.slice(5);
          for (const candidate of [httpsPart, httpPart]) {
            if (!candidate) continue;
            found.push(candidate.startsWith('http') ? candidate : `http://${candidate}`);
          }
        } else if (rawServer) {
          found.push(rawServer.startsWith('http') ? rawServer : `http://${rawServer}`);
        }
      }
    } else if (process.platform === 'linux') {
      const { stdout: modeOut } = await execFileAsync(
        'gsettings',
        ['get', 'org.gnome.system.proxy', 'mode'],
        { timeout: 1_500 }
      );
      if (modeOut.includes('manual')) {
        const [{ stdout: hostOut }, { stdout: portOut }] = await Promise.all([
          execFileAsync('gsettings', ['get', 'org.gnome.system.proxy.http', 'host'], { timeout: 1_500 }),
          execFileAsync('gsettings', ['get', 'org.gnome.system.proxy.http', 'port'], { timeout: 1_500 }),
        ]);
        const host = hostOut.trim().replace(/^'|'$/g, '');
        const port = Number.parseInt(portOut.trim(), 10);
        if (host && Number.isFinite(port) && port > 0 && port < 65536) {
          found.push(`http://${host}:${port}`);
        }
      }
    }
  } catch {
    // OS proxy inspection is strictly best-effort and silent on headless machines
  }

  return Array.from(
    new Set(
      found
        .map((item) => isValidHttpProxyUrl(item))
        .filter((item): item is string => Boolean(item))
    )
  );
}

async function discoverOpenLocalProxyUrls(): Promise<string[]> {
  const hosts = ['127.0.0.1'];
  if (isRunningInsideDocker()) {
    hosts.push('host.docker.internal');
  }

  const probes: Array<Promise<string | null>> = [];
  for (const host of hosts) {
    for (const port of COMMON_LOCAL_PROXY_PORTS) {
      probes.push(
        probeTcpPort(host, port).then((open) => (open ? `http://${host}:${port}` : null))
      );
    }
  }

  const results = await Promise.all(probes);
  return results.filter((item): item is string => Boolean(item));
}

async function testUpstreamConnectivity(proxyUrl: string | null): Promise<boolean> {
  const baseUrl = APP_CONFIG.fxBaseUrls[0] || 'https://api.fxtwitter.com';
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
  const targetUrl = `${normalizedBase}${PROBE_PATH}`;
  const dispatcher = proxyUrl ? getOrCreateDispatcher(proxyUrl) : undefined;

  try {
    const response = await undiciFetch(targetUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': APP_CONFIG.userAgent,
      },
      dispatcher,
      signal: AbortSignal.timeout(CONNECTIVITY_PROBE_TIMEOUT_MS),
    });
    // Drain body lightly; any non-502/407 HTTP response proves reachability to FxTwitter
    await response.arrayBuffer().catch(() => undefined);
    return response.status >= 200 && response.status < 500 && response.status !== 407;
  } catch {
    return false;
  }
}

async function runDetection(): Promise<ActiveNetworkProfile> {
  const now = Date.now();

  // 1. Explicit environment proxy always takes priority
  const envProxy = isValidHttpProxyUrl(APP_CONFIG.outboundProxyUrl);
  if (envProxy) {
    return {
      mode: 'env',
      proxyUrl: envProxy,
      dispatcher: getOrCreateDispatcher(envProxy),
      checkedAt: now,
      label: '环境变量代理',
    };
  }

  // Warn once if user set an unsupported non-HTTP proxy scheme in env
  const rawEnvAny =
    process.env.OUTBOUND_PROXY_URL ||
    process.env.ALL_PROXY ||
    process.env.all_proxy ||
    '';
  if (rawEnvAny.toLowerCase().startsWith('socks')) {
    console.warn(
      '[proxy] 检测到 SOCKS 代理环境变量，Node 内置代理仅支持 HTTP/HTTPS 端口，将继续尝试自动检测本地 HTTP 代理端口（如 Clash 7890/7897 或 v2rayN 10809）。'
    );
  }

  // 2. Test direct connection first (fast path for overseas or transparent TUN proxies)
  if (await testUpstreamConnectivity(null)) {
    return {
      mode: 'direct',
      proxyUrl: null,
      dispatcher: undefined,
      checkedAt: now,
      label: '直连上游',
    };
  }

  // 3. Auto-detect OS system proxy settings (macOS / Windows / Linux GNOME)
  const osProxies = await detectOsSystemProxyUrls();
  for (const proxyUrl of osProxies) {
    if (await testUpstreamConnectivity(proxyUrl)) {
      console.log('[proxy] 已自动启用系统代理连接 FxTwitter');
      return {
        mode: 'os-proxy',
        proxyUrl,
        dispatcher: getOrCreateDispatcher(proxyUrl),
        checkedAt: now,
        label: '系统代理（自动检测）',
      };
    }
  }

  // 4. Probe common local loopback / Docker-host proxy ports
  const localProxies = await discoverOpenLocalProxyUrls();
  for (const proxyUrl of localProxies) {
    if (osProxies.includes(proxyUrl)) continue;
    if (await testUpstreamConnectivity(proxyUrl)) {
      console.log('[proxy] 已自动检测并启用本地 HTTP 代理通道');
      return {
        mode: 'local-port',
        proxyUrl,
        dispatcher: getOrCreateDispatcher(proxyUrl),
        checkedAt: now,
        label: '本地代理（自动检测）',
      };
    }
  }

  return {
    mode: 'unresolved',
    proxyUrl: null,
    dispatcher: undefined,
    checkedAt: now,
    label: '未检测到可用上游通道（可随时启动代理或配置镜像自动恢复）',
  };
}

export async function ensureNetworkProfile(force = false): Promise<ActiveNetworkProfile> {
  if (!force && currentProfile && Date.now() - currentProfile.checkedAt < RECHECK_INTERVAL_MS) {
    return currentProfile;
  }

  if (pendingResolution) {
    return pendingResolution;
  }

  pendingResolution = runDetection()
    .then((profile) => {
      currentProfile = profile;
      return profile;
    })
    .finally(() => {
      pendingResolution = null;
    });

  return pendingResolution;
}

export async function notifyUpstreamFailure(): Promise<ActiveNetworkProfile | null> {
  if (APP_CONFIG.outboundProxyUrl) return currentProfile;
  const now = Date.now();
  if (now - lastFailureReprobeAt < FAILURE_COOLDOWN_MS) {
    return currentProfile;
  }
  lastFailureReprobeAt = now;
  return ensureNetworkProfile(true);
}

export function getActiveNetworkStatus() {
  return {
    mode: currentProfile?.mode ?? 'unresolved',
    outboundProxyConfigured: Boolean(currentProfile?.proxyUrl || APP_CONFIG.outboundProxyUrl),
  };
}
