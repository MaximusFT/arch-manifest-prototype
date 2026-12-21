import { layoutGraph, nodeHeight, nodeWidth, routeEdge } from './layout.js';
import { registerTools } from './webmcp.js';
import { frontendRoot, frontendRoots, frontendTree, layerOf, pageBlocks, projectFrontend } from './frontend.js';

const get = id => document.getElementById(id);
const svg = get('graph');
const mobile = matchMedia('(max-width: 780px)');
const shapes = new Map();
let model;
let nodes;
let contracts;
let edgesByRef;
let scope;
let usageRef;
let projectUsage;
let projectStorage;
let selected;
let relation;
let scenario;
let checks;
let edgesById;
let layout;
let camera;
let drag;
let staticCatalog;
let previewOpen = false;
let proposed = false;
let mode = 'architecture';
let clientRoot;
let pageRef;
let clientSettings = new Map();
let architectureCamera;
let usageReturn;

function settings() {
  if (!clientSettings.has(clientRoot)) {
    const rows = frontendTree(clientRoot, nodes).rows;
    const collapsed = new Set(rows.length > 40 ? rows.filter(({ node }) => ['microfrontend', 'page'].includes(node.type) && node.ref !== clientRoot).map(({ node }) => node.ref) : []);
    clientSettings.set(clientRoot, { collapsed, layer: 'all', diagram: false, scroll: 0 });
  }
  return clientSettings.get(clientRoot);
}

function frontendData() {
  return projectFrontend(clientRoot, nodes, edgesByRef, settings().collapsed, settings().layer);
}

function rememberPosition() {
  if (usageRef) return;
  if (mode === 'architecture') architectureCamera = { scope, camera: camera && { ...camera } };
  if (mode === 'frontend' && clientRoot) {
    if (settings().diagram) settings().camera = camera && { ...camera };
    else settings().scroll = get('frontend-panel').scrollTop;
  }
}

function html(tag, text, style) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (style) element.className = style;
  return element;
}

function shape(tag, attributes, text) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  if (text !== undefined) element.textContent = text;
  return element;
}

function button(text, action, style = 'text-button') {
  const element = html('button', text, style);
  element.type = 'button';
  element.addEventListener('click', action);
  return element;
}

const nameOf = ref => nodes.get(ref)?.name ?? ref.split('/').at(-1);
const isComponent = ref => nodes.get(ref)?.kind === 'Component';
const isResource = ref => typeof ref === 'string' && ref.startsWith('resource:') && (nodes.has(ref) || edgesByRef.has(ref));
const isMissing = ref => !nodes.has(ref);
const edgeTone = edge => edge.type.startsWith('via ') || edge.type === 'calls' || edge.type === 'consumes' ? 'blue'
  : ['part-of', 'depends-on'].includes(edge.type) ? 'muted' : 'teal';
const nodeTone = ref => isMissing(ref) ? 'amber' : nodes.get(ref).kind === 'API' ? 'blue'
  : nodes.get(ref).type === 'microfrontend' ? 'violet' : 'teal';
const scopeEdges = local => [...new Set([...local].flatMap(ref => edgesByRef.get(ref) ?? []))]
  .filter(edge => edge.type !== 'part-of' || (local.has(edge.source) && local.has(edge.target)));

function scopeData() {
  if (usageRef && isResource(usageRef)) return projectStorage(usageRef, edgesByRef);
  if (usageRef) return projectUsage(usageRef, edgesByRef);
  if (mode === 'frontend') return frontendData();
  if (!scope) return { members: model.roots, edges: model.overview };
  const local = new Set([scope, ...nodes.get(scope).children]);
  const edges = scopeEdges(local);
  return { members: [...new Set([...local, ...edges.flatMap(edge => [edge.source, edge.target])])], edges };
}

function currentLocation() {
  closeStep();
  const query = new URLSearchParams(location.hash.slice(1));
  const requested = query.get('scope');
  scope = requested && isComponent(requested) ? requested : null;
  const usage = query.get('usage');
  usageRef = usage && ((projectUsage && isComponent(usage)) || (projectStorage && isResource(usage))) ? usage : null;
  const candidate = query.get('node');
  mode = ['frontend', 'page'].includes(query.get('mode')) ? query.get('mode') : 'architecture';
  const root = query.get('root');
  clientRoot = root && frontendRoot(root, nodes) ? root : undefined;
  const page = query.get('page');
  pageRef = nodes.get(page)?.type === 'page' ? page : undefined;
  if (mode === 'page' && !pageRef) mode = 'frontend';
  selected = candidate && (nodes.has(candidate) || edgesByRef.has(candidate)) ? candidate : usageRef ?? (mode === 'page' ? pageRef : mode === 'frontend' ? clientRoot : scope);
  relation = edgesById.get(query.get('edge')) ?? null;
  if (relation) selected = null;
  render();
}

