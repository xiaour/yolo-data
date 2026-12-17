import assert from 'node:assert/strict';
import test from 'node:test';
import { filesFromClipboard, parsePastedTable } from '../public/js/components/fileUploadClipboard.js';

test('tab-separated clipboard data is converted to TSV; ordinary text is unchanged', () => {
  assert.equal(parsePastedTable('ordinary question text'), null);
  assert.equal(parsePastedTable('one column\none value'), null);
  assert.deepEqual(parsePastedTable('a\tb\r\n1\t2\r\n3\t4'), {
    content: 'a\tb\n1\t2\n3\t4\n',
  });
});

test('clipboard file items are deduplicated when exposed through files and items', () => {
  const file = { name: 'sales.xlsx', size: 12, lastModified: 100 };
  assert.deepEqual(filesFromClipboard({
    files: [file],
    items: [{ kind: 'file', getAsFile: () => file }],
  }), [file]);
});
