// 礼貌抓取：超时、指数退避重试、同 host 并发 ≤ 2；404 直接返回 null（表示当日未出刊/资源不存在）
// 网络说明：
// - 河南商报（newpaper.dahe.cn）会 403 拒绝非浏览器 UA，故使用标准 Chrome UA；
// - 郑州日报（zzrb.zynews.cn）对海外 DNS 返回 127.0.0.1（仅国内可直连），
//   因此支持 registerResolveIp() 把指定域名强制解析到真实 IP（见 papers.json 的 config.resolveIp）。

import dns from 'node:dns';
import pLimit from 'p-limit';
import { Agent } from 'undici';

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
            const family = typeof options === 'object' && options?.family ? options.family : 4;
            return cb(null, ip, typeof family === 'number' ? family : 4);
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
  if (!limiters.has(host)) limiters.set(host, pLimit(2));
  return limiters.get(host);
}

async function request(url, { as = 'text', timeoutMs = 20000, retries = 2, headers = {} } = {}) {
  const hostname = new URL(url).hostname;
  const ip = resolveMap.get(hostname);
  const dispatcher = ip ? agentFor(hostname, ip) : undefined;
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, Accept: '*/*', ...headers },
        signal: ctrl.signal,
        redirect: 'follow',
        ...(dispatcher ? { dispatcher } : {}),
      });
      clearTimeout(timer);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
      const buffer = Buffer.from(await res.arrayBuffer());
      if (as === 'buffer') return { status: res.status, buffer, contentType: res.headers.get('content-type') || '' };
      return { status: res.status, buffer, text: buffer.toString('utf8').replace(/^\uFEFF/, '') };
    } catch (e) {
      clearTimeout(timer);
      lastErr = e;
      if (attempt < retries) await sleep(1000 * 2 ** attempt);
    }
  }
  throw lastErr;
}

export const http = {
  get(url, opts = {}) {
    return limiterFor(url)(() => request(url, opts));
  },
};
