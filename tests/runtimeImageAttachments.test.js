import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveRuntimeImageAttachments } from '../src/runtimeImageAttachments.js';

test('only current-session image FILE attachments are exposed as multimodal data URLs', async () => {
  const artifacts = new Map([
    ['image', {
      id: 'image', artifactType: 'FILE', sessionId: 7, title: 'chart.png',
      metadata: { mimeType: 'image/png', source: { name: 'chart.png' } },
      payload: { encoding: 'base64', content: Buffer.from('image-data').toString('base64') },
    }],
    ['table', {
      id: 'table', artifactType: 'TABLE', sessionId: 7,
      metadata: { mimeType: 'image/png' }, payload: {},
    }],
    ['other-session', {
      id: 'other-session', artifactType: 'FILE', sessionId: 8, title: 'private.png',
      metadata: { mimeType: 'image/png' },
      payload: { encoding: 'base64', content: 'aW1hZ2U=' },
    }],
    ['csv', {
      id: 'csv', artifactType: 'FILE', sessionId: 7,
      metadata: { mimeType: 'text/csv' },
      payload: { encoding: 'base64', content: 'YQ==' },
    }],
  ]);
  const images = await resolveRuntimeImageAttachments({
    workspace: { getArtifactAsync: async ({ artifactId }) => artifacts.get(artifactId) },
    userId: 3,
    sessionId: 7,
    artifactIds: ['image', 'table', 'other-session', 'csv'],
  });
  assert.equal(images.length, 1);
  assert.equal(images[0].name, 'chart.png');
  assert.equal(images[0].mimeType, 'image/png');
  assert.equal(images[0].dataUrl, `data:image/png;base64,${Buffer.from('image-data').toString('base64')}`);
});

test('runtime image attachments enforce count and total byte limits', async () => {
  const content = Buffer.alloc(3 * 1024 * 1024, 1).toString('base64');
  const artifacts = new Map(Array.from({ length: 5 }, (_, index) => [String(index), {
    id: String(index), artifactType: 'FILE', sessionId: 7,
    metadata: { mimeType: 'image/png' }, payload: { encoding: 'base64', content },
  }]));
  await assert.rejects(resolveRuntimeImageAttachments({
    workspace: { getArtifact: ({ artifactId }) => artifacts.get(artifactId) },
    userId: 3,
    sessionId: 7,
    artifactIds: ['0', '1', '2', '3', '4'],
  }), (error) => error.code === 'IMAGE_ATTACHMENT_LIMIT_EXCEEDED');
});
