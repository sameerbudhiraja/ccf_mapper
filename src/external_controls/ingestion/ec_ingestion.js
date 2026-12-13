import path from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
export const inputFile = path.resolve(
  currentDirectory,
  '../../../data/input/external_controls/ISO27001_2022.pdf',
);