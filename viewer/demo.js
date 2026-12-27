// Columns describe placement only. All arrows still come from the catalog.
export function demoColumns(columns) {
  const positions = new Map();
  const height = 114 + (Math.max(...columns.map(column => column.length)) - 1) * 86;
  columns.forEach((column, i) => column.forEach((ref, j) => {
    const y = column.length === 1 ? (height - 70) / 2 : 22 + (height - 114) * j / (column.length - 1);
    const reserveControls = columns.length === 3 && i === 0;
    positions.set(ref, { x: 25 + i * 344, y: reserveControls ? 22 + j * 116 : y });
  }));
  return { positions, width: 232 + (columns.length - 1) * 344, height };
}

export function renderOverview(panel, demo, { html, button, navigate }) {
  const heading = html('header', undefined, 'demo-intro');
  const title = html('h2', demo.name);
  title.tabIndex = -1;
  heading.append(html('p', 'Architecture Explorer / Synthetic model', 'demo-kicker'), title, html('p', demo.description));
  const controls = html('div', undefined, 'demo-actions');
  controls.append(button('Start guided tour', () => navigate({ ...demo.questions[0].route, present: 1, tour: 1 }), 'demo-primary'));
  const repository = html('a', 'Repository', 'text-button');
  repository.href = demo.repository;
  controls.append(repository);
  heading.append(controls);
  const counts = html('dl', undefined, 'demo-counts');
  for (const [name, count] of Object.entries(demo.counts)) {
    const item = html('div');
    item.append(html('dt', name), html('dd', count));
    counts.append(item);
  }
  const questions = html('section', undefined, 'demo-questions');
  questions.append(html('h3', 'Explore a question'));
  for (const [index, { title, answer, route }] of demo.questions.entries()) {
    const control = button(title, () => navigate({ ...route, question: index }), 'demo-question');
    control.append(html('small', answer));
    questions.append(control);
  }
  const shortcuts = html('nav', undefined, 'demo-actions');
  shortcuts.setAttribute('aria-label', 'Explorer shortcuts');
  for (const [label, route] of [['Architecture', { mode: 'architecture' }], ['Frontend', { mode: 'frontend' }], ['Journeys', demo.questions[0].route], ['Impact', demo.questions[1].route]]) shortcuts.append(button(label, () => navigate(route)));
  panel.replaceChildren(heading, counts, questions, shortcuts);
}

export function renderPresentation(panel, { scenario, step, groups, technical, move, toggle, exit, explore, continueTour }, { html, button }) {
  const groupIndex = groups?.findIndex(group => group.steps.includes(step + 1)) ?? -1;
  const group = groups?.[groupIndex];
  const business = Boolean(group && !technical);
  const index = business ? groupIndex : step;
  const total = business ? groups.length : scenario.steps.length;
  const go = position => move(business ? groups[position].steps[0] - 1 : position);
  const current = scenario.steps[step];
  const copy = html('div', undefined, 'present-copy');
  const heading = html('h3', business ? group.title : current.title);
  heading.tabIndex = -1;
  copy.append(html('p', `${scenario.title} · ${index + 1} / ${total}`, 'demo-kicker'), heading,
    html('p', business ? group.text : current.condition ?? 'Documented sequence, not observed traffic.'));
  const controls = html('div', undefined, 'client-controls');
  const choose = html('select');
  choose.setAttribute('aria-label', 'Presentation section');
  for (let position = 0; position < total; position++) {
    const option = html('option', business ? groups[position].title : scenario.steps[position].title);
    option.value = position;
    choose.append(option);
  }
  choose.value = index;
  choose.addEventListener('change', () => go(Number(choose.value)));
  const previous = button('Previous', () => go(index - 1));
  const finish = index === total - 1 && continueTour;
  const next = button(finish ? 'Next: order screen' : 'Next', finish || (() => go(index + 1)));
  previous.disabled = index === 0;
  next.disabled = index === total - 1 && !finish;
  if (finish) next.className = 'tour-next';
  controls.append(previous, choose, next);
  if (groups) for (const [label, value] of [['Business', false], ['Technical', true]]) {
    const control = button(label, () => toggle(value));
    control.setAttribute('aria-pressed', String(technical === value));
    controls.append(control);
  }
  controls.append(button('Explore this step', explore), button('Exit presentation', exit));
  panel.replaceChildren(copy, controls);
  return direction => {
    if (finish && direction > 0) return finish();
    if (index + direction >= 0 && index + direction < total) go(index + direction);
  };
}

export function renderMockup(panel, preview, { selected, active, select, html, button }) {
  const sheet = html('section', undefined, 'demo-mockup');
  const heading = html('header');
  heading.append(html('span', 'Illustrative UI', 'demo-kicker'), html('h3', preview.title), html('p', preview.record));
  const grid = html('div', undefined, 'demo-mockup-grid');
  for (const block of preview.blocks) {
    const control = button(block.title, () => select(block.ref), 'demo-block');
    control.dataset.clientRef = block.ref;
    control.setAttribute('aria-pressed', String((selected ?? active) === block.ref));
    if (block.search) control.append(html('span', block.search, 'mock-search'));
    for (const [label, value] of block.rows) {
      const row = html('span');
      row.append(html('span', label), html('strong', value));
      control.append(row);
    }
    if (block.action) control.append(html('span', block.action, 'mock-action'));
    grid.append(control);
  }
  sheet.append(heading, grid);
  panel.append(sheet);
}

export function renderSourceStory(panel, story, demo, { html, button, navigate, impactContext }) {
  panel.append(html('p', 'Source evidence / Synthetic repository', 'demo-kicker'), html('h3', story.title), html('p', story.note));
  const controls = html('div', undefined, 'client-controls');
  controls.append(button('Back to field impact', () => navigate({ ...impactContext, impact: story.target, operation: story.operation, [story.direction]: story.field })),
    button('Open declared relation', () => navigate({ scope: story.ref, edge: story.edge, op: story.operation })));
  if (story.href && /^https:\/\/github\.com\/[\w-]+\/[\w-]+\/blob\/[a-f0-9]{40}\/examples\/crm-source\/workspace\/src\/[\w-]+\.ts#L\d+$/.test(story.href)) {
    const source = html('a', `${story.file}:${story.line}`, 'text-button');
    source.href = story.href;
    controls.append(source);
  }
  panel.append(controls);
  const flow = html('div', undefined, 'source-flow');
  for (const [label, content] of [['Code', story.code], ['Annotation', story.annotation], ['YAML', story.yaml]]) {
    const block = html('section');
    block.append(html('h4', label), html('pre', content));
    flow.append(block);
  }
  panel.append(flow);
  const catalogs = html('nav', undefined, 'demo-actions');
  catalogs.setAttribute('aria-label', 'Generated catalogs');
  for (const { file, repository } of [...demo.catalogs, { file: 'combined.yaml', repository: 'combined.yaml' }]) {
    if (!/^(?:catalogs\/[a-z-]+|combined)\.yaml$/.test(file)) continue;
    const link = html('a', repository, 'text-button');
    link.href = `./${file}`;
    catalogs.append(link);
  }
  panel.insertBefore(catalogs, flow);
}