const IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/bmp',
]);
const MAX_IMAGES_PER_TURN = 4;
const MAX_IMAGE_BYTES_PER_TURN = 12 * 1024 * 1024;

function normalizeArtifactIds(values = []) {
  return [...new Set(values.map((value) => String(value ?? '').trim()).filter(Boolean))]
    .slice(0, 20);
}

function base64ByteLength(value) {
  const text = String(value ?? '').replace(/\s+/g, '');
  if (!text || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return 0;
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  return Math.floor((text.length * 3) / 4) - padding;
}

export async function resolveRuntimeImageAttachments({
  workspace,
  userId,
  sessionId,
  artifactIds = [],
}) {
  if (!workspace) return [];
  const images = [];
  let totalBytes = 0;
  for (const artifactId of normalizeArtifactIds(artifactIds)) {
    let artifact;
    try {
      artifact = workspace.getArtifactAsync
        ? await workspace.getArtifactAsync({ artifactId, userId })
        : workspace.getArtifact({ artifactId, userId });
    } catch {
      continue;
    }
    if (
      !artifact
      || artifact.artifactType !== 'FILE'
      || Number(artifact.sessionId) !== Number(sessionId)
    ) continue;
    const mimeType = String(artifact.metadata?.mimeType ?? artifact.payload?.mimeType ?? '')
      .split(';', 1)[0]
      .trim()
      .toLowerCase();
    if (!IMAGE_MIME_TYPES.has(mimeType) || artifact.payload?.encoding !== 'base64') continue;
    const content = String(artifact.payload.content ?? '').replace(/\s+/g, '');
    const size = base64ByteLength(content);
    if (!size) continue;
    if (images.length >= MAX_IMAGES_PER_TURN || totalBytes + size > MAX_IMAGE_BYTES_PER_TURN) {
      throw Object.assign(new Error('本轮最多识别 4 张图片，图片总大小不能超过 12MB，请减少图片后重试。'), {
        code: 'IMAGE_ATTACHMENT_LIMIT_EXCEEDED',
      });
    }
    totalBytes += size;
    images.push({
      artifactId: artifact.id,
      name: artifact.metadata?.source?.name ?? artifact.title ?? '上传图片',
      mimeType,
      dataUrl: `data:${mimeType};base64,${content}`,
      size,
    });
  }
  return images;
}

export { IMAGE_MIME_TYPES, MAX_IMAGES_PER_TURN, MAX_IMAGE_BYTES_PER_TURN };
