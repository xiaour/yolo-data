const SUPPORTED_OPERATORS = new Set([
  'IN',
  'NOT_IN',
  '=',
  '!=',
  '>',
  '>=',
  '<',
  '<=',
  'LIKE',
  'IS_NULL',
  'IS_NOT_NULL',
]);

function uniqueStrings(values) {
  return [...new Set((values ?? []).map((value) => String(value)).filter(Boolean))];
}

function resolvePolicyValues(policy, user) {
  if (policy.valueSource === 'USER_ATTRIBUTE' && policy.attributeKey) {
    const value = user?.attributes?.[policy.attributeKey];
    if (Array.isArray(value)) {
      return value.map((item) => String(item));
    }
    return value === undefined || value === null ? [] : [String(value)];
  }
  return uniqueStrings(policy.values);
}

export function isAdmin(user) {
  return String(user?.role ?? '').toUpperCase() === 'ADMIN';
}

export function resolveAccessScope({ user, theme, indicators, permissionProfile }) {
  if (!user || !theme) {
    return {
      allowed: false,
      reason: 'user or theme is missing',
      allowedIndicatorIds: [],
      unrestrictedIndicators: false,
      allowedDatasetIds: [],
      allowedDimensions: [],
      rowPolicies: [],
      columnPolicies: [],
      canManage: false,
    };
  }

  const admin = isAdmin(user);
  const themeGrant = permissionProfile.themeGrants.find(
    (grant) => Number(grant.themeId) === Number(theme.id),
  );
  if (!admin && (!themeGrant || !themeGrant.canQuery)) {
    return {
      allowed: false,
      reason: 'user has no query grant for this theme',
      allowedIndicatorIds: [],
      unrestrictedIndicators: false,
      allowedDatasetIds: [],
      allowedDimensions: [],
      rowPolicies: [],
      columnPolicies: [],
      canManage: false,
    };
  }

  const themeIndicatorIds = uniqueStrings(theme.indicatorIds);
  const explicitlyGrantedIds = permissionProfile.indicatorGrants
    .filter((grant) => grant.canQuery)
    .map((grant) => String(grant.indicatorId));
  const hasExplicitIndicatorGrants = permissionProfile.indicatorGrants.length > 0;

  let allowedIndicatorIds = [];
  let unrestrictedIndicators = false;
  if (Array.isArray(indicators)) {
    allowedIndicatorIds = indicators.map((indicator) => String(indicator.id));
    if (themeIndicatorIds.length > 0) {
      allowedIndicatorIds = allowedIndicatorIds.filter(
          (id) => themeIndicatorIds.includes(id));
    }
    if (!admin && hasExplicitIndicatorGrants) {
      allowedIndicatorIds = allowedIndicatorIds.filter(
          (id) => explicitlyGrantedIds.includes(id));
    }
  } else if (!admin && hasExplicitIndicatorGrants) {
    allowedIndicatorIds = themeIndicatorIds.length > 0
        ? themeIndicatorIds.filter((id) => explicitlyGrantedIds.includes(id))
        : explicitlyGrantedIds;
  } else if (themeIndicatorIds.length > 0) {
    allowedIndicatorIds = themeIndicatorIds;
  } else {
    unrestrictedIndicators = true;
  }

  const explicitDatasetIds = permissionProfile.datasetGrants
    .filter((grant) => grant.canQuery)
    .map((grant) => String(grant.datasetId));
  const allowedDatasetIds = admin
    ? []
    : explicitDatasetIds;

  const themeDimensions = uniqueStrings(theme.allowedDimensions);
  const rowPolicies = permissionProfile.rowPolicies
    .filter((policy) => policy.enabled)
    .filter((policy) => policy.themeId === null
      || policy.themeId === undefined
      || Number(policy.themeId) === Number(theme.id))
    .map((policy) => ({
      ...policy,
      dimension: String(policy.dimension),
      operator: String(policy.operator || 'IN').toUpperCase(),
      values: resolvePolicyValues(policy, user),
    }))
    .filter((policy) => SUPPORTED_OPERATORS.has(policy.operator));

  const columnPolicies = permissionProfile.columnPolicies
    .filter((policy) => policy.enabled)
    .filter((policy) => policy.themeId === null
      || policy.themeId === undefined
      || Number(policy.themeId) === Number(theme.id));

  return {
    allowed: true,
    reason: '',
    allowedIndicatorIds,
    unrestrictedIndicators,
    allowedDatasetIds,
    allowedDimensions: themeDimensions,
    rowPolicies,
    columnPolicies,
    canManage: admin || Boolean(themeGrant?.canManage),
    isAdmin: admin,
  };
}

export function canAccessIndicator(scope, indicatorId) {
  return scope.allowed === true
    && (scope.unrestrictedIndicators
        || scope.allowedIndicatorIds.includes(String(indicatorId)));
}

export function normalizeRequestedFilters(filters) {
  if (!Array.isArray(filters)) {
    return [];
  }
  return filters
    .map((filter) => ({
      bizName: String(filter.bizName ?? filter.dimension ?? '').trim(),
      operator: String(filter.operator ?? 'IN').trim().toUpperCase(),
      value: filter.value,
    }))
    .filter((filter) => filter.bizName && SUPPORTED_OPERATORS.has(filter.operator));
}

