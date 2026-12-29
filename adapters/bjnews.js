// 新京报电子报（epaper.bjnews.com.cn）适配器
// 数据规律：/html/{YYYY}/{YYYYMMDD}/data.json（当日全部版面 + 每版文章列表）
//   文章页：/html/{YYYY}/{YYYYMMDD}/{YYYYMMDD}_{版号}/{articleHref}
//   版面图：data.json 中 pageImg（//epfile.bjnews.com.cn/... 协议相对地址）
// 契约：fetchIssue(paper, date, ctx) → Promise<Issue | null>

import * as cheerio from 'cheerio';
import {
  absUrl, normalizePageName, sanitizeContent, toText, extractImages,
} from '../scripts/lib/text.js';
import { weekdayOf } from '../scripts/lib/date.js';

const fill = (tpl, d) => tpl
  .replaceAll('{YYYY}', d.slice(0, 4))
  .replaceAll('{YYYYMMDD}', d.replaceAll('-', ''))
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

  const title = clean($('.article-detail .title-box h1').first().text())
    || clean($('h1').first().text()) || link.title;
  const headline = clean($('.article-detail .title-box h4').first().text());
  const subtitle = clean($('.article-detail .title-box h3').first().text());
  const dateText = clean($('.article-detail .about-article .pull-left span').first().text());
  const author = clean($('.article-detail .about-article .author').first().text());

  const raw = $('.article-detail .content').first().html() || '';
  const contentHtml = sanitizeContent(raw, link.url);
  const contentText = toText(contentHtml);
  const images = extractImages(contentHtml);
  if (contentText.length < 2 && images.length === 0) return null; // 跳过空占位条目
  // 头版「A03·北京 / A12-13·深读」这类版面转版提示占位（无图且仅版次），跳过以免与真实文章重复
  if (images.length === 0 && contentText.length < 20 && /^[A-Z]\d{1,2}(?:-\d{1,2})?[·\-]/.test(contentText)) return null;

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
    publishedAt: normalizeDate(dateText) || page.date || '',
    contentHtml,
    contentText,
    images,
    wordCount: contentText.replace(/\s/g, '').length,
  };
}

export async function fetchIssue(paper, date, ctx) {
  const cfg = paper.config || {};
  const base = cfg.baseUrl || 'https://epaper.bjnews.com.cn';
  const [y, m, d] = date.split('-');
  const ymd = `${y}${m}${d}`;
  const dataUrl = absUrl(fill(cfg.dataPath || '/html/{YYYY}/{YYYYMMDD}/data.json', date), base);
  const res = await ctx.http.get(dataUrl);
  if (!res || !res.text) return null; // 当日未出刊
  let data;
  try { data = JSON.parse(res.text); } catch { return null; }
  if (!Array.isArray(data) || !data.length) return null;

  // 日期校验：data.json 的 issueDate 必须与目标日期一致
  const issueDate = normalizeDate(data[0].issueDate || data[0].onePageArticleList?.[0]?.articleIssueDate || '');
  if (issueDate && issueDate !== date) {
    ctx.log?.warn?.(`[${paper.id}] data.json 日期 ${issueDate} 与 ${date} 不符，视为未出刊`);
    return null;
  }

  const pages = [];
  const articles = [];
  for (const p of data) {
    const pageNo = String(p.pageNo || '').trim();
    if (!pageNo) continue;
    const name = normalizePageName(`${pageNo}版：${p.pageName || ''}`, pageNo);
    const pageDir = `${ymd}_${pageNo}`;
    const pageUrl = absUrl(`/html/${y}/${ymd}/${pageDir}/${p.pageHref}`, base);
    let imgRaw = String(p.pageImg || '').trim();
    if (imgRaw.startsWith('//')) imgRaw = `https:${imgRaw}`;
    const links = (p.onePageArticleList || []).map((a) => {
      const href = String(a.articleHref || '').trim();
      const idm = href.match(/_(\d+)\.html$/i);
      const id = idm ? idm[1] : href.replace(/\.html$/i, '');
      return {
        id,
        url: href ? absUrl(`/html/${y}/${ymd}/${pageDir}/${href}`, base) : '',
        title: clean(String(a.mainTitle || '').replace(/<br\s*\/?>/gi, ' ')),
      };
    }).filter((l) => l.id && l.url);

    const page = {
      pageNo,
      name,
      nodeUrl: pageUrl,
      imageSource: imgRaw ? absUrl(imgRaw, base) : null,
      imageFallback: null,
      pdfUrl: null,
      articleIds: links.map((l) => l.id),
      _links: links,
      date,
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

  pages.sort((a, b) => String(a.pageNo).localeCompare(String(b.pageNo)));
  if (!pages.length || !articles.length) throw new Error(`版面或文章为空: ${dataUrl}`);

  const articleIdSet = new Set(articles.map((a) => a.id));
  for (const p of pages) p.articleIds = (p.articleIds || []).filter((id) => articleIdSet.has(id));

  return {
    paperId: paper.id,
    paperName: paper.name,
    date,
    weekday: weekdayOf(date),
    issueUrl: `https://epaper.bjnews.com.cn/html/${y}/${ymd}/${data[0].pageHref ? `${ymd}_${data[0].pageNo}/${data[0].pageHref}` : ''}`,
    sourceHome: paper.homepage,
    pages: pages.map(({ _links, date: _d, ...rest }) => rest),
    articles,
  };
}
