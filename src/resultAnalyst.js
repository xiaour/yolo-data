import { formatPresentationCell } from './resultPresentation.js';

// 只有挂上展示契约的列才做单位/精度投影；没有规则时保持原有输出。
function presentationOf(column) {
  if (!column?.presentationType) {
    return null;
  }
  // 只有真正挂上展示契约（带量级或精度）的列才做投影，兼容历史列结构。
  if (column.displayScale === undefined && column.displayDecimals === undefined) {
    return null;
  }
  return {
    presentationType: column.presentationType,
    displayScale: Number(column.displayScale) || 1,
    displayDecimals: Number.isInteger(column.displayDecimals)
      ? column.displayDecimals
      : 2,
    prefix: column.prefix ?? '',
    suffix: column.suffix ?? '',
  };
}

function formatValue(value, presentation) {
  if (value === null || value === undefined) {
    return '-';
  }
  return presentation ? formatPresentationCell(value, presentation) : String(value);
}

function columnKey(column) {
  return String(column?.bizName ?? column?.nameEn ?? column?.name ?? '').trim();
}

function numericValue(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function isNumericColumn(column) {
  const type = String(column?.showType ?? column?.type ?? '').toUpperCase();
  const formatType = String(column?.dataFormatType ?? '').toLowerCase();
  return ['NUMBER', 'DECIMAL', 'FLOAT', 'INT', 'INTEGER'].includes(type)
    || ['number', 'percent', 'currency', 'quantity'].includes(formatType);
}

function isRateColumn(column) {
  const format = String(column?.presentationType ?? column?.dataFormatType ?? '').toLowerCase();
  const unit = String(column?.unit ?? '').toLowerCase();
  return format === 'percent'
    || unit.includes('%')
    || /rate|ratio/.test(format);
}

function isTimeLikeColumn(column) {
  const name = String(column?.name ?? column?.bizName ?? '').toLowerCase();
  return ['date', 'time', 'month', 'quarter', 'year', 'week', 'day', '日期', '时间', '月份', '季度', '年份'].some(
    (token) => name.includes(token),
  );
}

function round(value, precision = 4) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return null;
  }
  const factor = 10 ** precision;
  return Math.round(number * factor) / factor;
}

function sortRows(rows, dimensionKey, metricKey) {
  return [...(rows ?? [])].sort((left, right) => {
    const leftMetric = numericValue(left?.[metricKey]);
    const rightMetric = numericValue(right?.[metricKey]);
    if (leftMetric === null && rightMetric === null) {
      return 0;
    }
    if (leftMetric === null) {
      return 1;
    }
    if (rightMetric === null) {
      return -1;
    }
    if (leftMetric !== rightMetric) {
      return rightMetric - leftMetric;
    }
    return String(left?.[dimensionKey] ?? '').localeCompare(
      String(right?.[dimensionKey] ?? ''),
      'zh-CN',
      { numeric: true },
    );
  });
}

function topBottom(rows, dimension, metric, limit = 3) {
  const dimensionKey = columnKey(dimension);
  const metricKey = columnKey(metric);
  const sorted = sortRows(rows, dimensionKey, metricKey);
  return {
    top: sorted.slice(0, limit).map((row) => ({
      label: String(row?.[dimensionKey] ?? ''),
      value: numericValue(row?.[metricKey]),
    })),
    bottom: [...sorted].reverse().slice(0, limit).map((row) => ({
      label: String(row?.[dimensionKey] ?? ''),
      value: numericValue(row?.[metricKey]),
    })),
  };
}

function trend(rows, dimension, metric) {
  const dimensionKey = columnKey(dimension);
  const metricKey = columnKey(metric);
  const ordered = [...(rows ?? [])].sort((left, right) => (
    String(left?.[dimensionKey] ?? '').localeCompare(
      String(right?.[dimensionKey] ?? ''),
      'zh-CN',
      { numeric: true },
    )
  ));
  const first = ordered[0];
  const last = ordered.at(-1);
  const firstValue = first ? numericValue(first?.[metricKey]) : null;
  const lastValue = last ? numericValue(last?.[metricKey]) : null;
  if (!first || !last || firstValue === null || lastValue === null) {
    return null;
  }
  const change = round(lastValue - firstValue, 4);
  const changeRate = firstValue !== 0
    ? round((lastValue - firstValue) / Math.abs(firstValue), 6)
    : null;
  return {
    dimension: dimension?.name ?? dimensionKey,
    metric: metric?.name ?? metricKey,
    firstLabel: String(first?.[dimensionKey] ?? ''),
    lastLabel: String(last?.[dimensionKey] ?? ''),
    firstValue: round(firstValue),
    lastValue: round(lastValue),
    change: round(change),
    changeRate,
  };
}

function anomalies(rows, metric) {
  const metricKey = columnKey(metric);
  const values = rows
    .map((row, index) => ({
      index,
      row,
      value: numericValue(row?.[metricKey]),
    }))
    .filter((item) => item.value !== null);
  if (values.length < 4) {
    return [];
  }
  const mean = values.reduce((sum, item) => sum + item.value, 0) / values.length;
  const deviation = Math.sqrt(
    values.reduce((sum, item) => sum + ((item.value - mean) ** 2), 0) / values.length,
  );
  if (!Number.isFinite(deviation) || deviation === 0) {
    return [];
  }
  return values
    .filter((item) => Math.abs((item.value - mean) / deviation) >= 1.5)
    .map((item) => ({
      rowIndex: item.index,
      value: round(item.value),
      zScore: round((item.value - mean) / deviation, 3),
    }));
}

