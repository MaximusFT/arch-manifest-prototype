import { impact } from './impact.js';
import { readLocal, readSiteFile } from './research.js';

const labels = {
  used: 'Declared use', operation: 'Declared operation', 'selected-not-used': 'Selected; use not declared',
  'selected-unknown': 'Selected; use unknown', 'schema-only': 'Schema only', 'details-unknown': 'Needs verification',
};
const statuses = ['confirmed', 'undeclared', 'unresolved', 'not_observed'];
const triple = edge => JSON.stringify([edge.source, edge.type, edge.target]);

function index(model) {
  const nodes = new Map(model.nodes.map(node => [node.ref, node]));
  const incident = new Map();
  for (const edge of model.edges) for (const ref of new Set([edge.source, edge.target])) {
    const related = incident.get(ref) ?? [];
    related.push(edge);
    incident.set(ref, related);
  }
  return { nodes, incident };
}

export function analysisPanel({ html, button, detail, model, navigation, refresh }) {
  let mode;
  let subject;
  let subjectModel;
  let fromChanges;
  let depth = 2;
  let report;
  let before;
  let after;
  let comparison;
  let compareHelpers;
  let onlyChanges = true;
  let status = '';
  let diagram = false;
  let error;
  let serial = 0;
  let limit = 60;

  function open(next) {
    mode = next;
    error = undefined;
    diagram = false;
    if (next === 'changes' && !before && model().catalog) before = { label: 'Current manifest', model: model() };
    refresh();
  }

  function openImpact(next, catalog = model(), back = false, initialDepth = 2) {
    subject = next;
    subjectModel = catalog;
    fromChanges = back;
    depth = initialDepth;
    limit = 60;
    open('impact');
  }

  function close() {
    mode = mode === 'impact' && fromChanges ? 'changes' : undefined;
    refresh();
  }

  function reset() {
    mode = subject = subjectModel = before = after = report = comparison = error = undefined;
    depth = 2; status = ''; diagram = false; limit = 60; onlyChanges = true; serial++;
  }

  function select(label, options, value, action) {
    const chooser = html('select');
    chooser.setAttribute('aria-label', label);
    for (const [key, text] of options) {
      const option = html('option', text); option.value = key; chooser.append(option);
    }
    chooser.value = value;
    chooser.addEventListener('change', () => action(chooser.value));
    return chooser;
  }

  function edgeControl(edge, catalog = model()) {
    const label = `${edge.source} · ${edge.type} · ${edge.target}`;
    const indexed = edge.id ? edge : catalog.edges.find(candidate => triple(candidate) === triple(edge));
    if (catalog === model() && indexed) return button(label, () => { mode = undefined; navigation(indexed.source, indexed); });
    const entry = html('details');
    entry.append(html('summary', label), html('pre', JSON.stringify(edge, null, 2)));
    return entry;
  }

  function impactRow(item, target, nodes) {
    const row = html('details', undefined, 'analysis-entry');
    row.setAttribute('data-impact-status', item.status ?? 'dependency');
    const name = ref => nodes.get(ref)?.name ?? ref;
    const summary = html('summary');
    if (item.level) summary.append(html('strong', `Step ${item.level} · `));
    summary.append(name(item.ref));
    if (item.status) summary.append(` · ${labels[item.status]}`);
    if (item.path) {
      const bySource = Map.groupBy(item.path, edge => edge.source);
      const references = item.references.toReversed();
      const path = references.slice(0, -1).map((from, index) => {
        const to = references[index + 1];
        const provision = (bySource.get(to) ?? []).find(edge => ['provides', 'publishes'].includes(edge.type) &&
          (bySource.get(from) ?? []).some(link => link.target === edge.target && ['calls', 'consumes', 'subscribes'].includes(link.type)));
        return `${name(from)}${provision ? ` via ${name(provision.target)}` : ''}`;
      });
      summary.append(html('span', [...path, name(references.at(-1))].join(' → '), 'impact-path'));
    }
    row.append(summary, html('p', item.ref));
    row.append(html('p', [item.owner ?? 'Owner unknown', item.page, item.microfrontend].filter(Boolean).join(' · ')));
    if (item.ambiguous) row.append(html('p', 'Multiple providers are declared; the runtime target is not known.'));
    if (item.alternatives) row.append(html('p', 'Other shortest paths exist.'));
    for (const edge of new Set([...(item.path ?? item.edges ?? []), ...(item.direct ?? [])])) {
      const declaration = html('div', undefined, 'analysis-declaration');
      declaration.append(edgeControl(edge, target), html('small', edge.sourceLocation ? `${edge.sourceLocation.path}:${edge.sourceLocation.line}` : 'Source unavailable'));
      row.append(declaration);
    }
    return row;
  }

  function renderImpact(panel, toolbar) {
    const { nodes, incident } = index(subjectModel);
    const refs = subjectModel.nodes.filter(node => ['Component', 'API', 'Resource'].includes(node.kind));
    const refOptions = refs.map(node => [node.ref, node.ref]);
    if (!nodes.has(subject.ref)) refOptions.unshift([subject.ref, `${subject.ref} (unresolved)`]);
    toolbar.append(select('Impact subject', refOptions, subject.ref, ref => openImpact({ ref }, subjectModel, fromChanges)));
    if (subject.ref.startsWith('api:')) {
      const operations = (incident.get(subject.ref) ?? []).filter(edge => edge.target === subject.ref).flatMap(edge => edge.operations ?? []);
      const names = [...new Set(operations.map(operation => operation.name))].sort();
      toolbar.append(select('Impact operation', [['', 'Entire contract'], ...names.map(name => [name, name])], subject.operation ?? '', operation => { subject = { ref: subject.ref, operation: operation || undefined }; refresh(); }));
      if (subject.operation) {
        const choices = new Set();
        for (const operation of operations.filter(entry => entry.name === subject.operation)) for (const direction of ['request', 'response']) {
          const message = operation[direction];
          for (const field of [...(message?.schemaFields ?? []), ...(message?.selectedFields ?? []), ...(message?.usedFields ?? [])]) choices.add(JSON.stringify([direction, field]));
        }
        toolbar.append(select('Impact field', [['', 'Entire operation'], ...[...choices].sort().map(value => [value, JSON.parse(value).join('.')])], subject.field ? JSON.stringify([subject.direction, subject.field]) : '', value => {
          const [direction, field] = value ? JSON.parse(value) : []; subject = { ...subject, direction, field }; refresh();
        }));
      }
    }
    const finiteDepth = Number.isFinite(depth);
    const depths = Array.from({ length: Math.max(4, finiteDepth ? depth : 0) }, (_, index) => [String(index + 1), index ? `Up to ${index + 1} dependency steps` : '1 step · direct only']);
    const setDepth = value => {
      depth = value;
      refresh();
      panel.querySelector('[aria-label="Impact depth"]')?.focus();
    };
    const depthControl = select('Impact depth', [...depths, ['all', 'All declared dependency steps']], finiteDepth ? String(depth) : 'all', value => setDepth(value === 'all' ? Infinity : Number(value)));
    depthControl.setAttribute('aria-describedby', 'impact-depth-note');
    toolbar.append(depthControl);
    const result = impact(subject, nodes, incident, depth);
    const direct = result.consumers.filter(item => item.level === 1);
    const other = result.consumers.filter(item => item.level > 1);
    const teams = [...new Set(direct.map(item => item.owner ?? 'Owner unknown'))].sort();
    const pages = [...new Set(direct.map(item => item.page).filter(Boolean))].sort();
    const depthNote = html('p', 'Steps count back from the selected item to its consumers. A connection through an API or event contract counts as one step; containment does not count.');
    depthNote.id = 'impact-depth-note';
    panel.append(html('h3', subject.field ? `Consider removing ${subject.direction}.${subject.field}` : 'Review a possible dependency change'),
      html('p', [subject.ref, subject.operation].filter(Boolean).join(' · ')),
      html('p', `${direct.length} direct · ${other.length} indirect · ${pages.length} pages · ${teams.length} owner groups`, 'analysis-count'),
      depthNote,
      html('p', 'Declared coverage only. Absence from a list does not establish compatibility. Indirect dependency is not field usage.'));
    if (pages.length) panel.append(html('p', `Pages: ${pages.join(', ')}`));
    if (teams.length) panel.append(html('p', `Owners: ${teams.join(', ')}`));
    if (result.providers.length > 1) panel.append(html('p', `Ambiguous providers: ${result.providers.join(', ')}`));
    if (subject.ref.startsWith('api:') && !result.providers.length) panel.append(html('p', 'No provider in the imported catalog.'));
    if (result.truncated) panel.append(html('p', `${result.truncated} more ${result.truncated === 1 ? 'consumer' : 'consumers'} at step ${depth + 1}.`),
      button(`Show step ${depth + 1}`, () => setDepth(depth + 1)));
    const directByRef = new Map(direct.map(item => [item.ref, item]));
    const findings = result.findings.map(item => ['used', 'operation'].includes(item.status) ? { ...directByRef.get(item.ref), ...item } : item);
    const groups = subject.operation ? [
      ...Object.entries(labels).map(([key, label]) => [label, findings.filter(item => item.status === key)]), ['Indirect dependencies', other],
    ] : subject.ref.startsWith('resource:') ? [
      ['Readers', direct.filter(item => item.direct.some(edge => edge.type === 'reads'))],
      ['Writers', direct.filter(item => item.direct.some(edge => edge.type === 'writes'))], ['Indirect dependencies', other],
    ] : [['Direct dependencies', direct], ['Indirect dependencies', other]];
    let shown = 0;
    for (const [label, items] of groups) {
      if (!items.length) continue;
      const group = detail(panel, `${label} (${items.length})`);
      for (const item of items.slice(0, Math.max(0, limit - shown))) { group.append(impactRow(item, subjectModel, nodes)); shown++; }
    }
    const total = groups.reduce((sum, [, items]) => sum + items.length, 0);
    if (!total) panel.append(html('p', 'No matching declared dependents in the imported catalog.'));
    if (shown < total) panel.append(button(`Show more (${shown}/${total})`, () => { limit += 60; refresh(); }));
  }

  async function setVersion(side, value, expected = ++serial) {
    const current = model();
    const [projection, helpers] = await Promise.all([import('./projection.js'), import('./compare.js')]);
    if (expected !== serial || current !== model()) return;
    const nextBefore = side === 'Before' ? value : before;
    const nextAfter = side === 'After' ? value : after;
    const nextComparison = nextBefore && nextAfter ? helpers.compareCatalogs(projection.projectCatalogs([nextBefore.model.catalog]), projection.projectCatalogs([nextAfter.model.catalog])) : undefined;
    before = nextBefore;
    after = nextAfter;
    comparison = nextComparison;
    compareHelpers = helpers;
    error = undefined;
    limit = 60;
    refresh();
  }

  async function importVersion(side, file, bundledPath) {
    const expected = ++serial;
    try {
      const { parse } = await import('./static-catalog.js');
      const text = file ? await readLocal(file) : await readSiteFile(bundledPath, location.href, '.yaml');
      const version = await parse(text, true);
      if (expected === serial) await setVersion(side, { label: file ? 'Local manifest' : 'Synthetic next version', model: version }, expected);
    } catch (failure) {
      if (expected === serial) { error = failure.message; refresh(); }
    }
  }

  function fileControl(label, accept, action) {
    const input = html('input');
    input.type = 'file'; input.accept = accept; input.hidden = true; input.setAttribute('aria-label', label);
    input.addEventListener('change', () => { const file = input.files[0]; if (file) void action(file); });
    return [button(label, () => input.click()), input];
  }

  const withErrors = promise => promise.catch(failure => { error = failure.message; refresh(); });

  function renderChanges(panel, toolbar) {
    const sample = document.querySelector('meta[name="example-after"]')?.content;
    if (sample && model().demo) toolbar.append(button('Load synthetic After', () => importVersion('After', undefined, sample)));
    const sides = html('div', undefined, 'client-groups');
    for (const [side, value] of [['Before', before], ['After', after]]) {
      const group = detail(sides, `${side}: ${value?.label ?? 'Not loaded'}`);
      group.append(...fileControl(`Open ${side}`, '.yaml,.yml', file => importVersion(side, file)));
      if (model().catalog) group.append(button(`Use current for ${side}`, () => withErrors(setVersion(side, { label: 'Current manifest', model: model() }))));
    }
    panel.append(sides);
    if (!comparison) { panel.append(html('p', 'Choose Before and After to compare two versions.')); return; }
    toolbar.append(button('Swap sides', async () => {
      const expected = ++serial;
      const { projectCatalogs } = await import('./projection.js');
      if (expected !== serial) return;
      [before, after] = [after, before];
      comparison = compareHelpers.compareCatalogs(projectCatalogs([before.model.catalog]), projectCatalogs([after.model.catalog]));
      refresh();
    }), button('Clear comparison', () => { serial++; before = after = comparison = error = undefined; refresh(); }));
    const toggler = button(onlyChanges ? 'Show unchanged' : 'Only changes', () => { onlyChanges = !onlyChanges; refresh(); });
    toolbar.append(toggler);
    const total = Object.values(comparison.entities).flat().length + Object.values(comparison.edges).flat().length + Object.values(comparison.contracts).flat().length;
    panel.append(html('p', `+ Added · − Removed · ~ Changed · = Unchanged · ${total} changed records`, 'analysis-count'));
    if (!total && JSON.stringify(comparison.unresolved.before) === JSON.stringify(comparison.unresolved.after)) panel.append(html('p', 'No changes between these versions.'));
    panel.append(html('p', `Unresolved: Before ${comparison.unresolved.before.length}, After ${comparison.unresolved.after.length}. API definition changes do not establish compatibility.`));
    const entityRef = value => `${value.kind.toLowerCase()}:${value.metadata.namespace ?? 'default'}/${value.metadata.name}`;
    let shown = 0;
    let matched = 0;
    for (const [kind, key] of [['entities', entityRef], ['edges', edge => `${edge.source} · ${edge.type} · ${edge.target}`], ['contracts', binding => binding.api]]) {
      const list = comparison[kind];
      const entries = [...list.added.map(value => ['added', undefined, value]), ...list.removed.map(value => ['removed', value, undefined]),
        ...list.changed.map(change => [change.kind ?? (kind === 'edges' && compareHelpers.edgeSourceOnly(change.before, change.after) ? 'source-only' : 'changed'), change.before, change.after])];
      if (!onlyChanges && kind === 'entities') {
        const changed = new Set(entries.map(([, left, right]) => key(right ?? left)));
        for (const item of after.model.catalog) if (!changed.has(key(item))) entries.push(['unchanged', item, item]);
      }
      matched += entries.length;
      if (!entries.length) continue;
      const section = detail(panel, `${kind[0].toUpperCase()}${kind.slice(1)} · +${list.added.length} / −${list.removed.length} / ~${list.changed.length}`);
      for (const [change, left, right] of entries.slice(0, Math.max(0, limit - shown))) {
        const ref = key(right ?? left);
        const row = html('details', undefined, 'analysis-entry'); row.dataset.change = change;
        row.append(html('summary', `${{ added: '+', removed: '−', unchanged: '=' }[change] ?? '~'} ${change} · ${ref}`));
        if (kind === 'entities' && (right ?? left).kind !== 'System') row.append(button(`Analyze impact (${right ? 'After' : 'Before'})`, () => openImpact({ ref }, (right ? after : before).model, true)));
        const grid = html('div', undefined, 'client-groups');
        for (const [version, item] of [['Before', left], ['After', right]]) {
          const column = detail(grid, version);
          column.append(html('pre', item ? JSON.stringify(item, null, 2) : 'Not present'));
        }
        row.append(grid); section.append(row); shown++;
      }
    }
    if (matched > shown) panel.append(button(`Show more (${shown}/${matched})`, () => { limit += 60; refresh(); }));
  }

  async function importEvidence(file, sample) {
    const expected = ++serial;
    const current = model();
    try {
      const [validate, projection, runtime] = await Promise.all([import('./evidence-validator.js'), import('./projection.js'), import('./runtime.js')]);
      const input = JSON.parse(file ? await readLocal(file) : await readSiteFile(sample, location.href, '.json'));
      if (!validate.default(input)) throw new Error('Invalid runtime evidence. Choose an arch.evidence.json document.');
      if (new Set(input.observations.map(observation => observation.id)).size !== input.observations.length) throw new Error('Duplicate runtime observation ID.');
      if (expected !== serial || model() !== current) return;
      report = runtime.compareRuntime(projection.projectCatalogs([current.catalog]), input);
      error = undefined; status = ''; limit = 60; refresh();
    } catch (failure) {
      if (expected === serial) { error = failure.message; refresh(); }
    }
  }

  function renderRuntime(panel, toolbar) {
    toolbar.append(...fileControl('Open evidence JSON', '.json,application/json', file => importEvidence(file)));
    const sample = document.querySelector('meta[name="example-evidence"]')?.content;
    if (sample && model().demo) toolbar.append(button('Load synthetic evidence', () => importEvidence(undefined, sample)));
    if (!report) { panel.append(html('p', 'No observed evidence loaded. Catalog references are separate from runtime findings.')); return; }
    toolbar.append(button('Clear runtime', () => { serial++; report = error = undefined; diagram = false; refresh(); }),
      button(diagram ? 'Show findings' : 'Show runtime diagram', () => { diagram = !diagram; refresh(); }));
    if (diagram) return;
    toolbar.append(select('Runtime status', [['', 'All statuses'], ...statuses.map(value => [value, value])], status, value => { status = value; refresh(); }));
    const counts = new Map(statuses.map(value => [value, 0]));
    for (const finding of report.findings) counts.set(finding.status, counts.get(finding.status) + 1);
    panel.append(html('p', [...counts].map(([value, count]) => `${value}: ${count}`).join(' · '), 'analysis-count'));
    const context = detail(panel, 'Observation provenance');
    for (const [key, value] of Object.entries(report.provenance)) context.append(html('p', `${key}: ${value}`));
    const coverage = detail(panel, `Covered callers (${report.coveredCallers.length})`);
    coverage.append(html('p', report.coveredCallers.join(', ') || 'No covered callers'));
    const uncovered = new Set(model().edges.filter(edge => edge.type === 'calls' && !report.coveredCallers.includes(edge.source)).map(edge => edge.source));
    panel.append(html('p', `${uncovered.size} declared callers outside coverage. Findings describe this observation set only; they do not confirm fields, events, data access or journeys.`));
    const findings = report.findings.filter(finding => !status || finding.status === status);
    for (const finding of findings.slice(0, limit)) {
      const item = html('section', undefined, 'analysis-entry'); item.dataset.runtimeStatus = finding.status;
      const edge = finding.declaration ?? finding.observation;
      item.append(html('h4', `${finding.status}${finding.observation ? ` · ${finding.observation.id}` : ''}`), html('p', `${edge.source ?? 'Unknown caller'} → ${edge.target ?? 'Unknown target'}`));
      if (finding.reasons) item.append(html('p', finding.reasons.join(', ')));
      if (finding.declaration) item.append(edgeControl(finding.declaration));
      panel.append(item);
    }
    if (findings.length > limit) panel.append(button(`Show more (${limit}/${findings.length})`, () => { limit += 60; refresh(); }));
    if (!findings.length) panel.append(html('p', 'No findings for this status.'));
  }

  function render(panel) {
    const toolbar = html('div', undefined, 'client-controls');
    toolbar.append(button('Back to previous view', close));
    panel.append(toolbar);
    if (error) { const notice = html('p', error, 'catalog-error'); notice.setAttribute('role', 'alert'); panel.append(notice); }
    if (mode === 'impact') renderImpact(panel, toolbar);
    if (mode === 'changes') renderChanges(panel, toolbar);
    if (mode === 'runtime') renderRuntime(panel, toolbar);
  }

  function overlay(data) {
    if (mode !== 'runtime' || !diagram || !report) return data;
    const established = new Map(report.findings.filter(finding => finding.declaration).map(finding => [triple(finding.declaration), finding.status]));
    const observations = new Map(report.findings.filter(finding => finding.status === 'undeclared').map(({ observation }) => [triple(observation), { ...observation, type: 'observed call', observationId: observation.id, runtimeStatus: 'undeclared' }]));
    const declarations = new Map(data.edges.map(edge => [triple(edge), edge]));
    for (const edge of model().edges) if (established.has(triple(edge)) && !declarations.has(triple(edge))) declarations.set(triple(edge), edge);
    const highlighted = [...declarations.values()].map(edge => established.has(triple(edge)) ? { ...edge, runtimeStatus: established.get(triple(edge)) } : edge);
    const observed = [...observations.values()];
    return { ...data, edges: [...highlighted, ...observed], members: [...new Set([...data.members, ...[...highlighted, ...observed].flatMap(edge => [edge.source, edge.target])])] };
  }

  function writeImpact(query) {
    if (mode !== 'impact' || fromChanges || subjectModel !== model()) return;
    query.set('impact', subject.ref);
    query.set('levels', Number.isFinite(depth) ? String(depth) : 'all');
    if (subject.operation) query.set('operation', subject.operation);
    if (subject.field) query.set(subject.direction, subject.field);
  }

  function restoreImpact(query) {
    const ref = query.get('impact');
    const levels = query.get('levels') ?? '2';
    const operation = query.get('operation');
    const direction = ['request', 'response'].find(key => query.has(key));
    const field = direction && query.get(direction);
    const operations = model().edges.filter(edge => edge.target === ref).flatMap(edge => edge.operations ?? []);
    if (!['1', '2', '3', 'all'].includes(levels) ||
        !(model().nodes.some(node => node.ref === ref && node.kind !== 'System') || model().edges.some(edge => edge.target === ref)) ||
        (operation && !operations.some(entry => entry.name === operation)) ||
        (direction && !operations.some(entry => entry.name === operation &&
          ['schemaFields', 'selectedFields', 'usedFields'].some(key => entry[direction]?.[key]?.includes(field))))) return false;
    openImpact({ ref, operation, direction, field }, model(), false, levels === 'all' ? Infinity : Number(levels));
    return true;
  }

  return { get mode() { return mode; }, get diagram() { return diagram; }, get observed() { return Boolean(report); }, open, openImpact, close, reset, render, overlay, writeImpact, restoreImpact };
}
