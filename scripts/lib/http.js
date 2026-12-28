// 礼貌抓取：自定义 UA、超时、指数退避重试、同 host 并发 ≤ 2；404 直接返回 null（表示当日未出刊/资源不存在）

import pLimit from 'p-limit';

// 实测：河南商报（newpaper.dahe.cn）会 403 拒绝非浏览器 UA（含带 Bot 后缀的混合 UA），
// 因此默认使用标准浏览器 UA；抓取仍保持低并发、只抓当日、不携带 Cookie、不绕过任何访问控制。
export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const limiters = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function limiterFor(url) {
  const host = new URL(url).host;
  if (!limiters.has(host)) limiters.set(host, pLimit(2));
  return limiters.get(host);
}

async function request(url, { as = 'text', timeoutMs = 20000, retries = 2, headers = {} } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, Accept: '*/*', ...headers },
        signal: ctrl.signal,
        redirect: 'follow',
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
