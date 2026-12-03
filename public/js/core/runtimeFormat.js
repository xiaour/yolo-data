// 展示格式化：HTML 转义、数值/日期/时间粒度与表格单元格的呈现规则。
export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

export function escapeAttr(value) {
  return escapeHtml(value).replaceAll('\n', ' ');
}

export function parseJson(value, fallback) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

export function formatNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return value ?? '-';
  }
  return number.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

export function formatPresentationText(value, column) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return '-';
  }
  const decimals = Number.isInteger(column?.displayDecimals)
    ? column.displayDecimals
    : 2;
  const text = number.toLocaleString('zh-CN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  const prefix = String(column?.prefix ?? '');
  const suffix = String(column?.suffix ?? '');
  if (column?.presentationType === 'percent') {
    return `${prefix}${text}%${suffix && suffix !== '%' ? suffix : ''}`;
  }
  return `${prefix}${text}${suffix}`;
}

export function formatPresentationCell(value, column) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return '-';
  }
  const scaled = number * (Number(column?.displayScale) || 1);
  return formatPresentationText(scaled, column);
}

export function presentationChartValue(value, column) {
  const number = Number(value ?? 0);
  if (!Number.isFinite(number)) {
    return 0;
  }
  return column?.presentationType
    ? number * (Number(column?.displayScale) || 1)
    : number;
}

export function formatDurationSeconds(value) {
  const milliseconds = Number(value);
  if (!Number.isFinite(milliseconds)) {
    return '-';
  }
  const seconds = Math.max(0, milliseconds) / 1000;
  if (seconds === 0) {
    return '<0.001 秒';
  }
  if (seconds < 1) {
    return `${seconds.toFixed(3)} 秒`;
  }
  if (seconds < 10) {
    return `${seconds.toFixed(2)} 秒`;
  }
  return `${seconds.toFixed(1)} 秒`;
}

export function formatDate(value) {
  if (!value) {
    return '-';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return String(value);
  }
  return date.toLocaleString('zh-CN', { hour12: false });
}

export function formatTemporalValue(value, timeGrain) {
  const text = String(value ?? '');
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/);
  if (!match) {
    return text;
  }
  const [, year, month, day] = match;
  switch (String(timeGrain ?? '').toUpperCase()) {
    case 'MONTH':
      return `${year}-${month}`;
    case 'QUARTER':
      return `${year}-Q${Math.floor((Number(month) - 1) / 3) + 1}`;
    case 'YEAR':
      return year;
    case 'WEEK': {
      const date = new Date(`${text}T00:00:00Z`);
      const weekday = date.getUTCDay() || 7;
      date.setUTCDate(date.getUTCDate() + 4 - weekday);
      const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
      const week = Math.ceil((((date - yearStart) / 86400000) + 1) / 7);
      return `${year}-W${String(week).padStart(2, '0')}`;
    }
    default:
      return text;
  }
}

export function isTemporalColumn(column) {
  const showType = String(column?.showType ?? '').toUpperCase();
  return showType === 'DATE'
    || showType === 'TIME'
    || /日期|时间|月份|月度|年份|年度|季度|周次/.test(String(column?.name ?? ''));
}

export function formatSessionTime(value) {
  if (!value) {
    return '';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return String(value);
  }
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  if (sameDay) {
    return `${String(date.getHours()).padStart(2, '0')}:${
      String(date.getMinutes()).padStart(2, '0')
    }`;
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) {
    return '昨天';
  }
  const monthDay = `${String(date.getMonth() + 1).padStart(2, '0')}-${
    String(date.getDate()).padStart(2, '0')
  }`;
  return date.getFullYear() === now.getFullYear()
    ? monthDay
    : `${date.getFullYear()}-${monthDay}`;
}

export function initials(name) {
  const text = String(name ?? '?').trim();
  return text.slice(0, 1).toUpperCase();
}
