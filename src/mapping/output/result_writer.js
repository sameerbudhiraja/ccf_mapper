import { writeFile } from 'node:fs/promises';

export async function saveResult(resultPath, ccfId, controlName, mappings) {
  const result = {
    internal_control_id: ccfId,
    internal_control_name: controlName,
    processed_at: new Date().toISOString().replace(/Z$/, '+00:00'),
    total_mapped: mappings.length,
    mappings,
  };
  await writeFile(resultPath, `${JSON.stringify(result, null, 2)}\n`);
}
