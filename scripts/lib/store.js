// 本地数据存储：data/latest/<paperId>/（仅最新一期），原子替换，lastGood 保留

import fs from 'node:fs/promises';
import path from 'node:path';

export const LATEST = 'data/latest';

export async function exists(p) {
  try { await fs.access(p); return true; } catch { return false; }
}

export async function readJSON(p) {
  try { return JSON.parse(await fs.readFile(p, 'utf8')); } catch { return null; }
}

export async function readIssue(paperId) {
  return readJSON(path.join(LATEST, paperId, 'issue.json'));
}

export async function readIndex() {
  return readJSON(path.join(LATEST, 'index.json'));
}

export async function writeIndex(index) {
  await fs.mkdir(LATEST, { recursive: true });
  await fs.writeFile(path.join(LATEST, 'index.json'), `${JSON.stringify(index, null, 2)}\n`);
}

export function tmpDirOf(paperId) {
  return path.join(LATEST, `.tmp-${paperId}`);
}

export function issueDirOf(paperId) {
  return path.join(LATEST, paperId);
}

/** 准备干净的临时目录，图片管线与 issue.json 都写入这里 */
export async function prepareTmp(paperId) {
  const tmp = tmpDirOf(paperId);
  await fs.rm(tmp, { recursive: true, force: true });
  await fs.mkdir(tmp, { recursive: true });
  return tmp;
}

/** 校验通过后原子替换：rm 旧目录 → rename tmp → target；失败保留 lastGood */
export async function commitTmp(paperId) {
  const tmp = tmpDirOf(paperId);
  const target = issueDirOf(paperId);
  await fs.rm(target, { recursive: true, force: true });
  await fs.rename(tmp, target);
}

export async function discardTmp(paperId) {
  await fs.rm(tmpDirOf(paperId), { recursive: true, force: true });
}
