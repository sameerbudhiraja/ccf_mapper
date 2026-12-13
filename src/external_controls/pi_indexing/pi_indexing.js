import 'dotenv/config';
import { writeFile } from 'node:fs/promises';
import path, { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inputFile } from '../ingestion/ec_ingestion.js';
import { PageIndexClient } from '../../utils/pageindex.js';

const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

export async function indexDocument(filePath = inputFile) {
  const client = new PageIndexClient();
  const submission = await client.submitDocument(filePath);
  const documentId = submission.doc_id;
  console.log(`Document submitted for indexing. Document ID: ${documentId}`);

  for (;;) {
    const document = await client.getDocument(documentId);
    console.log('Processing status:', document.status);
    if (document.status === 'completed') break;
    if (document.status === 'failed') throw new Error(`Document processing failed: ${JSON.stringify(document)}`);
    await pause(5000);
  }
  console.log(`File processing completed (${basename(filePath)})`);

  for (;;) {
    const tree = await client.getTree(documentId);
    if (tree.status === 'completed') {
      const outputPath = `${basename(filePath, '.pdf')}.txt`;
      await writeFile(outputPath, JSON.stringify(tree.result, null, 2));
      console.log(`Result written to ${outputPath}`);
      return tree.result;
    }
    if (tree.status === 'failed') throw new Error(`Tree generation failed: ${JSON.stringify(tree)}`);
    console.log('Tree still building...');
    await pause(3000);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  indexDocument().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
