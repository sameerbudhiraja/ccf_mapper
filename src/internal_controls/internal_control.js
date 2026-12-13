import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { PROJECT_ROOT } from '../config/settings.js';

const controlsPath = path.join(
  PROJECT_ROOT,
  'data',
  'input',
  'internal_controls',
  'adobe_internal_controls.json',
);

export const adobe_internal_controls = JSON.parse(await readFile(controlsPath, 'utf8'));
export const adobeInternalControls = adobe_internal_controls;
