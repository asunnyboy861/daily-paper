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

  // 灯箱：点击版面图放大，支持手机双指捏合 / 双击缩放、单指拖动，电脑滚轮 / 双击缩放、鼠标拖动，按钮与键盘
  const lb = document.getElementById('lightbox');
  if (lb) {
    const img = lb.querySelector('img');
    const cap = lb.querySelector('.lightbox-cap');
    const MIN_SCALE = 1;
    const MAX_SCALE = 6;
    let scale = 1; let tx = 0; let ty = 0;
    const pointers = new Map();
    let gesture = null;
    let lastTapAt = 0; let lastTapX = 0; let lastTapY = 0; let lastTouchAt = 0;

    const viewport = () => ({ w: lb.clientWidth || window.innerWidth, h: lb.clientHeight || window.innerHeight });
    const clampScale = (s) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));
    const clampPan = () => {
      const vp = viewport();
      const w = img.offsetWidth * scale;
      const h = img.offsetHeight * scale;
      const maxX = Math.max(0, (w - vp.w) / 2);
      const maxY = Math.max(0, (h - vp.h) / 2);
      tx = Math.min(maxX, Math.max(-maxX, tx));
      ty = Math.min(maxY, Math.max(-maxY, ty));
    };
    const apply = () => { img.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${scale})`; };
    const reset = () => { scale = 1; tx = 0; ty = 0; apply(); };
    // 以屏幕某点为锚点缩放（滚轮 / 双指 / 双击都围绕该点，阅读小字时不会跳走）
    const zoomAt = (clientX, clientY, factor) => {
      const next = clampScale(scale * factor);
      if (next === scale) return;
      const vp = viewport();
      const cx = vp.w / 2;
      const cy = vp.h / 2;
      const ratio = next / scale;
      tx -= (clientX - cx - tx) * (ratio - 1);
      ty -= (clientY - cy - ty) * (ratio - 1);
      scale = next;
      clampPan();
      apply();
    };
    const zoomCenter = (factor) => {
      const vp = viewport();
      zoomAt(vp.w / 2, vp.h / 2, factor);
    };
    const toggleZoomAt = (clientX, clientY) => {
      if (scale > 1.05) { reset(); return; }
      scale = 1; tx = 0; ty = 0; apply();
      zoomAt(clientX, clientY, 2.2);
    };
    const open = (src, caption) => {
      img.src = src;
      img.alt = caption || '';
      if (cap) cap.textContent = caption || '';
      pointers.clear();
      gesture = null;
      reset();
      lb.classList.add('open');
      lb.setAttribute('aria-hidden', 'false');
      document.body.style.overflow = 'hidden';
    };
    const close = () => {
      lb.classList.remove('open');
      lb.setAttribute('aria-hidden', 'true');
      pointers.clear();
      gesture = null;
      img.classList.remove('dragging');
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
      else if (act === 'in') zoomCenter(1.25);
      else if (act === 'out') zoomCenter(0.8);
      else if (act === 'reset') reset();
    }));
    lb.addEventListener('wheel', (e) => {
      if (!lb.classList.contains('open')) return;
      e.preventDefault();
      zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.15 : 1 / 1.15);
    }, { passive: false });
    // iOS Safari 兜底：阻止双指缩放页面而不是缩放图片
    lb.addEventListener('touchmove', (e) => {
      if (lb.classList.contains('open')) e.preventDefault();
    }, { passive: false });

    const beginDrag = (x, y, moved = false) => {
      gesture = { type: 'drag', startX: x, startY: y, tx0: tx, ty0: ty, moved };
      img.classList.add('dragging');
    };
    const beginPinch = () => {
      const pts = [...pointers.values()];
      gesture = {
        type: 'pinch',
        dist0: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1,
        midX0: (pts[0].x + pts[1].x) / 2,
        midY0: (pts[0].y + pts[1].y) / 2,
        scale0: scale,
        tx0: tx,
        ty0: ty,
      };
      img.classList.remove('dragging');
    };
    img.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      if (e.pointerType === 'touch') lastTouchAt = Date.now();
      if (img.setPointerCapture) { try { img.setPointerCapture(e.pointerId); } catch { /* ignore */ } }
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) beginDrag(e.clientX, e.clientY);
      else if (pointers.size === 2) beginPinch();
    });
    img.addEventListener('pointermove', (e) => {
      if (!pointers.has(e.pointerId)) return;
      e.preventDefault();
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (!gesture) return;
      if (gesture.type === 'drag' && pointers.size === 1) {
        const dx = e.clientX - gesture.startX;
        const dy = e.clientY - gesture.startY;
        if (Math.abs(dx) > 4 || Math.abs(dy) > 4) gesture.moved = true;
        tx = gesture.tx0 + dx;
        ty = gesture.ty0 + dy;
        clampPan();
        apply();
      } else if (gesture.type === 'pinch' && pointers.size >= 2) {
        const pts = [...pointers.values()];
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
        const midX = (pts[0].x + pts[1].x) / 2;
        const midY = (pts[0].y + pts[1].y) / 2;
        const next = clampScale(gesture.scale0 * (dist / gesture.dist0));
        const vp = viewport();
        const cx = vp.w / 2;
        const cy = vp.h / 2;
        const ax = gesture.midX0 - cx - gesture.tx0;
        const ay = gesture.midY0 - cy - gesture.ty0;
        const ratio = next / gesture.scale0;
        // 锚点跟随双指中点：既缩放又平移
        tx = (midX - cx) - ax * ratio;
        ty = (midY - cy) - ay * ratio;
        scale = next;
        clampPan();
        apply();
      }
    });
    const endPointer = (e) => {
      if (!pointers.has(e.pointerId)) return;
      const wasSingle = pointers.size === 1;
      const g = gesture;
      pointers.delete(e.pointerId);
      if (wasSingle && e.pointerType === 'touch' && g?.type === 'drag' && !g.moved) {
        // 手机双击（双触）缩放 / 还原
        const now = Date.now();
        if (now - lastTapAt < 320 && Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY) < 32) {
          toggleZoomAt(e.clientX, e.clientY);
          lastTapAt = 0;
        } else {
          lastTapAt = now; lastTapX = e.clientX; lastTapY = e.clientY;
        }
      }
      if (pointers.size === 1) {
        const [p] = [...pointers.values()];
        beginDrag(p.x, p.y, true);
      } else if (pointers.size >= 2) {
        beginPinch();
      } else {
        gesture = null;
        img.classList.remove('dragging');
      }
    };
    img.addEventListener('pointerup', endPointer);
    img.addEventListener('pointercancel', endPointer);
    img.addEventListener('dragstart', (e) => e.preventDefault());
    img.addEventListener('dblclick', (e) => {
      e.preventDefault();
      if (Date.now() - lastTouchAt < 700) return; // 触屏已由双触逻辑处理，避免重复切换
      toggleZoomAt(e.clientX, e.clientY);
    });
    window.addEventListener('resize', () => {
      if (!lb.classList.contains('open')) return;
      clampPan();
      apply();
    });
    document.addEventListener('keydown', (e) => {
      if (!lb.classList.contains('open')) return;
      if (e.key === 'Escape') close();
      else if (e.key === '+' || e.key === '=') zoomCenter(1.2);
      else if (e.key === '-') zoomCenter(1 / 1.2);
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
    setInterval(() => { if (document.visibilityState === 'visible') checkFresh(); }, 60 * 1000);
  }

  // Service Worker：让每次页面导航都绕过浏览器/CDN 的 10 分钟缓存，直接拿到最新构建
  const swUrl = window.__SW_URL__;
  if (swUrl && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register(swUrl).catch(() => { /* 不支持或非安全上下文忽略 */ });
    });
  }
})();