function storeLocation(push) {
  const query = new URLSearchParams();
  if (scope) query.set('scope', scope);
  if (usageRef) query.set('usage', usageRef);
  if (mode !== 'architecture') {
    query.set('mode', mode);
    if (clientRoot) query.set('root', clientRoot);
    if (mode === 'page' && pageRef) query.set('page', pageRef);
  }
  if (selected) query.set('node', selected);
  if (relation?.id) query.set('edge', relation.id);
  history[push ? 'pushState' : 'replaceState'](null, '', `${location.pathname}${location.search}${query.size ? `#${query}` : ''}`);
}

function openScope(ref) {
  closeStep();
  const changed = scope !== ref || Boolean(usageRef) || mode !== 'architecture';
  rememberPosition();
  mode = 'architecture';
  usageRef = null;
  scope = ref;
  selected = ref;
  relation = null;
  storeLocation(changed);
  render();
  if (mobile.matches) get('view-title').scrollIntoView({ block: 'start' });
}

function openClient(ref, page = false) {
  closeStep();
  rememberPosition();
  usageRef = null;
  const roots = frontendRoots(nodes);
  clientRoot = frontendRoot(ref, nodes) ?? (roots.length === 1 ? roots[0].ref : undefined);
  if (ref && roots.some(root => root.ref === ref)) clientRoot = ref;
  pageRef = page ? ref : undefined;
  mode = page ? 'page' : 'frontend';
  selected = ref ?? clientRoot;
  relation = null;
  storeLocation(true);
  render();
  get('view-title').focus();
}

function openHosted(ref) {
  openClient(ref);
  clientRoot = ref;
  storeLocation(false);
  render();
}

function showUsage(ref) {
  closeStep();
  rememberPosition();
  const previous = usageRef;
  if (!previous && ref) usageReturn = { selected, relation };
  usageRef = ref;
  selected = ref ?? usageReturn?.selected ?? previous;
  relation = ref ? null : usageReturn?.relation ?? null;
  if (!ref) usageReturn = undefined;
  storeLocation(true);
  render();
  get('view-title').focus();
}

function selectNode(ref) {
  closeStep();
  selected = ref;
  relation = null;
  storeLocation(false);
  updateSelection();
  updateClientSelection();
  renderInspector();
  if (mobile.matches) get('inspector').scrollIntoView({ block: 'start' });
}

function selectEdge(edge, scroll = true) {
  if (edge.id !== model.preview?.edgeId) closeStep();
  relation = edge;
  selected = null;
  storeLocation(false);
  updateSelection();
  updateClientSelection();
  renderInspector();
  if (scroll && mobile.matches) get('inspector').scrollIntoView({ block: 'start' });
}

function openReference(ref) {
  if (!usageRef && mode !== 'architecture' && frontendRoot(ref, nodes) === clientRoot && nodes.has(ref)) { selectNode(ref); return; }
  if (isComponent(ref)) openScope(ref);
  else selectNode(ref);
}

function renderNavigator() {
  const query = get('search').value.trim().toLowerCase();
  const matches = query ? model.nodes.filter(node => node.kind === 'Component' && `${node.ref} ${node.type}`.toLowerCase().includes(query)).map(node => node.ref) : model.roots;
  const list = get('components');
  list.replaceChildren();
  for (const ref of matches) {
    const link = button(undefined, () => openScope(ref), 'nav-button');
    link.title = ref;
    if (ref === scope) link.setAttribute('aria-current', 'true');
    const icon = html('span', undefined, 'symbol');
    icon.dataset.tone = nodeTone(ref);
    link.append(icon, html('span', nameOf(ref)));
    const count = nodes.get(ref).children.length;
    if (count) {
      const badge = html('span', count, 'number');
      badge.setAttribute('aria-hidden', 'true');
      link.append(badge);
    }
    list.append(link);
  }
  if (!matches.length) list.append(html('p', query ? 'No matching components' : 'No components', 'empty'));
}

async function querySnapshot(tool, args = {}) {
  if (!model.snapshot) throw new Error('No server snapshot is selected');
  const params = new URLSearchParams({ tool, args: JSON.stringify(args) });
  const response = await fetch(`/api/query?${params}`);
  if (!response.ok) throw new Error('Snapshot query failed');
  const result = await response.json();
  if (result.snapshotId !== model.snapshot?.snapshotId) throw new Error('Snapshot changed. Reload the viewer.');
  return result;
}

function showView(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => key !== 'scope' && key !== 'edgeId')) {
    throw new Error('Invalid view selection');
  }
  const { scope: target, edgeId } = input;
  if (target !== undefined && !isComponent(target)) throw new Error('Unknown component');
  const edge = edgeId === undefined ? undefined : edgesById.get(edgeId);
  if (edgeId !== undefined && !edge) throw new Error('Unknown declared edge');
  if (target !== undefined) openScope(target);
  else if (!edge) openScope(null);
  if (edge) {
    if (!scopeData().edges.includes(edge)) {
      const candidates = edge.type === 'part-of' ? [edge.target, edge.source] : [edge.source, edge.target];
      const endpoint = candidates.find(isComponent);
      if (endpoint) openScope(endpoint);
    }
    if (!scopeData().edges.includes(edge)) throw new Error('Declared edge is not visible in the selected view');
    selectEdge(edge);
  }
  return { snapshotId: model.snapshot?.snapshotId, scope, edgeId };
}

function renderScenarios() {
  const nav = get('scenario-nav');
  nav.hidden = !model.snapshot?.scenarios.length;
  if (nav.hidden) { nav.replaceChildren(); return; }
  nav.replaceChildren(html('h2', 'Scenarios'));
  for (const entry of model.snapshot.scenarios) {
    nav.append(button(entry.title, async () => {
      try {
        scenario = await querySnapshot('get_scenario', { id: entry.id });
        openScope(scenario.scope);
        if (mobile.matches) get('inspector').scrollIntoView({ block: 'start' });
      } catch {
        get('graph-status').textContent = 'Could not load the scenario';
      }
    }, 'scenario-button'));
  }
}

function renderScenario(panel) {
  if (!scenario) return;
  const section = detail(panel, 'Declared scenario');
  section.classList.add('scenario-detail');
  section.append(html('p', scenario.title), button('Close scenario', () => { scenario = null; renderInspector(); }));
  const list = html('ol', undefined, 'scenario-steps');
  for (const step of scenario.steps) {
    const item = html('li');
    const control = button(step.title, () => showView({ edgeId: step.edge.id }));
    if (relation?.id === step.edge.id) control.setAttribute('aria-current', 'step');
    item.append(control);
    if (step.condition) item.append(html('p', step.condition));
    list.append(item);
  }
  section.append(list);
}

function renderChecks(panel) {
  if (!model.snapshot) return;
  const section = detail(panel, 'Snapshot checks');
  if (!checks) {
    section.append(button('Check catalog', async () => {
      try {
        checks = await querySnapshot('run_checks');
        renderInspector();
      } catch {
        section.append(html('p', 'Could not run snapshot checks', 'warning'));
      }
    }));
    return;
  }
  section.append(html('p', checks.status === 'unknown' ? 'Unknown: catalog coverage is incomplete' : checks.status === 'fail'
    ? 'Fail: a declared edge violates a configured rule' : 'Pass: no findings in this snapshot', checks.status === 'pass' ? undefined : 'warning'));
  const list = html('ul');
  for (const finding of checks.findings) {
    const item = html('li');
    item.append(button(`${finding.target} · ${finding.rule === 'provider-imported' ? 'provider missing' : 'not imported'}`, () => selectNode(finding.target)));
    list.append(item);
  }
  for (const rule of checks.rules) {
    const item = html('li');
    if (rule.edge) item.append(button(`${rule.status}: ${rule.id}`, () => showView({ edgeId: rule.edge.id })));
    else item.textContent = `${rule.status}: ${rule.id}`;
    item.append(html('p', rule.reason));
    list.append(item);
  }
  if (checks.total > checks.findings.length) list.append(html('li', `${checks.findings.length} of ${checks.total} findings shown`));
  section.append(list);
}

function ancestors(ref) {
  const levels = [];
  for (let parent = nodes.get(ref)?.parent; parent && isComponent(parent); parent = nodes.get(parent).parent) levels.unshift(parent);
  return levels;
}

