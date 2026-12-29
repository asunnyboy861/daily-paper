// 方正电子报（Founder）通用适配器：郑州日报 / 河南商报共用，行为差异全部由 papers.json 的 config 驱动
// 契约：fetchIssue(paper, date, ctx) → Promise<Issue | null>
//   - 返回 null：当日未出刊（入口 404 / 日期标记不符）
//   - 抛出 Error：网络或结构异常（由 sync.js 捕获并保留 lastGood）

import * as cheerio from 'cheerio';
import pLimit from 'p-limit';
import {
  absUrl, normalizePageName, parsePageNo, sanitizeContent, toText, extractImages,
} from '../scripts/lib/text.js';
import { weekdayOf } from '../scripts/lib/date.js';

const fill = (tpl, d) => tpl
  .replaceAll('{YYYY}', d.slice(0, 4))
  .replaceAll('{MM}', d.slice(5, 7))
  .replaceAll('{DD}', d.slice(8, 10));

/** 解析 zzrb 文章/版面页底部的 <!--enpproperty <founder-xxx>…</founder-xxx> …--> 注释 */
function parseFounderMeta(html) {
  const meta = {};
  const block = html.match(/<!--\s*enpproperty([\s\S]*?)-->/);
  if (!block) return meta;
  const re = /<founder-([\w-]+)>([\s\S]*?)<\/founder-\1>/g;
  let m;
  while ((m = re.exec(block[1]))) meta[m[1]] = m[2].trim();
  return meta;
}

function normalizeDate(raw) {
  const s = String(raw || '');
  let m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return s.trim();
}

/** 日期一致性校验：防止 CMS 回退旧期被当成新期 */
function matchDate($, html, cfg, date) {
  const dm = cfg.dateMarker || {};
  if (dm.type === 'founder-date') {
    const meta = parseFounderMeta(html);
    const v = (meta.date || $('founder-date').first().text() || '').trim();
    return v.startsWith(date);
  }
  if (dm.type === 'input') {
    const v = ($(dm.selector || 'input[name=activeDate]').attr(dm.attr || 'value') || '').trim();
    return v === date;
  }
  if (dm.type === 'text') {
    const norm = (s) => String(s || '').replace(/\s+/g, '');
    const v = norm($(dm.selector || '').first().text());
    const [y, m, d] = date.split('-');
    const cn = (s) => String(Number(s));
    const cands = [`${y}年${cn(m)}月${cn(d)}日`, `${y}-${m}-${d}`, `${y}${m}/${d}`, `${y}${m}${d}`];
    return cands.some((s) => v.includes(s));
  }
  return true;
}

function pageNameFromFirstPage($) {
  const title = $('title').text().split(/--|——|－/)[0].trim();
  if (/^\d{1,3}版/.test(title)) return title;
  const summary = $('.pic-info-summary').first().text().trim();
  return summary || title;
}

function pageSortKey(pageNo) {
  const m = String(pageNo || '').match(/^([A-Z]*)(\d+)$/i);
  if (!m) return [pageNo || '', 0];
  return [m[1].toUpperCase(), Number(m[2])];
}

// 兼容「第01版：要闻 / 01版：要闻 / 1：封面 / 第A1版：头版」等版面名，排除「上一版/下一版/返回首页」导航按钮
const PAGE_NAME_RE = /^第?\s*[A-Z]?\d{1,3}\s*(?:版|[：:]|\s)/;

