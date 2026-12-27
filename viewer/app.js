import { connectionPorts, journeyFrame, layoutGraph, nodeHeight, nodeWidth, routeEdge } from './layout.js';
import { registerTools } from './webmcp.js';
import { frontendRoot, frontendRoots, frontendTree, layerOf, pageBlocks, projectFrontend } from './frontend.js';
import { distanceFrom, fingerprint, readLocal, readSiteFile, searchCatalog, searchIndex, validateJourneys, viewStore } from './research.js';
import { analysisPanel } from './analysis-panel.js';
import { demoColumns, renderOverview, renderPresentation, renderMockup, renderSourceStory } from './demo.js';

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
let pageScroll = new Map();
let architectureCamera;
let usageReturn;
let journeys = [];
let journeyStep = 0;
let journeyReturn;
let focusedOperation;
let loadVersion = 0;
let journeyError;
let locationNotice;
let savedViews;
let searchEntries = [];
let searchLimit = 120;
let filters = {};
let researchOpen = false;
let viewsOpen = false;
let demo;
let overview = false;
let present = false;
let technical = false;
let presentationMove;
let exploredCamera;
let mockup = false;
let sourceStory;
let demoQuestion;
let tour = false;
let impactContext = {};
const businessView = () => present && !technical && activeDemo() && scenario?.id === demo.presentation.journey;
function tourPreview() {
  const block = demo.stories[0].ref;
  const { root, page } = demo.previews.find(item => item.blocks.some(entry => entry.ref === block));
  navigateDemo({ mode: 'page', root, page, node: block, preview: 'ui', tour: 1 });
}
let loadingDemo = false;
const currentMockup = () => activeDemo() && demo.previews.find(item => item.page === (scenario?.scope ?? pageRef));
const activeDemo = () => demo && !model?.localImport && model?.catalogId === demo.catalogId && !new URLSearchParams(location.search).has('manifest');
const demoHome = () => activeDemo() && (!location.hash || new URLSearchParams(location.hash.slice(1)).has('overview'));
function navigateDemo(route) {
  history.pushState(null, '', `${location.pathname}${location.search}#${new URLSearchParams(route)}`);
  currentLocation();
  if (overview) get('demo-overview').querySelector('h2')?.focus();
  else if (present) get('presentation').querySelector('h3')?.focus();
  else get('view-title').focus();
}
const filterKeys = ['system', 'owner', 'area', 'entity', 'edgeType', 'infra', 'direction', 'depth'];
const analysis = analysisPanel({ html, button, detail, model: () => model, refresh() {
  if (!loadingDemo || model.localImport) storeLocation(false);
  render();
}, navigation: openAnalysisDeclaration });

function openAnalysisDeclaration(ref, edge) {
  const page = ancestors(ref).findLast(parent => nodes.get(parent)?.type === 'page');
  if (page) {
    openClient(page, true);
    if (edge) selectEdge(edge); else selectNode(ref);
  } else revealResult({ ref, edge });
}

function openAnalysis(next, subject) {
  tour = false;
  sourceStory = undefined;
  demoQuestion = undefined;
  rememberPosition();
  if (next === 'impact') {
    storeLocation(true);
    analysis.openImpact(subject);
  }
  else analysis.open(next);
  get('view-title').focus();
}

function matchesFilters() {
  if (!Object.keys(filters).length) return () => true;
  const focus = selected ?? relation?.source ?? scope ?? clientRoot;
  const direction = filters.direction?.[0];
  const bounded = filters.depth?.[0] || direction;
  const distances = focus && bounded ? distanceFrom(focus, edgesByRef, Number(filters.depth?.[0] ?? 1), direction) : null;
  const includes = (key, value) => !filters[key]?.length || filters[key].includes(value);
  return (ref, edge) => {
    const node = nodes.get(ref);
    const area = filters.area ? frontendRoot(ref, nodes) ? 'Client' : isComponent(ref) ? 'Server or unclassified' : 'Contract or resource' : '';
    return includes('system', node?.system ?? 'Unknown') && includes('owner', node?.owner ?? 'Unknown') &&
      includes('entity', node?.type ?? node?.kind ?? 'Unresolved') && includes('area', area) && (!distances || distances.has(ref)) &&
      (!edge || (includes('edgeType', edge.type) && includes('infra', layerOf(edge, nodes.get(edge.target)) === 'infrastructure' ? 'Infrastructure' : 'Other') &&
        (!focus || !direction || (direction === 'incoming' ? edge.source !== focus : edge.target !== focus))));
  };
}

function filtered(data) {
  if (!Object.keys(filters).length || scenario) return data;
  const matches = matchesFilters();
  const active = new Set(data.members.filter(ref => matches(ref)));
  const context = new Set([scope, usageRef, clientRoot, pageRef]);
  const edges = data.edges.filter(edge => {
    const declarations = edge.evidenceIds ? edge.evidenceIds.map(id => edgesById.get(id)).filter(Boolean) : [edge];
    const subject = filters.direction?.[0] === 'incoming' ? 'target' : 'source';
    return declarations.some(declaration => matches(declaration[subject], declaration));
  });
  for (const edge of edges) { context.add(edge.source); context.add(edge.target); }
  if (data.rows) {
    const visible = new Set(data.rows.map(row => row.node.ref));
    for (const ref of [...active, ...context]) if (visible.has(ref)) {
      for (const parent of ancestors(ref)) if (visible.has(parent)) context.add(parent);
    }
  }
  const members = data.members.filter(ref => active.has(ref) || context.has(ref));
  return { ...data, edges, members, hidden: data.members.length - members.length, context: new Set(members.filter(ref => !active.has(ref))) };
}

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
  if (usageRef || analysis.mode) return;
  if (mode === 'architecture') architectureCamera = { scope, camera: camera && { ...camera } };
  if (mode === 'frontend' && clientRoot) {
    if (settings().diagram) settings().camera = camera && { ...camera };
    else settings().scroll = get('frontend-panel').scrollTop;
  }
  if (mode === 'page' && pageRef && !get('frontend-panel').hidden) pageScroll.set(pageRef, get('frontend-panel').scrollTop);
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
const displayName = name => activeDemo() ? name.split('-').map(word => ({ api: 'API', crm: 'CRM', sms: 'SMS', db: 'DB', ui: 'UI' })[word] ?? word.charAt(0).toUpperCase() + word.slice(1)).join(' ') : name;
const isComponent = ref => nodes.get(ref)?.kind === 'Component';
const isResource = ref => typeof ref === 'string' && ref.startsWith('resource:') && (nodes.has(ref) || edgesByRef.has(ref));
const isMissing = ref => !nodes.has(ref);
const edgeTone = edge => edge.type.startsWith('via ') || edge.type === 'calls' || edge.type === 'consumes' ? 'blue'
  : ['reads', 'writes'].includes(edge.type) ? edge.type
  : ['part-of', 'depends-on'].includes(edge.type) ? 'muted' : 'teal';
