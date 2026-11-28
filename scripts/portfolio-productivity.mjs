import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

const sha = s => typeof s === 'string' && /^[a-f0-9]{40}$/.test(s);
const digest = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const id = s => typeof s === 'string' && /^[a-z0-9][a-z0-9._-]{0,79}$/.test(s);
const exact = (o, keys) => o !== null && typeof o === 'object' && !Array.isArray(o) &&
  Object.keys(o).length === keys.length && keys.every(k => Object.hasOwn(o, k));
const requireThat = (ok, message) => { if (!ok) throw Error(message); };
const stages = ['implementation', 'integration', 'realUse', 'review'];
const kinds = {implementation:'code', integration:'integrated-test', realUse:'real-use', review:'independent-review'};

// Local manifest reconciliation only. Hashes and actor IDs are declarations, not authentication.
// No network, builds, automatic approval, release or scheduling side effects.
export function productivityReport(manifest) {
  requireThat(exact(manifest,['schemaVersion','projects']) && manifest.schemaVersion === 1 &&
    Array.isArray(manifest.projects) && manifest.projects.length <= 256, 'Manifest non valido.');
  const seenRepos = new Set();
  const totals = {planned:0, implemented:0, integrated:0, usableDocumented:0};
  const projects = manifest.projects.map(project => {
    requireThat(exact(project,['repository','candidateSha','features']) &&
      typeof project.repository === 'string' && /^[a-z0-9._-]+\/[a-z0-9._-]+$/i.test(project.repository) &&
      project.repository.length <= 200 && project.repository.split('/').every(p => p !== '.' && p !== '..') &&
      sha(project.candidateSha) && Array.isArray(project.features) && project.features.length <= 2048,
    'Progetto non valido.');
    const repository = project.repository.toLowerCase();
    requireThat(!seenRepos.has(repository),'Repository duplicato.');
    seenRepos.add(repository);
    const seenFeatures = new Set();
    const counts = {planned:0, implemented:0, integrated:0, usableDocumented:0};
    const features = project.features.map(feature => {
      requireThat(exact(feature,['id','criterionSha256','implementation','integration','realUse','review']) &&
        id(feature.id) && digest(feature.criterionSha256) && !seenFeatures.has(feature.id), 'Funzionalità non valida o duplicata.');
      seenFeatures.add(feature.id);
      for (const stage of stages) {
        const e = feature[stage];
        if (e === null) continue;
        requireThat(exact(e,['kind','candidateSha','criterionSha256','evidenceSha256','actor','result']) &&
          e.kind === kinds[stage] && sha(e.candidateSha) && digest(e.criterionSha256) && digest(e.evidenceSha256) &&
          id(e.actor) && ['pass','fail','simulation'].includes(e.result), 'Evidenza non valida.');
      }
      const current = stage => {
        const e = feature[stage];
        return e !== null && e.candidateSha === project.candidateSha && e.criterionSha256 === feature.criterionSha256 && e.result === 'pass';
      };
      const implemented = current('implementation');
      const integrated = implemented && current('integration');
      const reviewed = current('review') && feature.review.actor !== feature.implementation?.actor;
      const distinctProofs = new Set(stages.map(stage => feature[stage]?.evidenceSha256)).size === stages.length;
      const usable = integrated && current('realUse') && reviewed && distinctProofs;
      counts.planned++;
      if (implemented) counts.implemented++;
      if (integrated) counts.integrated++;
      if (usable) counts.usableDocumented++;
      const missing = stages.filter(stage => !current(stage));
      if (current('review') && !reviewed) missing.push('independentReviewer');
      if (!distinctProofs && stages.every(stage => feature[stage] !== null)) missing.push('distinctEvidence');
      return {id:feature.id, state:usable?'usable-documented':integrated?'integrated':implemented?'implemented':'planned', missing};
    });
    for (const key of Object.keys(totals)) totals[key] += counts[key];
    return {repository, candidateSha:project.candidateSha, counts, features};
  });
  return {schemaVersion:1, evidenceVerified:false, releaseAuthorized:false, totals, projects};
}

export async function readProductivityManifest(path) {
  const body = await readFile(path);
  requireThat(body.byteLength <= 4*1024*1024, 'Manifest troppo grande.');
  return productivityReport(JSON.parse(body.toString('utf8')));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    requireThat(process.argv.length === 3, 'Uso: node scripts/portfolio-productivity.mjs <manifest.json>');
    console.log(JSON.stringify(await readProductivityManifest(process.argv[2]), null, 2));
  } catch {
    // Avoid echoing input or OS errors that may contain local paths or private data.
    console.error('Manifest di produttività non leggibile o non valido.');
    process.exitCode = 1;
  }
}
