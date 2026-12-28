// Asia/Shanghai 日期与时间工具：所有"今天"的判断都以北京时间为准，不依赖 runner 的 UTC 日期

const TZ = 'Asia/Shanghai';
const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

/** 返回北京时间日期 YYYY-MM-DD */
export function todayCST(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

/** 返回北京时间 HH:mm（24 小时制） */
export function nowHM(now = new Date()) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(now);
}

/** 0=周日 … 6=周六（与 papers.json 的 publishDays 语义一致）；用 UTC 计算，避免海外 Runner 时区导致星期偏移 */
export function weekdayNum(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function weekdayOf(dateStr) {
  return WEEKDAYS[weekdayNum(dateStr)];
}

/** 例：2026-12-28T23:05:12.000Z → 20261228T230512Z */
export function buildId(now = new Date()) {
  return now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

/** 2026-12-28 → 2026年12月28日 */
export function cnDate(dateStr) {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-');
  return `${y}年${Number(m)}月${Number(d)}日`;
}

/** 日期加减天数：addDays('2026-12-28', 1) → '2026-12-29' */
export function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00+08:00`);
  d.setUTCDate(d.getUTCDate() + n);
  return todayCST(d);
}

/** ISO 时间戳 → 北京时间日期 YYYY-MM-DD */
export function cstDateOf(iso) {
  if (!iso) return '';
  try { return todayCST(new Date(iso)); } catch { return ''; }
}
