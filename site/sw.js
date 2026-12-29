/* 今报 DailyPaper — Service Worker
 * 目标：解决「普通浏览器一直看到旧缓存，必须无痕窗口才能看到新内容」的问题。
 * 策略：
 *   - 页面导航（HTML）：网络优先，并附加唯一查询参数绕过 CDN 与浏览器 HTTP 缓存（GitHub Pages 固定 max-age=600）；
 *     成功时写入离线缓存，断网时回退缓存；只保留最近 30 个页面。
 *   - version.json：始终实时请求。
 *   - 其余静态资源（带 ?v=BUILD_ID 的 JS/CSS、图片）不拦截，交给浏览器缓存。
 */
const HTML_CACHE = 'dp-html-v1';
const MAX_HTML = 30;

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== HTML_CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

function bust(url) {
  const u = new URL(url);
  u.searchParams.set('_dp', Date.now().toString(36));
  return u.href;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 页面导航：绕过缓存取最新 HTML
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const res = await fetch(bust(req.url), { cache: 'no-store', credentials: 'same-origin' });
        if (res && res.ok) {
          const copy = res.clone();
          try {
            const c = await caches.open(HTML_CACHE);
            await c.put(req, copy);
            const keys = await c.keys();
            for (const k of keys.slice(0, Math.max(0, keys.length - MAX_HTML))) await c.delete(k);
          } catch { /* 缓存写入失败不影响返回 */ }
          return res;
        }
      } catch { /* 断网回退缓存 */ }
      const cached = await caches.match(req);
      return cached || new Response('离线状态，且本页尚未缓存。', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    })());
    return;
  }

  // 版本信息：始终实时
  if (url.pathname.endsWith('/version.json')) {
    event.respondWith((async () => {
      try {
        return await fetch(bust(req.url), { cache: 'no-store', credentials: 'same-origin' });
      } catch {
        return new Response('{}', { headers: { 'Content-Type': 'application/json' } });
      }
    })());
  }
});