export function enforceRowPolicies(requestedFilters, rowPolicies) {
  const filters = normalizeRequestedFilters(requestedFilters);
  for (const policy of rowPolicies ?? []) {
    const forced = policyToFilter(policy);
    if (forced) filters.push(forced);
  }
  return filters;
}

function policyToFilter(policy) {
  if (!policy?.dimension || !SUPPORTED_OPERATORS.has(policy.operator)) {
    return null;
  }
  if (policy.operator === 'IS_NULL' || policy.operator === 'IS_NOT_NULL') {
    return { bizName: policy.dimension, operator: policy.operator, value: null };
  }
  const values = uniqueStrings(policy.values);
  if (values.length === 0) {
    throw new Error(`row policy for ${policy.dimension} has no resolvable value`);
  }
  if (policy.operator === 'IN' || policy.operator === 'NOT_IN') {
    return { bizName: policy.dimension, operator: policy.operator, value: values };
  }
  return {
    bizName: policy.dimension,
    operator: policy.operator,
    value: values.length === 1 ? values[0] : values,
  };
}

// Save-boundary guard (issue #6): execution silently filters policies whose
// operator is unsupported (resolveAccessScope), so an invalid operator must be
// rejected here — otherwise a mistyped rule silently disables a row
// restriction instead of failing the save.
export function assertRowPoliciesSupported(policies) {
  for (const policy of Array.isArray(policies) ? policies : []) {
    const operator = String(policy?.operator || 'IN').trim().toUpperCase();
    if (!SUPPORTED_OPERATORS.has(operator)) {
      throw Object.assign(
        new Error(
          `row policy operator not supported: ${JSON.stringify(policy?.operator)}`
          + ` (dimension: ${policy?.dimension}; supported: ${[...SUPPORTED_OPERATORS].join(', ')})`,
        ),
        { statusCode: 400, code: 'ROW_POLICY_OPERATOR_UNSUPPORTED' },
      );
    }
  }
}

export function filterIndicatorsByScope(indicators, scope) {
  if (!scope.allowed) {
    return [];
  }
  if (scope.unrestrictedIndicators) {
    return indicators;
  }
  const allowed = new Set(scope.allowedIndicatorIds);
  return indicators.filter((indicator) => allowed.has(String(indicator.id)));
}

export function filterDimensionsByScope(dimensions, scope) {
  if (!scope.allowed || scope.allowedDimensions.length === 0) {
    return dimensions;
  }
  const allowed = new Set(scope.allowedDimensions.map((dimension) => dimension.toLowerCase()));
  return dimensions.filter((dimension) => {
    const candidates = [
      dimension.dimensionBizName,
      dimension.dimensionName,
      dimension.bizName,
      dimension.name,
    ].filter(Boolean).map((value) => String(value).toLowerCase());
    return candidates.some((candidate) => allowed.has(candidate));
  });
}

export function applyColumnPolicies(columns, rows, columnPolicies) {
  const activePolicies = (columnPolicies ?? []).filter((policy) => policy.enabled !== false);
  if (activePolicies.length === 0) {
    return { columns, rows };
  }

  const policiesByName = new Map(
    activePolicies.map((policy) => [String(policy.columnName).toLowerCase(), policy]),
  );
  const outputPolicies = new Map();
  const nextColumns = [];
  for (const column of columns ?? []) {
    const names = [column.bizName, column.name, column.nameEn, column.field,
      column.sourceField, ...(column.sourceFields ?? [])].filter(Boolean);
    const matches = names.map(name => policiesByName.get(String(name).toLowerCase())).filter(Boolean);
    const policy = matches.find(item => item.action === 'HIDE') ?? matches.find(item => item.action === 'MASK');
    for (const key of [column.bizName, column.nameEn, column.name].filter(Boolean)) {
      if (policy) outputPolicies.set(String(key).toLowerCase(), policy);
    }
    if (policy?.action !== 'HIDE') nextColumns.push(policy?.action === 'MASK'
      ? { ...column, authorized: false, masked: true } : column);
  }
  const nextRows = (rows ?? []).map(row => Object.fromEntries(Object.entries(row).flatMap(([key, value]) => {
    const policy = outputPolicies.get(key.toLowerCase()) ?? policiesByName.get(key.toLowerCase());
    return policy?.action === 'HIDE' ? [] : [[key, policy?.action === 'MASK' ? policy.maskValue ?? '***' : value]];
  })));
  return { columns: nextColumns, rows: nextRows };
}

export function assertAllowedDimensions(requestedDimensions, indicatorDimensions, scope) {
  const candidates = new Set();
  for (const dimension of indicatorDimensions ?? []) {
    for (const value of [
      dimension.dimensionBizName,
      dimension.dimensionName,
      dimension.bizName,
      dimension.name,
    ]) {
      if (value) {
        candidates.add(String(value));
      }
    }
  }

  const themeDimensions = new Set(scope.allowedDimensions.map((value) => value.toLowerCase()));
  return (requestedDimensions ?? []).filter((dimension) => {
    const normalized = String(dimension);
    if (!candidates.has(normalized)) {
      return false;
    }
    if (themeDimensions.size === 0) {
      return true;
    }
    return [...candidates].some((candidate) => (
      candidate.toLowerCase() === normalized.toLowerCase()
      && themeDimensions.has(candidate.toLowerCase())
    ));
  });
}

export { SUPPORTED_OPERATORS };