function nodeTone(ref) {
  const node = nodes.get(ref);
  if (!node) return 'unresolved';
  if (node.external || node.type === 'external-service') return 'external';
  if (node.kind === 'API') return node.type === 'asyncapi' ? 'event' : 'api';
  if (node.kind === 'Resource') return ['state', 'store'].includes(node.type) ? 'state' : 'resource';
  return ['website', 'microfrontend', 'page', 'module', 'library', 'service'].includes(node.type) ? node.type : 'component';
}
const entityMarks = {
  website: 'M1 2h10v8H1zM1 4.5h10',
  microfrontend: 'M1 1h10v10H1zM5 1v10M5 6h6',
  page: 'M2.5 1h5l2 2v8h-7zM7.5 1v2h2',
  module: 'M6 1l5 3v4l-5 3-5-3V4zM1 4l5 3 5-3M6 7v4',
  library: 'M1 10V2h2v8m2 0V2h2v8m2 0V2h2v8',
  state: 'M1 4h3l2-3 2 3h3v5H1z',
  api: 'M4 2L1 6l3 4m4-8l3 4-3 4',
  event: 'M7 1L2 7h4l-1 4 5-6H6z',
  service: 'M1 2h10v3H1zM1 7h10v3H1zM3 3.5h.5M3 8.5h.5',
  resource: 'M1.5 3c0-2.5 9-2.5 9 0s-9 2.5-9 0zM1.5 3v6c0 2.5 9 2.5 9 0V3M1.5 6c0 2.5 9 2.5 9 0',
  external: 'M5 2H2v8h8V7M7 2h3v3M10 2L5 7',
  unresolved: 'M6 1l5 5-5 5-5-5zM6 3.5v2.75m0 1.75v.2',
  component: 'M1 1h10v10H1z',
};
function entityMark(tone, position = {}) {
  const icon = shape('svg', { class: 'symbol', 'aria-hidden': 'true', 'data-tone': tone, width: 11, height: 11, viewBox: '0 0 12 12', ...position });
  icon.append(shape('path', { d: entityMarks[tone] }));
  return icon;
}
const scopeEdges = local => [...new Set([...local].flatMap(ref => edgesByRef.get(ref) ?? []))]
  .filter(edge => edge.type !== 'part-of' || (local.has(edge.source) && local.has(edge.target)));

function scopeData() {
  if (usageRef && isResource(usageRef)) return projectStorage(usageRef, edgesByRef);
  if (usageRef) return projectUsage(usageRef, edgesByRef);
  if (scenario) {
    const groups = activeDemo() && demo.presentation.journey === scenario.id ? demo.presentation.groups : undefined;
    const group = groups?.find(item => item.steps.includes(journeyStep + 1));
    if (group && (businessView() || group === groups.at(-1))) {
      const ids = group.steps.map(step => step - 1);
      // Keep the publisher beside both independent subscribers.
      if (group === groups.at(-1)) ids.unshift(ids[0] - 1);
      const edges = ids.map(index => scenario.steps[index].edge).map(edge => edgesById.get(edge.id));
      return { edges, sink: edges.find(edge => edge.type === 'publishes')?.target, members: [...new Set(edges.flatMap(edge => [edge.source, edge.target]))] };
    }
    return journeyFrame(scenario.steps, journeyStep, edgesById);
  }
  if (mode === 'frontend') return frontendData();
  if (!scope) return { members: model.roots, edges: model.overview };
  const local = new Set([scope, ...nodes.get(scope).children]);
  const edges = scopeEdges(local);
  return { members: [...new Set([...local, ...edges.flatMap(edge => [edge.source, edge.target])])], edges };
}

function currentLocation() {
  closeStep();
  if (analysis.mode) analysis.reset();
  overview = Boolean(demoHome());
  let query = new URLSearchParams(location.hash.slice(1));
  const differentCatalog = query.has('catalog') && query.get('catalog') !== model.catalogId;
  if (differentCatalog) query = new URLSearchParams();
  sourceStory = activeDemo() && demo.stories.find(item => item.id === query.get('source-story'));
  tour = Boolean(activeDemo() && query.get('tour') === '1' && demo.stories.length);
  impactContext = sourceStory ? Object.fromEntries([...query].filter(([key]) => ['levels', 'question', 'tour'].includes(key))) : {};
  const question = query.get('question');
  demoQuestion = activeDemo() && question !== null && demo.questions[Number(question)]?.answer ? question : undefined;
  const requested = query.get('scope');
  scope = requested && isComponent(requested) ? requested : null;
  const usage = query.get('usage');
  usageRef = usage && ((projectUsage && isComponent(usage)) || (projectStorage && isResource(usage))) ? usage : null;
  const candidate = query.get('node');
  filters = Object.fromEntries(filterKeys.map(key => [key, query.getAll(`f-${key}`).slice(0, 30).filter(value => value.length <= 150 &&
    (key !== 'depth' || /^[1-5]$/.test(value)) && (key !== 'direction' || ['incoming', 'outgoing'].includes(value))) ]).filter(([, values]) => values.length));
  mode = ['frontend', 'page'].includes(query.get('mode')) ? query.get('mode') : 'architecture';
  const root = query.get('root');
  clientRoot = root && frontendRoot(root, nodes) ? root : undefined;
  const page = query.get('page');
  pageRef = nodes.get(page)?.type === 'page' ? page : undefined;
  if (mode === 'page' && !pageRef) mode = 'frontend';
  if (clientRoot && mode !== 'architecture' && query.has('tree')) {
    const prefs = settings();
    const layer = query.get('layer');
    prefs.diagram = query.get('tree') === 'diagram';
    prefs.layer = ['shared', 'contracts', 'infrastructure'].includes(layer) ? layer : 'all';
    prefs.collapsed = new Set(query.getAll('collapsed').filter(isComponent));
  }
  selected = candidate && (nodes.has(candidate) || edgesByRef.has(candidate)) ? candidate : usageRef ?? (mode === 'page' ? pageRef : mode === 'frontend' ? clientRoot : scope);
  relation = edgesById.get(query.get('edge')) ?? null;
  if (relation) selected = null;
  focusedOperation = query.get('op');
  const journey = query.get('journey');
  scenario = journeys.find(entry => entry.id === journey) ?? null;
  present = Boolean(scenario && activeDemo() && query.get('present') === '1');
  technical = query.get('level') === 'technical';
  mockup = Boolean(activeDemo() && query.get('preview') === 'ui');
  journeyStep = Number(query.get('step') ?? 0);
  const invalidStep = scenario && (!Number.isInteger(journeyStep) || journeyStep < 0 || journeyStep >= scenario.steps.length);
  locationNotice = (requested && !scope) || (candidate && !nodes.has(candidate) && !edgesByRef.has(candidate)) || (query.has('edge') && !relation) || (journey && (!scenario || invalidStep)) || (root && !clientRoot) || (page && !pageRef)
    ? 'Some selections are unavailable. Open the matching manifest or return to Architecture.' : '';
  if (invalidStep) journeyStep = 0;
  if (differentCatalog) locationNotice = 'Open the original local manifest to restore the linked view. The catalog shown here is different.';
  if (scenario) {
    applyJourneyStep(journeyStep);
    if (mockup && currentMockup()?.blocks.some(item => item.ref === candidate)) { selected = candidate; relation = null; }
  }
  if (query.has('impact')) {
    if (analysis.restoreImpact(query)) return;
    locationNotice = 'Impact details unavailable. Open the matching catalog or select another dependency.';
  }
  render();
}

