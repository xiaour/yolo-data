import { formatPresentationCell } from './resultPresentation.js';

const numeric = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
const equal = (a, b) => Math.abs(a - b) <= 1e-7 * Math.max(1, Math.abs(a), Math.abs(b));

function scalar(expression, sources, depth = 0, expectedIdentity = null) {
  if (depth > 24 || !expression || typeof expression !== 'object') throw new Error('证据表达式无效');
  const op = String(expression.op ?? '').toUpperCase();
  if (op === 'SOURCE') {
    const artifact = sources.get(String(expression.artifactId));
    if (!artifact) throw new Error('引用了未授权或未纳入本轮的证据产物');
    if (expression.dataHash !== artifact.metadata?.dataHash) throw new Error('证据哈希与快照不一致');
    const data = artifact.payload?.data;
    const field = String(expression.field ?? '');
    const column = data?.columns?.find(item => (item.bizName ?? item.name) === field);
    if (!column || column.masked || column.authorized === false) throw new Error('证据字段不可用');
    const filters = expression.filters ?? [];
    if (!Array.isArray(filters)) throw new Error('证据过滤条件无效');
    for (const filter of filters) {
      if (!data.columns.some(item => (item.bizName ?? item.name) === filter.field)) throw new Error('证据过滤字段不存在');
    }
    const rows = data.rows.filter(row => filters.every(filter => {
      if (filter.operator === 'IN') return Array.isArray(filter.value) && filter.value.includes(row[filter.field]);
      if (filter.operator && filter.operator !== '=') throw new Error('不支持的证据过滤操作');
      return row[filter.field] === filter.value;
    }));
    if (expectedIdentity && !['all', 'total', '整体', '全部', '汇总'].includes(expectedIdentity.key.toLowerCase())) {
      const dimensions = data.columns.filter(item => item.role !== 'TIME' && item.showType !== 'NUMBER'
        && !/date|time|日期|时间/i.test(item.bizName ?? item.name));
      if (dimensions.length && !dimensions.some(column => rows.length && rows.every(row =>
        [expectedIdentity.key, expectedIdentity.label].includes(String(row[column.bizName ?? column.name]))))) {
        throw new Error('报告分组标签与来源分组不一致，或来源未限定该分组');
      }
    }
    const aggregation = String(expression.aggregation ?? 'VALUE').toUpperCase();
    if (aggregation === 'COUNT') return rows.length;
    if (aggregation === 'COUNT_DISTINCT') return new Set(rows.map(row => row[field]).filter(v => v !== null && v !== undefined)).size;
    const values = rows.map(row => row[field]).filter(numeric).map(Number);
    if (aggregation === 'VALUE') {
      if (rows.length !== 1 || values.length !== 1) throw new Error('VALUE 必须唯一命中一个有效单元格');
      return values[0];
    }
    if (aggregation === 'SUM' && (column.additive === false || ['AVG', 'COUNT_DISTINCT', 'MIN', 'MAX'].includes(column.aggregation))) {
      throw new Error('证据字段不可跨组求和');
    }
    if (!values.length) throw new Error('证据没有可计算值，不能将空值当作零');
    if (aggregation === 'SUM') return values.reduce((a, b) => a + b, 0);
    if (aggregation === 'MIN') return Math.min(...values);
    if (aggregation === 'MAX') return Math.max(...values);
    throw new Error('不支持的证据聚合');
  }
  if (op === 'ABS') return Math.abs(scalar(expression.value, sources, depth + 1));
  const left = scalar(expression.left, sources, depth + 1);
  const right = scalar(expression.right, sources, depth + 1);
  if (op === 'ADD') return left + right;
  if (op === 'SUBTRACT') return left - right;
  if (op === 'MULTIPLY') return left * right;
  if (op === 'DIVIDE' && right !== 0) return left / right;
  throw new Error('证据计算操作无效或分母为零');
}

