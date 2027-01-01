// 礼貌抓取：超时、指数退避重试、同 host 并发 ≤ 2；404 直接返回 null（表示当日未出刊/资源不存在）
// 网络说明：
// - 河南商报（newpaper.dahe.cn）会 403 拒绝非浏览器 UA，故使用标准 Chrome UA；
// - 郑州日报（zzrb.zynews.cn）对海外 DNS 返回 127.0.0.1（仅国内可直连），
//   因此支持 registerResolveIp() 把指定域名强制解析到真实 IP（见 papers.json 的 config.resolveIp）。

import dns from 'node:dns';
import pLimit from 'p-limit';
import { Agent, fetch as undiciFetch } from 'undici'; // 使用 undici 自带 fetch，保证与自定义 Agent 版本一致（Node 内置 fetch 与 npm undici 8 的 dispatcher 协议不兼容）
import { invokeScf } from './tencent.js';

// 国内云函数代理：海外 Runner 无法直连的源站（WAF 按 IP 拦截），在 CN_PROXY=true 时经腾讯云 SCF 国内出口抓取
const CN_PROXY_HOSTS = new Set(
  (process.env.CN_PROXY_HOSTS || 'newpaper.dahe.cn,epa.comnews.cn,epaper.01ny.cn,www.dahe.cn,szsb.sznews.com,paper.cnstock.com,oss.cnstock.com,epaper.bjnews.com.cn,epfile.bjnews.com.cn,gzdaily.dayoo.com')
    .split(',').map((s) => s.trim()).filter(Boolean),
);
const cnProxyEnabled = () => process.env.CN_PROXY === 'true';

export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const limiters = new Map();
const agents = new Map();
const resolveMap = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 注册「域名 → 真实 IP」映射（例如 zzrb.zynews.cn → 121.42.235.139） */
export function registerResolveIp(map = {}) {
  for (const [host, ip] of Object.entries(map)) {
    if (host && ip) resolveMap.set(host, ip);
  }
}

function agentFor(host, ip) {
  const key = `${host}|${ip}`;
  if (!agents.has(key)) {
    agents.set(key, new Agent({
      connect: {
        lookup(hostname, options, cb) {
          if (hostname === host) {
            // Node 20+ 的 net.connect 默认以 { all: true } 调用 lookup，必须返回地址数组
            if (options && options.all) return cb(null, [{ address: ip, family: 4 }]);
            return cb(null, ip, 4);
          }
          return dns.lookup(hostname, options, cb);
        },
      },
    }));
  }
  return agents.get(key);
}

function limiterFor(url) {
  const host = new URL(url).host;
  if (!limiters.has(host)) {
    // 国内代理走 SCF：单次调用有跨海延迟，并发提高到 4 以缩短整体同步时间；直连仍保持 2
    const hostname = new URL(url).hostname;
    const concurrency = cnProxyEnabled() && CN_PROXY_HOSTS.has(hostname) ? 4 : 2;
    limiters.set(host, pLimit(concurrency));
  }
  return limiters.get(host);
}

async function request(url, { as = 'text', timeoutMs = 20000, retries = 2, headers = {}, method = 'GET', json = undefined, redirect = 'follow' } = {}) {
  const hostname = new URL(url).hostname;
  const ip = resolveMap.get(hostname);
  const dispatcher = ip ? agentFor(hostname, ip) : undefined;

  // 走腾讯云 SCF 国内出口（仅 GET 请求；POST 型 API 站点本身海外可达，不需要代理）
  if (cnProxyEnabled() && CN_PROXY_HOSTS.has(hostname) && method === 'GET') {
    let lastErr;
    for (let attempt = 0; attempt <= 1; attempt++) {
      try {
        const out = await invokeScf({ url, as: as === 'buffer' ? 'base64' : 'text' }, { timeoutMs: Math.max(timeoutMs + 30000, 60000) });
        if (!out || out.ok === false) throw new Error(`SCF proxy: ${out?.error || 'no response'}`);
        if (out.status === 404) return null;
        if (out.status < 200 || out.status >= 300) throw new Error(`SCF proxy HTTP ${out.status} ${url}`);
        const buffer = out.bodyBase64 ? Buffer.from(out.bodyBase64, 'base64') : Buffer.from(out.body || '', 'utf8');
        if (as === 'buffer') return { status: out.status, buffer, contentType: out.contentType || '' };
        return { status: out.status, buffer, text: buffer.toString('utf8').replace(/^\uFEFF/, '') };
      } catch (e) {
        lastErr = e;
        if (attempt < 1) await sleep(1500);
      }
    }
    throw lastErr;
  }

  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await undiciFetch(url, {
        method,
        headers: { 'User-Agent': UA, Accept: '*/*', ...headers },
        ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
        signal: ctrl.signal,
        redirect,
        ...(dispatcher ? { dispatcher } : {}),
      });
      clearTimeout(timer);
      // 手动重定向模式：把 3xx 与 Location 原样返回（用于识别「未出刊被重定向到旧日期」等场景）
      if (redirect === 'manual' && res.status >= 300 && res.status < 400) {
        return { status: res.status, location: res.headers.get('location') || '', text: '', buffer: Buffer.alloc(0) };
      }
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
      const buffer = Buffer.from(await res.arrayBuffer());
      if (as === 'buffer') return { status: res.status, buffer, contentType: res.headers.get('content-type') || '' };
      return { status: res.status, buffer, text: buffer.toString('utf8').replace(/^\uFEFF/, '') };
    } catch (e) {
      clearTimeout(timer);
      const cause = e?.cause ? ` (${e.cause.code || e.cause.message || e.cause})` : '';
      lastErr = new Error(`${e.message}${cause} :: ${url}`);
      if (attempt < retries) await sleep(1000 * 2 ** attempt);
    }
  }
  throw lastErr;
}

export const http = {
  get(url, opts = {}) {
    return limiterFor(url)(() => request(url, opts));
  },
  /** POST JSON（科技日报等 API 型站点使用）；返回 { status, text, json } 或 null(404) */
  postJson(url, json, opts = {}) {
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/plain, */*', ...(opts.headers || {}) };
    return limiterFor(url)(async () => {
      const r = await request(url, { ...opts, method: 'POST', json, headers });
      if (!r) return null;
      let parsed = null;
      try { parsed = JSON.parse(r.text); } catch { /* 非 JSON 响应 */ }
      return { ...r, json: parsed };
    });
  },
};