function viewFragment() {
  const query = new URLSearchParams();
  if (activeDemo()) query.set('mode', mode);
  if (tour && activeDemo() && (scenario || mockup || analysis.mode === 'impact' || sourceStory)) query.set('tour', '1');
  if (sourceStory) {
    query.set('source-story', sourceStory.id);
    if (impactContext.levels) query.set('levels', impactContext.levels);
  }
  if (demoQuestion !== undefined) query.set('question', demoQuestion);
  if (model.localImport) query.set('catalog', model.catalogId);
  if (scope) query.set('scope', scope);
  if (usageRef) query.set('usage', usageRef);
  if (mode !== 'architecture') {
    query.set('mode', mode);
    if (clientRoot) query.set('root', clientRoot);
    if (clientRoot) {
      const prefs = settings();
      query.set('tree', prefs.diagram ? 'diagram' : 'list');
      query.set('layer', prefs.layer);
      for (const ref of prefs.collapsed) query.append('collapsed', ref);
    }
    if (mode === 'page' && pageRef) query.set('page', pageRef);
  }
  if (selected) query.set('node', selected);
  if (relation?.id) query.set('edge', relation.id);
  if (focusedOperation && relation?.operations?.some(operation => operation.name === focusedOperation)) query.set('op', focusedOperation);
  if (scenario) { query.set('journey', scenario.id); query.set('step', journeyStep); }
  if (scenario && present) query.set('present', '1');
  if (scenario && technical) query.set('level', 'technical');
  if (mockup && currentMockup()) query.set('preview', 'ui');
  analysis.writeImpact(query);
  for (const key of filterKeys) for (const value of filters[key] ?? []) query.append(`f-${key}`, value);
  return query.size ? `#${query}` : '';
}

function storeLocation(push) {
  history[push ? 'pushState' : 'replaceState'](null, '', `${location.pathname}${location.search}${viewFragment()}`);
}

function openScope(ref) {
  tour = false;
  closeStep();
  sourceStory = undefined;
  demoQuestion = undefined;
  scenario = null;
  mockup = false;
  locationNotice = '';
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
  tour = false;
  closeStep();
  sourceStory = undefined;
  demoQuestion = undefined;
  scenario = null;
  mockup = false;
  locationNotice = '';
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
  focusedOperation = undefined;
  storeLocation(false);
  if (filters.direction || filters.depth) { render(); return; }
  updateSelection();
  updateClientSelection();
  renderInspector();
  if (mobile.matches) get('inspector').scrollIntoView({ block: 'start' });
}