function renderBreadcrumbs() {
  const levels = scope ? [...ancestors(scope), scope] : [];
  const breadcrumbs = get('breadcrumbs');
  breadcrumbs.replaceChildren(button('Overview', () => openScope(null)));
  for (const ref of levels) {
    breadcrumbs.append(html('span', '/'));
    if (ref === scope) {
      const current = html('span', nameOf(ref));
      current.setAttribute('aria-current', 'page');
      breadcrumbs.append(current);
    } else breadcrumbs.append(button(nameOf(ref), () => openScope(ref)));
  }
  const storage = usageRef && isResource(usageRef);
  get('architecture-mode').setAttribute('aria-pressed', String(mode === 'architecture'));
  get('frontend-mode').setAttribute('aria-pressed', String(mode !== 'architecture'));
  if (!usageRef && mode !== 'architecture') {
    breadcrumbs.replaceChildren(button('Architecture', () => openScope(scope)), html('span', '/'), button('Frontend', () => openClient(clientRoot)));
    if (mode === 'page') breadcrumbs.append(html('span', '/'), html('span', nameOf(pageRef)));
    get('view-title').textContent = mode === 'page' ? `Page: ${nameOf(pageRef)}` : clientRoot ? `Frontend: ${nameOf(clientRoot)}` : 'Frontend';
    get('view-type').textContent = mode === 'page' ? 'PAGE' : 'FRONTEND';
    get('close-usage').hidden = true;
    get('open-step').hidden = true;
    return;
  }
  get('view-title').textContent = usageRef ? `${storage ? 'Storage' : 'Usage'}: ${nameOf(usageRef)}` : scope ? nameOf(scope) : 'System overview';
  get('view-type').textContent = storage ? 'STORAGE' : usageRef ? 'USAGE' : scope ? 'LLD' : 'HLD';
  get('close-usage').hidden = !usageRef;
  get('close-usage').textContent = mode === 'page' ? 'Back to page' : mode === 'frontend' ? 'Back to frontend' : 'Back to architecture';
  get('open-step').hidden = !!usageRef || !model.preview || !scopeData().edges.some(edge => edge.id === model.preview.edgeId);
}

function closeStep(restoreFocus = false) {
  if (!previewOpen) return;
  previewOpen = false;
  get('step-preview').hidden = true;
  get('step-preview').parentElement.classList.remove('has-step-preview');
  get('legend').hidden = false;
  if (restoreFocus) get('open-step').focus();
}

function openStep() {
  const edge = scopeData().edges.find(candidate => candidate.id === model.preview?.edgeId);
  if (!edge) return;
  selectEdge(edge, false);
  previewOpen = true;
  proposed = false;
  const section = get('step-preview');
  section.hidden = false;
  section.parentElement.classList.add('has-step-preview');
  get('legend').hidden = true;
  get('step-title').textContent = model.preview.title;
  renderStep();
  section.scrollTop = 0;
  get('step-title').focus();
}

function flowStage(title, value) {
  const stage = html('section', undefined, 'flow-stage');
  stage.append(html('h4', title), html('p', value));
  return stage;
}

function renderStep() {
  const preview = model.preview;
  get('step-current').setAttribute('aria-pressed', String(!proposed));
  get('step-proposed').setAttribute('aria-pressed', String(proposed));
  const content = get('step-content');
  content.replaceChildren(html('p', proposed ? 'Proposal only · Not applied' : 'Declared behavior · Not a runtime trace', 'step-status'));
  const flow = html('div', undefined, 'step-flow');
  flow.append(flowStage('Input', preview.input));
  if (proposed) {
    const change = flowStage(preview.proposal, preview.proposedPath);
    change.classList.add('proposed-stage');
    flow.append(change);
  } else {
    flow.append(flowStage('Decision', preview.decision));
    const branches = html('ul', undefined, 'flow-branches');
    for (const branch of preview.branches) {
      const item = html('li');
      item.append(flowStage(branch.title, branch.outcome));
      branches.append(item);
    }
    flow.append(branches);
  }
  flow.append(flowStage('Output', preview.output));
  content.append(flow);

  const fields = detail(content, proposed ? 'Field impact' : 'Field origins');
  const table = html('table', undefined, 'step-fields');
  const headings = html('tr');
  for (const title of proposed ? ['Field', 'Current', 'Proposed'] : ['Field', 'Current']) {
    const heading = html('th', title);
    heading.scope = 'col';
    headings.append(heading);
  }
  const head = html('thead');
  head.append(headings);
  const rows = html('tbody');
  for (const field of preview.fields) {
    const row = html('tr');
    const name = html('th');
    name.scope = 'row';
    name.append(html('code', field.name));
    row.append(name, html('td', field.current));
    if (proposed) row.append(html('td', field.proposed));
    rows.append(row);
  }
  table.append(head, rows);
  fields.append(table);
  const consumers = detail(content, 'Consumer impact');
  const source = html('a', 'Consumer query source', 'text-button');
  source.href = preview.consumerSource;
  source.target = '_blank';
  source.rel = 'noopener noreferrer';
  consumers.append(html('p', preview.consumer), source, html('p', preview.caveat, 'step-caveat'));
}

function detail(parent, title) {
  const section = html('section', undefined, 'detail-group');
  section.append(html('h4', title));
  parent.append(section);
  return section;
}

function references(parent, title, refs) {
  if (!refs.length) return;
  const list = html('ul');
  for (const ref of refs) {
    const item = html('li');
    item.append(button(nameOf(ref), () => openReference(ref)));
    list.append(item);
  }
  detail(parent, title).append(list);
}

function usageList(parent, title, edges, storage = false) {
  if (!edges.length) return;
  const list = html('ul');
  for (const edge of edges) {
    const item = html('li');
    const control = button(`${nameOf(edge.source)} · ${edge.type}`, () => selectEdge(edge));
    control.title = edge.source;
    item.append(control);
    const levels = ancestors(edge.source);
    if (levels.length) item.append(html('p', levels.map(nameOf).join(' / '), 'usage-context'));
    if (storage) item.append(html('p', edge.dataCategories?.join(', ') ?? 'Data categories not declared', 'usage-context'));
    list.append(item);
  }
  detail(parent, title).append(list);
}

function renderStorage(panel) {
  const { readers, writers } = scopeData();
  panel.append(html('h3', nameOf(usageRef)), html('p', usageRef, 'ref'));
  if (isMissing(usageRef)) renderMissingTarget(panel, usageRef);
  else if (nodes.get(usageRef).owner) panel.append(html('p', nodes.get(usageRef).owner, 'ref'));
  for (const [title, edges] of [['Readers', readers], ['Writers', writers]]) {
    if (edges.length) usageList(panel, `${title} (${new Set(edges.map(edge => edge.source)).size})`, edges, true);
    else detail(panel, `${title} (0)`).append(html('p', `No ${title.toLowerCase()} declared in this manifest.`));
  }
  renderStoragePolicy(panel, nodes.get(usageRef));
}