// Publication validation uses platform-owned source snapshots, never another
// model-generated report as its own source of truth.
export function validateAnalysisEvidence(payload, result, artifacts = []) {
  const issues = [];
  const sources = new Map(artifacts.filter(item => item?.metadata?.dataHash
    && item?.payload?.data && ['QUERY_RESULT', 'TABLE'].includes(item.artifactType))
    .map(item => [String(item.id), item]));
  const bindings = payload.bindings;
  const required = new Map();
  for (const name of ['base', 'current', 'delta']) {
    if (result.totals[name] !== null) required.set('totals.' + name, result.totals[name]);
  }
  for (const [index, row] of result.rows.entries()) {
    for (const name of ['base', 'current', 'delta', 'changeRate', 'share', 'contribution', 'rank']) {
      if (row[name] !== null) required.set('rows.' + index + '.' + name, row[name]);
    }
  }
  const verified = new Map();
  const measures = new Map();
  if (!Array.isArray(bindings) || !bindings.length || !sources.size) {
    issues.push({ level: 'error', code: 'ANALYSIS-SOURCE-REQUIRED', message: '正式报告必须绑定本轮查询快照及数值计算依据。' });
  }
  for (const binding of Array.isArray(bindings) ? bindings : []) {
    const target = String(binding.target ?? '');
    try {
      if (!required.has(target) || verified.has(target)) throw new Error('证据目标不存在或重复');
      if (/\.(base|current)$/.test(target) && binding.expression?.op !== 'SOURCE') {
        throw new Error('本期与上期必须直接绑定已计算的指标结果，不能在报告中重新定义指标公式');
      }
      if (/\.(base|current)$/.test(target) && !['VALUE', 'SUM'].includes(String(binding.expression?.aggregation ?? 'VALUE').toUpperCase())) {
        throw new Error('本期与上期只能读取唯一指标单元格或可加指标合计，其他统计必须先编译查询');
      }
      const rowIndex = target.match(/^rows\.(\d+)\./)?.[1];
      const identity = rowIndex === undefined ? null : result.rows[Number(rowIndex)];
      const value = scalar(binding.expression, sources, 0, /\.(base|current)$/.test(target) ? identity : null);
      if (!Number.isFinite(value) || !equal(value, required.get(target))) throw new Error('报告数值与来源重新计算结果不一致');
      if (/\.(base|current)$/.test(target)) {
        const artifact = sources.get(String(binding.expression.artifactId));
        const column = artifact.payload.data.columns.find(item => (item.bizName ?? item.name) === binding.expression.field);
        const field = column.sourceField ?? binding.expression.field;
        const reference = artifact.metadata.semanticBinding?.metrics?.find(item => item.field === field);
        measures.set(field, { label: column.name ?? field, unit: reference?.definition?.unit
          ?? (Number(column.displayScale ?? 1) === 1 ? column.unit ?? '' : ''), column });
      }
      verified.set(target, value);
    } catch (error) {
      issues.push({ level: 'error', code: 'ANALYSIS-SOURCE-MISMATCH', message: target + '：' + error.message });
    }
  }
  for (const target of required.keys()) {
    if (!verified.has(target)) issues.push({ level: 'error', code: 'ANALYSIS-CELL-UNBOUND', message: '缺少数值证据：' + target });
  }
  if (measures.size > 1) issues.push({ level: 'error', code: 'ANALYSIS-METRIC-CONFLICT',
    message: '本期与上期引用了不同指标，请先通过查询契约统一指标口径。' });
  for (const [index, row] of result.rows.entries()) {
    if (row.base !== null && row.current !== null && row.delta !== null && !equal(row.delta, row.current - row.base)) {
      issues.push({ level: 'error', code: 'ANALYSIS-ROW-DELTA', message: '行变化值与本期减上期不一致：' + index });
    }
    if (row.changeRate !== null && row.base !== null && row.current !== null
      && (row.base === 0 || !equal(row.changeRate, (row.current - row.base) / Math.abs(row.base)))) {
      issues.push({ level: 'error', code: 'ANALYSIS-ROW-GROWTH', message: '变化率与基期不一致：' + index });
    }
  }
  return { valid: issues.length === 0, issues, verified: Object.fromEntries(verified), measure: [...measures.values()][0] ?? null,
    sources: [...sources.values()].map(item => ({ artifactId: item.id, dataHash: item.metadata.dataHash,
      semanticBinding: item.metadata.semanticBinding ?? null })) };
}

export function verifiedReportNarrative(result, evidence) {
  // Free prose is interpretive, not mathematically established by a row ref.
  // Publish the verified observations, keep opportunity reasoning as hypotheses.
  const display = (value, field) => {
    if (['share', 'changeRate'].includes(field)) return (value * 100).toFixed(2) + '%';
    if (field === 'rank') return String(value);
    const column = evidence.measure?.column;
    return column?.presentationType ? formatPresentationCell(value, column) + (column.unit && column.presentationType !== 'percent' ? ' ' + column.unit : '')
      : String(value) + (evidence.measure?.unit ? ' ' + evidence.measure.unit : '');
  };
  if (evidence.measure) result.metric = { label: evidence.measure.label, unit: evidence.measure.unit,
    isRate: evidence.measure.column.presentationType === 'percent' };
  result.executiveSummary = Object.entries(result.totals).filter(([, v]) => v !== null)
    .map(([key, value]) => ({ base: '上期', current: '本期', delta: '变化' }[key] + '：' + display(value, key))).join('；');
  result.findings = result.findings.map(finding => {
    if (!['SUPPORTED', 'CONDITIONAL', 'CONTRADICTED'].includes(finding.status)) return finding;
    const paths = finding.evidenceRefs.flatMap(ref => {
      if (ref.startsWith('totals.')) return [ref];
      if (ref === 'totals') return Object.keys(evidence.verified).filter(path => path.startsWith('totals.'));
      const key = ref.replace(/^row:/, '');
      const index = result.rows.findIndex(row => row.key === key);
      return Object.keys(evidence.verified).filter(path => path.startsWith('rows.' + index + '.'));
    });
    return { ...finding, title: '已核验的数据观察',
      statement: paths.map(path => {
        const parts = path.split('.');
        const labels = { base: '上期', current: '本期', delta: '变化', share: '占比', changeRate: '变化率', contribution: '贡献', rank: '排名' };
        const label = labels[parts.at(-1)] ?? parts.at(-1);
        return (parts[0] === 'rows' ? result.rows[Number(parts[1])].label + ' · ' : '') + label + '：' + display(evidence.verified[path], parts.at(-1));
      }).join('；'),
      status: paths.length ? 'SUPPORTED' : 'NOT_TESTED' };
  });
  result.opportunities = result.opportunities.map(item => ({ ...item, status: 'HYPOTHESIS', confidence: 'LOW', expectedImpact: '' }));
  result.limitations = [...result.limitations, '数值已按输入快照复算；原因解释与机会建议属于待验证假设。'];
}
