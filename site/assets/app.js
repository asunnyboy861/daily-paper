/* 今报 DailyPaper — 轻量交互：主题切换、字号调节、版面 tab、阅读进度、灯箱缩放 */
(() => {
  const root = document.documentElement;

  // 主题：localStorage 优先，其次跟随系统
  const saved = localStorage.getItem('dp-theme');
  if (saved === 'dark' || saved === 'light') root.dataset.theme = saved;
  else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) root.dataset.theme = 'dark';
  const themeBtn = document.getElementById('themeBtn');
  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
      localStorage.setItem('dp-theme', root.dataset.theme);
    });
  }

  // 正文字号（文章页）
  const FS_KEY = 'dp-fs';
  const sizes = [16, 17, 18, 20, 22];
  let fsIdx = Number(localStorage.getItem(FS_KEY));
  if (!Number.isFinite(fsIdx)) fsIdx = 2;
  const applyFs = () => {
    fsIdx = Math.max(0, Math.min(sizes.length - 1, fsIdx));
    root.style.setProperty('--article-fs', `${sizes[fsIdx]}px`);
  };
  applyFs();
  document.querySelectorAll('[data-font]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.font;
      fsIdx = act === 'inc' ? fsIdx + 1 : act === 'dec' ? fsIdx - 1 : 2;
      localStorage.setItem(FS_KEY, String(Math.max(0, Math.min(sizes.length - 1, fsIdx))));
      applyFs();
    });
  });

  // 版面 tab：高亮当前锚点
  const tabs = [...document.querySelectorAll('.page-tab')];
  if (tabs.length) {
    const setActive = (hash) => tabs.forEach((t) => t.classList.toggle('active', t.getAttribute('href') === hash));
    setActive(location.hash || tabs[0].getAttribute('href'));
    tabs.forEach((t) => t.addEventListener('click', () => setActive(t.getAttribute('href'))));
    window.addEventListener('hashchange', () => setActive(location.hash));
  }

  // 阅读进度条
  const bar = document.querySelector('.progress-bar');
  if (bar) {
    const onScroll = () => {
      const h = document.documentElement;
      const max = h.scrollHeight - h.clientHeight;
      bar.style.width = max > 0 ? `${(h.scrollTop / max) * 100}%` : '0';
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  // 回到顶部
  const toTop = document.querySelector('.to-top');
  if (toTop) {
    window.addEventListener('scroll', () => toTop.classList.toggle('show', window.scrollY > 600), { passive: true });
    toTop.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
  }

  // 灯箱：点击版面图放大，支持滚轮/按钮缩放、拖动、Esc 关闭
  const lb = document.getElementById('lightbox');
  if (lb) {
    const img = lb.querySelector('img');
    const cap = lb.querySelector('.lightbox-cap');
    let scale = 1; let tx = 0; let ty = 0; let dragging = false; let sx = 0; let sy = 0;
    const apply = () => { img.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`; };
    const reset = () => { scale = 1; tx = 0; ty = 0; apply(); };
    const open = (src, caption) => {
      img.src = src;
      img.alt = caption || '';
      if (cap) cap.textContent = caption || '';
      reset();
      lb.classList.add('open');
      lb.setAttribute('aria-hidden', 'false');
      document.body.style.overflow = 'hidden';
    };
    const close = () => {
      lb.classList.remove('open');
      lb.setAttribute('aria-hidden', 'true');
      img.src = '';
      document.body.style.overflow = '';
    };

    document.addEventListener('click', (e) => {
      const a = e.target.closest('a.lightbox-link');
      if (!a) return;
      e.preventDefault();
      open(a.dataset.full || a.getAttribute('href'), a.dataset.caption || '');
    });
    lb.addEventListener('click', (e) => { if (e.target === lb) close(); });
    lb.querySelectorAll('[data-lb]').forEach((btn) => btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const act = btn.dataset.lb;
      if (act === 'close') close();
      else if (act === 'in') { scale = Math.min(5, scale * 1.25); apply(); }
      else if (act === 'out') { scale = Math.max(1, scale / 1.25); if (scale === 1) { tx = 0; ty = 0; } apply(); }
      else if (act === 'reset') reset();
    }));
    lb.addEventListener('wheel', (e) => {
      if (!lb.classList.contains('open')) return;
      e.preventDefault();
      scale = Math.min(5, Math.max(1, scale * (e.deltaY < 0 ? 1.12 : 0.89)));
      if (scale === 1) { tx = 0; ty = 0; }
      apply();
    }, { passive: false });
    img.addEventListener('pointerdown', (e) => {
      dragging = true; sx = e.clientX - tx; sy = e.clientY - ty;
      img.classList.add('dragging');
      if (img.setPointerCapture) img.setPointerCapture(e.pointerId);
    });
    img.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      tx = e.clientX - sx; ty = e.clientY - sy; apply();
    });
    const stop = () => { dragging = false; img.classList.remove('dragging'); };
    img.addEventListener('pointerup', stop);
    img.addEventListener('pointercancel', stop);
    document.addEventListener('keydown', (e) => {
      if (!lb.classList.contains('open')) return;
      if (e.key === 'Escape') close();
      else if (e.key === '+' || e.key === '=') { scale = Math.min(5, scale * 1.2); apply(); }
      else if (e.key === '-') { scale = Math.max(1, scale / 1.2); if (scale === 1) { tx = 0; ty = 0; } apply(); }
      else if (e.key === '0') reset();
    });
  }

  // 头部高度同步（报纸数量多时桌面端导航换行，需更新吸顶偏移）
  const headerEl = document.querySelector('.site-header');
  const syncHeaderH = () => {
    if (headerEl) root.style.setProperty('--header-h', `${headerEl.offsetHeight}px`);
  };
  syncHeaderH();
  window.addEventListener('resize', syncHeaderH);

  // 站点新鲜度：若云端已发布更新的构建（例如次日新报纸），自动刷新当前页一次
  const curBuild = window.__BUILD_ID__;
  const versionUrl = window.__VERSION_URL__;
  if (curBuild && versionUrl && window.fetch) {
    const KEY = 'dp-fresh';
    let busy = false;
    const checkFresh = async () => {
      if (busy) return;
      busy = true;
      try {
        const r = await fetch(`${versionUrl}?ts=${Date.now()}`, { cache: 'no-store' });
        if (!r.ok) return;
        const v = await r.json();
        if (!v || !v.buildId || v.buildId === curBuild) return;
        // 同一新构建只自动刷新一次，避免 CDN/浏览器缓存不一致造成循环
        try {
          if (sessionStorage.getItem(KEY) === v.buildId) return;
          sessionStorage.setItem(KEY, v.buildId);
        } catch { /* 隐私模式忽略 */ }
        const u = new URL(location.href);
        u.searchParams.set('_v', v.buildId);
        location.replace(u.toString());
      } catch { /* 网络失败忽略 */ } finally {
        busy = false;
      }
    };
    checkFresh();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') checkFresh();
    });
    window.addEventListener('pageshow', (e) => { if (e.persisted) checkFresh(); });
    setInterval(() => { if (document.visibilityState === 'visible') checkFresh(); }, 5 * 60 * 1000);
  }

  // Service Worker：让每次页面导航都绕过浏览器/CDN 的 10 分钟缓存，直接拿到最新构建
  const swUrl = window.__SW_URL__;
  if (swUrl && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register(swUrl).catch(() => { /* 不支持或非安全上下文忽略 */ });
    });
  }
})();
