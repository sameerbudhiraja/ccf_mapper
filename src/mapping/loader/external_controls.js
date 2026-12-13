import { readFile } from 'node:fs/promises';

export async function loadAndFlattenSafeguards(filepath) {
  const data = JSON.parse(await readFile(filepath, 'utf8'));
  const framework = data.framework ?? 'Unknown';

  return data.controls.flatMap((control) =>
    (control.safeguards ?? []).map((safeguard) => ({
      framework,
      control_id: control.control_id,
      control_title: control.control_title,
      safeguard_id: safeguard.safeguard_id,
      safeguard_title: safeguard.safeguard_title,
      safeguard_description: safeguard.safeguard_description,
    })),
  );
}
