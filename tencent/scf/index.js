// 腾讯云 SCF 抓取代理（国内出口）：供 GitHub Actions 抓取被海外 IP 拦截的报纸源
// 部署：Node.js 18+ 事件函数，入口 index.main；调用方式：SCF Invoke（ClientContext 传 JSON）或 HTTP 触发器（?url=...）
// 入参：{"url":"https://newpaper.dahe.cn/...", "as":"text"|"base64"}
// 出参：{ok, status, contentType, body | bodyBase64} 或 {ok:false, error}

const https = require('https');
const http = require('http');
const { URL } = require('url');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const ALLOWED = ['newpaper.dahe.cn', 'epa.comnews.cn', 'epaper.01ny.cn', 'www.dahe.cn'];

function parsePayload(event, context) {
  const raw = (event && (event.ClientContext || event.clientContext))
    || (context && (context.ClientContext || context.clientContext))
    || (event && typeof event === 'object' && event.url ? JSON.stringify(event) : '');
  if (raw) {
    try { return JSON.parse(Buffer.from(raw, 'base64').toString('utf8')); } catch (e) {
      try { return JSON.parse(raw); } catch (e2) { /* ignore */ }
    }
  }
  if (event && event.queryStringParameters && event.queryStringParameters.url) return { url: event.queryStringParameters.url };
  if (event && event.queryString && event.queryString.url) return { url: event.queryString.url };
  return {};
}

function fetchUrl(url, redirects) {
  const hops = redirects || 0;
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const mod = u.protocol === 'http:' ? http : https;
    const req = mod.request(u, {
      method: 'GET',
      headers: {
        'User-Agent': UA,
        Accept: '*/*',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        Referer: `https://${u.hostname}/`,
      },
      timeout: 30000,
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && hops < 5) {
        res.resume();
        resolve(fetchUrl(new URL(res.headers.location, url).href, hops + 1));
        return;
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, contentType: res.headers['content-type'] || '', buffer: Buffer.concat(chunks) }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

exports.main = async (event, context) => {
  const payload = parsePayload(event, context);
  const target = payload.url;
  if (!target) {
    return { ok: false, error: 'missing url', debug: { eventKeys: Object.keys(event || {}), ctxKeys: Object.keys(context || {}) } };
  }
  let u;
  try { u = new URL(target); } catch (e) { return { ok: false, error: 'bad url' }; }
  if (!ALLOWED.includes(u.hostname)) return { ok: false, error: `host not allowed: ${u.hostname}` };
  try {
    const r = await fetchUrl(target, 0);
    const out = { ok: true, status: r.status, contentType: r.contentType };
    if (r.status === 404) return out;
    const isText = /text|json|html|xml|javascript/i.test(r.contentType);
    if (payload.as === 'base64' || !isText) out.bodyBase64 = r.buffer.toString('base64');
    else out.body = r.buffer.toString('utf8');
    return out;
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
};
