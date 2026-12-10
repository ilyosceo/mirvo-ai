import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const pocDir = path.join(rootDir, 'public', 'poc', 'ohm-law');

const manifest = JSON.parse(fs.readFileSync(path.join(pocDir, 'manifest.json'), 'utf8'));
const bundleHtml = fs.readFileSync(path.join(pocDir, 'bundle.html'), 'utf8');
const doctorScript = JSON.parse(
  fs.readFileSync(path.join(pocDir, 'scripts', 'doctor.uz.json'), 'utf8')
);
const studentScript = JSON.parse(
  fs.readFileSync(path.join(pocDir, 'scripts', 'student.uz.json'), 'utf8')
);

const errors = [];

// 1. No external CDN check
if (/https?:\/\//i.test(bundleHtml.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, ''))) {
  errors.push('bundle.html contains external URL references (CDN strictly forbidden).');
}

// 2. Verify every manifest element exists in bundle.html as data-m-id
for (const elId of Object.keys(manifest.elements)) {
  const re = new RegExp(`data-m-id=["']${elId}["']`);
  if (!re.test(bundleHtml)) {
    errors.push(`Missing data-m-id="${elId}" in bundle.html`);
  }
}

// 3. Verify every manifest slot exists in bundle.html as data-m-slot
for (const slotKey of Object.keys(manifest.slots)) {
  const re = new RegExp(`data-m-slot=["']${slotKey.replace('.', '\\.')}["']`);
  if (!re.test(bundleHtml)) {
    errors.push(`Missing data-m-slot="${slotKey}" in bundle.html`);
  }
}

// 4. Verify step focus IDs and param ranges
const stepIds = new Set();
for (const step of manifest.steps) {
  stepIds.add(step.id);
  for (const fid of step.focus || []) {
    if (!manifest.elements[fid]) {
      errors.push(`Step "${step.id}" references unknown focus element "${fid}"`);
    }
  }
  for (const [pk, pv] of Object.entries(step.params || {})) {
    const spec = manifest.params[pk];
    if (!spec) {
      errors.push(`Step "${step.id}" references unknown param "${pk}"`);
    } else if (pv < spec.min || pv > spec.max) {
      errors.push(`Step "${step.id}" param ${pk}=${pv} outside [${spec.min}, ${spec.max}]`);
    }
  }
}

// 5. Verify both Persona Scripts against Manifest contract
for (const script of [doctorScript, studentScript]) {
  if (script.bundleId !== manifest.bundleId) {
    errors.push(`${script.scriptId}: bundleId mismatch (${script.bundleId} !== ${manifest.bundleId})`);
  }

  const checkLabelMap = (lbls, ctxName) => {
    for (const [k, v] of Object.entries(lbls || {})) {
      const slot = manifest.slots[k];
      if (!slot) {
        errors.push(`${script.scriptId} (${ctxName}): unknown slot "${k}"`);
      } else if (!slot.analogySafe) {
        errors.push(`${script.scriptId} (${ctxName}): attempts to overwrite immutable term slot "${k}"`);
      } else if (String(v).length > slot.maxLen) {
        errors.push(`${script.scriptId} (${ctxName}): label "${k}" length ${String(v).length} > maxLen ${slot.maxLen}`);
      }
    }
  };

  checkLabelMap(script.initialLabels, 'initialLabels');

  let wordTotal = 0;
  for (const beat of script.beats || []) {
    if (!stepIds.has(beat.stepId)) {
      errors.push(`${script.scriptId} (${beat.id}): unknown stepId "${beat.stepId}"`);
    }
    checkLabelMap(beat.labels, beat.id);
    const words = String(beat.sayUz || '').trim().split(/\s+/).filter(Boolean).length;
    wordTotal += words;

    for (const cue of beat.cues || []) {
      if (cue.at < 0 || cue.at > 1) {
        errors.push(`${script.scriptId} (${beat.id}): cue.at=${cue.at} outside [0, 1]`);
      }
      if (cue.cmd.type === 'highlight') {
        for (const hid of cue.cmd.ids) {
          if (!manifest.elements[hid]) {
            errors.push(`${script.scriptId} (${beat.id}): cue highlights unknown element "${hid}"`);
          }
        }
      }
      if (cue.cmd.type === 'setLabels') {
        checkLabelMap(cue.cmd.labels, `${beat.id}.cue`);
      }
    }
  }

  console.log(
    `[OK] ${script.scriptId} (${script.personaId}): ${script.beats.length} beats, ${wordTotal} Uzbek words (~${Math.round(
      wordTotal / 2.25
    )}s estimated speech)`
  );
}

if (errors.length > 0) {
  console.error('VALIDATION FAILED:\n - ' + errors.join('\n - '));
  process.exit(1);
}

console.log(`[PASS] ${manifest.bundleId} contract validated: ${Object.keys(manifest.elements).length} elements, ${Object.keys(manifest.slots).length} slots, ${manifest.steps.length} steps, 0 errors.`);
