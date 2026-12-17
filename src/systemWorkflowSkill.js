import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseSkillDocument } from './skillAdapter.js';

const skillPath = fileURLToPath(new URL('./systemSkills/yolo-data-workflow/SKILL.md', import.meta.url));
const parsed = parseSkillDocument(fs.readFileSync(skillPath, 'utf8'), skillPath);

export const SYSTEM_WORKFLOW_SKILL = Object.freeze({
  ...parsed,
  code: 'system:yolo-data-workflow',
  category: 'SYSTEM',
  kind: 'INSTRUCTION',
  source: 'SYSTEM',
  instruction: '平台默认加载的问数规划与证据执行规范。',
  phaseTags: ['PRE_PLAN', 'PLAN', 'POST_EXECUTE'],
  defaultEnabled: true,
});
