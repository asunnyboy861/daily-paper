// 中国医药报数字报（bk.cnpharm.com）适配器
// URL 规律：/zgyyb/{YYYY}/{MM}/{DD}/{pageNo}.html（版面页，如 1.html）、/zgyyb/{YYYY}/{MM}/{DD}/{newsId}.html（文章页）
// 版面目录：a#pageLink（文本如「第01版：医药专刊」）；文章热区：map area[url]（notice 为标题）；版面图：L01.jpg；官方 PDF：{pageNo}.pdf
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

async function fetchArticle(link, page, ctx) {
  const res = await ctx.http.get(link.url);
  if (!res || !res.text) return null;
  const $ = cheerio.load(res.text);

  const title = clean($('.text_c h1').first().text()) || link.title || clean($('title').text()).split('--')[0];
  const subtitle = clean($('.text_c h2').first().text());
  const headline = clean($('.text_c h3').first().text());
  const lai = clean($('.lai').text());
  const dm = lai.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
  const publishedAt = dm ? normalizeDate(dm[0]) : '';

  const $content = $('#ozoom').first().clone();
  $content.find('script, style').remove();
  const contentHtml = sanitizeContent($content.html() || '', link.url);
  const contentText = toText(contentHtml);
  const images = extractImages(contentHtml);
  $('#showArtPicsDiv img').each((_, el) => {
    const src = $(el).attr('src');
    if (!src) return;
    const abs = absUrl(src, link.url);
    if (!images.includes(abs)) images.push(abs);
  });
  if (contentText.length < 2 && images.length === 0) return null;

  return {
    id: link.id,
    title,
    subtitle,
    headline,
    summary: '',
    author: '',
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
  const entryUrl = absUrl(fill(cfg.entry || '/zgyyb/{YYYY}/{MM}/{DD}/1.html', date), cfg.baseUrl || 'http://bk.cnpharm.com');
  const entryRes = await ctx.http.get(entryUrl);
  if (!entryRes || !entryRes.text) return null; // 当日未出刊（404）
  const entryHtml = entryRes.text;
  const entry$ = cheerio.load(entryHtml);

  // 日期校验：页面标题/正文含目标日期
  const norm = (s) => String(s || '').replace(/\s+/g, '');
  const dateText = norm(`${entry$('title').text()} ${entry$('.lai').text()}`);
  const [y, m, d] = date.split('-');
  const cands = [`${y}-${m}-${d}`, `${y}年${Number(m)}月${Number(d)}日`];
  if (!cands.some((s) => dateText.includes(s))) {
    ctx.log?.warn?.(`[${paper.id}] 页面日期与 ${date} 不一致，视为未出刊`);
    return null;
  }

  // 1) 版面目录
  const pageLinks = [];
  const seen = new Set();
  entry$('a[href]').each((_, a) => {
    const href = String(entry$(a).attr('href') || '').trim();
    const text = clean(entry$(a).text());
    if (!/^\.?\/?\d+\.html$/i.test(href)) return;
    if (!/^第?\s*\d{1,3}\s*版/.test(text)) return;
    const url = absUrl(href, entryUrl);
    if (seen.has(url)) return;
    seen.add(url);
    pageLinks.push({ url, name: normalizePageName(text) });
  });
  if (!pageLinks.length) throw new Error(`未发现任何版面: ${entryUrl}`);
  pageLinks.sort((a, b) => Number(parsePageNo(a.name)) - Number(parsePageNo(b.name)));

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
    const imgSrc = $('#bm_img_bg').first().attr('src') || $('#bm_img').first().attr('src') || '';
    const pdfNo = String(pageNo || '').padStart(2, '0');
    const pdfUrl = pdfNo ? absUrl(`./${pdfNo}.pdf`, p.url) : null;

    const links = [];
    const seenA = new Set();
    $('area[url]').each((_, el) => {
      const href = String($(el).attr('url') || '').trim();
      const m = href.match(/(\d+)\.html/i);
      if (!m) return;
      const url = absUrl(href, p.url);
      if (seenA.has(url)) return;
      seenA.add(url);
      links.push({ id: m[1], url, title: clean($(el).attr('notice') || '') });
    });

    const page = {
      pageNo,
      name,
      nodeUrl: p.url,
      imageSource: null, // 官方页面图仅 640×903，改由官方 PDF 渲染高清版面图
      imageFallback: imgSrc ? absUrl(imgSrc, p.url) : null,
      pdfUrl,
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