function selectEdge(edge, scroll = true, operation) {
  if (edge.id !== model.preview?.edgeId) closeStep();
  relation = edge;
  focusedOperation = operation;
  selected = null;
  storeLocation(false);
  if (filters.direction || filters.depth) { render(); return; }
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
  const query = get('search').value.trim();
  const list = get('components');
  list.replaceChildren();
  const accepts = matchesFilters();
  if (query) {
    const { hits, total, hidden } = searchCatalog(searchEntries, query, accepts, searchLimit);
    const results = html('div', undefined, 'search-results');
    results.append(html('p', `${total} matches · ${hidden} filtered · ${hits.length} shown`, 'empty'));
    for (const [kind, entries] of Map.groupBy(hits, entry => entry.group)) {
      const group = detail(results, `${kind} (${entries.length})`);
      for (const hit of entries) {
        group.append(button(hit.label, () => revealResult(hit)));
        const path = ancestors(hit.ref).map(nameOf).join(' / ');
        if (path) group.append(html('p', path, 'result-path'));
      }
    }
    if (hits.length < total - hidden) results.append(button(`Show more results (${hits.length}/${total - hidden})`, () => {
      searchLimit += 120;
      renderNavigator();
      list.querySelectorAll('.detail-group button')[hits.length]?.focus();
    }));
    if (!hits.length) results.append(button('Reset search and filters', resetResearch));
    list.append(results);
    return;
  }
  const matches = model.roots.filter(ref => accepts(ref) || ref === scope || ref === clientRoot);
  for (const ref of matches) {
    const link = button(undefined, () => openScope(ref), 'nav-button');
    link.title = ref;
    if (ref === scope) link.setAttribute('aria-current', 'true');
    link.append(entityMark(nodeTone(ref)), html('span', nameOf(ref)));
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

function revealResult({ ref, edge, operation }) {
  if (mode !== 'architecture' && frontendRoot(ref, nodes)) {
    if (mode !== 'frontend' || frontendRoot(ref, nodes) !== clientRoot) openClient(ref);
    for (const parent of ancestors(ref)) settings().collapsed.delete(parent);
    if (edge) revealClientEdge(edge, operation);
    else { selectNode(ref); render(); }
  } else if (edge) {
    showView({ edgeId: edge.id });
    if (operation) selectEdge(edge, false, operation);
  } else if (isComponent(ref)) openScope(ref);
  else selectNode(ref);
}

function resetResearch() {
  filters = {};
  get('search').value = '';
  storeLocation(true);
  render();
}

function renderResearch() {
  const panel = get('research-tools');
  panel.replaceChildren();
  if (!model.loaded) return;
  const disclosure = html('details');
  disclosure.open = researchOpen;
  disclosure.addEventListener('toggle', () => { researchOpen = disclosure.open; });
  disclosure.append(html('summary', `Filters${Object.keys(filters).length ? ` (${Object.keys(filters).length} active)` : ''}`));
  const values = key => [...new Set(model.nodes.map(node => node[key] ?? 'Unknown'))].sort();
  const labels = [
    ['system', 'System', values('system')], ['owner', 'Owner', values('owner')], ['area', 'Area', ['Client', 'Server or unclassified', 'Contract or resource']],
    ['entity', 'Entity type', [...new Set(model.nodes.map(node => node.type ?? node.kind))].sort()], ['edgeType', 'Relation type', [...new Set(model.edges.map(edge => edge.type))].sort()],
    ['infra', 'Dependencies', ['Infrastructure', 'Other']], ['direction', 'Direction from focus', ['incoming', 'outgoing']], ['depth', 'Depth from focus', ['1', '2', '3', '4', '5']],
  ];
  for (const [key, label, options] of labels) {
    const field = html('label', label);
    const select = html('select');
    select.multiple = !['depth', 'direction'].includes(key);
    if (select.multiple) select.size = Math.min(3, options.length || 1);
    else { const option = html('option', 'Any'); option.value = ''; select.append(option); }
    for (const value of options) {
      const option = html('option', value);
      option.value = value;
      option.selected = filters[key]?.includes(value) ?? false;
      select.append(option);
    }
    select.addEventListener('change', () => {
      const chosen = [...select.selectedOptions].map(option => option.value).filter(Boolean);
      if (chosen.length) filters[key] = chosen; else delete filters[key];
      researchOpen = true;
      storeLocation(true);
      render();
      [...panel.querySelectorAll('select')].find(control => control.dataset.filter === key)?.focus();
    });
    select.dataset.filter = key;
    field.append(select);
    disclosure.append(field);
  }
  disclosure.append(button('Reset all', resetResearch));
  if (Object.keys(filters).length && (selected || relation) && !matchesFilters()(selected ?? relation.source, relation)) {
    disclosure.append(html('p', 'The inspection selection is retained even if hidden. Reset all to restore it.', 'empty'));
  }
  panel.append(disclosure);
  const views = html('details');
  views.open = viewsOpen;
  views.addEventListener('toggle', () => { viewsOpen = views.open; });
  views.append(html('summary', 'View links and bookmarks'));
  const notice = html('p', 'Open the same manifest before following a local catalog link.', 'empty');
  views.append(button('Copy view link', async () => {
    const url = new URL(location.pathname, location.origin);
    const manifest = new URLSearchParams(location.search).get('manifest');
    if (manifest !== null && /^(?:(?:[a-zA-Z0-9_-][a-zA-Z0-9._-]*\/)*[a-zA-Z0-9_-][a-zA-Z0-9._-]*\.ya?ml)?$/.test(manifest)) url.searchParams.set('manifest', manifest);
    url.hash = viewFragment();
    try { await navigator.clipboard.writeText(url.href); notice.textContent = 'Link copied. Open the same manifest in the other tab.'; }
    catch { notice.textContent = 'Clipboard unavailable. Copy the address from the browser.'; }
  }), notice);
  const name = html('input');
  name.maxLength = 80;
  name.setAttribute('aria-label', 'View name');
  views.append(name, button('Save view', () => {
    if (!name.value.trim()) { name.focus(); return; }
    savedViews.write([...savedViews.entries.filter(entry => entry.name !== name.value.trim()), { name: name.value.trim(), fragment: viewFragment() }]);
    viewsOpen = true; renderResearch();
  }));
  for (const [index, entry] of savedViews.entries.entries()) {
    const row = html('div', undefined, 'saved-view');
    row.append(button(entry.name, () => { history.pushState(null, '', `${location.pathname}${location.search}${entry.fragment}`); currentLocation(); }),
      button('Rename', () => {
        if (!name.value.trim() || savedViews.entries.some(other => other !== entry && other.name === name.value.trim())) { name.focus(); return; }
        savedViews.write(savedViews.entries.map((other, offset) => offset === index ? { ...other, name: name.value.trim() } : other)); renderResearch();
      }), button('Delete', () => { savedViews.write(savedViews.entries.filter(other => other !== entry)); renderResearch(); }));
    views.append(row);
  }
  if (savedViews.entries.length) views.append(button('Clear saved views', () => { savedViews.write([]); renderResearch(); }));
  else views.append(html('p', 'No saved views for this catalog version.', 'empty'));
  if (savedViews.volatile) views.append(html('p', 'Storage unavailable. Views are kept in this tab only.', 'empty'));
  panel.append(views);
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
  nav.hidden = !model.loaded;
  if (nav.hidden) { nav.replaceChildren(); return; }
  nav.replaceChildren(html('h2', 'Journeys'));
  for (const entry of journeys) nav.append(button(entry.title, () => startJourney(entry), 'scenario-button'));
  if (!journeys.length) nav.append(html('p', 'No journeys attached.', 'empty'));
  if (model.catalogId) nav.append(button('Open journeys JSON', () => get('journey-file').click()));
  if (journeyError) nav.append(html('p', journeyError, 'catalog-error'));
}

function applyJourneyStep(index) {
  const step = scenario.steps[index];
  const edge = edgesById.get(step.edge.id);
  if (!edge) return;
  mode = 'architecture';
  usageRef = null;
  scope = edge.type === 'part-of' && isComponent(edge.target) ? edge.target : isComponent(edge.source) ? edge.source : scenario.scope;
  selected = null;
  focusedOperation = step.operation ?? (edge.operations?.length === 1 ? edge.operations[0].name : undefined);
  relation = edge;
  journeyStep = index;
}

function moveJourney(index) {
  if (!scenario || index < 0 || index >= scenario.steps.length) return;
  applyJourneyStep(index);
  storeLocation(true);
  render();
  if (present) get('presentation').querySelector('h3')?.focus();
  else get('inspector').querySelector('.scenario-detail h3')?.focus();
}

function showPresentation(value, keepCamera = false) {
  if (keepCamera) exploredCamera = { step: journeyStep, camera: camera && { ...camera } };
  if (!value && !keepCamera) tour = false;
  present = value;
  storeLocation(true);
  render();
  if (present && exploredCamera?.step === journeyStep && exploredCamera.camera) {
    camera = { ...exploredCamera.camera };
    applyCamera();
  }
  if (present) get('presentation').querySelector('h3')?.focus(); else get('view-title').focus();
}

function startJourney(entry) {
  if (!scenario) { rememberPosition(); journeyReturn = viewFragment(); }
  locationNotice = '';
  scenario = entry;
  mockup = false;
  moveJourney(0);
  if (mobile.matches) get('inspector').scrollIntoView({ block: 'start' });
}

function exitJourney() {
  history.pushState(null, '', `${location.pathname}${location.search}${journeyReturn ?? ''}`);
  journeyReturn = undefined;
  currentLocation();
}

function renderJourneyContext() {
  const bar = get('journey-context');
  bar.replaceChildren();
  bar.hidden = !scenario || Boolean(usageRef || analysis.mode);
  if (bar.hidden) return;
  const current = scenario.steps[journeyStep].edge;
  const previous = scenario.steps[journeyStep - 1]?.edge;
  const describe = edge => `${nameOf(edge.source)} · ${edge.type} · ${nameOf(edge.target)}`;
  if (previous) bar.append(html('p', `Previous · ${describe(previous)}`));
  bar.append(html('strong', `Step ${journeyStep + 1} of ${scenario.steps.length} · ${describe(current)}`));
  if (previous && previous.source === current.source) {
    bar.append(html('p', `Same component · ${nameOf(current.source)}`));
  } else if (previous) {
    const common = [previous.target, previous.source].find(ref => ref === current.source || ref === current.target);
    const note = common ? `Both steps reference ${nameOf(common)}.` : 'Next action in the documented sequence. No shared endpoint on these two steps.';
    bar.append(html('p', note));
  }
}

function renderScenario(panel) {
  if (!scenario) return;
  const section = html('section', undefined, 'scenario-detail');
  const title = html('h3', scenario.title);
  title.tabIndex = -1;
  const step = scenario.steps[journeyStep];
  section.append(title, html('p', `Documented sequence · Step ${journeyStep + 1} of ${scenario.steps.length}`), html('h4', step.title));
  if (step.condition) section.append(html('p', `Condition: ${step.condition}`));
  const list = html('select');
  list.setAttribute('aria-label', 'Journey step');
  for (const [index, entry] of scenario.steps.entries()) {
    const option = html('option', `${index + 1}. ${entry.title}`);
    option.value = index;
    list.append(option);
  }
  list.value = journeyStep;
  list.addEventListener('change', () => moveJourney(Number(list.value)));
  const previous = button('Previous', () => moveJourney(journeyStep - 1));
  const next = button('Next', () => moveJourney(journeyStep + 1));
  previous.disabled = journeyStep === 0;
  next.disabled = journeyStep === scenario.steps.length - 1;
  const toolbar = html('div', undefined, 'client-controls');
  toolbar.append(previous, next, button('Restart', () => moveJourney(0)), button('Exit journey', exitJourney));
  if (activeDemo()) toolbar.append(button('Present', () => showPresentation(true)));
  if (currentMockup()) toolbar.append(button(mockup ? 'Show journey diagram' : 'Show UI preview', () => {
    mockup = !mockup;
    applyJourneyStep(journeyStep);
    storeLocation(true);
    render();
    get('frontend-panel').querySelector('button')?.focus();
  }));
  section.append(list, toolbar);
  if (step.edge.operations?.length > 1 && !step.operation) section.append(html('p', 'This step does not identify an operation.'));
  panel.append(section);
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
  get('architecture-mode').setAttribute('aria-pressed', String(!analysis.mode && mode === 'architecture'));
  get('frontend-mode').setAttribute('aria-pressed', String(!analysis.mode && mode !== 'architecture'));
  get('changes-mode').setAttribute('aria-pressed', String(analysis.mode === 'changes'));
  get('runtime-mode').setAttribute('aria-pressed', String(analysis.mode === 'runtime'));
  if (analysis.mode) {
    const label = { impact: 'Impact', changes: 'Changes', runtime: 'Runtime' }[analysis.mode];
    breadcrumbs.replaceChildren();
    get('view-title').textContent = label;
    get('view-type').textContent = analysis.mode === 'runtime' ? 'EVIDENCE' : 'ANALYSIS';
    get('close-usage').hidden = true;
    get('open-step').hidden = true;
    return;
  }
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
  if (locationNotice) panel.append(html('p', locationNotice, 'warning'));
  if (focusedUsage) {
    if (isResource(usageRef)) renderStorage(panel);
    else renderUsage(panel);
    return;
  }
  if (!usageRef) renderScenario(panel);
  if (relation) {
    const api = relation.type.startsWith('via ') ? relation.type.slice(4) : relation.target;
    panel.append(html('h3', relation.type.startsWith('via ') ? 'API binding' : relation.type));
    if (relation.runtimeStatus === 'undeclared') panel.append(html('p', `Observed only · ${relation.observationId}. Not a catalog declaration.`));
    else if (relation.runtimeStatus) panel.append(html('p', `Declared · ${relation.runtimeStatus} in the imported observation set.`));
    else if (relation.evidenceIds?.length) panel.append(html('p', `Aggregated relation · ${relation.evidenceIds.length} supporting declarations. Not a direct call by the parent.`));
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
    panel.append(html('p', `${model.nodes.filter(node => node.kind === 'Component').length} components in the imported catalog · ${journeys.length} journeys · ${analysis.observed ? 'observed evidence attached' : 'no observed evidence'}`));
    if (journeys.length) detail(panel, 'Explore a business question').append(...journeys.map(entry => button(entry.title, () => startJourney(entry))));
    if (model.snapshot) panel.append(html('p', `Snapshot ${model.snapshot.snapshotId.slice(0, 12)} · ${model.snapshot.repositories.length} repositories`, 'ref'));
    references(panel, 'Unresolved references', [...edgesByRef.keys()].filter(isMissing).sort());
    renderChecks(panel);
    return;
  }
  panel.append(html('h3', nameOf(selected)), html('p', selected, 'ref'));
  if (!node && !contracts.has(selected)) renderMissingTarget(panel, selected);
  if (node?.description) panel.append(html('p', node.description));
  if (isComponent(selected) || isResource(selected) || selected.startsWith('api:')) {
    const ref = selected;
    panel.append(button('Analyze impact', () => openAnalysis('impact', { ref }), 'usage-action'));
  }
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
    if (scenario && focusedOperation && focusedOperation !== operation.name) continue;
    if (scenario && !focusedOperation && edge.operations.length > 1) return;
    const disclosure = html('details', undefined, 'operation');
    disclosure.open = focusedOperation ? focusedOperation === operation.name : index === 0;
    disclosure.append(html('summary', operation.name));
    disclosure.append(button(`Analyze ${operation.name}`, () => openAnalysis('impact', { ref: edge.target, operation: operation.name })));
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
      const paths = [...new Set([...(message.schemaFields ?? []), ...(message.selectedFields ?? []), ...(message.usedFields ?? [])])];
      if (paths.length) {
        const list = html('ul');
        for (const field of paths) {
          const item = html('li');
          const side = label.toLowerCase();
          item.append(button(`Analyze ${side}.${field}`, () => openAnalysis('impact', { ref: edge.target, operation: operation.name, direction: side, field })));
          list.append(item);
        }
        card.append(list);
      }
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
  group.append(entityMark(nodeTone(ref), { x: 11, y: 46 }));
  const kind = node ? (node.external ? 'External' : node.type ?? node.kind) : 'Unresolved';
  const [first, second] = wrapName(displayName(name));
  group.append(shape('text', { class: 'node-name', x: 12, y: second ? 21 : 28 }, first));
  if (second) group.append(shape('text', { class: 'node-name', x: 12, y: 38 }, second));
  group.append(shape('text', { class: 'node-kind', x: 27, y: 55 }, kind.length > 23 ? `${kind.slice(0, 22)}…` : kind));
  if (node?.children.length) {
    group.append(shape('rect', { class: 'node-count-bg', x: 151, y: 44, width: 23, height: 15, rx: 3 }));
    group.append(shape('text', { class: 'node-count', x: 162, y: 55, 'text-anchor': 'middle' }, node.children.length));
  }
  activate(group, () => selectNode(ref), isComponent(ref) && ref !== scope ? () => openScope(ref) : undefined);
  shapes.set(ref, group);
  return group;
}

function drawEdge(edge, index, port) {
  const geometry = routeEdge(layout, edge, mobile.matches, index, port.start, port.end);
  const from = layout.positions.get(edge.source);
  const to = layout.positions.get(edge.target);
  // Same-column calls share the empty lane on the left, away from API labels.
  if (layout.leftLane && from.x === to.x && from !== to) {
    const x = from.x;
    const start = from.y + nodeHeight / 2;
    const end = to.y + nodeHeight / 2;
    geometry.path = `M${x},${start} C${x - 102},${start} ${x - 102},${end} ${x - 5},${end}`;
    geometry.x = x - 77;
    geometry.y = (start + end) / 2;
  }
  const missing = isMissing(edge.source) || isMissing(edge.target);
  const tone = edgeTone(edge);
  const title = edge.runtimeStatus ?? (edge.type.startsWith('via ') ? `via ${edge.type.split('/').at(-1)}` : edge.type);
  const display = mobile.matches && edge.type.startsWith('via ') ? 'API' : title.length > 24 ? `${title.slice(0, 23)}…` : title;
  const width = display.length * (layout.leftLane ? 6.8 : 5.6) + 13;
  const group = shape('g', { class: `graph-edge${missing ? ' is-unresolved' : ''}`, role: 'button', tabindex: 0,
    'aria-label': `${nameOf(edge.source)} ${title} ${nameOf(edge.target)}`, 'data-tone': tone });
  if (edge.runtimeStatus) group.dataset.runtimeStatus = edge.runtimeStatus;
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
  const { members, edges, hidden, context, sink } = analysis.overlay(filtered(scopeData()));
  const storage = usageRef && isResource(usageRef);
  const sharedTarget = scenario && !usageRef ? sink ?? scenario.steps[journeyStep].edge.target : undefined;
  layout = layoutGraph(members, edges, mobile.matches, sharedTarget || usageRef ? undefined : scope, sharedTarget ?? (storage ? usageRef : undefined));
  const map = get('workspace').classList.contains('demo-map') && !mobile.matches;
  if (map && demo.map?.flat().length === members.length && demo.map.flat().every(ref => members.includes(ref))) {
    layout = demoColumns(demo.map);
    layout.leftLane = true;
  } else if (businessView() && !mobile.matches && !usageRef && !analysis.mode && edges.length) {
    const sources = [...new Set(edges.map(edge => edge.source))];
    const targets = [...new Set(edges.map(edge => edge.target))];
    if (sources.every(ref => !targets.includes(ref)) && sources.length + targets.length === members.length) {
      layout = demoColumns([sources, targets]);
    }
  }
  svg.classList.toggle('is-journey', Boolean(sharedTarget));
  const ports = connectionPorts(layout, edges, mobile.matches);
  shapes.clear();
  const defs = shape('defs', {});
  for (const [tone, color] of Object.entries({ blue: '#466aa5', teal: '#537e75', muted: '#74898a', amber: '#9b6a32', writes: '#b94a0c', reads: '#08736b' })) {
    const marker = shape('marker', { id: `arrow-${tone}`, viewBox: '0 0 9 9', refX: 8, refY: 4.5, markerWidth: 6, markerHeight: 6, orient: 'auto' });
    marker.append(shape('path', { d: 'M0 0L9 4.5L0 9z', fill: color }));
    defs.append(marker);
  }
  svg.replaceChildren(defs, ...edges.map((edge, index) => drawEdge(edge, index, ports.get(edge))),
    ...members.map(ref => {
      const node = drawNode(ref, layout.positions.get(ref));
      if (context?.has(ref)) { node.classList.add('is-context'); node.setAttribute('aria-label', `${nameOf(ref)} (kept for context)`); }
      return node;
    }));
  get('graph-status').textContent = hidden !== undefined ? `${hidden} hidden · ${context.size} kept for context` : members.length || !model.loaded ? '' : 'No components in this catalog';
  const legend = get('legend');
  legend.replaceChildren();
  for (const tone of new Set(members.map(nodeTone))) {
    const item = html('span', tone === 'api' ? 'API' : tone === 'event' ? 'AsyncAPI' : tone);
    item.prepend(entityMark(tone));
    legend.append(item);
  }
  if (analysis.mode === 'runtime') legend.append(html('span', 'Observed status on calls; unresolved observations are listed separately.'));
  for (const [label, tone, show] of [
    [scope ? 'API connection' : 'API binding', 'blue', edges.some(edge => edgeTone(edge) === 'blue')],
    ['Declared relation', 'teal', edges.some(edge => edgeTone(edge) === 'teal')],
    ['Reads', 'reads', edges.some(edge => edge.type === 'reads')],
    ['Writes', 'writes', edges.some(edge => edge.type === 'writes')],
    ['Containment / dependency', 'muted', edges.some(edge => edgeTone(edge) === 'muted')],
  ]) {
    if (!show) continue;
    const item = html('span', label);
    const sample = html('i');
    sample.dataset.tone = tone;
    item.prepend(sample);
    legend.append(item);
  }
  fit();
  updateSelection(!relation && selected === (usageRef ?? (mode === 'frontend' ? clientRoot : scope)));
}

function updateSelection(clear = false) {
  get('workspace').classList.toggle('map-selection', Boolean(selected || relation));
  const showGroup = businessView() && !selected && !usageRef && !analysis.mode;
  const nearby = new Set();
  const active = new Set();
  for (const edge of shapes.keys()) {
    if (typeof edge === 'string') continue;
    if (edge === relation || (relation?.id && edge.id === relation.id)) active.add(edge);
    if (!clear && (showGroup || active.has(edge) || edge.source === selected || edge.target === selected)) {
      nearby.add(edge);
      nearby.add(edge.source);
      nearby.add(edge.target);
    }
  }
  if (!clear && shapes.has(selected)) nearby.add(selected);
  get('focus-links').hidden = !nearby.size || nearby.size === shapes.size || Boolean(scenario);
  for (const [key, element] of shapes) {
    element.setAttribute('aria-pressed', String(key === selected || active.has(key)));
    element.classList.toggle('is-related', nearby.has(key));
    element.classList.toggle('is-dimmed', nearby.size > 0 && !nearby.has(key));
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

function revealClientEdge(edge, operation) {
  for (const ref of [...ancestors(edge.source), ...ancestors(edge.target)]) settings().collapsed.delete(ref);
  selectEdge(edge, false, operation);
  render();
}

function updateClientSelection() {
  for (const control of get('frontend-panel').querySelectorAll('[data-source]')) {
    control.closest('li')?.classList.toggle('is-related', Boolean(selected && [control.dataset.source, control.dataset.target].includes(selected)));
  }
  for (const control of get('frontend-panel').querySelectorAll('[data-client-ref], [data-client-edge]')) {
    const ref = control.closest('.demo-mockup') ? selected ?? relation?.source : selected;
    control.setAttribute('aria-pressed', String(control.dataset.clientRef === ref || Boolean(relation?.id && control.dataset.clientEdge === relation.id)));
  }
}

function clientEdgeButton(edge) {
  const operations = edge.operations?.map(operation => operation.name).join(', ');
  const count = edge.evidenceIds ? ` · ${edge.evidenceIds.length} declarations` : '';
  const control = button(`${edge.type} · ${nameOf(edge.target)}${operations ? ` · ${operations}` : ''}${count}`, () => selectEdge(edge));
  control.dataset.tone = nodeTone(edge.target);
  control.dataset.source = edge.source;
  control.dataset.target = edge.target;
  control.title = `${edge.source} → ${edge.target}`;
  if (edge.id) control.dataset.clientEdge = edge.id;
  return control;
}

function renderPage(panel) {
  const page = nodes.get(pageRef);
  panel.append(html('p', page.description), html('p', page.owner, 'ref'));
  const preview = currentMockup();
  if (preview) {
    const controls = html('div', undefined, 'client-controls');
    controls.append(button(mockup ? 'Show architecture list' : 'Show UI preview', () => {
      mockup = !mockup;
      storeLocation(true);
      render();
      get('frontend-panel').querySelector('.client-controls button')?.focus();
    }), button('Show frontend diagram', () => {
      const ref = selected ?? relation?.source ?? pageRef;
      openClient(ref);
      settings().diagram = true;
      storeLocation(false);
      render();
    }));
    panel.append(controls);
    if (mockup) {
      renderMockup(panel, preview, { selected: selected ?? relation?.source, select: selectNode, html, button });
      return;
    }
  }
  const accepts = matchesFilters();
  const declared = pageBlocks(pageRef, nodes, edgesByRef);
  const blocks = declared.filter(({ node }) => accepts(node.ref));
  if (!declared.length) panel.append(html('p', 'No functional blocks declared for this page.', 'empty'));
  if (declared.length > blocks.length) {
    const notice = html('p', `${declared.length - blocks.length} of ${declared.length} blocks hidden by filters. `, 'empty');
    notice.append(button('Reset filters', resetResearch));
    panel.append(notice);
  }
  const grid = html('div', undefined, 'page-blocks');
  for (const { node, edges } of blocks) {
    const card = html('article', undefined, 'page-block');
    card.dataset.tone = nodeTone(node.ref);
    const title = button(displayName(node.name), () => selectNode(node.ref));
    title.setAttribute('aria-label', node.name);
    title.title = node.ref;
    title.dataset.clientRef = node.ref;
    const heading = html('h3');
    heading.append(title);
    card.append(heading, html('p', node.description), html('p', node.owner ?? 'Owner unknown', 'ref'));
    const relations = html('ul');
    for (const edge of edges.filter(edge => accepts(node.ref, edge))) {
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
  const data = filtered(frontendData());
  const rerender = () => { prefs.scroll = panel.scrollTop; prefs.camera = undefined; storeLocation(false); render(); };
  controls.append(button('Expand all', () => { prefs.collapsed.clear(); rerender(); }));
  controls.append(button('Collapse groups', () => { prefs.collapsed = new Set(data.rows.filter(row => row.branch && row.node.ref !== clientRoot).map(row => row.node.ref)); rerender(); }));
  controls.append(button(prefs.diagram ? 'Show list' : 'Show diagram', () => {
    rememberPosition(); prefs.diagram = !prefs.diagram; storeLocation(false); render(); get('view-title').focus();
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
    if (!data.members.includes(node.ref)) continue;
    const row = html('div', undefined, 'client-row');
    row.dataset.tone = nodeTone(node.ref);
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
    if (data.context?.has(node.ref)) row.append(html('small', 'Context'));
    if (node.type === 'page') row.append(button('Open page view', () => openClient(node.ref, true)));
    tree.append(row);
  }
  if (data.visible.size > data.rows.length) tree.append(html('p', `${data.visible.size - data.rows.length} components hidden in collapsed branches.`, 'empty'));
  if (data.hidden !== undefined) tree.append(html('p', `${data.hidden} nodes filtered · ${data.context.size} kept for context.`, 'empty'));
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
  get('demo-home').hidden = !demo;
  if (document.querySelector('meta[name="demo-materials"]')) {
    const title = activeDemo() ? demo.name : 'Architecture Explorer';
    document.querySelector('.app-header h1').textContent = title;
    document.title = title;
  }
  get('demo-overview').hidden = !overview;
  get('workspace').hidden = overview;
  const presenting = Boolean(activeDemo() && scenario && present);
  get('workspace').classList.toggle('is-presenting', presenting);
  get('workspace').classList.toggle('source-view', Boolean(sourceStory));
  get('workspace').classList.toggle('demo-map', Boolean(activeDemo() && mode === 'architecture' && !scenario && !scope && !usageRef && !sourceStory && !analysis.mode));
  get('presentation').hidden = !presenting;
  if (overview) {
    renderOverview(get('demo-overview'), demo, { html, button, navigate: navigateDemo });
    return;
  }
  if (!analysis.diagram && relation?.runtimeStatus) relation = edgesById.get(relation.id) ?? null;
  const analytical = Boolean(analysis.mode || sourceStory);
  const analysisElement = get('analysis-panel');
  analysisElement.hidden = !analytical;
  analysisElement.classList.toggle('client-diagram', analytical && analysis.diagram);
  analysisElement.replaceChildren();
  if (sourceStory) renderSourceStory(analysisElement, sourceStory, demo, { html, button, navigate: navigateDemo, impactContext });
  else if (analytical) {
    analysis.render(analysisElement);
    const route = Object.fromEntries(new URLSearchParams(viewFragment().slice(1)));
    if (activeDemo() && Object.entries(demo.tierStory.route).every(([key, value]) => route[key] === value)) {
      const story = html('section', undefined, 'tier-story');
      story.append(html('h3', demo.tierStory.title), html('p', demo.tierStory.text));
      const openSource = item => navigateDemo({
        'source-story': item.id, levels: route.levels,
        ...(tour && { tour: 1 }), ...(demoQuestion !== undefined && { question: demoQuestion }),
      });
      for (const item of demo.stories) story.append(button(`Source: ${item.title}`, () => openSource(item)));
      if (tour) story.append(button('Next: trace the code', () => openSource(demo.stories[0]), 'tour-next'));
      analysisElement.prepend(story);
    }
  }
  const journeyMockup = !presenting && mockup && scenario && currentMockup();
  const client = !analytical && !usageRef && (mode !== 'architecture' || journeyMockup);
  const diagram = client && mode === 'frontend' && clientRoot && settings().diagram;
  const panel = get('frontend-panel');
  panel.hidden = !client;
  panel.classList.toggle('client-diagram', Boolean(diagram));
  panel.replaceChildren();
  const graphVisible = model.loaded && (analytical ? analysis.diagram : !client || diagram);
  get('graph').toggleAttribute('hidden', !graphVisible);
  get('canvas-controls').hidden = !graphVisible;
  get('legend').hidden = analytical ? !analysis.diagram : client && !diagram;
  renderNavigator();
  renderResearch();
  renderBreadcrumbs();
  renderJourneyContext();
  const answer = get('demo-answer');
  answer.hidden = demoQuestion === undefined || presenting || Boolean(sourceStory);
  answer.textContent = demoQuestion === undefined ? '' : demo.questions[Number(demoQuestion)].answer;
  if (presenting) presentationMove = renderPresentation(get('presentation'), {
    scenario, step: journeyStep, groups: demo.presentation.journey === scenario.id ? demo.presentation.groups : undefined, technical,
    continueTour: tour && scenario.id === demo.presentation.journey ? tourPreview : undefined,
    move: moveJourney, toggle: value => { technical = value; storeLocation(false); render(); get('presentation').querySelector(`[aria-pressed="true"]`)?.focus(); },
    exit: () => showPresentation(false), explore: () => showPresentation(false, true),
  }, { html, button });
  if (client) {
    if (journeyMockup) renderMockup(panel, journeyMockup, { selected, active: relation?.source, select: selectNode, html, button });
    else if (mode === 'page') {
      renderPage(panel);
      panel.scrollTop = pageScroll.get(pageRef) ?? 0;
    } else renderFrontend(panel);
    if (mode === 'frontend' && clientRoot && !diagram) panel.scrollTop = settings().scroll;
    updateClientSelection();
  }
  if ((!analytical && !client) || diagram || (analytical && analysis.diagram)) {
    renderGraph();
    const saved = diagram ? settings().camera : !usageRef && architectureCamera?.scope === scope ? architectureCamera.camera : undefined;
    if (saved && !scenario) { camera = { ...saved }; applyCamera(); }
  } else get('graph-status').textContent = '';
  renderInspector();
  if (sourceStory) {
    get('view-title').textContent = 'Code → Architecture';
    if (tour) {
      const end = html('div', undefined, 'client-controls');
      end.append(html('strong', 'Follow the code through its annotation to the generated YAML.'),
        button('Open your manifest', () => get('open-catalog').click()),
        button('Finish tour', () => navigateDemo({ overview: '' }), 'tour-next'));
      analysisElement.prepend(end);
    }
  }
  if (tour && client && mockup && currentMockup() && !scenario) {
    const bar = html('div', undefined, 'client-controls');
    bar.append(html('strong', 'Select a block to inspect its dependencies.'),
      button('Next: field impact', () => navigateDemo({ ...demo.tierStory.route, tour: 1 }), 'tour-next'));
    panel.prepend(bar);
  }
}

function installCatalog(catalog) {
  closeStep();
  analysis.reset();
  model = catalog;
  tour = false;
  impactContext = {};
  exploredCamera = undefined;
  mockup = false;
  sourceStory = undefined;
  demoQuestion = undefined;
  searchEntries = searchIndex(catalog.nodes, catalog.edges);
  savedViews = viewStore(catalog.catalogId ?? catalog.snapshot?.snapshotId ?? catalog.versionId ?? '', {
    getItem: key => localStorage.getItem(key), setItem: (key, value) => localStorage.setItem(key, value),
  });
  clientSettings = new Map();
  pageScroll = new Map();
  architectureCamera = undefined;
  usageReturn = undefined;
  scenario = null;
  journeys = catalog.journeys ?? [];
  journeyError = undefined;
  journeyReturn = undefined;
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
  get('changes-mode').disabled = !model.loaded;
  get('runtime-mode').disabled = !model.loaded;
}

get('open-catalog').addEventListener('click', () => get('catalog-file').click());
get('demo-home').addEventListener('click', () => {
  if (activeDemo()) navigateDemo({ overview: '' });
  else location.assign(location.pathname);
});
get('catalog-file').addEventListener('change', async event => {
  const input = event.currentTarget;
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  const error = get('catalog-error');
  error.hidden = true;
  get('open-catalog').disabled = true;
  const version = ++loadVersion;
  try {
    if (file.size > 16 * 1024 * 1024) throw new Error('Catalog exceeds 16 MiB');
    let catalog;
    if (staticCatalog) {
      const text = await readLocal(file);
      catalog = { ...await staticCatalog.parse(text, true), catalogId: await fingerprint(text) };
    }
    else {
      const response = await fetch('./api/open-catalog', { method: 'POST', headers: { 'Content-Type': 'application/yaml' }, body: file });
      if (!response.ok) throw new Error(await response.text() || 'Could not open the manifest');
      catalog = await response.json();
    }
    if (version !== loadVersion) return;
    const linked = new URLSearchParams(location.hash.slice(1)).get('catalog') === catalog.catalogId;
    history.replaceState(null, '', `${location.pathname}${location.search}${linked ? location.hash : ''}`);
    get('search').value = '';
    installCatalog({ ...catalog, localImport: true });
  } catch (failure) {
    error.textContent = failure.message;
    error.hidden = false;
  } finally {
    get('open-catalog').disabled = false;
  }
});

function attachJourneys(payload, catalog) {
  if (catalog !== model) return;
  journeys = validateJourneys(payload, model.catalogId, nodes, edgesById);
  journeyError = undefined;
  renderScenarios();
  currentLocation();
}

get('journey-file').addEventListener('change', async event => {
  const catalog = model;
  const file = event.currentTarget.files[0];
  event.currentTarget.value = '';
  if (!file) return;
  try { attachJourneys(JSON.parse(await readLocal(file)), catalog); }
  catch (failure) {
    if (model === catalog) { journeyError = failure.message; renderScenarios(); }
  }
});

get('search').addEventListener('input', () => { searchLimit = 120; if (model) renderNavigator(); });
get('architecture-mode').addEventListener('click', () => { if (analysis.mode) analysis.reset(); openScope(scope); });
get('frontend-mode').addEventListener('click', () => { if (analysis.mode) analysis.reset(); openClient(selected ?? scope ?? clientRoot); });
get('changes-mode').addEventListener('click', () => openAnalysis('changes'));
get('runtime-mode').addEventListener('click', () => openAnalysis('runtime'));
get('open-step').addEventListener('click', openStep);
get('close-usage').addEventListener('click', () => showUsage(null));
get('close-step').addEventListener('click', () => closeStep(true));
get('step-current').addEventListener('click', () => { proposed = false; renderStep(); });
get('step-proposed').addEventListener('click', () => { proposed = true; renderStep(); });
get('step-preview').addEventListener('keydown', event => { if (event.key === 'Escape') closeStep(true); });
get('analysis-panel').addEventListener('keydown', event => { if (event.key === 'Escape') { analysis.close(); get('view-title').focus(); } });
get('fit').addEventListener('click', fit);
get('focus-links').addEventListener('click', () => {
  const boxes = [...svg.querySelectorAll('.is-related')].map(element => {
    const box = element.getBBox();
    const shift = element.transform.baseVal.consolidate()?.matrix;
    return { x: box.x + (shift?.e ?? 0), y: box.y + (shift?.f ?? 0), width: box.width, height: box.height };
  });
  if (!boxes.length) return;
  const x = Math.min(...boxes.map(box => box.x)) - 32;
  const y = Math.min(...boxes.map(box => box.y)) - 42;
  camera = { x, y, width: Math.max(...boxes.map(box => box.x + box.width)) - x + 32,
    height: Math.max(...boxes.map(box => box.y + box.height)) - y + 42 };
  applyCamera();
});
svg.addEventListener('keydown', event => { if (event.key === 'Escape') updateSelection(true); });
svg.addEventListener('click', event => { if (event.target === svg) updateSelection(true); });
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
addEventListener('popstate', () => { if (model) { rememberPosition(); currentLocation(); } });
addEventListener('hashchange', () => { if (model) currentLocation(); });
addEventListener('keydown', event => {
  if (!present || !scenario || !activeDemo() || event.defaultPrevented || event.target.closest?.('input, select, textarea, dialog, [contenteditable]')) return;
  if (event.key === 'Escape') { event.preventDefault(); showPresentation(false); }
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); presentationMove?.(event.key === 'ArrowLeft' ? -1 : 1); }
});

try {
  const startup = document.querySelector('meta[name="default-manifest"]');
  let journeyPath;
  let initial;
  if (startup) {
    staticCatalog = await import('./static-catalog.js');
    initial = { loaded: false, usageAvailable: true, nodes: [], edges: [], contracts: [], roots: [], overview: [] };
    try {
      const parameter = new URLSearchParams(location.search).get('manifest');
      const path = parameter ?? startup.content;
      if (path) {
        const opened = await staticCatalog.open(path, location.href, true);
        initial = { ...opened.model, catalogId: await fingerprint(opened.text) };
        if (path === startup.content) journeyPath = document.querySelector('meta[name="default-journeys"]')?.content;
      }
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
  if (!initial.catalogId && !initial.snapshot && initial.loaded) initial.versionId = await fingerprint(JSON.stringify([initial.nodes, initial.edges]));
  const demoPath = document.querySelector('meta[name="demo-materials"]')?.content;
  loadingDemo = Boolean(journeyPath && demoPath);
  get('open-catalog').hidden = initial.loaded === undefined;
  installCatalog(initial.loaded === undefined ? { ...initial, loaded: true } : initial);
  if (journeyPath) {
    const catalog = model;
    readSiteFile(journeyPath, location.href, '.json').then(async text => {
      attachJourneys(JSON.parse(text), catalog);
      if (model === catalog) model.demo = true;
      if (demoPath) {
        const data = JSON.parse(await readSiteFile(demoPath, location.href, '.json'));
        if (data.catalogId === catalog.catalogId && /^https:\/\/github\.com\/[\w-]+\/[\w-]+$/.test(data.repository)) {
          demo = data;
        }
      }
    }).catch(failure => {
      if (catalog === model) { journeyError = failure.message; renderScenarios(); }
    }).finally(() => {
      loadingDemo = false;
      if (demo && model === catalog) currentLocation();
    });
  }
  if (model.tools) {
    const available = await registerTools(document.modelContext ?? navigator.modelContext, model.tools, querySnapshot, showView);
    get('catalog-count').textContent += available ? ' · WebMCP ready' : ' · WebMCP unavailable';
  }
} catch {
  get('graph-status').textContent = 'Could not load the catalog';
} finally {
  get('open-catalog').disabled = false;
}