function renderStoragePolicy(panel, node) {
  const policy = node?.storagePolicy;
  const access = detail(panel, 'Declared access');
  access.append(html('p', 'Manifest declarations, not verified permissions.'));
  if (!policy?.access) access.append(html('p', 'No access rules declared in this manifest.'));
  else {
    const list = html('ul');
    for (const rule of policy.access) {
      const item = html('li');
      item.append(html('strong', `${rule.effect === 'allow' ? 'Allow' : 'Deny'} ${rule.action}`), html('p', rule.principal, 'ref'));
      if (rule.condition) item.append(html('p', rule.condition));
      if (rule.source) item.append(html('p', `${rule.source.path}:${rule.source.line}`, 'ref'));
      list.append(item);
    }
    access.append(list);
  }
  const retention = detail(panel, 'Declared retention');
  if (!policy?.retention) {
    retention.append(html('p', 'Retention not declared in this manifest.'));
    return;
  }
  const { mechanism, scope: covered, durationDays, source } = policy.retention;
  const metadata = html('dl');
  for (const [label, value] of [['Mechanism', mechanism], ['Scope', covered], ['Duration', durationDays === undefined ? 'Not declared' : `${durationDays} ${durationDays === 1 ? 'day' : 'days'}`]]) {
    metadata.append(html('dt', label), html('dd', value));
  }
  retention.append(metadata);
  if (source) retention.append(html('p', `${source.path}:${source.line}`, 'ref'));
}

function renderUsage(panel) {
  const { direct, bindings, count } = scopeData();
  panel.append(html('h3', nameOf(usageRef)), html('p', usageRef, 'ref'));
  panel.append(html('p', `${count} distinct ${count === 1 ? 'consumer' : 'consumers'} in this manifest`));
  if (!count) panel.append(html('p', 'No incoming usage declared.'));
  usageList(panel, 'Direct relationships', direct);
  for (const { provision, consumers } of bindings) {
    const group = detail(panel, `Via ${nameOf(provision.target)}`);
    group.append(html('p', provision.target, 'ref'));
    usageList(group, 'Declared consumers', consumers);
  }
}

function renderInspector() {
  const panel = get('inspector');
  const heading = html('div', undefined, 'section-heading');
  const focusedUsage = usageRef && selected === usageRef && !relation;
  heading.append(html('h2', 'Inspector'), html('span', relation ? 'RELATION' : focusedUsage ? (isResource(usageRef) ? 'STORAGE' : 'USAGE') : selected ? 'ENTITY' : 'CATALOG', 'badge'));
  panel.replaceChildren(heading);
  if (focusedUsage) {
    if (isResource(usageRef)) renderStorage(panel);
    else renderUsage(panel);
    return;
  }
  if (!usageRef) renderScenario(panel);
  if (relation) {
    const api = relation.type.startsWith('via ') ? relation.type.slice(4) : relation.target;
    panel.append(html('h3', relation.type.startsWith('via ') ? 'API binding' : relation.type));
    if (relation.evidenceIds?.length) panel.append(html('p', `Aggregated relation · ${relation.evidenceIds.length} supporting declarations. Not a direct call by the parent.`));
    else panel.append(html('p', 'Declared'));
    if (relation.description) panel.append(html('p', relation.description));
    references(panel, 'Endpoints', [relation.source, relation.target]);
    if (relation.type === 'reads' || relation.type === 'writes') {
      detail(panel, 'Declared data categories').append(html('p', relation.dataCategories?.join(', ') ?? 'Not declared in this manifest'));
    }
    renderOperations(panel, relation);
    renderConsumerDetails(panel, relation);
    if (isMissing(relation.target) && !contracts.has(api)) renderMissingTarget(panel, relation.target);
    renderContract(panel, contracts.get(api));
    if (relation.sourceLocation) {
      const declaration = detail(panel, 'Declaration source');
      const node = nodes.get(relation.source);
      if (node?.repository) declaration.append(html('p', `${node.repository} @ ${node.revision}${node.workingTree ? ' (local annotations)' : ''}`, 'ref'));
      declaration.append(html('p', `${relation.sourceLocation.path}:${relation.sourceLocation.line}`, 'ref'));
    }
    if (relation.evidenceIds?.length) {
      const section = detail(panel, 'Supporting declarations');
      for (const id of relation.evidenceIds) {
        const edge = edgesById.get(id);
        if (edge) section.append(button(`${nameOf(edge.source)} · ${edge.type} · ${nameOf(edge.target)}`, () => mode === 'frontend' ? revealClientEdge(edge) : showView({ edgeId: id })));
      }
    }
    return;
  }
  const node = nodes.get(selected);
  if (!selected) {
    if (!model.loaded) {
      panel.append(html('h3', 'No manifest open'));
      return;
    }
    panel.append(html('h3', 'Declared architecture'));
    const connected = contracts.size ? [...contracts.values()].filter(contract => contract.status === 'resolved').length : 0;
    panel.append(html('p', `${model.roots.length} top-level components · ${connected} resolved API contracts`));
    if (model.snapshot) panel.append(html('p', `Snapshot ${model.snapshot.snapshotId.slice(0, 12)} · ${model.snapshot.repositories.length} repositories`, 'ref'));
    references(panel, 'Unresolved references', [...edgesByRef.keys()].filter(isMissing).sort());
    renderChecks(panel);
    return;
  }
  panel.append(html('h3', nameOf(selected)), html('p', selected, 'ref'));
  if (!node && !contracts.has(selected)) renderMissingTarget(panel, selected);
  if (node?.description) panel.append(html('p', node.description));
  if (node?.type === 'page' && mode !== 'page') panel.append(button('Open page view', () => openClient(node.ref, true), 'usage-action'));
  if (node && frontendRoot(node.ref, nodes) && mode === 'architecture') panel.append(button('Open frontend', () => openClient(node.ref), 'usage-action'));
  if (node && mode === 'frontend' && ['website', 'microfrontend', 'page'].includes(node.type) && !frontendData().visible.has(node.ref)) {
    panel.append(button('Open separate frontend branch', () => openHosted(node.ref), 'usage-action'));
  }
  if (projectUsage && isComponent(selected)) {
    const ref = selected;
    panel.append(button('Who uses this component?', () => showUsage(ref), 'usage-action'));
  }
  if (projectStorage && isResource(selected)) {
    const ref = selected;
    panel.append(button('Who reads or writes?', () => showUsage(ref), 'usage-action'));
  }
  if (isComponent(selected) && scope !== selected) {
    const ref = selected;
    panel.append(button('Open component →', () => openScope(ref), 'primary'));
  }
  if (node) {
    references(panel, 'Inside', node.children);
    const metadata = html('dl');
    for (const [label, value] of [['Type', node.type ?? node.kind], ['Owner', node.owner], ['Repository', node.repository], ['Revision', node.revision && `${node.revision}${node.workingTree ? ' (local annotations)' : ''}`], ['Source', `${node.source.path}:${node.source.line}`]]) {
      if (value) metadata.append(html('dt', label), html('dd', value));
    }
    detail(panel, 'Declaration').append(metadata);
  }
  if (projectStorage && isResource(selected)) renderStoragePolicy(panel, node);
  const incident = (edgesByRef.get(selected) ?? []).filter(edge => edge.type !== 'part-of');
  for (const edge of incident) {
    if (edge.target === selected) renderConsumerDetails(panel, edge, true);
  }
  for (const [title, connections] of [
    ['Incoming connections', incident.filter(edge => edge.target === selected && edge.source !== selected)],
    ['Outgoing connections', incident.filter(edge => edge.source === selected)],
  ]) {
    if (!connections.length) continue;
    const list = html('ul');
    for (const edge of connections) {
      const other = edge.source === selected ? edge.target : edge.source;
      const item = html('li');
      item.append(button(`${edge.type} · ${nameOf(other)}`, () => selectEdge(edge)));
      list.append(item);
    }
    detail(panel, `${title} (${connections.length})`).append(list);
  }
  if (isComponent(selected)) {
    const consumers = incident.filter(edge => edge.source === selected && edge.type === 'provides')
      .flatMap(edge => contracts.get(edge.target)?.consumers ?? []).filter(ref => ref !== selected);
    const unique = [...new Set(consumers)];
    references(panel, `Consumers via provided APIs (${unique.length})`, unique);
  }
  renderContract(panel, contracts.get(selected));
}

