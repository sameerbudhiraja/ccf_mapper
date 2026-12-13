import { MAPPING_SYSTEM_PROMPT } from '../../prompts/system_prompt.js';

export const USER_TEMPLATE = `INTERNAL CONTROL (CCF):
  CCF ID: {ccf_id}
  Control Domain: {control_domain}
  Control Name: {control_name}
  Control Description: {control_description}

EXTERNAL FRAMEWORK SAFEGUARDS:
{safeguards_json}

Apply all 16 mapping rules and the evaluation checklist. Return the JSON array of mapped safeguards.`;

export function buildChainInput(internalControl, safeguards) {
  const safeguardList = safeguards.map((safeguard) => ({
    safeguard_id: safeguard.safeguard_id,
    safeguard_title: safeguard.safeguard_title,
    safeguard_description: safeguard.safeguard_description,
  }));
  const userContent = USER_TEMPLATE
    .replace('{ccf_id}', internalControl['CCF ID'])
    .replace('{control_domain}', internalControl['Control Domain'])
    .replace('{control_name}', internalControl['Control Name'])
    .replace('{control_description}', internalControl['Control Description'])
    .replace('{safeguards_json}', JSON.stringify(safeguardList, null, 2));

  return [
    { role: 'system', content: MAPPING_SYSTEM_PROMPT },
    { role: 'user', content: userContent },
  ];
}
