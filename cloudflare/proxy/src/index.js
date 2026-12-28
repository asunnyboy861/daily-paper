// 极简抓取代理：仅允许访问白名单报纸域名，需携带 token（x-proxy-token 或 ?token=）
// 用法：GET https://<worker>.workers.dev/?url=<encodeURIComponent(目标URL)>
export default {
  async fetch(request, env) {
    const reqUrl = new URL(request.url);
    const target = reqUrl.searchParams.get('url');
    const token = request.headers.get('x-proxy-token') || reqUrl.searchParams.get('token');
    if (!env.PROXY_TOKEN || token !== env.PROXY_TOKEN) {
      return new Response('forbidden', { status: 403 });
    }
    if (!target) return new Response('missing url', { status: 400 });

    let u;
    try { u = new URL(target); } catch { return new Response('bad url', { status: 400 }); }
    const allowed = ['zzrb.zynews.cn', 'newpaper.dahe.cn', 'www.zynews.cn', 'www.dahe.cn', 'zzwb.zynews.cn'];
    if (u.protocol !== 'https:' || !allowed.includes(u.hostname)) {
      return new Response('host not allowed', { status: 400 });
    }

    try {
      const upstream = await fetch(u.href, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Accept: request.headers.get('accept') || '*/*',
          Referer: `https://${u.hostname}/`,
        },
        redirect: 'follow',
      });
      const headers = new Headers();
      headers.set('content-type', upstream.headers.get('content-type') || 'application/octet-stream');
      headers.set('x-upstream-status', String(upstream.status));
      headers.set('x-proxy-colo', request.cf?.colo || '');
      return new Response(upstream.body, { status: upstream.status, headers });
    } catch (e) {
      return new Response(`upstream error: ${e.message}`, { status: 502 });
    }
  },
};