function renderOperations(panel, edge) {
  if (edge.type !== 'calls') return;
  const section = detail(panel, 'Request and response');
  if (!edge.operations?.length) {
    section.append(html('p', 'Operation details not declared in this manifest.'));
    return;
  }
  for (const [index, operation] of edge.operations.entries()) {
    const disclosure = html('details', undefined, 'operation');
    disclosure.open = index === 0;
    disclosure.append(html('summary', operation.name));
    for (const [label, direction, message] of [
      ['Request', `${nameOf(edge.source)} → ${nameOf(edge.target)}`, operation.request],
      ['Response', `${nameOf(edge.target)} → ${nameOf(edge.source)}`, operation.response],
    ]) {
      const card = detail(disclosure, label);
      if (!message) { card.append(html('p', 'Not declared')); continue; }
      card.append(html('p', direction, 'operation-direction'));
      const fields = html('dl');
      for (const [name, value] of [['Type', message.type], ['Format', message.format],
        ['Schema fields listed', message.schemaFields?.join(', ')],
        [label === 'Request' ? 'Sent fields listed' : 'Selected fields listed', message.selectedFields?.join(', ')],
        ['Used fields listed', message.usedFields?.join(', ') ?? (label === 'Response' ? 'Not declared' : undefined)]]) {
        if (value) fields.append(html('dt', name), html('dd', value));
      }
      card.append(fields);
    }
    if (operation.source) disclosure.append(html('p', `${operation.source.path}:${operation.source.line}`, 'ref'));
    section.append(disclosure);
  }
}

function renderMissingTarget(panel, ref) {
  const label = ref.startsWith('resource:') ? 'Resource' : 'Target';
  panel.append(html('p', `${label} entry not imported into this snapshot. This does not indicate a runtime failure.`, 'warning'));
}

function renderConsumerDetails(panel, edge, showCaller = false) {
  const details = edge.consumerDetails;
  if (!details) return;
  const section = detail(panel, 'Known from consumer code');
  if (showCaller) section.append(html('p', `${nameOf(edge.source)} · ${edge.type}`));
  const metadata = html('dl');
  for (const [label, value] of [['Operation', details.operation], ['Input', details.input], ['Returns', details.output],
    ['Condition', details.condition], ['Fallback', details.fallback]]) {
    if (value) metadata.append(html('dt', label), html('dd', value));
  }
  section.append(metadata);
  if (details.example) {
    const example = html('details', undefined, 'definition');
    example.append(html('summary', 'Synthetic response excerpt'), html('pre', details.example, 'response-excerpt'));
    section.append(example);
  }
  const sources = html('ul');
  for (const source of details.sources) {
    const item = html('li');
    const link = html('a', source.label, 'text-button');
    const path = source.path.split('/').map(encodeURIComponent).join('/');
    link.href = `https://github.com/${source.repository}/blob/${source.revision}/${path}#L${source.line}`;
    link.title = `${source.repository} · ${source.path}:${source.line}`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    item.append(link);
    sources.append(item);
  }
  detail(section, 'Source references').append(sources);
  const contract = contracts.get(edge.target);
  if (isMissing(edge.target) || contract && contract.status !== 'resolved') {
    detail(section, 'What is missing').append(html('p', details.missing));
  }
}

function renderContract(panel, contract) {
  if (!contract) return;
  const body = detail(panel, 'Contract');
  body.append(html('p', contract.api, 'ref'));
  if (contract.status !== 'resolved') body.append(html('p', contract.status === 'missing-api'
    ? 'API entry not imported into this snapshot. This does not indicate a runtime failure.'
    : 'API entry imported, but its provider is not in this snapshot.', 'warning'));
  references(body, 'Providers', contract.providers);
  references(body, 'Consumers', contract.consumers);
  const definition = nodes.get(contract.api)?.definition;
  if (definition) {
    const disclosure = html('details', undefined, 'definition');
    disclosure.append(html('summary', 'API definition'), html('pre', definition));
    body.append(disclosure);
  }
}

function activate(element, select, open) {
  element.addEventListener('click', select);
  if (open) element.addEventListener('dblclick', open);
  element.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    if (event.key === 'Enter' && open) open();
    else select();
  });
}

function wrapName(name) {
  if (name.length < 22) return [name];
  const breakAt = Math.max(name.lastIndexOf('-', 20), name.lastIndexOf(' ', 20));
  const first = breakAt > 7 ? breakAt + 1 : 20;
  const rest = name.slice(first).trim();
  return [name.slice(0, first).trim(), rest.length > 21 ? `${rest.slice(0, 20)}…` : rest];
}

