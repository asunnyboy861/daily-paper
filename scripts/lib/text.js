// 文本与 HTML 处理：URL 绝对化、版面名归一化、正文清洗、纯文本抽取、hash、HTML 转义

import crypto from 'node:crypto';
import * as cheerio from 'cheerio';
import sanitizeHtml from 'sanitize-html';

export function absUrl(href, base) {
  if (!href) return '';
  try { return new URL(href, base).href; } catch { return href; }
}

/** 版面名归一化：'01版封面' → '01版：封面'；'第02版：要闻综合' → '02版：要闻综合'；'01 头版' / 'A1:新闻' → '01版：头版' / 'A1版：新闻' */
export function normalizePageName(raw, pageNo) {
  let s = String(raw || '').replace(/\s+/g, ' ').trim();
  s = s.replace(/^第\s*/, '');
  let m = s.match(/^([A-Z]?\d{1,3})版[：:\s]*(.*)$/);
  if (!m) m = s.match(/^([A-Z]?\d{1,3})[：:\s]+(.+)$/);
  if (m) {
    const no = m[1].toUpperCase();
    const title = (m[2] || '').trim();
    return title ? `${no}版：${title}` : `${no}版`;
  }
  if (pageNo) return `${pageNo}版`;
  return s;
}

/** 从版面名或 PDF 路径提取版面序号：zzrb → '01'，hnsb → 'A01' */
export function parsePageNo(name, pdfUrl) {
  const m = String(name || '').match(/^([A-Z]?\d{1,3})(?:版|[：:]|\s)/);
  if (m) return m[1];
  const p = String(pdfUrl || '').match(/\/([A-Z]?\d{1,3})\/[^/]+\.pdf/i);
  return p ? p[1] : '';
}

const ALLOWED_TAGS = [
  'p', 'br', 'strong', 'b', 'em', 'i', 'u', 'span', 'img', 'figure', 'figcaption',
  'table', 'thead', 'tbody', 'tr', 'td', 'th', 'blockquote', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'a',
];

/** 清洗官方正文 HTML：去脚本/事件/iframe/广告，保留排版标签，img/a 相对地址绝对化 */
export function sanitizeContent(html, baseUrl) {
  const clean = sanitizeHtml(html || '', {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: {
      img: ['src', 'alt', 'title', 'width', 'height'],
      a: ['href', 'title', 'rel', 'target'],
      td: ['colspan', 'rowspan'],
      th: ['colspan', 'rowspan'],
    },
    allowedSchemes: ['http', 'https'],
    nonTextTags: ['script', 'style', 'textarea', 'option', 'noscript', 'iframe', 'object', 'embed', 'ins', 'form'],
    transformTags: {
      h1: 'h2',
      img: (tagName, attribs) => ({
        tagName,
        attribs: { ...attribs, src: attribs.src ? absUrl(attribs.src, baseUrl) : '', loading: 'lazy' },
      }),
      a: (tagName, attribs) => ({
        tagName,
        attribs: { ...attribs, href: attribs.href ? absUrl(attribs.href, baseUrl) : '#', rel: 'noopener noreferrer', target: '_blank' },
      }),
    },
  });
  return clean
    .replace(/<p>(\s|&nbsp;|\u3000)+/g, '<p>')
    .replace(/<p>\s*(&nbsp;|\u3000|\s)*<\/p>/g, '')
    .replace(/<(\w+)[^>]*>\s*<\/\1>/g, '')
    .trim();
}

/** HTML → 纯文本（折叠空白） */
export function toText(html) {
  const text = cheerio.load(`<div id="__root">${html || ''}</div>`)('#__root').text();
  return text.replace(/[\u00a0\u3000]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** 从清洗后的 HTML 中提取所有 img src */
export function extractImages(html) {
  const out = [];
  const re = /<img[^>]+src="([^"]+)"/g;
  let m;
  while ((m = re.exec(html || ''))) out.push(m[1]);
  return [...new Set(out)];
}

export function sha256(str) {
  return crypto.createHash('sha256').update(str).digest('hex');
}

/** 稳定序列化（对象 key 排序），用于 contentHash */
export function canonicalJSON(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJSON).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJSON(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function escapeHtml(s) {
  return String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function truncate(s, n) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
}