function discoverPages(first$, firstUrl, cfg) {
  const list = [];
  const seen = new Map();
  const add = (href, name) => {
    if (!href) return;
    const raw = String(href).trim().replace(/^\.\//, '');
    if (!/^node_\d+\.htm$/i.test(raw)) return; // 只接受相对版面链接，排除站外/菜单绝对 URL
    const url = absUrl(raw, firstUrl);
    const cleanName = String(name || '').replace(/\s+/g, ' ').trim();
    if (seen.has(url)) {
      const p = seen.get(url);
      // 已存在时：若新名称是合法版面名而旧名称不是，则覆盖（避免「下一版/返回首页」或页面标题占位）
      if (cleanName && PAGE_NAME_RE.test(cleanName) && !PAGE_NAME_RE.test(p.rawName)) p.rawName = cleanName;
      else if (cleanName && !p.rawName) p.rawName = cleanName;
      return;
    }
    const p = { url, rawName: cleanName };
    seen.set(url, p);
    list.push(p);
  };

  // 只接受「第01版：要闻 / 02版：要闻 / A01版：头版 / 第A1版：时政要闻」这类版面链接，排除「下一版/上一版/返回首页」按钮
  const collectNav = () => {
    // 遍历所有 a[href] 后按版面名文本与相对链接规则过滤（兼容 ./node_5.htm、无引号属性等老模板写法）
    first$('a[href]').each((_, a) => {
      const text = String(first$(a).text() || '').replace(/\s+/g, ' ').trim();
      if (!PAGE_NAME_RE.test(text)) return;
      add(first$(a).attr('href'), text);
    });
  };

  if (cfg.entryMode === 'index') {
    // 索引页 → 首页面（可能不在导航里，需要补上）；其余版面从导航取
    add(new URL(firstUrl).pathname.split('/').pop(), pageNameFromFirstPage(first$));
    collectNav();
  } else {
    // 首页面即入口，版面目录（含当前页）给出全部版面
    collectNav();
    if (!list.length) add(new URL(firstUrl).pathname.split('/').pop(), pageNameFromFirstPage(first$));
  }

  let out = list.map((p) => {
    const name = normalizePageName(p.rawName, '');
    return { ...p, name };
  });
  // 可选：排除指定版面（如上海证券报的「信息披露」公告版块，动辄上百版且易触发源站限流）
  if (cfg.excludePagePattern) {
    const re = new RegExp(cfg.excludePagePattern);
    out = out.filter((p) => !re.test(p.name) && !re.test(p.rawName || ''));
  }
  return out;
}

function pickPdf($, page, cfg, pageUrl) {
  const pdfCfg = cfg.pdf || {};
  if (pdfCfg.disabled) return null; // 官方 PDF 链接实际 404 的站点（如广州日报）不展示无效 PDF 链接
  const selector = pdfCfg.selector || 'a[href$=".pdf"]';

  // hnsb：在版面目录项内取本版 PDF（按版面名匹配，兼容入口 node_1.htm?v=1 与 node_1846.htm 两种 URL）
  if (pdfCfg.itemSelector) {
    const items = $(pdfCfg.itemSelector);
    for (const el of items.toArray()) {
      const $el = $(el);
      const anchor = $el.find('a[href^="node_"]').first();
      const nm = anchor.text().trim();
      if (nm && nm === page.name) {
        const href = $el.find(selector).first().attr('href');
        if (href) return absUrl(href, pageUrl);
      }
    }
  }

  const all = $(selector).map((_, a) => absUrl($(a).attr('href'), pageUrl)).get().filter(Boolean);
  if (!all.length) return null;
  if (pdfCfg.matchByPageDir && page.pageNo) {
    const re = new RegExp(`/${page.pageNo}/[^/]+\\.pdf$`, 'i');
    return all.find((u) => re.test(u)) || all[0];
  }
  return all[0];
}

function pickImageSources($, page, cfg, pageUrl) {
  const pi = cfg.pageImage || {};
  const fallbackRaw = pi.fallbackSelector ? $(pi.fallbackSelector).first().attr('src') : null;

  if (pi.mode === 'official-full') {
    const raw = $(pi.previewSelector || 'img').first().attr('src');
    if (!raw) return { imageSource: null, imageFallback: null };
    const preview = absUrl(raw, pageUrl);
    let full = preview;
    if (Array.isArray(pi.replace) && pi.replace.length === 2) full = preview.replace(pi.replace[0], pi.replace[1]);
    return { imageSource: full, imageFallback: preview };
  }
  // pdf-render：无可用大图，交给图片管线用官方 PDF 渲染；预览图仅作兜底
  return { imageSource: null, imageFallback: fallbackRaw ? absUrl(fallbackRaw, pageUrl) : null };
}

function collectArticleLinks($, pageUrl) {
  const out = [];
  const seen = new Set();
  const push = (href, title) => {
    if (!href) return;
    const abs = absUrl(href, pageUrl);
    const m = abs.match(/content_(\d+(?:_\d+)?)\.htm/i);
    if (!m || seen.has(abs)) return;
    seen.add(abs);
    out.push({ id: m[1], url: abs, title: String(title || '').trim() });
  };
  $('area[href*="content_"]').each((_, el) => push($(el).attr('href'), $(el).attr('title') || $(el).attr('alt')));
  $('a[href*="content_"]').each((_, el) => push($(el).attr('href'), $(el).text().trim() || $(el).attr('title')));
  return out;
}

function textOf($, selector) {
  if (!selector) return '';
  const t = $(selector).first().text();
  return t.replace(/\s+/g, ' ').trim();
}

async function fetchArticle(link, page, paper, cfg, ctx) {
  const res = await ctx.http.get(link.url);
  if (!res || !res.text) return null;
  const html = res.text;
  const $ = cheerio.load(html);
  const ac = cfg.article || {};

  let title = '';
  let subtitle = '';
  let headline = '';
  let summary = '';
  let author = '';
  let publishedAt = '';

  if (ac.metaComment) {
    const meta = parseFounderMeta(html);
    title = meta.title || '';
    subtitle = meta.subtitle || '';
    headline = meta.introtitle || '';
    author = meta.author || '';
    publishedAt = meta.date || '';
    if (!title) {
      const m = html.match(/__\$title\s*=\s*'([^']*)'/);
      if (m) title = m[1];
    }
    if (!publishedAt) {
      const m = html.match(/__\$pubtime\s*=\s*'([^']*)'/);
      if (m) publishedAt = m[1];
    }
  } else {
    title = textOf($, ac.title || 'h1');
    headline = textOf($, ac.headline);
    subtitle = textOf($, ac.subtitle);
    summary = textOf($, ac.summary);
    publishedAt = textOf($, ac.datesource);
  }

  if (!title || title.startsWith('无标题')) title = link.title || '';
  if (!title) title = $('title').text().replace(/--.*$/, '').trim();

  const contentSelector = ac.contentSelector || 'founder-content';
  const rawContent = $(contentSelector).first().html() || '';
  const contentHtml = sanitizeContent(rawContent, link.url);
  const contentText = toText(contentHtml);

  const images = extractImages(contentHtml);
  if (ac.imagesSelector) {
    $(ac.imagesSelector).each((_, el) => {
      const src = $(el).attr('src');
      if (src) {
        const abs = absUrl(src, link.url);
        if (!images.includes(abs)) images.push(abs);
      }
    });
  }

  // 跳过官方空占位条目（如「公益广告」「政务融媒部」「无标题」：正文空且无图，仅有标题）
  if (contentText.length < 2 && images.length === 0) return null;

  return {
    id: link.id,
    title,
    subtitle,
    headline,
    summary,
    author,
    pageNo: page.pageNo,
    pageName: page.name,
    url: link.url,
    publishedAt: normalizeDate(publishedAt),
    contentHtml,
    contentText,
    images,
    wordCount: contentText.replace(/\s/g, '').length,
  };
}

