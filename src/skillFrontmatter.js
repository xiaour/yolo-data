// SKILL.md frontmatter 的逐行解析原语：内联标量与 `[a, b]` 流式列表、
// `|`/`>` 块标量、以及 `key:` + `- item` 块级列表。供 skillAdapter 解析
// 外部技能文档使用；解析规则刻意保持宽松（未知行忽略，不做完整 YAML）。

function parseScalar(value) {
  const text = String(value ?? '').trim();
  if (!text) {
    return '';
  }
  if (
    (text.startsWith('"') && text.endsWith('"'))
    || (text.startsWith("'") && text.endsWith("'"))
  ) {
    return text.slice(1, -1);
  }
  if (text.startsWith('[') && text.endsWith(']')) {
    return text.slice(1, -1)
      .split(',')
      .map((item) => parseScalar(item))
      .filter(Boolean);
  }
  return text;
}

export function parseFrontmatter(source) {
  const match = String(source ?? '').match(
    /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/,
  );
  if (!match) {
    return { metadata: {}, body: String(source ?? '') };
  }
  const metadata = {};
  let currentKey = null;
  let currentBlock = [];
  let blockStyle = '';

  const flush = () => {
    if (!currentKey) {
      return;
    }
    const lines = currentBlock.map((line) => line.trim()).filter(Boolean);
    if (blockStyle === 'list') {
      // YAML block list: `key:` followed by `- item` lines becomes an array
      // of parsed scalars; stray non-item lines are ignored.
      metadata[currentKey] = lines
        .filter((line) => line.startsWith('-'))
        .map((line) => parseScalar(line.slice(1)));
    } else {
      metadata[currentKey] = blockStyle === '|'
        ? lines.join('\n')
        : lines.join(' ');
    }
    currentKey = null;
    currentBlock = [];
    blockStyle = '';
  };

  for (const rawLine of match[1].split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line.trim()) {
      continue;
    }
    const topLevel = line.match(/^([A-Za-z0-9_.-]+):(?:\s*(.*))?$/);
    if (topLevel) {
      flush();
      const [, key, value = ''] = topLevel;
      if (value === '>' || value === '|') {
        currentKey = key;
        blockStyle = value;
      } else if (value === '') {
        // `key:` with an empty inline value opens a block list; the `- item`
        // lines that follow are collected in currentBlock (see flush).
        currentKey = key;
        blockStyle = 'list';
      } else {
        metadata[key] = parseScalar(value);
      }
      continue;
    }
    if (currentKey) {
      currentBlock.push(rawLine.replace(/^\s+/, ''));
    }
  }
  flush();
  return {
    metadata,
    body: String(source ?? '').slice(match[0].length),
  };
}

export function slugify(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-')
    .replace(/^-+|-+$/g, '')
    || 'unnamed-skill';
}