function drawNode(ref, position) {
  const node = nodes.get(ref);
  const name = nameOf(ref);
  const group = shape('g', {
    class: `graph-node${(usageRef ?? scope) === ref ? ' is-scope' : ''}${node ? '' : ' is-unresolved'}`,
    transform: `translate(${position.x},${position.y})`, tabindex: 0, role: 'button', 'aria-label': `${name}${node ? '' : ' (unresolved)'}`,
    'data-tone': nodeTone(ref),
  });
  group.append(shape('title', {}, `${ref}${node ? '' : ' (unresolved)'}`));
  group.append(shape('rect', { class: 'node-body', width: nodeWidth, height: nodeHeight, rx: 7 }));
  group.append(shape('rect', { class: 'node-mark', x: 12, y: 11, width: 9, height: 9, rx: 2 }));
  const kind = node ? node.type ?? node.kind : `${ref.split(':')[0]} · unresolved`;
  group.append(shape('text', { class: 'node-kind', x: 27, y: 19 }, kind.length > 24 ? `${kind.slice(0, 23)}…` : kind));
  const [first, second] = wrapName(name);
  group.append(shape('text', { class: 'node-name', x: 12, y: second ? 40 : 48 }, first));
  if (second) group.append(shape('text', { class: 'node-name', x: 12, y: 57 }, second));
  if (node?.children.length) {
    group.append(shape('rect', { class: 'node-count-bg', x: 151, y: 8, width: 23, height: 15, rx: 3 }));
    group.append(shape('text', { class: 'node-count', x: 162, y: 19, 'text-anchor': 'middle' }, node.children.length));
  }
  activate(group, () => selectNode(ref), isComponent(ref) && ref !== scope ? () => openScope(ref) : undefined);
  shapes.set(ref, group);
  return group;
}

function drawEdge(edge, index, offset) {
  const geometry = routeEdge(layout, edge, mobile.matches, index, offset);
  const missing = isMissing(edge.source) || isMissing(edge.target);
  const tone = edgeTone(edge);
  const title = edge.type.startsWith('via ') ? `via ${edge.type.split('/').at(-1)}` : edge.type;
  const display = mobile.matches && edge.type.startsWith('via ') ? 'API' : title.length > 24 ? `${title.slice(0, 23)}…` : title;
  const width = display.length * 5.6 + 13;
  const group = shape('g', { class: `graph-edge${missing ? ' is-unresolved' : ''}`, role: 'button', tabindex: 0,
    'aria-label': `${nameOf(edge.source)} ${title} ${nameOf(edge.target)}`, 'data-tone': tone });
  group.append(shape('title', {}, edge.description ?? `${edge.source} ${edge.type} ${edge.target}`));
  group.append(shape('path', { class: 'edge-hit', d: geometry.path }));
  group.append(shape('path', { class: 'edge-path', d: geometry.path, 'marker-end': `url(#arrow-${missing ? 'amber' : tone})` }));
  group.append(shape('rect', { class: 'edge-pill', x: geometry.x - width / 2, y: geometry.y - 11, width, height: 17, rx: 4 }));
  group.append(shape('text', { class: 'edge-label', x: geometry.x, y: geometry.y + 1, 'text-anchor': 'middle' }, display));
  activate(group, () => selectEdge(edge));
  shapes.set(edge, group);
  return group;
}

function renderGraph() {
  const { members, edges } = scopeData();
  const storage = usageRef && isResource(usageRef);
  layout = layoutGraph(members, edges, mobile.matches, usageRef ? undefined : scope, storage ? usageRef : undefined);
  const parallel = new Set();
  if (storage) {
    const readers = new Set(edges.filter(edge => edge.type === 'reads').map(edge => edge.source));
    for (const edge of edges) if (edge.type === 'writes' && readers.has(edge.source)) parallel.add(edge.source);
  }
  shapes.clear();
  const defs = shape('defs', {});
  for (const [tone, color] of Object.entries({ blue: '#466aa5', teal: '#537e75', muted: '#74898a', amber: '#9b6a32' })) {
    const marker = shape('marker', { id: `arrow-${tone}`, viewBox: '0 0 9 9', refX: 8, refY: 4.5, markerWidth: 6, markerHeight: 6, orient: 'auto' });
    marker.append(shape('path', { d: 'M0 0L9 4.5L0 9z', fill: color }));
    defs.append(marker);
  }
  svg.replaceChildren(defs, ...edges.map((edge, index) => drawEdge(edge, index, parallel.has(edge.source) ? (edge.type === 'reads' ? -13 : 13) : 0)),
    ...members.map(ref => drawNode(ref, layout.positions.get(ref))));
  get('graph-status').textContent = members.length || !model.loaded ? '' : 'No components in this catalog';
  const legend = get('legend');
  legend.replaceChildren();
  for (const [label, tone, show] of [
    [scope ? 'API connection' : 'API binding', 'blue', edges.some(edge => edgeTone(edge) === 'blue')],
    ['Declared relation', 'teal', edges.some(edge => edgeTone(edge) === 'teal')],
    ['Containment / dependency', 'muted', edges.some(edge => edgeTone(edge) === 'muted')],
    ['Unresolved', 'amber', members.some(isMissing)],
  ]) {
    if (!show) continue;
    const item = html('span', label);
    const sample = html('i');
    sample.dataset.tone = tone;
    item.prepend(sample);
    legend.append(item);
  }
  fit();
  updateSelection();
}

function updateSelection() {
  const nearby = mode === 'frontend' && selected ? new Set((edgesByRef.get(selected) ?? []).flatMap(edge => [edge, edge.source, edge.target])) : new Set();
  for (const [key, element] of shapes) {
    element.setAttribute('aria-pressed', String(key === selected || key === relation || Boolean(relation?.id && key?.id === relation.id)));
    element.classList.toggle('is-related', nearby.has(key));
  }
}

function applyCamera() {
  svg.setAttribute('viewBox', `${camera.x} ${camera.y} ${camera.width} ${camera.height}`);
  get('scale').textContent = `${Math.round(layout.width * 100 / camera.width)}%`;
}

function fit() {
  if (!layout) return;
  camera = { x: 0, y: 0, width: layout.width, height: layout.height };
  applyCamera();
}

function zoom(factor, point) {
  if (!camera) return;
  const width = camera.width * factor;
  if (width < layout.width / 3.5 || width > layout.width * 2.5) return;
  const center = point ?? { x: camera.x + camera.width / 2, y: camera.y + camera.height / 2 };
  camera = { x: center.x + (camera.x - center.x) * factor, y: center.y + (camera.y - center.y) * factor, width, height: camera.height * factor };
  applyCamera();
}

function graphPoint(event) {
  return new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM().inverse());
}

function revealClientEdge(edge) {
  for (const ref of [...ancestors(edge.source), ...ancestors(edge.target)]) settings().collapsed.delete(ref);
  selectEdge(edge, false);
  render();
}

function updateClientSelection() {
  for (const control of get('frontend-panel').querySelectorAll('[data-client-ref], [data-client-edge]')) {
    control.setAttribute('aria-pressed', String(control.dataset.clientRef === selected || Boolean(relation?.id && control.dataset.clientEdge === relation.id)));
  }
}

