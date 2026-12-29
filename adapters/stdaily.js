// 科技日报（epaper.stdaily.com）适配器：前端为 SPA，直接调用其官方 JSON API
// API（POST JSON）：
//   /uv/article/period/periodTime   {"code":"KJRB"}        → obj.periodTime（最新期号日期）+ obj.editionList（版面列表，含 editionImg 版面大图）
//   /uv/article/article/editionId   {"id": editionId}      → list（本版文章列表）
//   /uv/article/article/articleId   {"id": articleId}      → obj.articleVo（文章详情：title/pretitle/subtitle/author/content HTML）
// 契约：fetchIssue(paper, date, ctx) → Promise<Issue | null>

import {
  normalizePageName, sanitizeContent, toText, extractImages,
} from '../scripts/lib/text.js';
import { weekdayOf } from '../scripts/lib/date.js';

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();

function normalizeDate(raw) {
  const s = String(raw || '');
  let m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return s.trim();
}

export async function fetchIssue(paper, date, ctx) {
  const cfg = paper.config || {};
  const api = cfg.apiBase;
  const code = cfg.code || 'KJRB';
  const headers = {
    Origin: 'https://epaper.stdaily.com',
    Referer: 'https://epaper.stdaily.com/statics/technology-site/index.html',
  };

  // 1) 最新期号与版面列表
  const ptRes = await ctx.http.postJson(`${api}/period/periodTime`, { code }, { headers });
  const obj = ptRes?.json?.obj;
  if (!obj || !Array.isArray(obj.editionList) || !obj.editionList.length) {
    throw new Error('科技日报 periodTime 响应异常');
  }
  const periodTime = normalizeDate(obj.periodTime);
  if (periodTime !== date) {
    ctx.log?.warn?.(`[${paper.id}] 官方最新期号 ${periodTime} 与目标日期 ${date} 不符，视为未出刊`);
    return null;
  }

  const editions = obj.editionList.slice().sort((a, b) => String(a.editionCode).localeCompare(String(b.editionCode)));
  const pages = [];
  const articles = [];

  for (const ed of editions) {
    const pageNo = String(ed.editionCode || '').padStart(2, '0');
    const name = normalizePageName(ed.editionName || `第${pageNo}版`, pageNo);

    // 2) 本版文章列表
    let list = [];
    try {
      const edRes = await ctx.http.postJson(`${api}/article/editionId`, { id: ed.id }, { headers });
      list = Array.isArray(edRes?.json?.list) ? edRes.json.list : [];
    } catch (e) {
      ctx.log?.warn?.(`[${paper.id}] 版面 ${pageNo} 文章列表失败: ${e.message}`);
    }

    const ids = [];
    for (const item of list) {
      if (!item?.id) continue;
      try {
        const aRes = await ctx.http.postJson(`${api}/article/articleId`, { id: item.id }, { headers });
        const a = aRes?.json?.obj?.articleVo;
        if (!a) continue;
        const title = clean(a.title || item.title);
        if (!title || title.startsWith('无标题')) continue;
        const contentHtml = sanitizeContent(a.content || '', cfg.siteEntry || 'https://epaper.stdaily.com/');
        const contentText = toText(contentHtml);
        const images = extractImages(contentHtml);
        if (contentText.length < 2 && images.length === 0) continue; // 跳过空占位条目
        const officialUrl = `${cfg.siteEntry}?isDetail=1&currentNewsId=${encodeURIComponent(a.id || item.id)}`
          + `&currentVersionName=${encodeURIComponent(a.editionName || ed.editionName || '')}`
          + `&currentVersion=${Number(ed.editionCode) || 1}&timeValue=${date}`;
        articles.push({
          id: a.id || item.id,
          title,
          subtitle: clean(a.subtitle || ''),
          headline: clean(a.pretitle || ''),
          summary: '',
          author: clean(a.author || ''),
          pageNo,
          pageName: name,
          url: officialUrl,
          publishedAt: normalizeDate(a.periodTime || date),
          contentHtml,
          contentText,
          images,
          wordCount: contentText.replace(/\s/g, '').length,
        });
        ids.push(a.id || item.id);
      } catch (e) {
        ctx.log?.warn?.(`[${paper.id}] 文章失败 ${item.id}: ${e.message}`);
      }
    }

    pages.push({
      pageNo,
      name,
      nodeUrl: cfg.siteEntry || 'https://epaper.stdaily.com/',
      imageSource: ed.editionImg || null,
      imageFallback: null,
      pdfUrl: null,
      articleIds: ids,
    });
  }

  if (!pages.length || !articles.length) throw new Error('科技日报版面或文章为空');

  return {
    paperId: paper.id,
    paperName: paper.name,
    date,
    weekday: weekdayOf(date),
    issueUrl: cfg.siteEntry || 'https://epaper.stdaily.com/',
    sourceHome: paper.homepage,
    pages,
    articles,
  };
}
