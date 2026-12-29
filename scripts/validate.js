// 数据契约与质量门禁（V1–V8）：
// - 模块导出 validateIssue() 供 sync.js 写入前校验（对临时目录）
// - 直接执行 `node scripts/validate.js` 时校验 data/latest 下全部报纸与 index.json

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const STATUS = new Set(['ok', 'holiday', 'pending', 'error']);

/** 校验单期 issue（V1–V7）；dir 为 issue.json 所在目录（用于检查图片文件/PDF 残留） */
export function validateIssue(paper, issue, dir) {
  const errors = [];
  const add = (m) => errors.push(m);
  if (!issue || issue.schemaVersion !== 1) add('schemaVersion 必须为 1');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(issue?.date || '')) add('date 格式非法');
  if (!issue?.paperId) add('paperId 缺失');
  if (!issue?.issueUrl || !/^https?:\/\//.test(issue.issueUrl)) add('issueUrl 非法');
  if (!issue?.fetchedAt) add('fetchedAt 缺失');
  if (!issue?.contentHash) add('contentHash 缺失');

  const pages = Array.isArray(issue?.pages) ? issue.pages : [];
  const articles = Array.isArray(issue?.articles) ? issue.articles : [];
  if (pages.length < 1) add('pages 为空');
  if (articles.length < 1) add('articles 为空');

  const pageNos = new Set();
  let imageBytes = 0;
  for (const p of pages) {
    if (!p.pageNo) add('版面缺少 pageNo');
    if (pageNos.has(p.pageNo)) add(`pageNo 重复: ${p.pageNo}`);
    pageNos.add(p.pageNo);
    if (!p.pdfUrl && !p.image) add(`版面 ${p.pageNo} 既无 pdfUrl 也无 image`);
    if (p.image) {
      const file = path.join(dir, p.image);
      try {
        const st = fs.statSync(file);
        if (st.size < 5 * 1024) add(`版面图过小: ${p.image} (${st.size}B)`);
        if (st.size > 1.5 * 1024 * 1024) add(`单张版面图超过 1.5MB: ${p.image} (${st.size}B)`);
        imageBytes += st.size;
      } catch {
        add(`版面图文件不存在: ${p.image}`);
      }
    }
  }

  if (typeof issue?.pageCount === 'number' && issue.pageCount !== pages.length) add('pageCount 与 pages 长度不一致');
  if (typeof issue?.articleCount === 'number' && issue.articleCount !== articles.length) add('articleCount 与 articles 长度不一致');

  const ids = new Set(articles.map((a) => a.id));
  for (const p of pages) {
    for (const id of p.articleIds || []) {
      if (!ids.has(id)) add(`版面 ${p.pageNo} 引用了不存在的文章 ${id}`);
    }
  }

  for (const a of articles) {
    if (!a.title || a.title.length < 2 || a.title.length > 120) add(`文章标题长度异常: ${a.id}`);
    if (!/^https?:\/\//.test(a.url || '')) add(`文章 url 非法: ${a.id}`);
    if (!pageNos.has(a.pageNo)) add(`文章 pageNo 无效: ${a.id} -> ${a.pageNo}`);
    if ((a.contentText || '').length < 2 && !(a.images || []).length) add(`文章正文为空且无图: ${a.id}`);
  }

  const maxImageBytes = paper?.config?.maxImageBytes || 20 * 1024 * 1024;
  if (imageBytes > maxImageBytes) add(`单期图片总量超 ${Math.round(maxImageBytes / 1024 / 1024)}MB: ${(imageBytes / 1024 / 1024).toFixed(1)}MB`);
  const maxIssueJsonBytes = paper?.config?.maxIssueJsonBytes || 3 * 1024 * 1024;
  if (JSON.stringify(issue).length > maxIssueJsonBytes) add(`issue.json 超过 ${Math.round(maxIssueJsonBytes / 1024 / 1024)}MB`);

  if (dir) {
    try {
      for (const f of fs.readdirSync(dir, { recursive: true })) {
        const s = String(f);
        if (/\.pdf$/i.test(s) && !paper?.config?.storePdf) add(`目录内出现 PDF: ${s}`);
        if (s.includes('.tmp')) add(`目录内残留 tmp: ${s}`);
      }
    } catch { /* 目录不存在时由上面的图片检查报错 */ }
  }
  return errors;
}

/** 校验 index.json 与各 issue.json 的一致性（V8） */
export function validateIndex(index, registry, latestDir) {
  const errors = [];
  if (!index || index.schemaVersion !== 1) errors.push('index.schemaVersion 必须为 1');
  const entries = Array.isArray(index?.papers) ? index.papers : [];
  for (const paper of registry.papers.filter((p) => p.enabled)) {
    const entry = entries.find((e) => e.id === paper.id);
    if (!entry) { errors.push(`index 缺少 ${paper.id}`); continue; }
    if (!STATUS.has(entry.status)) errors.push(`${paper.id}: index.status 非法 (${entry.status})`);
    const dir = path.join(latestDir, paper.id);
    const issuePath = path.join(dir, 'issue.json');
    if (!fs.existsSync(issuePath)) {
      if (entry.status === 'ok') errors.push(`${paper.id}: status=ok 但缺少 issue.json`);
      continue;
    }
    const issue = JSON.parse(fs.readFileSync(issuePath, 'utf8'));
    for (const e of validateIssue(paper, issue, dir)) errors.push(`${paper.id}: ${e}`);
    if (entry.date !== issue.date) errors.push(`${paper.id}: index.date(${entry.date}) != issue.date(${issue.date})`);
    if (entry.pageCount !== issue.pages.length) errors.push(`${paper.id}: index.pageCount 不一致`);
    if (entry.articleCount !== issue.articles.length) errors.push(`${paper.id}: index.articleCount 不一致`);
    if (entry.issue !== `data/latest/${paper.id}/issue.json`) errors.push(`${paper.id}: index.issue 路径异常 (${entry.issue})`);
    if (entry.cover && !fs.existsSync(path.join(dir, 'cover.webp'))) errors.push(`${paper.id}: cover.webp 不存在`);
  }
  return errors;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const registry = JSON.parse(fs.readFileSync('papers.json', 'utf8'));
  const latestDir = 'data/latest';
  if (!fs.existsSync(path.join(latestDir, 'index.json'))) {
    console.error('数据校验失败: 缺少 data/latest/index.json');
    process.exit(1);
  }
  const index = JSON.parse(fs.readFileSync(path.join(latestDir, 'index.json'), 'utf8'));
  const errors = validateIndex(index, registry, latestDir);
  if (errors.length) {
    console.error(`数据校验失败（${errors.length} 项）:\n- ${errors.join('\n- ')}`);
    process.exit(1);
  }
  const summary = (index.papers || []).map((p) => `${p.id}:${p.status}@${p.date || '-'}(${p.pageCount}版/${p.articleCount}篇)`).join(' | ');
  console.log(`数据校验通过：${summary}`);
}
