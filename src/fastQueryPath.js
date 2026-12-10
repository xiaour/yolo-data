import { buildSemanticFastPathDraft } from './fastPathDraft.js';
export { buildSemanticFastPathDraft };

/**
 * Resolve a prompt-defined metric synonym across the datasets available to a
 * theme. When no primary dataset is configured, only return an automatic
 * choice if exactly one dataset has a complete, eligible semantic match.
 */
export async function resolveSemanticFastPathCandidate({
  question,
  theme,
  datasets = [],
  preferredDatasetId = null,
  indicators = [],
  loadDatasetFields,
  now = new Date(),
} = {}) {
  const matchedDefinitions = (indicators ?? []).filter(indicator => {
    const spec = indicator.raw?.semanticDefinition;
    return spec?.schemaVersion === 1 && [indicator.name, ...(spec?.aliases ?? [])]
      .filter(Boolean).some(alias => String(question ?? '').toLowerCase().includes(String(alias).toLowerCase()));
  });
  const governedDatasetIds = new Set(matchedDefinitions.map(item => Number(item.raw.semanticDefinition.datasetId)));
  if (governedDatasetIds.size > 1) return { candidate: null, ambiguous: true,
    eligibleDatasetIds: [...governedDatasetIds], errors: [] };
  const governedDatasetId = governedDatasetIds.size === 1 ? [...governedDatasetIds][0] : null;
  const preferred = datasets.find((dataset) => (
    preferredDatasetId != null
    && String(dataset.id) === String(preferredDatasetId)
  ));
  const governedDataset = governedDatasetId === null ? null
    : datasets.find(dataset => Number(dataset.id) === governedDatasetId);
  const candidatesToCheck = governedDataset ? [governedDataset] : governedDatasetId !== null
    ? [] : preferred ? [preferred] : datasets;
  const eligible = [];
  const errors = [];

  for (const dataset of candidatesToCheck) {
    try {
      const datasetFields = await loadDatasetFields(dataset);
      const fastPath = buildSemanticFastPathDraft({
        question,
        theme,
        datasetFields,
        dataset,
        indicators,
        now,
      });
      if (fastPath.eligible) eligible.push({ dataset, fastPath });
    } catch (error) {
      errors.push({ datasetId: dataset.id, error });
    }
  }

  return {
    candidate: eligible.length === 1 ? eligible[0] : null,
    ambiguous: eligible.length > 1,
    eligibleDatasetIds: eligible.map(({ dataset }) => dataset.id),
    errors,
  };
}