export async function fetchIssue(paper, date, ctx) {
  const cfg = paper.config || {};
  const entryUrl = absUrl(fill(cfg.entry, date), cfg.baseUrl);
  const entryRes = await ctx.http.get(entryUrl);
  if (!entryRes || !entryRes.text || /<title>\s*404/i.test(entryRes.text)) return null;
  const entry$ = cheerio.load(entryRes.text);

  // 1) 定位首页面（01 版）
  let firstUrl = entryUrl;
  let firstHtml = entryRes.text;
  let first$ = entry$;
  if (cfg.entryMode === 'index') {
    // 优先选「第A1版：时政要闻 / 01版：封面」这类版面链接作为首页面（排除「返回首页」等按钮）
    let href = '';
    entry$('a[href^="node_"]').each((_, a) => {
      if (href) return;
      const raw = String(entry$(a).attr('href') || '').trim();
      const text = String(entry$(a).text() || '').replace(/\s+/g, ' ').trim();
      if (/^node_\d+\.htm$/i.test(raw) && PAGE_NAME_RE.test(text)) href = raw;
    });
    if (!href) href = entry$('a[href^="node_"]').first().attr('href');
    if (!href) throw new Error(`index 页缺少 node_ 链接: ${entryUrl}`);
    firstUrl = absUrl(href, entryUrl);
    const r = await ctx.http.get(firstUrl);
    if (!r || !r.text) throw new Error(`首页面抓取失败: ${firstUrl}`);
    firstHtml = r.text;
    first$ = cheerio.load(firstHtml);
  }

  // 2) 日期标记校验（不符 → 视为未出刊）
  if (!matchDate(first$, firstHtml, cfg, date)) {
    ctx.log?.warn?.(`[${paper.id}] 日期标记与 ${date} 不一致，视为未出刊`);
    return null;
  }

  // 3) 版面列表
  const rawPages = discoverPages(first$, firstUrl, cfg);
  if (!rawPages.length) throw new Error(`未发现任何版面: ${entryUrl}`);

  // 并发抓取（受 http 层同 host 限流约束：直连 ≤2、SCF 代理 ≤4）
  const limit = pLimit(4);
  const pages = (await Promise.all(rawPages.map((p) => limit(async () => {
    let $ = first$;
    if (p.url !== firstUrl) {
      const r = await ctx.http.get(p.url);
      if (!r || !r.text) {
        ctx.log?.warn?.(`[${paper.id}] 版面抓取失败，跳过: ${p.url}`);
        return null;
      }
      $ = cheerio.load(r.text);
    }
    // 先由版面名得到 pageNo，再据此匹配本版 PDF（zzrb/nyrb 的节点页会列出全部版面的 PDF）
    const preNo = parsePageNo(p.name);
    const pdfUrl = pickPdf($, { ...p, pageNo: preNo }, cfg, p.url);
    const pageNo = preNo || parsePageNo(p.name, pdfUrl) || parsePageNo('', p.url);
    const name = normalizePageName(p.name || p.rawName, pageNo);
    const { imageSource, imageFallback } = pickImageSources($, p, cfg, p.url);
    const links = collectArticleLinks($, p.url);
    return {
      pageNo,
      name,
      nodeUrl: p.url,
      imageSource,
      imageFallback,
      pdfUrl,
      articleIds: links.map((l) => l.id),
      _links: links,
    };
  })))).filter(Boolean);

  pages.sort((a, b) => {
    const [pa, na] = pageSortKey(a.pageNo);
    const [pb, nb] = pageSortKey(b.pageNo);
    return pa === pb ? na - nb : pa.localeCompare(pb);
  });

  // 4) 文章（按版面并发，每个版面内按顺序抓取）
  const articleGroups = await Promise.all(pages.map((page) => limit(async () => {
    const out = [];
    for (const link of page._links) {
      try {
        const a = await fetchArticle(link, page, paper, cfg, ctx);
        if (a) out.push(a);
        else ctx.log?.warn?.(`[${paper.id}] 文章为空，跳过: ${link.url}`);
      } catch (e) {
        ctx.log?.warn?.(`[${paper.id}] 文章抓取失败，跳过 ${link.url}: ${e.message}`);
      }
    }
    return out;
  })));
  const articles = articleGroups.flat();

  if (!pages.length || !articles.length) throw new Error(`版面或文章为空: ${entryUrl}`);

  // 版面 articleIds 只保留成功入库的文章（跳过空占位/抓取失败的文章）
  const articleIdSet = new Set(articles.map((a) => a.id));
  for (const p of pages) p.articleIds = (p.articleIds || []).filter((id) => articleIdSet.has(id));

  return {
    paperId: paper.id,
    paperName: paper.name,
    date,
    weekday: weekdayOf(date),
    issueUrl: firstUrl,
    sourceHome: paper.homepage,
    pages: pages.map(({ _links, ...rest }) => rest),
    articles,
  };
}