export function analyzeResultFacts({
  columns = [],
  rows = [],
  topLimit = 3,
}) {
  const metricColumns = columns.filter(isNumericColumn);
  const dimensionColumns = columns.filter((column) => !isNumericColumn(column));
  const facts = {
    rowCount: rows.length,
    columnCount: columns.length,
    metricTotals: metricColumns.filter(column => !isRateColumn(column) && column.additive !== false
      && !['AVG', 'MIN', 'MAX', 'COUNT_DISTINCT'].includes(String(column.aggregation ?? column.aggregator ?? '').toUpperCase())).map((column) => ({
      column: columnKey(column),
      name: column.name ?? columnKey(column),
      presentation: presentationOf(column),
      total: rows.some(row => numericValue(row?.[columnKey(column)]) !== null)
        ? round(rows.reduce((sum, row) => sum + (numericValue(row?.[columnKey(column)]) ?? 0), 0)) : null,
    })),
    primaryValues: metricColumns.map((column) => ({
      column: columnKey(column),
      name: column.name ?? columnKey(column),
      presentation: presentationOf(column),
      value: rows.length === 1 ? numericValue(rows[0]?.[columnKey(column)]) : null,
      isRate: isRateColumn(column),
    })),
    nullCounts: metricColumns.map((column) => ({
      column: columnKey(column),
      count: rows.filter((row) => numericValue(row?.[columnKey(column)]) === null).length,
    })),
    zeroCounts: metricColumns.map((column) => ({
      column: columnKey(column),
      count: rows.filter((row) => numericValue(row?.[columnKey(column)]) === 0).length,
    })),
    topBottom: [],
    trends: [],
    anomalies: [],
    categoryCounts: dimensionColumns.map((column) => ({
      column: columnKey(column),
      name: column.name ?? columnKey(column),
      distinct: new Set(rows.map((row) => String(row?.[columnKey(column)] ?? ''))).size,
    })),
  };
  const primaryDimension = dimensionColumns.find(isTimeLikeColumn)
    ?? dimensionColumns.find((column) => (
      columnKey(column) !== '__period'
    ));
  for (const metric of metricColumns) {
    if (primaryDimension && rows.length > 1) {
      facts.topBottom.push({
        metric: columnKey(metric),
        name: metric.name ?? columnKey(metric),
        presentation: presentationOf(metric),
        dimension: primaryDimension.name ?? columnKey(primaryDimension),
        ...topBottom(rows, primaryDimension, metric, topLimit),
      });
      if (isTimeLikeColumn(primaryDimension)) {
        const trendResult = trend(rows, primaryDimension, metric);
        if (trendResult) {
          facts.trends.push({ ...trendResult, presentation: presentationOf(metric) });
        }
      }
    }
    facts.anomalies.push({
      metric: columnKey(metric),
      name: metric.name ?? columnKey(metric),
      presentation: presentationOf(metric),
      points: anomalies(rows, metric),
    });
  }
  return facts;
}

export function buildResultAnalysisText(facts, {
  topLimit = 3,
} = {}) {
  const lines = [];
  if (facts.rowCount === 0) {
    return '按当前条件没有查到数据。';
  }
  for (const total of facts.metricTotals ?? []) {
      if (total.total === null) continue;
      lines.push(`${total.name}合计 ${formatValue(total.total, total.presentation)}`);
  }
  for (const item of facts.primaryValues ?? []) {
    if (item.value !== null && item.value !== undefined) {
      lines.push(
        item.isRate
          ? `${item.name} ${item.presentation
            ? formatPresentationCell(item.value, item.presentation)
            : `${(item.value * 100).toFixed(2)}%`}`
          : `${item.name}为 ${formatValue(item.value, item.presentation)}`,
      );
    }
  }
  for (const item of facts.topBottom ?? []) {
    const topText = item.top
      .slice(0, topLimit)
      .map((row) => `${row.label} ${formatValue(row.value, item.presentation)}`)
      .join('、');
    if (topText) {
      lines.push(`${item.name}里，${topText}排在前列`);
    }
  }
  for (const trend of facts.trends ?? []) {
    const direction = (trend.change ?? 0) > 0
      ? '上升'
      : (trend.change ?? 0) < 0
        ? '下降'
        : '持平';
    const rateText = trend.changeRate === null
      ? ''
      : `，变化率 ${(trend.changeRate * 100).toFixed(2)}%`;
      lines.push(`${trend.metric}从 ${trend.firstLabel} 的 ${
      formatValue(trend.firstValue, trend.presentation)
      } 变化到 ${trend.lastLabel} 的 ${
        formatValue(trend.lastValue, trend.presentation)
      }，整体呈${direction}${rateText}`);
  }
  for (const anomaly of facts.anomalies ?? []) {
    if (anomaly.points.length > 0) {
      lines.push(`${anomaly.name}出现需要关注的异常值：${anomaly.points
        .map((point) => formatValue(point.value, anomaly.presentation))
        .join('、')}`);
    }
  }
  return lines.join('\n');
}

export function buildResultAnalysisPrompt(facts) {
  return [
    '请基于以下确定性结果事实生成简洁业务解读。不得编造事实之外的数字；每个判断必须引用行、字段、合计、趋势或异常点。',
    JSON.stringify(facts, null, 2),
  ].join('\n');
}