function clientEdgeButton(edge) {
  const operations = edge.operations?.map(operation => operation.name).join(', ');
  const count = edge.evidenceIds ? ` · ${edge.evidenceIds.length} declarations` : '';
  const control = button(`${edge.type} · ${nameOf(edge.target)}${operations ? ` · ${operations}` : ''}${count}`, () => selectEdge(edge));
  control.title = `${edge.source} → ${edge.target}`;
  if (edge.id) control.dataset.clientEdge = edge.id;
  return control;
}

function renderPage(panel) {
  const page = nodes.get(pageRef);
  panel.append(html('p', page.description), html('p', page.owner, 'ref'));
  const blocks = pageBlocks(pageRef, nodes, edgesByRef);
  if (!blocks.length) panel.append(html('p', 'No functional blocks declared for this page.', 'empty'));
  const grid = html('div', undefined, 'page-blocks');
  for (const { node, edges } of blocks) {
    const card = html('article', undefined, 'page-block');
    const title = button(node.name, () => selectNode(node.ref));
    title.dataset.clientRef = node.ref;
    const heading = html('h3');
    heading.append(title);
    card.append(heading, html('p', node.description), html('p', node.owner ?? 'Owner unknown', 'ref'));
    const relations = html('ul');
    for (const edge of edges) {
      const item = html('li');
      item.append(clientEdgeButton(edge));
      for (const operation of edge.operations ?? []) {
        const fields = ['request', 'response'].flatMap(direction => (operation[direction]?.usedFields ?? []).map(field => `${direction}.${field}`));
        item.append(html('p', fields.length ? `Used: ${fields.join(', ')}` : 'Used fields not declared'));
      }
      if (edge.type === 'calls' && !edge.operations?.length) item.append(html('p', 'Operation and fields not declared'));
      relations.append(item);
    }
    if (edges.length > 4) {
      const disclosure = html('details'); disclosure.open = true;
      disclosure.append(html('summary', `${edges.length} connections`), relations); card.append(disclosure);
    } else card.append(relations);
    grid.append(card);
  }
  panel.append(grid);
  const shell = nodes.get(clientRoot)?.type === 'website' ? clientRoot : undefined;
  const shared = (edgesByRef.get(shell) ?? []).filter(edge => edge.source === shell && edge.type === 'uses');
  if (shared.length) detail(panel, 'Application shell dependencies').append(...shared.map(clientEdgeButton));
}

function renderFrontend(panel) {
  const roots = frontendRoots(nodes);
  const controls = html('div', undefined, 'client-controls');
  const choose = html('select');
  choose.setAttribute('aria-label', 'Frontend root');
  const options = [...roots];
  if (clientRoot && !options.some(node => node.ref === clientRoot)) options.push(nodes.get(clientRoot));
  choose.append(html('option', 'Choose an application'));
  choose.options[0].value = '';
  for (const root of options) {
    const option = html('option', `${root.name} · ${root.ref}`);
    option.value = root.ref;
    choose.append(option);
  }
  choose.value = clientRoot ?? '';
  choose.addEventListener('change', () => choose.value && (frontendRoot(choose.value, nodes) === choose.value ? openClient(choose.value) : openHosted(choose.value)));
  controls.append(choose);
  panel.append(controls);
  if (!clientRoot) {
    panel.append(html('p', roots.length ? 'Select an application, microfrontend or page.' : 'No website, microfrontend or page in this manifest.', 'empty'));
    return;
  }
  const prefs = settings();
  const data = frontendData();
  const rerender = () => { prefs.scroll = panel.scrollTop; prefs.camera = undefined; render(); };
  controls.append(button('Expand all', () => { prefs.collapsed.clear(); rerender(); }));
  controls.append(button('Collapse groups', () => { prefs.collapsed = new Set(data.rows.filter(row => row.branch && row.node.ref !== clientRoot).map(row => row.node.ref)); rerender(); }));
  controls.append(button(prefs.diagram ? 'Show list' : 'Show diagram', () => {
    rememberPosition(); prefs.diagram = !prefs.diagram; render(); get('view-title').focus();
  }));
  const layer = html('select');
  layer.setAttribute('aria-label', 'Frontend dependencies');
  for (const [value, label] of [['all', 'All dependencies'], ['shared', 'Shared dependencies'], ['contracts', 'API and event connections'], ['infrastructure', 'Infrastructure']]) {
    const option = html('option', label); option.value = value; layer.append(option);
  }
  layer.value = prefs.layer;
  layer.addEventListener('change', () => { prefs.layer = layer.value; rerender(); });
  controls.append(layer);
  if (prefs.diagram) return;
  const groups = html('div', undefined, 'client-groups');
  const tree = detail(groups, 'Logical composition');
  for (const { node, depth, branch } of data.rows) {
    const row = html('div', undefined, 'client-row');
    row.classList.add(`depth-${Math.min(depth, 4)}`);
    if (branch) {
      const toggle = button(prefs.collapsed.has(node.ref) ? '+' : '−', () => {
        if (prefs.collapsed.has(node.ref)) prefs.collapsed.delete(node.ref); else prefs.collapsed.add(node.ref);
        rerender();
        [...panel.querySelectorAll('[data-branch]')].find(control => control.dataset.branch === node.ref)?.focus();
      });
      toggle.dataset.branch = node.ref;
      toggle.setAttribute('aria-expanded', String(!prefs.collapsed.has(node.ref)));
      toggle.setAttribute('aria-label', `Toggle ${node.name}`);
      row.append(toggle);
    }
    const select = button(node.name, () => selectNode(node.ref));
    select.title = node.ref; select.dataset.clientRef = node.ref;
    row.append(select, html('small', node.type));
    if (node.type === 'page') row.append(button('Open page view', () => openClient(node.ref, true)));
    tree.append(row);
  }
  if (data.visible.size > data.rows.length) tree.append(html('p', `${data.visible.size - data.rows.length} components hidden in collapsed branches.`, 'empty'));
  const relations = html('div');
  for (const [kind, label] of [['structure', 'Hosted branches'], ['shared', 'Shared state and libraries'], ['infrastructure', 'Other dependencies'], ['contracts', 'Contracts and providers']]) {
    const edges = data.edges.filter(edge => edge.type !== 'part-of' && layerOf(edge, nodes.get(edge.target)) === kind);
    if (!edges.length) continue;
    const group = detail(relations, label);
    const list = html('ul');
    for (const edge of edges) {
      const item = html('li');
      const source = button(nameOf(edge.source), () => selectNode(edge.source)); source.dataset.clientRef = edge.source;
      item.append(source, clientEdgeButton(edge));
      if (edge.type === 'hosts' && !data.visible.has(edge.target) && frontendRoot(edge.target, nodes)) item.append(button('Open branch', () => openHosted(edge.target)));
      if (isMissing(edge.target)) item.append(html('small', 'Unresolved'));
      list.append(item);
    }
    group.append(list);
  }
  groups.append(relations);
  panel.append(groups);
}

