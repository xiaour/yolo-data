export function parsePastedTable(text) {
  const source = String(text ?? '').replace(/\r\n?/g, '\n').trim();
  if (!source.includes('\t') || !source.includes('\n')) return null;
  const rows = source.split('\n').filter((row) => row.trim() !== '');
  if (rows.length < 2) return null;
  const counts = rows.map((row) => row.split('\t').length);
  if (counts[0] < 2 || counts.some((count) => count !== counts[0])) return null;
  return { content: `${rows.join('\n')}\n` };
}

export function filesFromClipboard(clipboardData) {
  if (!clipboardData) return [];
  const files = [...(clipboardData.files ?? [])];
  for (const item of clipboardData.items ?? []) {
    if (item.kind !== 'file') continue;
    const file = item.getAsFile?.();
    if (file) files.push(file);
  }
  const seen = new Set();
  return files.filter((file) => {
    const key = `${file.name ?? ''}:${file.size ?? 0}:${file.lastModified ?? 0}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
