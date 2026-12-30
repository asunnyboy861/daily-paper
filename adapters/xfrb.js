// 消费日报数字报（dzb.xfrb.com.cn）适配器
// URL 规律：/Html/{YYYY-MM-DD}/Qpaper.html（头版）、/Html/{YYYY-MM-DD}/Qpaper_{id}.html（其余版）、/Html/{YYYY-MM-DD}/{newsId}.html（文章）
// 版面目录：#bancilist a（文本如「A1:新闻」）；文章列表：#doclist a；版面图：#mappaper；官方 PDF：#map_buttons a[href$=".pdf"]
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

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();

function normalizeDate(raw) {
  const s = String(raw || '');
  let m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return s.trim();
}

function pageSortKey(pageNo) {
  const m = String(pageNo || '').match(/^([A-Z]*)(\d+)$/i);
  if (!m) return [pageNo || '', 0];
  return [m[1].toUpperCase(), Number(m[2])];
}

async function fetchArticle(link, page, ctx) {
  const res = await ctx.http.get(link.url);
  if (!res || !res.text) return null;
  const $ = cheerio.load(res.text);

  const title = clean($('#doctitle').first().text()) || link.title || clean($('title').text()).replace(/\s*-\s*消费日报.*$/, '');
  const subtitle = clean($('#subdoctitle').first().text());
  const srcText = clean($('#docsource').first().text());
  const dm = srcText.match(/刊发日期[：:]\s*(\d{4}-\d{1,2}-\d{1,2})/);
  const publishedAt = dm ? normalizeDate(dm[1]) : '';
  const am = srcText.match(/作者[：:]\s*([^\s]+)/);
  const author = am ? am[1] : '';

  const $content = $('#doccontent').first().clone();
  $content.find('.pinglun, #docbtns, .speak, script, style').remove();
  const contentHtml = sanitizeContent($content.html() || '', link.url);
  const contentText = toText(contentHtml);
  const images = extractImages(contentHtml);
  if (contentText.length < 2 && images.length === 0) return null; // 跳过空占位条目

  return {
    id: link.id,
    title,
    subtitle,
    headline: '',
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
  const entryUrl = absUrl(fill(cfg.entry || '/Html/{YYYY-MM-DD}/Qpaper.html', date), cfg.baseUrl);
  const entryRes = await ctx.http.get(entryUrl, { redirect: 'manual' });
  if (!entryRes) return null;
  let entryHtml = entryRes.text || '';
  if (entryRes.status >= 300 && entryRes.status < 400) {
    const loc = String(entryRes.location || '');
    // 目标日期尚未出刊时，源站会 302 到 ./Html/<最新一期日期>/Qpaper.html（相对路径会导致跟随死循环），直接视为未发布
    const lm = loc.match(/\/Html\/(\d{4}-\d{2}-\d{2})\//i);
    if (lm && lm[1] !== date) {
      ctx.log?.warn?.(`[${paper.id}] 官网当日尚未出刊（重定向到 ${lm[1]} 期）`);
      return null;
    }
    if (!loc) return null;
    const r2 = await ctx.http.get(absUrl(loc, entryUrl));
    if (!r2 || !r2.text) return null;
    entryHtml = r2.text;
  }
  if (!entryHtml || /Page Not Found|404 Not Found/i.test(entryHtml.slice(0, 300))) return null;
  const entry$ = cheerio.load(entryHtml);

  // 日期校验（页面标题/#publishdate 含目标日期，防止旧期冒充）
  const dateText = clean(entry$('#publishdate').first().text()) || clean(entry$('title').text());
  if (!dateText.includes(date)) {
    ctx.log?.warn?.(`[${paper.id}] 页面日期与 ${date} 不一致，视为未出刊`);
    return null;
  }

  // 1) 版面目录
  const pageLinks = [];
  const seen = new Set();
  const addPage = (href, text) => {
    const raw = String(href || '').trim();
    if (!/^Qpaper(?:_\d+)?\.html$/i.test(raw)) return;
    const url = absUrl(raw, entryUrl);
    if (seen.has(url)) return;
    seen.add(url);
    const name = normalizePageName(clean(text));
    pageLinks.push({ url, name });
  };
  entry$('#bancilist a[href]').each((_, a) => addPage(entry$(a).attr('href'), entry$(a).text()));
  if (!pageLinks.length) {
    entry$('a[href^="Qpaper"]').each((_, a) => addPage(entry$(a).attr('href'), entry$(a).text()));
  }
  if (!pageLinks.length) throw new Error(`未发现任何版面: ${entryUrl}`);

  const pages = [];
  const articles = [];
  for (const p of pageLinks) {
    let $ = entry$;
    if (p.url !== entryUrl) {
      const r = await ctx.http.get(p.url);
      if (!r || !r.text) {
        ctx.log?.warn?.(`[${paper.id}] 版面抓取失败，跳过: ${p.url}`);
        continue;
      }
      $ = cheerio.load(r.text);
    }
    const pageNo = parsePageNo(p.name);
    const name = normalizePageName(p.name, pageNo);
    const imgSrc = $('#mappaper').first().attr('src') || '';
    const pdfHref = $('#map_buttons a[href$=".pdf"]').first().attr('href') || $('a[href$=".pdf"]').first().attr('href') || '';
    const links = [];
    const seenA = new Set();
    $('#doclist a[href]').each((_, a) => {
      const href = String($(a).attr('href') || '').trim();
      const m = href.match(/(\d+)\.html/i);
      if (!m) return;
      const url = absUrl(href, p.url);
      if (seenA.has(url)) return;
      seenA.add(url);
      links.push({ id: m[1], url, title: clean($(a).text()) });
    });
    const page = {
      pageNo,
      name,
      nodeUrl: p.url,
      imageSource: null, // 官方页面图仅 386×553 缩略图，改由官方 PDF 渲染高清版面图
      imageFallback: imgSrc ? absUrl(imgSrc, p.url) : null,
      pdfUrl: pdfHref ? absUrl(pdfHref, p.url) : null,
      articleIds: links.map((l) => l.id),
      _links: links,
    };
    pages.push(page);
    for (const link of links) {
      try {
        const a = await fetchArticle(link, page, ctx);
        if (a) articles.push(a);
        else ctx.log?.warn?.(`[${paper.id}] 文章为空，跳过: ${link.url}`);
      } catch (e) {
        ctx.log?.warn?.(`[${paper.id}] 文章抓取失败，跳过 ${link.url}: ${e.message}`);
      }
    }
  }

  pages.sort((a, b) => {
    const [pa, na] = pageSortKey(a.pageNo);
    const [pb, nb] = pageSortKey(b.pageNo);
    return pa === pb ? na - nb : pa.localeCompare(pb);
  });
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
