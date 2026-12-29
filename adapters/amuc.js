// 「amucsite freePaper」电子报通用适配器：
//   经济日报 paper.ce.cn / 人民日报 paper.people.com.cn/rmrb / 国际商报 epa.comnews.cn
// URL 规律：/pc/layout/{YYYY}{MM}/{DD}/node_01.html（版面）、/pc/content/{YYYY}{MM}/{DD}/content_{id}.html（文章）
// 正文：<!--enpcontent-->…<!--/enpcontent--> 内嵌 <html><body> 片段；元数据：<!--enpproperty <date>…<author>…--> 
// 契约：fetchIssue(paper, date, ctx) → Promise<Issue | null>

import * as cheerio from 'cheerio';
import {
  absUrl, normalizePageName, parsePageNo, sanitizeContent, toText, extractImages,
} from '../scripts/lib/text.js';
import { weekdayOf } from '../scripts/lib/date.js';

const fill = (tpl, d) => tpl
  .replaceAll('{YYYY}', d.slice(0, 4))
  .replaceAll('{MM}', d.slice(5, 7))
  .replaceAll('{DD}', d.slice(8, 10));

const cn = (s) => String(Number(s));

/** 版面页是否包含目标日期（如 "2026年12月28日" / "2026年12月28" / "2026-12-28" / "202612/28"） */
function matchDate(html, date) {
  const [y, m, d] = date.split('-');
  const cands = [
    `${y}年${cn(m)}月${cn(d)}日`,
    `${y}年${cn(m)}月${cn(d)}`,
    `${y}-${m}-${d}`,
    `${y}${m}/${d}`,
    `${y}${m}${d}`,
  ];
  return cands.some((s) => html.includes(s));
}

