// 图片管线：zzrb 用官方 PDF 渲染首页 → WebP；hnsb 用官方大图 → WebP；生成首页封面 cover.webp
// 所有原图/PDF 只在内存与 os.tmpdir 中流转，不进入 data/、dist/、git

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import pLimit from 'p-limit';
import { http } from './http.js';

/** 用 pdfjs-dist + @napi-rs/canvas 把 PDF 第 1 页渲染为 PNG（跨平台，不依赖 poppler） */
async function renderPdfFirstPage(pdfBuffer) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const { createCanvas } = await import('@napi-rs/canvas');
  const task = getDocument({
    data: new Uint8Array(pdfBuffer),
    disableFontFace: true,
    useSystemFonts: true,
    isEvalSupported: false,
    verbosity: 0,
  });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(3, Math.max(1.2, 1600 / base.width));
    const viewport = page.getViewport({ scale });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const ctx = canvas.getContext('2d');
    await page.render({ canvasContext: ctx, viewport, canvas }).promise;
    return canvas.toBuffer('image/png');
  } finally {
    await task.destroy();
  }
}

async function toWebp(input, width, quality) {
  const buf = await sharp(input).rotate().resize({ width, withoutEnlargement: true }).webp({ quality }).toBuffer();
  const meta = await sharp(buf).metadata();
  return { buf, width: meta.width, height: meta.height };
}

/**
 * 处理一期报纸的图片：
 * - 写入 outDir/pages/<pageNo>.webp
 * - 写入 outDir/cover.webp（取第一张成功版面图，宽 480）
 * - 回填 issue.pages[].image / imageWidth / imageHeight，并移除中间字段 imageSource / imageFallback
 */
export async function processIssue(paper, issue, outDir) {
  const cfg = paper.config || {};
  const targetWidth = cfg.pageImage?.width || 1400;
  const quality = cfg.pageImage?.quality || 80;
  const pagesDir = path.join(outDir, 'pages');
  await fs.mkdir(pagesDir, { recursive: true });

  // 版面图并发处理（保留原版面顺序；同 host 下载仍受 http 层限流约束）
  const limit = pLimit(3);
  const results = await Promise.all(issue.pages.map((page) => limit(async () => {
    let result = null;
    let source = 'none';

    // 1) 官方大图（hnsb / gz / bjnews / cnstock / szsb）
    if (page.imageSource) {
      try {
        const r = await http.get(page.imageSource, { as: 'buffer', timeoutMs: 30000 });
        if (r?.buffer?.length) {
          result = await toWebp(r.buffer, targetWidth, quality);
          source = 'official-full';
        }
      } catch (e) {
        console.warn(`[${paper.id}] 版面图下载失败 ${page.imageSource}: ${e.message}`);
      }
    }

    // 2) 官方 PDF 渲染（zzrb / xfrb / cnpharm）
    if (!result && page.pdfUrl) {
      try {
        const r = await http.get(page.pdfUrl, { as: 'buffer', timeoutMs: 60000, retries: 1 });
        if (r?.buffer?.length) {
          const png = await renderPdfFirstPage(r.buffer);
          result = await toWebp(png, targetWidth, quality);
          source = 'pdf-render';
        }
      } catch (e) {
        console.warn(`[${paper.id}] PDF 渲染失败 ${page.pdfUrl}: ${e.message}`);
      }
    }

    // 3) 预览图兜底（_brief.jpg / _s.jpg）
    if (!result && page.imageFallback) {
      try {
        const r = await http.get(page.imageFallback, { as: 'buffer', timeoutMs: 30000 });
        if (r?.buffer?.length) {
          result = await toWebp(r.buffer, Math.min(targetWidth, 900), quality);
          source = 'fallback-preview';
        }
      } catch (e) {
        console.warn(`[${paper.id}] 预览图兜底失败 ${page.imageFallback}: ${e.message}`);
      }
    }

    return { page, result, source };
  })));

  let coverDone = false;
  let ok = 0;
  for (const { page, result, source } of results) {
    if (result) {
      const file = `${page.pageNo}.webp`;
      await fs.writeFile(path.join(pagesDir, file), result.buf);
      page.image = `pages/${file}`;
      page.imageWidth = result.width;
      page.imageHeight = result.height;
      ok += 1;
      if (!coverDone) {
        const cover = await toWebp(result.buf, 480, 78);
        await fs.writeFile(path.join(outDir, 'cover.webp'), cover.buf);
        coverDone = true;
      }
      console.log(`[${paper.id}] 版面 ${page.pageNo} → ${file} (${result.width}×${result.height}, ${Math.round(result.buf.length / 1024)}KB, ${source})`);
    } else {
      page.image = null;
      console.warn(`[${paper.id}] 版面 ${page.pageNo} 无可用版面图（保留官方 PDF 直链）`);
    }
    delete page.imageSource;
    delete page.imageFallback;
  }

  return { cover: coverDone, images: ok };
}

export const tmpRoot = os.tmpdir();