function render() {
  const client = !usageRef && mode !== 'architecture';
  const diagram = client && mode === 'frontend' && clientRoot && settings().diagram;
  const panel = get('frontend-panel');
  panel.hidden = !client;
  panel.classList.toggle('client-diagram', Boolean(diagram));
  panel.replaceChildren();
  const graphVisible = model.loaded && (!client || diagram);
  get('graph').toggleAttribute('hidden', !graphVisible);
  get('canvas-controls').hidden = !graphVisible;
  get('legend').hidden = client && !diagram;
  renderNavigator();
  renderBreadcrumbs();
  if (client) {
    if (mode === 'page') renderPage(panel); else renderFrontend(panel);
    if (mode === 'frontend' && clientRoot && !diagram) panel.scrollTop = settings().scroll;
    updateClientSelection();
  }
  if (!client || diagram) {
    renderGraph();
    const saved = diagram ? settings().camera : !usageRef && architectureCamera?.scope === scope ? architectureCamera.camera : undefined;
    if (saved) { camera = { ...saved }; applyCamera(); }
  } else get('graph-status').textContent = '';
  renderInspector();
}

function installCatalog(catalog) {
  closeStep();
  model = catalog;
  clientSettings = new Map();
  architectureCamera = undefined;
  usageReturn = undefined;
  scenario = null;
  checks = null;
  nodes = new Map(model.nodes.map(node => [node.ref, node]));
  contracts = new Map(model.contracts.map(contract => [contract.api, contract]));
  edgesById = new Map(model.edges.map(edge => [edge.id, edge]));
  edgesByRef = new Map();
  for (const edge of model.edges) {
    for (const ref of new Set([edge.source, edge.target])) {
      const related = edgesByRef.get(ref) ?? [];
      related.push(edge);
      edgesByRef.set(ref, related);
    }
  }
  get('root-count').textContent = model.roots.length;
  get('catalog-count').textContent = model.loaded ? `${model.nodes.length} entities` : '';
  renderScenarios();
  currentLocation();
  get('architecture-mode').disabled = false;
  get('frontend-mode').disabled = false;
}

get('open-catalog').addEventListener('click', () => get('catalog-file').click());
get('catalog-file').addEventListener('change', async event => {
  const input = event.currentTarget;
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  const error = get('catalog-error');
  error.hidden = true;
  get('open-catalog').disabled = true;
  try {
    if (file.size > 16 * 1024 * 1024) throw new Error('Catalog exceeds 16 MiB');
    let catalog;
    if (staticCatalog) catalog = await staticCatalog.parse(await file.text());
    else {
      const response = await fetch('./api/open-catalog', { method: 'POST', headers: { 'Content-Type': 'application/yaml' }, body: file });
      if (!response.ok) throw new Error(await response.text() || 'Could not open the manifest');
      catalog = await response.json();
    }
    history.replaceState(null, '', `${location.pathname}${location.search}`);
    get('search').value = '';
    installCatalog(catalog);
  } catch (failure) {
    error.textContent = failure.message;
    error.hidden = false;
  } finally {
    get('open-catalog').disabled = false;
  }
});

get('search').addEventListener('input', () => { if (model) renderNavigator(); });
get('architecture-mode').addEventListener('click', () => openScope(scope));
get('frontend-mode').addEventListener('click', () => openClient(selected ?? scope ?? clientRoot));
get('open-step').addEventListener('click', openStep);
get('close-usage').addEventListener('click', () => showUsage(null));
get('close-step').addEventListener('click', () => closeStep(true));
get('step-current').addEventListener('click', () => { proposed = false; renderStep(); });
get('step-proposed').addEventListener('click', () => { proposed = true; renderStep(); });
get('step-preview').addEventListener('keydown', event => { if (event.key === 'Escape') closeStep(true); });
get('fit').addEventListener('click', fit);
get('zoom-in').addEventListener('click', () => zoom(0.8));
get('zoom-out').addEventListener('click', () => zoom(1.25));
svg.addEventListener('wheel', event => {
  if (!camera || (mobile.matches && !event.ctrlKey)) return;
  event.preventDefault();
  zoom(event.deltaY > 0 ? 1.13 : 0.885, graphPoint(event));
}, { passive: false });
svg.addEventListener('pointerdown', event => {
  if (!camera || event.target !== svg || event.button !== 0) return;
  drag = { id: event.pointerId, point: graphPoint(event) };
  svg.setPointerCapture(event.pointerId);
  svg.classList.add('is-panning');
});
svg.addEventListener('pointermove', event => {
  if (drag?.id !== event.pointerId) return;
  const point = graphPoint(event);
  camera.x += drag.point.x - point.x;
  camera.y += drag.point.y - point.y;
  applyCamera();
});
svg.addEventListener('lostpointercapture', () => { drag = null; svg.classList.remove('is-panning'); });
mobile.addEventListener('change', () => { if (model) render(); });
addEventListener('popstate', () => { if (model) currentLocation(); });
addEventListener('hashchange', () => { if (model) currentLocation(); });

try {
  const startup = document.querySelector('meta[name="default-manifest"]');
  let initial;
  if (startup) {
    staticCatalog = await import('./static-catalog.js');
    initial = { loaded: false, usageAvailable: true, nodes: [], edges: [], contracts: [], roots: [], overview: [] };
    try {
      const parameter = new URLSearchParams(location.search).get('manifest');
      const path = parameter ?? startup.content;
      if (path) initial = await staticCatalog.open(path, location.href);
    } catch (failure) {
      const error = get('catalog-error');
      error.textContent = failure.message;
      error.hidden = false;
    }
  } else {
    const response = await fetch('./api/catalog');
    if (!response.ok) throw new Error('Catalog unavailable');
    initial = await response.json();
  }
  if (initial.usageAvailable) ({ projectStorage, projectUsage } = await import('./usage.js'));
  get('open-catalog').hidden = initial.loaded === undefined;
  installCatalog(initial.loaded === undefined ? { ...initial, loaded: true } : initial);
  if (model.tools) {
    const available = await registerTools(document.modelContext ?? navigator.modelContext, model.tools, querySnapshot, showView);
    get('catalog-count').textContent += available ? ' · WebMCP ready' : ' · WebMCP unavailable';
  }
} catch {
  get('graph-status').textContent = 'Could not load the catalog';
} finally {
  get('open-catalog').disabled = false;
}