/** 解析 <!--enpproperty <date>…</date><author>…</author>…--> 注释 */
function parseEnpProperty(html) {
  const meta = {};
  const block = html.match(/<!--\s*enpproperty([\s\S]*?)-->/);
  if (!block) return meta;
  const re = /<([\w-]+)>([\s\S]*?)<\/\1>/g;
  let m;
  while ((m = re.exec(block[1]))) {
    meta[m[1]] = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  return meta;
}

/** 提取 <!--enpcontent-->…<!--/enpcontent--> 内的正文片段（内含 <html><body>…） */
function extractEnpContent(html) {
  const m = html.match(/<!--enpcontent-->([\s\S]*?)<!--\/enpcontent-->/);
  if (!m) return '';
  const body = m[1].match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  return body ? body[1] : m[1];
}

function normalizeDate(raw) {
  const s = String(raw || '');
  let m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return s.trim();
}

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();

function discoverPages($, entryUrl) {
  const out = [];
  const seen = new Set();
  $('a[href]').each((_, el) => {
    const href = String($(el).attr('href') || '').trim();
    if (!/^node_\d+\.html$/i.test(href)) return;
    const raw = clean($(el).text());
    // 只要「第01版：要闻 / 01版：要闻 / 01 头版 / A1:新闻」这类版面链接，排除「下一版」「上一版」等导航按钮
    if (!/^第?\s*[A-Z]?\d{1,3}\s*(?:版|[：:]|\s)/.test(raw)) return;
    const name = normalizePageName(raw);
    const url = absUrl(href, entryUrl);
    if (seen.has(url)) return;
    seen.add(url);
    out.push({ url, name });
  });
  return out;
}

function pickPdf($, pageUrl) {
  const hidden = clean($('#pdfUrl').text());
  let href = hidden && /\.pdf$/i.test(hidden) ? hidden : '';
  if (!href) href = $('a[href$=".pdf"]').first().attr('href') || '';
  return href ? absUrl(href, pageUrl) : null;
}

function pickImageSources($, pageUrl, cfg = {}) {
  const pi = cfg.pageImage || {};
  let src = (pi.selector ? $(pi.selector).first().attr('src') : '')
    || $('img.preview').first().attr('src') || $('img[usemap]').first().attr('src') || '';
  if (!src) return { imageSource: null, imageFallback: null };
  const preview = absUrl(src, pageUrl);
  // 预览图 URL 形如 xxx.jpg.2（人民日报 800×1143 / 260KB）；去掉末尾 .2 为官方大图（2119×3027 / 4.9MB）
  // preferPreview: 直接用预览图，避免云端每次下载上百 MB 大图
  if (pi.preferPreview) return { imageSource: preview, imageFallback: preview };
  const full = /\.jpg\.2$/i.test(preview) ? preview.replace(/\.2$/i, '') : preview;
  return { imageSource: full, imageFallback: preview };
}

function collectArticleLinks($, pageUrl) {
  const out = [];
  const seen = new Set();
  const push = (href, title) => {
    if (!href) return;
    const abs = absUrl(href, pageUrl);
    const m = abs.match(/content_(\d+)\.html/i);
    if (!m || seen.has(abs)) return;
    seen.add(abs);
    out.push({ id: m[1], url: abs, title: clean(title) });
  };
  // 部分模板（光明日报/文摘报）文章热区在 <area>，同时也有 <a> 列表
  $('area[href*="content_"]').each((_, el) => push($(el).attr('href'), $(el).attr('title') || $(el).attr('data-title') || $(el).attr('alt')));
  $('a[href*="content_"]').each((_, el) => push($(el).attr('href'), $(el).text()));
  return out;
}

async function fetchArticle(link, page, paper, cfg, ctx) {
  const res = await ctx.http.get(link.url);
  if (!res || !res.text) return null;
  const html = res.text;
  const $ = cheerio.load(html);
  const meta = parseEnpProperty(html);

  let title = clean($('#Title').first().text()) || clean($('h1').first().text()) || meta.title || link.title;
  if (!title || title.startsWith('无标题')) title = link.title || clean($('title').text());
  const headline = clean($('#PreTitle').first().text()) || meta.introtitle || '';
  const subtitle = clean($('#SubTitle').first().text()) || meta.subtitle || '';
  const author = clean($('#Author').first().text()) || meta.author || '';
  const publishedAt = normalizeDate(meta.date || $('#paperdate').text() || '');

  let raw = extractEnpContent(html);
  if (!raw) raw = $('#articleContent').html() || $('#ozoom .content').html() || $('founder-content').html() || '';
  const contentHtml = sanitizeContent(raw, link.url);
  const contentText = toText(contentHtml);
  const images = extractImages(contentHtml);
  // 图片版文章（广告/专题）：正文为空，图片在文章页 pic/ 目录（如 ../../../pic/202612/28/xxx.jpg.2）
  $('img[src]').each((_, el) => {
    const src = String($(el).attr('src') || '');
    if (!/\/pic\//i.test(src)) return;
    const abs = absUrl(src, link.url);
    if (!images.includes(abs)) images.push(abs);
  });
  // 配置化文章配图（如深圳商报文章主图在正文外的 .newsimg）
  if (cfg.article?.imagesSelector) {
    $(cfg.article.imagesSelector).each((_, el) => {
      const src = $(el).attr('src');
      if (!src) return;
      const abs = absUrl(src, link.url);
      if (!images.includes(abs)) images.push(abs);
    });
  }

  // 跳过官方空占位条目（正文空且无图，仅有标题）
  if (contentText.length < 2 && images.length === 0) return null;

  return {
    id: link.id,
    title,
    subtitle,
    headline,
    summary: '',
    author,
    pageNo: page.pageNo,
    pageName: page.name,
    url: link.url,
    publishedAt,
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
  const entryHtml = entryRes.text;
  const entry$ = cheerio.load(entryHtml);

  // 日期校验（版面页包含目标日期文本；不符 → 视为未出刊）
  if (!matchDate(entryHtml, date)) {
    ctx.log?.warn?.(`[${paper.id}] 版面页未包含日期 ${date}，视为未出刊`);
    return null;
  }

  // 1) 版面列表
  let rawPages = discoverPages(entry$, entryUrl);
  if (!rawPages.length) throw new Error(`未发现任何版面: ${entryUrl}`);

  const pages = [];
  for (const p of rawPages) {
    let html = entryHtml;
    let $ = entry$;
    if (p.url !== entryUrl) {
      const r = await ctx.http.get(p.url);
      if (!r || !r.text) {
        ctx.log?.warn?.(`[${paper.id}] 版面抓取失败，跳过: ${p.url}`);
        continue;
      }
      html = r.text;
      $ = cheerio.load(html);
    }
    const pdfUrl = pickPdf($, p.url);
    const pageNo = parsePageNo(p.name);
    const name = normalizePageName(p.name, pageNo);
    const { imageSource, imageFallback } = pickImageSources($, p.url, cfg);
    const links = collectArticleLinks($, p.url);
    pages.push({
      pageNo,
      name,
      nodeUrl: p.url,
      imageSource,
      imageFallback,
      pdfUrl,
      articleIds: links.map((l) => l.id),
      _links: links,
    });
  }

  pages.sort((a, b) => Number(a.pageNo) - Number(b.pageNo));

  // 2) 文章
  const articles = [];
  for (const page of pages) {
    for (const link of page._links) {
      try {
        const a = await fetchArticle(link, page, paper, cfg, ctx);
        if (a) articles.push(a);
        else ctx.log?.warn?.(`[${paper.id}] 文章为空，跳过: ${link.url}`);
      } catch (e) {
        ctx.log?.warn?.(`[${paper.id}] 文章抓取失败，跳过 ${link.url}: ${e.message}`);
      }
    }
  }

  if (!pages.length || !articles.length) throw new Error(`版面或文章为空: ${entryUrl}`);

  const articleIdSet = new Set(articles.map((a) => a.id));
  for (const p of pages) p.articleIds = (p.articleIds || []).filter((id) => articleIdSet.has(id));

  return {
    paperId: paper.id,
    paperName: paper.name,
    date,
    weekday: weekdayOf(date),
    issueUrl: entryUrl,
    sourceHome: paper.homepage,
    pages: pages.map(({ _links, ...rest }) => rest),
    articles,
  };
}
