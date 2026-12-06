// A working copy of Folderplane's board for the website. It follows the app's own rules
// (web/src/board): labels above objects, snapping with guides, selection, groups that carry
// what sits inside them, pan and zoom with three detail levels, a minimap, Quick Look and autosave.
// The files are a small sample library that lives in this page.
(() => {
  const root = document.querySelector('[data-board]');
  if (!root) return;

  /* ---------- Constants from the app ---------- */
  const ZOOM_MIN = 0.1, ZOOM_MAX = 4, ZOOM_STEP = 1.25;
  const SNAP_DISTANCE = 8, KEY_MOVE = 8, KEY_PAN = 80, DRAG_THRESHOLD = 3;
  const LABEL_SPACE = 32, GROUP_PADDING = 32;
  const MIN_SIZE = { folder: [360, 240], file: [220, 120], note: [160, 80], group: [200, 120] };
  const STORE = 'folderplane-site-board-v2';
  const detailLevel = z => (z >= 0.6 ? 'full' : z >= 0.28 ? 'overview' : 'map');

  /* ---------- The sample library ---------- */
  const IMG = name => `assets/${name}`;
  const LIB = {
    '': { kind: 'folder', children: ['Documents', 'Photos', 'Projects'] },
    Documents: { kind: 'folder', children: ['Documents/Notes.txt'] },
    'Documents/Notes.txt': { kind: 'text', size: '96 bytes', modified: 'Dec 2', text: 'Ideas for the trip\n\n- Pack the wide lens\n- Back up the card every night\n- Print the ferry times' },
    Photos: { kind: 'folder', children: ['Photos/Blue Marble.jpg', 'Photos/Earthrise.jpg', 'Photos/Moon orbit.jpg', 'Photos/README.txt'] },
    'Photos/Blue Marble.jpg': { kind: 'image', size: '114 KB', modified: 'Dec 6', src: IMG('blue-marble.jpg'), dims: '720 × 720', credit: 'NASA, Apollo 17' },
    'Photos/Earthrise.jpg': { kind: 'image', size: '41 KB', modified: 'Dec 6', src: IMG('earthrise.jpg'), dims: '720 × 720', credit: 'NASA, Apollo 8' },
    'Photos/Moon orbit.jpg': { kind: 'image', size: '59 KB', modified: 'Dec 6', src: IMG('moon-orbit.jpg'), dims: '720 × 720', credit: 'NASA, Apollo 11' },
    'Photos/README.txt': { kind: 'text', size: '60 bytes', modified: 'Dec 1', text: 'Add sample images here to try thumbnails and image viewers.' },
    Projects: { kind: 'folder', children: ['Projects/Launch checklist.md', 'Projects/Welcome.md'] },
    'Projects/Launch checklist.md': { kind: 'markdown', size: '209 bytes', modified: 'Just now', md: '# Website refresh\n\n## This week\n\n- [x] Collect reference images\n- [x] Draft the project outline\n- [ ] Choose the cover image\n- [ ] Review the mobile layout' },
    'Projects/Welcome.md': { kind: 'markdown', size: '142 bytes', modified: '2 min ago', md: '# Folderplane sample library\n\nUse this sample library to try browsing and boards.' },
  };
  const nameOf = path => path.split('/').pop() || 'Library';
  const typeOf = path => LIB[path]?.kind || 'other';
  const KIND_LABEL = { image: 'Image', text: 'Text', markdown: 'Markdown', folder: 'Folder' };

  /* ---------- Icons (paths from web/src/ui/Icon.tsx and files/FileIcon.tsx) ---------- */
  const P = {
    folder: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.4a1.5 1.5 0 0 1 1 .4L11.5 7h8A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5v-11Z" fill="currentColor" fill-opacity=".2"/>',
    group: '<path d="M4.5 8V6a1.5 1.5 0 0 1 1.5-1.5h2M16 4.5h2A1.5 1.5 0 0 1 19.5 6v2M19.5 16v2a1.5 1.5 0 0 1-1.5 1.5h-2M8 19.5H6A1.5 1.5 0 0 1 4.5 18v-2M10.5 4.5h3M10.5 19.5h3M4.5 10.5v3M19.5 10.5v3"/>',
    note: '<path d="M5.5 4.5h13a1 1 0 0 1 1 1v9l-5 5h-9a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1Zm9 15v-4a1 1 0 0 1 1-1h4M8.5 9h7m-7 3.5h4"/>',
    maximize: '<path d="M9 4.5H5.5a1 1 0 0 0-1 1V9M15 4.5h3.5a1 1 0 0 1 1 1V9M9 19.5H5.5a1 1 0 0 1-1-1V15m10.5 4.5h3.5a1 1 0 0 0 1-1V15"/>',
    restore: '<path d="M4.5 9H8a1 1 0 0 0 1-1V4.5M19.5 9H16a1 1 0 0 1-1-1V4.5M4.5 15H8a1 1 0 0 1 1 1v3.5m10.5-4.5H16a1 1 0 0 0-1 1v3.5"/>',
    close: '<path d="m7 7 10 10M17 7 7 17"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    fit: '<path d="M9 4.5H5.5a1 1 0 0 0-1 1V9M15 4.5h3.5a1 1 0 0 1 1 1V9M9 19.5H5.5a1 1 0 0 1-1-1V15m10.5 4.5h3.5a1 1 0 0 0 1-1V15M9 9h6v6H9z"/>',
    map: '<path d="M9 5 4 7v12l5-2 6 2 5-2V5l-5 2-6-2Zm0 0v12m6-10v12"/>',
    list: '<path d="M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01"/>',
    grid: '<rect x="4.5" y="4.5" width="6" height="6" rx="1.2"/><rect x="13.5" y="4.5" width="6" height="6" rx="1.2"/><rect x="4.5" y="13.5" width="6" height="6" rx="1.2"/><rect x="13.5" y="13.5" width="6" height="6" rx="1.2"/>',
    search: '<circle cx="11" cy="11" r="6"/><path d="m20 20-4.2-4.2"/>',
    back: '<path d="M19 12H5m6-6-6 6 6 6"/>',
    forward: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
    up: '<path d="M12 19V5m-6 6 6-6 6 6"/>',
    chevron: '<path d="m10 7 5 5-5 5"/>',
    lock: '<rect x="5.5" y="10.5" width="13" height="9" rx="1.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
    pin: '<path d="M14.5 4.5 19.5 9.5M9 15l-4.5 4.5M16.5 6.5l-6 4-2-.5-2 2 7.5 7.5 2-2-.5-2 4-6"/>',
    info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.8v.01"/>',
    more: '<path d="M6 12h.01M12 12h.01M18 12h.01" stroke-width="2.6"/>',
  };
  const icon = (name, size = 16) => `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name]}</svg>`;
  const folderGlyph = (size = 16) => `<svg class="glyph-folder" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path class="fb" d="M2.5 6.6a2.1 2.1 0 0 1 2.1-2.1h4.1c.6 0 1.1.2 1.5.6l1.3 1.3h7.9a2.1 2.1 0 0 1 2.1 2.1v9.4a2.1 2.1 0 0 1-2.1 2.1H4.6a2.1 2.1 0 0 1-2.1-2.1Z"/><path class="ff" d="M2.5 9.6a2.1 2.1 0 0 1 2.1-2.1h14.8a2.1 2.1 0 0 1 2.1 2.1v7.8a2.1 2.1 0 0 1-2.1 2.1H4.6a2.1 2.1 0 0 1-2.1-2.1Z"/><path class="fs" d="M2.5 9.6a2.1 2.1 0 0 1 2.1-2.1h14.8a2.1 2.1 0 0 1 2.1 2.1v.6H2.5Z"/></svg>`;
  const fileGlyph = (path, size = 16) => {
    const kind = typeOf(path);
    if (kind === 'folder') return folderGlyph(size);
    const ext = nameOf(path).split('.').pop().toUpperCase();
    const label = size >= 36 && ext.length <= 4 ? `<text x="11.65" y="19.35" text-anchor="middle" font-size="3.9">${ext}</text>` : '';
    return `<svg class="glyph-file" data-category="${kind}" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path class="paper" d="M6.3 2.5h7.5l5 5v12.2a1.8 1.8 0 0 1-1.8 1.8H6.3a1.8 1.8 0 0 1-1.8-1.8V4.3a1.8 1.8 0 0 1 1.8-1.8Z"/><path class="fold" d="M13.8 2.5v3.2a1.8 1.8 0 0 0 1.8 1.8h3.2Z"/><path class="band" d="M4.5 14.2h14.3v5.5a1.8 1.8 0 0 1-1.8 1.8H6.3a1.8 1.8 0 0 1-1.8-1.8Z"/>${label}</svg>`;
  };
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  /* ---------- Geometry (ported from web/src/board/geometry.ts and camera.ts) ---------- */
  const clampZoom = z => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
  const boundsOf = rects => {
    if (!rects.length) return null;
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (const o of rects) { l = Math.min(l, o.x); t = Math.min(t, o.y); r = Math.max(r, o.x + o.width); b = Math.max(b, o.y + o.height); }
    return { x: l, y: t, width: r - l, height: b - t };
  };
  const intersects = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
  const membersOf = (area, objects) => objects.filter(o => {
    if (o.id === area.id) return false;
    const cx = o.x + o.width / 2, cy = o.y + o.height / 2;
    return cx >= area.x && cx <= area.x + area.width && cy >= area.y && cy <= area.y + area.height;
  });
  const PARTS = ['start', 'center', 'end'];
  const linesOf = (r, axis) => { const s = axis === 'x' ? r.x : r.y, n = axis === 'x' ? r.width : r.height; return { start: s, center: s + n / 2, end: s + n }; };
  const compatible = (a, b) => (a === 'center') === (b === 'center');
  function snapAxis(rect, others, axis, parts, threshold) {
    const own = linesOf(rect, axis); let best = 0, bestD = threshold;
    for (const o of others) { const th = linesOf(o, axis); for (const p of parts) for (const t of PARTS) { if (!compatible(p, t)) continue; const d = Math.abs(th[t] - own[p]); if (d <= bestD) { bestD = d; best = th[t] - own[p]; } } }
    return best;
  }
  function guidesFor(rect, others, axis, parts) {
    const across = axis === 'x' ? 'y' : 'x', own = linesOf(rect, axis), span = linesOf(rect, across), by = new Map();
    for (const o of others) { const th = linesOf(o, axis), os = linesOf(o, across); for (const p of parts) for (const t of PARTS) {
      if (!compatible(p, t) || Math.abs(th[t] - own[p]) > 0.5) continue;
      const pos = th[t], ex = by.get(pos);
      by.set(pos, { axis, position: pos, from: Math.min(span.start, os.start, ex?.from ?? Infinity), to: Math.max(span.end, os.end, ex?.to ?? -Infinity) });
    } }
    return [...by.values()];
  }
  function snapToNeighbours(rect, others, threshold, parts = { x: PARTS, y: PARTS }) {
    const dx = snapAxis(rect, others, 'x', parts.x, threshold), dy = snapAxis(rect, others, 'y', parts.y, threshold);
    const s = { ...rect, x: rect.x + dx, y: rect.y + dy };
    return { dx, dy, guides: [...guidesFor(s, others, 'x', parts.x), ...guidesFor(s, others, 'y', parts.y)] };
  }
  const resizeParts = e => ({ x: e.includes('e') ? ['end'] : e.includes('w') ? ['start'] : [], y: e.includes('s') ? ['end'] : e.includes('n') ? ['start'] : [] });
  function resizeRect(start, edge, dx, dy, kind) {
    const [mw, mh] = MIN_SIZE[kind]; let { x, y, width, height } = start;
    if (edge.includes('e')) width = Math.max(mw, start.width + dx);
    if (edge.includes('s')) height = Math.max(mh, start.height + dy);
    if (edge.includes('w')) { width = Math.max(mw, start.width - dx); x = start.x + start.width - width; }
    if (edge.includes('n')) { height = Math.max(mh, start.height - dy); y = start.y + start.height - height; }
    return { x, y, width, height };
  }
  function placeNear(anchor, size, others, gap = 32) {
    const s = anchor ? { x: anchor.x + anchor.width + gap, y: anchor.y } : { x: 0, y: 0 };
    for (let i = 0; i < 40; i++) {
      const c = { x: s.x, y: s.y + i * (gap + 24), ...size };
      if (!others.some(o => c.x < o.x + o.width + gap / 2 && c.x + c.width + gap / 2 > o.x && c.y < o.y + o.height + gap / 2 && c.y + c.height + gap / 2 > o.y)) return c;
    }
    return { ...s, ...size };
  }

  /* ---------- The document ---------- */
  // Two starting arrangements of the same sample board: side by side for wide screens, stacked for
  // narrow ones, so both open at full detail. Each keeps its own saved copy.
  const NARROW = root.clientWidth < 900;
  const STORE_KEY = `${STORE}-${NARROW ? 'narrow' : 'wide'}`;
  const note = 'Keep close\nPhotos, working files and notes in one place.\nNext: review the first layout.';
  const DEFAULT = () => ({
    camera: null,
    objects: NARROW ? [
      { id: 'g1', kind: 'group', name: 'Reference library', x: 0, y: 0, width: 388, height: 676 },
      { id: 'f1', kind: 'folder', path: 'Photos', view: 'grid', x: 24, y: 56, width: 360, height: 300 },
      { id: 'i1', kind: 'file', path: 'Photos/Earthrise.jpg', x: 24, y: 420, width: 360, height: 232 },
      { id: 'f2', kind: 'folder', path: 'Projects', view: 'list', x: 24, y: 760, width: 360, height: 176 },
      { id: 'm1', kind: 'file', path: 'Projects/Launch checklist.md', x: 24, y: 1000, width: 360, height: 248 },
      { id: 'n1', kind: 'note', text: note, x: 24, y: 1312, width: 360, height: 128 },
    ] : [
      { id: 'g1', kind: 'group', name: 'Reference library', x: 0, y: 0, width: 744, height: 712 },
      { id: 'f1', kind: 'folder', path: 'Photos', view: 'grid', x: 24, y: 56, width: 696, height: 248 },
      { id: 'i1', kind: 'file', path: 'Photos/Earthrise.jpg', x: 24, y: 368, width: 332, height: 320 },
      { id: 'i2', kind: 'file', path: 'Photos/Blue Marble.jpg', x: 388, y: 368, width: 332, height: 320 },
      { id: 'f2', kind: 'folder', path: 'Projects', view: 'list', x: 800, y: 56, width: 440, height: 176 },
      { id: 'm1', kind: 'file', path: 'Projects/Launch checklist.md', x: 800, y: 296, width: 440, height: 248 },
      { id: 'n1', kind: 'note', text: note, x: 800, y: 584, width: 440, height: 128 },
    ],
  });
  // Where the camera starts: everything fitted on a wide board; on a narrow one, the column's width,
  // read from the top, so the frames open at full detail.
  const startCamera = () => {
    const all = boundsOf(doc.objects);
    if (!NARROW) return cameraFitting(all);
    const w = viewport.clientWidth, zoom = clampZoom(Math.min(1, (w - 40) / all.width));
    return { zoom, x: all.x - (w / zoom - all.width) / 2, y: all.y - LABEL_SPACE - 60 / zoom };
  };
  let doc = load() || DEFAULT();
  const selection = new Set();
  let focus = null; // { id, camera } while an object is focused
  const local = new Map(); // per-frame view state that isn't saved: history, filter, selected entry

  function load() {
    try { const d = JSON.parse(localStorage.getItem(STORE_KEY)); return d && Array.isArray(d.objects) ? d : null; } catch { return null; }
  }
  let saveTimer = 0;
  function save() {
    root.querySelector('[data-saved]').dataset.state = 'saving';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try { localStorage.setItem(STORE_KEY, JSON.stringify({ camera: doc.camera, objects: doc.objects })); } catch {}
      root.querySelector('[data-saved]').dataset.state = 'saved';
      resetBtn.hidden = false;
    }, 450);
  }

  /* ---------- DOM ---------- */
  const viewport = root.querySelector('[data-viewport]');
  const world = root.querySelector('[data-world]');
  const gridEl = root.querySelector('[data-grid]');
  const guidesEl = root.querySelector('[data-guides]');
  const marqueeEl = root.querySelector('[data-marquee]');
  const minimap = root.querySelector('[data-minimap]');
  const zoomReadout = root.querySelector('[data-zoom]');
  const resetBtn = document.querySelector('[data-board-reset]');
  const els = new Map();
  let cam = { x: 0, y: 0, zoom: 1 };

  const size = () => ({ width: viewport.clientWidth, height: viewport.clientHeight });
  const clientToViewport = (cx, cy) => { const r = viewport.getBoundingClientRect(); return { x: cx - r.left, y: cy - r.top }; };
  const screenToWorld = (c, p) => ({ x: c.x + p.x / c.zoom, y: c.y + p.y / c.zoom });
  const zoomAt = (c, z, a) => { const n = clampZoom(z), w = screenToWorld(c, a); return { x: w.x - a.x / n, y: w.y - a.y / n, zoom: n }; };
  // Room the floating chrome covers, so fitting keeps objects clear of it (the app's safe area).
  const safe = () => ({ top: 56, bottom: viewport.clientWidth >= 900 ? 72 : 64, left: 16, right: viewport.clientWidth >= 900 ? 232 : 16 });
  function cameraFitting(rect, padding = 24) {
    const s = size(), i = safe();
    const area = { width: Math.max(200, s.width - i.left - i.right), height: Math.max(160, s.height - i.top - i.bottom) };
    const r = { ...rect, y: rect.y - LABEL_SPACE, height: rect.height + LABEL_SPACE };
    const zoom = clampZoom(Math.min(1, (area.width - padding * 2) / Math.max(r.width, 1), (area.height - padding * 2) / Math.max(r.height, 1)));
    return { x: r.x + r.width / 2 - area.width / 2 / zoom - i.left / zoom, y: r.y + r.height / 2 - area.height / 2 / zoom - i.top / zoom, zoom };
  }

  let anim = 0;
  function setCamera(next, persist = true) {
    cam = { x: next.x, y: next.y, zoom: clampZoom(next.zoom) };
    doc.camera = cam;
    applyCamera();
    if (persist) save();
  }
  function animateTo(target) {
    cancelAnimationFrame(anim);
    const from = { ...cam }, t0 = performance.now(), dur = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 320;
    const ease = t => 1 - Math.pow(1 - t, 3);
    const step = now => {
      const t = dur ? Math.min(1, (now - t0) / dur) : 1, k = ease(t);
      // Interpolate zoom geometrically so the motion feels even.
      const zoom = from.zoom * Math.pow(target.zoom / from.zoom, k);
      setCamera({ x: from.x + (target.x - from.x) * k, y: from.y + (target.y - from.y) * k, zoom }, t === 1);
      if (t < 1) anim = requestAnimationFrame(step);
    };
    anim = requestAnimationFrame(step);
  }
  const fitAll = () => { const b = boundsOf(doc.objects); if (b) animateTo(cameraFitting(b)); };
  const fitSelection = () => { const sel = doc.objects.filter(o => selection.has(o.id)); const b = boundsOf(sel.length ? sel : doc.objects); if (b) animateTo(cameraFitting(b)); };
  const zoomBy = f => { const s = size(); animateTo(zoomAt(cam, cam.zoom * f, { x: s.width / 2, y: s.height / 2 })); };

  let lastDetail = null;
  function applyCamera() {
    world.style.transform = `translate(${-cam.x * cam.zoom}px, ${-cam.y * cam.zoom}px) scale(${cam.zoom})`;
    root.style.setProperty('--zoom', cam.zoom);
    const g = 22 * cam.zoom;
    gridEl.style.backgroundSize = `${g}px ${g}px`;
    gridEl.style.backgroundPosition = `${-cam.x * cam.zoom}px ${-cam.y * cam.zoom}px`;
    gridEl.style.opacity = cam.zoom < 0.25 ? 0 : 1;
    zoomReadout.textContent = `${Math.round(cam.zoom * 100)}%`;
    const d = detailLevel(cam.zoom);
    if (d !== lastDetail) { lastDetail = d; doc.objects.forEach(o => renderBody(o)); }
    drawMinimap();
  }

  /* ---------- Rendering objects ---------- */
  function labelFor(o) {
    if (o.kind === 'group') return { icon: icon('group'), title: o.name || 'Group', sub: '' };
    if (o.kind === 'note') return { icon: icon('note'), title: (o.text.split('\n')[0] || 'Note').slice(0, 40), sub: '' };
    if (o.kind === 'folder') return { icon: folderGlyph(), title: nameOf(o.path), sub: 'Library' };
    return { icon: fileGlyph(o.path), title: nameOf(o.path), sub: LIB[o.path]?.size || '' };
  }

  function mount(o) {
    const el = document.createElement('div');
    el.className = 'bo';
    el.dataset.kind = o.kind;
    el.dataset.id = o.id;
    el.innerHTML = `
      <div class="bo-label"><div class="bo-tab">
        <button type="button" class="bo-handle" data-label-handle></button>
        <span class="bo-actions">
          <button type="button" class="bo-act" data-act="focus" aria-label="Focus">${icon('maximize', 14)}</button>
          ${o.kind === 'group' ? '' : `<button type="button" class="bo-act" data-act="close" aria-label="Close frame">${icon('close', 14)}</button>`}
        </span>
      </div></div>
      <div class="bo-body"></div>
      ${['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].map(e => `<div class="bo-rs bo-${e}" data-edge="${e}" aria-hidden="true"></div>`).join('')}`;
    world.appendChild(el);
    els.set(o.id, el);
    wireObject(o, el);
    place(o);
    renderLabel(o);
    renderBody(o);
  }
  function place(o) {
    const el = els.get(o.id);
    if (!el) return;
    Object.assign(el.style, { left: `${o.x}px`, top: `${o.y}px`, width: `${o.width}px`, height: `${o.height}px`, zIndex: o.kind === 'group' ? 0 : doc.objects.indexOf(o) + 1 });
  }
  function renderLabel(o) {
    const el = els.get(o.id), l = labelFor(o);
    const h = el.querySelector('.bo-handle');
    h.innerHTML = `<span class="bo-icon">${l.icon}</span><span class="bo-title">${esc(l.title)}</span>${l.sub ? `<span class="bo-sub">${esc(l.sub)}</span>` : ''}`;
    h.setAttribute('aria-label', `${l.title}${l.sub ? `, ${l.sub}` : ''}. Drag or use arrow keys to move.`);
    el.querySelector('[data-act="focus"]').innerHTML = icon(focus?.id === o.id ? 'restore' : 'maximize', 14);
  }
  function renderSelection() {
    for (const [id, el] of els) el.toggleAttribute('data-selected', selection.has(id));
    drawMinimap();
  }

  function frameState(o) {
    if (!local.has(o.id)) local.set(o.id, { back: [], forward: [], filter: '', picked: null });
    return local.get(o.id);
  }

  function renderBody(o) {
    const el = els.get(o.id);
    if (!el) return;
    const body = el.querySelector('.bo-body');
    const detail = detailLevel(cam.zoom);
    el.dataset.detail = detail;
    if (o.kind === 'group') { body.innerHTML = ''; return; }
    if (o.kind === 'note') {
      if (detail === 'full') {
        if (!body.querySelector('textarea')) {
          body.innerHTML = '<textarea class="note-text" aria-label="Note" spellcheck="false"></textarea>';
          const ta = body.querySelector('textarea');
          ta.value = o.text;
          ta.addEventListener('input', () => { o.text = ta.value; renderLabel(o); save(); });
          ta.addEventListener('pointerdown', e => e.stopPropagation());
          ta.addEventListener('keydown', e => e.stopPropagation());
        }
      } else body.innerHTML = `<div class="note-preview">${esc(o.text)}</div>`;
      return;
    }
    if (o.kind === 'file') { body.innerHTML = fileBody(o.path, detail); return; }
    if (o.kind === 'folder') { body.innerHTML = folderBody(o, detail); wireFolder(o, body); }
  }

  function markdown(md) {
    return md.split('\n').map(line => {
      if (line.startsWith('## ')) return `<h3>${esc(line.slice(3))}</h3>`;
      if (line.startsWith('# ')) return `<h2>${esc(line.slice(2))}</h2>`;
      const task = line.match(/^- \[( |x)\] (.*)$/);
      if (task) return `<label class="md-task"><input type="checkbox" disabled ${task[1] === 'x' ? 'checked' : ''}> ${esc(task[2])}</label>`;
      if (line.startsWith('- ')) return `<li>${esc(line.slice(2))}</li>`;
      return line.trim() ? `<p>${esc(line)}</p>` : '';
    }).join('');
  }

  function fileBody(path, detail) {
    const f = LIB[path];
    if (!f) return '<p class="fv-message">This file isn’t in the sample library.</p>';
    if (f.kind === 'image') {
      const img = `<img src="${f.src}" alt="${esc(nameOf(path))}, ${esc(f.credit)}" draggable="false">`;
      return detail === 'map' ? `<div class="file-map"><div class="file-map-pic">${img}</div><span class="map-name">${esc(nameOf(path))}</span></div>` : `<div class="file-image">${img}</div>`;
    }
    const page = f.kind === 'markdown' ? `<div class="md">${markdown(f.md)}</div>` : `<pre class="txt">${esc(f.text)}</pre>`;
    if (detail === 'map') return `<div class="file-map"><div class="file-map-page">${page}</div><span class="map-name">${esc(nameOf(path))}</span></div>`;
    return `<div class="file-doc">${page}</div>`;
  }

  function entriesOf(o) {
    const st = frameState(o), q = st.filter.trim().toLowerCase();
    const all = (LIB[o.path]?.children || []).slice().sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
    return q ? all.filter(p => nameOf(p).toLowerCase().includes(q)) : all;
  }

  function thumb(path) {
    const f = LIB[path];
    if (f?.kind === 'image') return `<img src="${f.src}" alt="" draggable="false">`;
    if (f?.kind === 'folder') return `<span class="thumb-glyph">${folderGlyph(44)}</span>`;
    const text = f?.md || f?.text || '';
    return `<span class="thumb-page">${esc(text.replace(/[#\-\[\]x]/g, '').slice(0, 120))}</span>`;
  }

  function folderBody(o, detail) {
    const entries = entriesOf(o), all = LIB[o.path]?.children || [];
    if (detail === 'map') {
      return `<div class="fo-map">${folderGlyph(28)}<b class="fo-map-title">${esc(nameOf(o.path))}</b><span class="fo-map-count">${all.length} item${all.length === 1 ? '' : 's'}</span></div>`;
    }
    if (detail === 'overview') {
      return `<div class="fo-overview"><div class="fo-tiles">${all.slice(0, 8).map(p => `<span class="fo-tile">${thumb(p)}</span>`).join('')}</div><span class="fo-count">${all.length} item${all.length === 1 ? '' : 's'}</span></div>`;
    }
    const st = frameState(o);
    const crumbs = ['Library', ...(o.path ? o.path.split('/') : [])];
    const crumbHtml = crumbs.map((c, i) => {
      const target = crumbs.slice(1, i + 1).join('/');
      const current = i === crumbs.length - 1;
      return `${i ? `<span class="pb-sep">${icon('chevron', 12)}</span>` : ''}<button type="button" class="pb-crumb" data-go="${esc(target)}" ${current ? 'aria-current="page"' : ''}>${esc(c)}</button>`;
    }).join('');
    const tiles = o.view === 'grid'
      ? `<div class="eg">${entries.map(p => `<button type="button" class="eg-tile" data-entry="${esc(p)}" aria-selected="${st.picked === p}"><span class="eg-thumb">${thumb(p)}</span><span class="eg-name">${esc(nameOf(p))}</span><span class="eg-detail">${LIB[p].kind === 'folder' ? `${LIB[p].children.length} items` : esc(LIB[p].size)}</span></button>`).join('')}</div>`
      : `<div class="el"><div class="el-head"><span>Name</span><span>Modified</span><span>Size</span><span>Kind</span></div>${entries.map(p => `<button type="button" class="el-row" data-entry="${esc(p)}" aria-selected="${st.picked === p}"><span class="el-name">${fileGlyph(p)}<span>${esc(nameOf(p))}</span></span><span>${esc(LIB[p].modified || '—')}</span><span>${esc(LIB[p].size || '—')}</span><span>${KIND_LABEL[LIB[p].kind] || 'File'}</span></button>`).join('')}</div>`;
    const empty = entries.length ? '' : `<p class="fv-message">No items match “${esc(st.filter)}”.</p>`;
    return `<div class="fv">
      <div class="fv-bar">
        <span class="fv-nav">
          <button type="button" class="ibtn" data-nav="back" aria-label="Back" ${st.back.length ? '' : 'disabled'}>${icon('back', 15)}</button>
          <button type="button" class="ibtn" data-nav="forward" aria-label="Forward" ${st.forward.length ? '' : 'disabled'}>${icon('forward', 15)}</button>
          <button type="button" class="ibtn" data-nav="up" aria-label="Enclosing folder" ${o.path ? '' : 'disabled'}>${icon('up', 15)}</button>
        </span>
        <span class="pb">${crumbHtml}</span>
        <label class="fv-filter">${icon('search', 14)}<input type="search" placeholder="Filter" value="${esc(st.filter)}" aria-label="Filter ${esc(nameOf(o.path))}"></label>
        <span class="seg" role="group" aria-label="View">
          <button type="button" class="ibtn" data-view="list" aria-pressed="${o.view === 'list'}" aria-label="List">${icon('list', 15)}</button>
          <button type="button" class="ibtn" data-view="grid" aria-pressed="${o.view === 'grid'}" aria-label="Thumbnails">${icon('grid', 15)}</button>
        </span>
      </div>
      <div class="fv-content" tabindex="0">${tiles}${empty}</div>
      <div class="fv-status"><span>${entries.length} item${entries.length === 1 ? '' : 's'}</span><span class="fv-ro">${icon('lock', 12)} Read-only</span></div>
    </div>`;
  }

  function navigate(o, path, how = 'go') {
    const st = frameState(o);
    if (how === 'go') { if (path === o.path) return; st.back.push(o.path); st.forward = []; }
    if (how === 'back') { st.forward.push(o.path); path = st.back.pop(); }
    if (how === 'forward') { st.back.push(o.path); path = st.forward.pop(); }
    o.path = path; st.picked = null; st.filter = '';
    renderLabel(o); renderBody(o); save();
  }

  function wireFolder(o, body) {
    const st = frameState(o);
    body.querySelectorAll('[data-nav]').forEach(b => b.addEventListener('click', () => {
      const n = b.dataset.nav;
      if (n === 'up') navigate(o, o.path.split('/').slice(0, -1).join('/'));
      else navigate(o, null, n);
    }));
    body.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => navigate(o, b.dataset.go)));
    body.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => { o.view = b.dataset.view; renderBody(o); save(); }));
    const input = body.querySelector('.fv-filter input');
    if (input) {
      input.addEventListener('input', () => {
        st.filter = input.value;
        const pos = input.selectionStart;
        renderBody(o);
        const again = els.get(o.id).querySelector('.fv-filter input');
        again.focus(); again.setSelectionRange(pos, pos);
      });
      input.addEventListener('keydown', e => e.stopPropagation());
      input.addEventListener('pointerdown', e => e.stopPropagation());
    }
    const content = body.querySelector('.fv-content');
    if (!content) return;
    const entries = [...content.querySelectorAll('[data-entry]')];
    const pick = p => {
      st.picked = p;
      entries.forEach(e => e.setAttribute('aria-selected', e.dataset.entry === p));
    };
    const open = p => { if (LIB[p].kind === 'folder') navigate(o, p); else quickLook.open(o, p); };
    entries.forEach(e => {
      e.addEventListener('pointerup', ev => {
        if (ev.pointerType !== 'touch') return;
        if (st.picked === e.dataset.entry && e.dataset.armed) open(e.dataset.entry);
        entries.forEach(x => delete x.dataset.armed);
        e.dataset.armed = '1';
      });
      e.addEventListener('click', () => pick(e.dataset.entry));
      e.addEventListener('dblclick', () => open(e.dataset.entry));
      e.addEventListener('focus', () => pick(e.dataset.entry));
    });
    content.addEventListener('keydown', e => {
      const list = entries.map(x => x.dataset.entry);
      let i = list.indexOf(st.picked);
      if (e.key === ' ' && st.picked) { e.preventDefault(); e.stopPropagation(); if (LIB[st.picked].kind !== 'folder') quickLook.open(o, st.picked); return; }
      if (e.key === 'Enter' && st.picked) { e.preventDefault(); e.stopPropagation(); open(st.picked); return; }
      const cols = o.view === 'grid' ? Math.max(1, Math.round(content.clientWidth / (entries[0]?.offsetWidth || 1))) : 1;
      const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
      if (step === undefined || o.view === 'list' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return;
      e.preventDefault(); e.stopPropagation();
      i = Math.max(0, Math.min(list.length - 1, (i < 0 ? 0 : i + step)));
      pick(list[i]);
      entries[i].scrollIntoView({ block: 'nearest' });
    });
  }

  /* ---------- Interaction ---------- */
  const isFree = e => e.metaKey || e.ctrlKey;
  const withMembers = ids => {
    const moving = new Set(ids);
    for (const o of doc.objects) if (moving.has(o.id) && o.kind === 'group') membersOf(o, doc.objects).forEach(m => moving.add(m.id));
    return moving;
  };
  function raise(id) {
    const i = doc.objects.findIndex(o => o.id === id);
    if (i < 0 || doc.objects[i].kind === 'group') return;
    const [o] = doc.objects.splice(i, 1);
    doc.objects.push(o);
    doc.objects.forEach(place);
  }
  function select(id, mode) {
    if (mode === 'toggle') { selection.has(id) ? selection.delete(id) : selection.add(id); }
    else if (mode === 'replace' || !selection.has(id)) { selection.clear(); selection.add(id); }
    raise(id);
    renderSelection();
  }
  function setSelection(ids) { selection.clear(); ids.forEach(i => selection.add(i)); renderSelection(); }

  function showGuides(guides) {
    guidesEl.innerHTML = guides.map(g => g.axis === 'x'
      ? `<i class="guide" data-axis="x" style="left:${g.position}px;top:${g.from}px;height:${g.to - g.from}px"></i>`
      : `<i class="guide" data-axis="y" style="top:${g.position}px;left:${g.from}px;width:${g.to - g.from}px"></i>`).join('');
  }

  // The app's startPointerDrag: a threshold before a press becomes a drag, Esc cancels.
  function pointerDrag(e, { threshold = 0, cursor, onMove, onEnd, onCancel }) {
    const sx = e.clientX, sy = e.clientY, id = e.pointerId; let dragged = threshold === 0;
    const target = e.currentTarget;
    try { target.setPointerCapture(id); } catch {}
    if (cursor) document.documentElement.style.cursor = cursor;
    const move = ev => {
      if (ev.pointerId !== id) return;
      const dx = ev.clientX - sx, dy = ev.clientY - sy;
      if (!dragged && Math.hypot(dx, dy) < threshold) return;
      dragged = true;
      onMove?.(dx, dy, ev);
    };
    const finish = (ev, cancelled) => {
      if (ev && ev.pointerId !== undefined && ev.pointerId !== id) return;
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', cancel);
      removeEventListener('keydown', key, true);
      document.documentElement.style.cursor = '';
      if (cancelled) onCancel?.(); else onEnd?.(ev, dragged);
    };
    const up = ev => finish(ev, false);
    const cancel = ev => finish(ev, true);
    const key = ev => { if (ev.key === 'Escape') { ev.stopPropagation(); finish(null, true); } };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', cancel);
    addEventListener('keydown', key, true);
  }

  function beginMove(id, e) {
    const ids = selection.has(id) ? [...selection] : [id];
    const moving = withMembers(ids);
    const starts = doc.objects.filter(o => moving.has(o.id)).map(o => ({ o, x: o.x, y: o.y }));
    const others = doc.objects.filter(o => !moving.has(o.id));
    const bounds = boundsOf(starts.map(s => s.o));
    const zoom = cam.zoom;
    const el = els.get(id);
    pointerDrag(e, {
      threshold: 2,
      cursor: 'grabbing',
      onMove: (dx, dy, ev) => {
        el.setAttribute('data-dragging', '');
        let ox = dx / zoom, oy = dy / zoom;
        if (!isFree(ev) && bounds) {
          const moved = { x: bounds.x + ox, y: bounds.y + oy, width: bounds.width, height: bounds.height };
          const s = snapToNeighbours(moved, others, SNAP_DISTANCE / zoom);
          ox += s.dx; oy += s.dy; showGuides(s.guides);
        } else showGuides([]);
        starts.forEach(s => { s.o.x = Math.round(s.x + ox); s.o.y = Math.round(s.y + oy); place(s.o); });
        drawMinimap();
      },
      onEnd: (_ev, dragged) => { el.removeAttribute('data-dragging'); showGuides([]); if (dragged) save(); },
      onCancel: () => { el.removeAttribute('data-dragging'); showGuides([]); starts.forEach(s => { s.o.x = s.x; s.o.y = s.y; place(s.o); }); drawMinimap(); },
    });
  }

  function beginResize(o, edge, e) {
    const start = { x: o.x, y: o.y, width: o.width, height: o.height };
    const others = doc.objects.filter(c => c.id !== o.id), zoom = cam.zoom;
    pointerDrag(e, {
      onMove: (dx, dy, ev) => {
        let r = resizeRect(start, edge, dx / zoom, dy / zoom, o.kind);
        if (!isFree(ev)) {
          const s = snapToNeighbours(r, others, SNAP_DISTANCE / zoom, resizeParts(edge));
          if (s.guides.length) r = resizeRect(start, edge, dx / zoom + s.dx, dy / zoom + s.dy, o.kind);
          showGuides(s.guides);
        } else showGuides([]);
        Object.assign(o, { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) });
        place(o); drawMinimap();
      },
      onEnd: () => { showGuides([]); save(); },
      onCancel: () => { showGuides([]); Object.assign(o, start); place(o); drawMinimap(); },
    });
  }

  function nudge(id, dx, dy) {
    const moving = withMembers(selection.has(id) ? [...selection] : [id]);
    doc.objects.filter(o => moving.has(o.id)).forEach(o => { o.x += dx; o.y += dy; place(o); });
    drawMinimap(); save();
  }

  function remove(ids) {
    doc.objects = doc.objects.filter(o => {
      if (!ids.includes(o.id)) return true;
      els.get(o.id)?.remove(); els.delete(o.id); local.delete(o.id);
      return false;
    });
    ids.forEach(i => selection.delete(i));
    if (focus && ids.includes(focus.id)) focus = null;
    renderSelection(); save();
  }

  function toggleFocus(id) {
    const o = doc.objects.find(x => x.id === id);
    if (!o) return;
    if (focus?.id === id) { const back = focus.camera; focus = null; renderLabel(o); animateTo(back); return; }
    const prev = focus && doc.objects.find(x => x.id === focus.id);
    const camera = focus ? focus.camera : { ...cam };
    focus = { id, camera };
    if (prev) renderLabel(prev);
    renderLabel(o);
    animateTo(cameraFitting(o, 32));
  }

  function wireObject(o, el) {
    const handle = el.querySelector('[data-label-handle]');
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0 || e.target.closest('[data-surface]')) return;
      const obj = doc.objects.find(x => x.id === o.id);
      if (obj) select(obj.id, e.shiftKey ? 'toggle' : 'keep');
    }, true);
    handle.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault();
      handle.focus({ preventScroll: true });
      beginMove(o.id, e);
    });
    handle.addEventListener('dblclick', () => toggleFocus(o.id));
    handle.addEventListener('keydown', e => {
      const step = e.shiftKey ? KEY_MOVE * 4 : KEY_MOVE;
      const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (d) { e.preventDefault(); select(o.id, 'keep'); nudge(o.id, d[0], d[1]); return; }
      if (e.key === 'Enter') { e.preventDefault(); toggleFocus(o.id); }
      else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(selection.has(o.id) ? [...selection] : [o.id]); }
    });
    el.querySelector('[data-act="focus"]').addEventListener('click', () => toggleFocus(o.id));
    el.querySelector('[data-act="close"]')?.addEventListener('click', () => remove([o.id]));
    el.querySelectorAll('[data-edge]').forEach(g => g.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      beginResize(o, g.dataset.edge, e);
    }));
    // A group's empty area behaves like the board.
    if (o.kind === 'group') el.querySelector('.bo-body').setAttribute('data-surface', '');
  }

  /* ---------- The board surface: pan, marquee, zoom ---------- */
  let spaceHeld = false;
  const isSurface = t => t === viewport || t === world || (t instanceof Element && t.hasAttribute('data-surface'));

  function pan(e, anywhere) {
    const start = { ...cam };
    cancelAnimationFrame(anim);
    pointerDrag(e, {
      threshold: DRAG_THRESHOLD,
      cursor: 'grabbing',
      onMove: (dx, dy) => setCamera({ ...start, x: start.x - dx / start.zoom, y: start.y - dy / start.zoom }, false),
      onEnd: (_ev, dragged) => { if (dragged) save(); else if (!anywhere) setSelection([]); },
    });
  }
  function marquee(e) {
    const a = clientToViewport(e.clientX, e.clientY), base = new Set(selection);
    pointerDrag(e, {
      threshold: DRAG_THRESHOLD,
      onMove: (_dx, _dy, ev) => {
        const b = clientToViewport(ev.clientX, ev.clientY);
        const r = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
        Object.assign(marqueeEl.style, { display: 'block', left: `${r.x}px`, top: `${r.y}px`, width: `${r.width}px`, height: `${r.height}px` });
        const w = { ...screenToWorld(cam, r), width: r.width / cam.zoom, height: r.height / cam.zoom };
        const caught = doc.objects.filter(o => o.kind !== 'group' ? intersects(o, w) : o.x >= w.x && o.y >= w.y && o.x + o.width <= w.x + w.width && o.y + o.height <= w.y + w.height);
        setSelection([...base, ...caught.map(o => o.id)]);
      },
      onEnd: () => { marqueeEl.style.display = 'none'; },
      onCancel: () => { marqueeEl.style.display = 'none'; setSelection([...base]); },
    });
  }
  viewport.addEventListener('pointerdown', e => {
    if (spaceHeld && e.button === 0) { e.preventDefault(); e.stopPropagation(); pan(e, true); }
  }, true);
  viewport.addEventListener('pointerdown', e => {
    const middle = e.button === 1;
    if (!middle && (e.button !== 0 || !isSurface(e.target))) return;
    e.preventDefault();
    viewport.focus({ preventScroll: true });
    if (e.shiftKey && !middle) marquee(e); else pan(e, middle);
  });
  viewport.addEventListener('dblclick', e => { if (isSurface(e.target)) fitAll(); });
  // ⌘/Ctrl-scroll and trackpad pinch zoom around the pointer, as in the app. Plain scrolling is left to
  // the page here, so the board never traps someone reading the site.
  viewport.addEventListener('wheel', e => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    cancelAnimationFrame(anim);
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    const delta = Math.max(-60, Math.min(60, e.deltaY * unit));
    setCamera(zoomAt(cam, cam.zoom * Math.exp(-delta * 0.008), clientToViewport(e.clientX, e.clientY)));
  }, { passive: false });
  viewport.addEventListener('keydown', e => {
    if (e.target !== viewport) return;
    const step = e.shiftKey ? KEY_PAN * 4 : KEY_PAN, s = size();
    switch (e.key) {
      case 'ArrowLeft': setCamera({ ...cam, x: cam.x - step / cam.zoom }); break;
      case 'ArrowRight': setCamera({ ...cam, x: cam.x + step / cam.zoom }); break;
      case 'ArrowUp': setCamera({ ...cam, y: cam.y - step / cam.zoom }); break;
      case 'ArrowDown': setCamera({ ...cam, y: cam.y + step / cam.zoom }); break;
      case '+': case '=': zoomBy(ZOOM_STEP); break;
      case '-': zoomBy(1 / ZOOM_STEP); break;
      case 'Escape': if (!selection.size) return; setSelection([]); break;
      case 'Delete': case 'Backspace': if (!selection.size) return; remove([...selection]); break;
      case 'a': if (!(e.metaKey || e.ctrlKey)) return; setSelection(doc.objects.map(o => o.id)); break;
      default: return;
    }
    e.preventDefault();
  });
  // Holding Space turns a drag into a pan while the pointer is over the board.
  let overBoard = false;
  viewport.addEventListener('pointerenter', () => { overBoard = true; });
  viewport.addEventListener('pointerleave', () => { overBoard = false; });
  addEventListener('keydown', e => {
    if (e.code !== 'Space' || !overBoard || e.metaKey || e.ctrlKey) return;
    const t = e.target;
    if (!(t === document.body || t === viewport || t?.closest?.('[data-label-handle]'))) return;
    e.preventDefault();
    if (!spaceHeld) { spaceHeld = true; viewport.dataset.pan = ''; }
  });
  addEventListener('keyup', e => { if (e.code === 'Space') { spaceHeld = false; delete viewport.dataset.pan; } });
  addEventListener('blur', () => { spaceHeld = false; delete viewport.dataset.pan; });
  // Shift over empty board means "select"; say so with the cursor.
  addEventListener('keydown', e => { if (e.key === 'Shift') viewport.toggleAttribute('data-marquee', true); });
  addEventListener('keyup', e => { if (e.key === 'Shift') viewport.removeAttribute('data-marquee'); });

  // Two fingers on a touch screen pinch-zoom and pan the board.
  const touches = new Map();
  let pinch = null;
  viewport.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'touch') return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2) {
      const [a, b] = [...touches.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), mid: clientToViewport((a.x + b.x) / 2, (a.y + b.y) / 2), cam: { ...cam } };
    }
  }, true);
  viewport.addEventListener('pointermove', e => {
    if (!touches.has(e.pointerId)) return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!pinch || touches.size < 2) return;
    const [a, b] = [...touches.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y), mid = clientToViewport((a.x + b.x) / 2, (a.y + b.y) / 2);
    const z = zoomAt(pinch.cam, pinch.cam.zoom * d / pinch.d, pinch.mid);
    setCamera({ zoom: z.zoom, x: z.x - (mid.x - pinch.mid.x) / z.zoom, y: z.y - (mid.y - pinch.mid.y) / z.zoom }, false);
  }, true);
  const lift = e => { touches.delete(e.pointerId); if (touches.size < 2 && pinch) { pinch = null; save(); } };
  viewport.addEventListener('pointerup', lift, true);
  viewport.addEventListener('pointercancel', lift, true);

  /* ---------- Minimap and navigator ---------- */
  const MW = 200, MH = 120, MP = 8;
  let mapGeom = null;
  function drawMinimap() {
    if (!minimap || minimap.offsetParent === null) return;
    const s = size(), visible = { x: cam.x, y: cam.y, width: s.width / cam.zoom, height: s.height / cam.zoom };
    const b = boundsOf([...doc.objects, visible]) || visible;
    const scale = Math.min((MW - MP * 2) / b.width, (MH - MP * 2) / b.height);
    const ox = MP + ((MW - MP * 2) - b.width * scale) / 2, oy = MP + ((MH - MP * 2) - b.height * scale) / 2;
    const to = (x, y) => [ox + (x - b.x) * scale, oy + (y - b.y) * scale];
    mapGeom = { b, scale, ox, oy, visible };
    const v = to(visible.x, visible.y);
    minimap.innerHTML = doc.objects.map(o => { const [x, y] = to(o.x, o.y); return `<rect class="mm-o" data-kind="${o.kind}" ${selection.has(o.id) ? 'data-selected=""' : ''} x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(2, o.width * scale).toFixed(1)}" height="${Math.max(2, o.height * scale).toFixed(1)}" rx="1.5"/>`; }).join('')
      + `<rect class="mm-view" x="${v[0].toFixed(1)}" y="${v[1].toFixed(1)}" width="${(visible.width * scale).toFixed(1)}" height="${(visible.height * scale).toFixed(1)}" rx="2"/>`;
  }
  function centreOn(cx, cy) {
    if (!mapGeom) return;
    const r = minimap.getBoundingClientRect(), k = MW / r.width;
    const wx = mapGeom.b.x + ((cx - r.left) * k - mapGeom.ox) / mapGeom.scale, wy = mapGeom.b.y + ((cy - r.top) * k - mapGeom.oy) / mapGeom.scale;
    setCamera({ ...cam, x: wx - mapGeom.visible.width / 2, y: wy - mapGeom.visible.height / 2 });
  }
  minimap?.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault();
    cancelAnimationFrame(anim);
    centreOn(e.clientX, e.clientY);
    pointerDrag(e, { cursor: 'grabbing', onMove: (_dx, _dy, ev) => centreOn(ev.clientX, ev.clientY) });
  });
  root.querySelector('[data-zoom-out]').addEventListener('click', () => zoomBy(1 / ZOOM_STEP));
  root.querySelector('[data-zoom-in]').addEventListener('click', () => zoomBy(ZOOM_STEP));
  root.querySelector('[data-zoom]').addEventListener('click', () => { const s = size(); animateTo(zoomAt(cam, 1, { x: s.width / 2, y: s.height / 2 })); });
  root.querySelector('[data-fit-selection]').addEventListener('click', fitSelection);
  root.querySelector('[data-map-toggle]').addEventListener('click', e => {
    const nav = root.querySelector('.navigator');
    nav.toggleAttribute('data-collapsed');
    e.currentTarget.setAttribute('aria-pressed', !nav.hasAttribute('data-collapsed'));
    drawMinimap();
  });

  /* ---------- Toolbar: open folder, note, fit all ---------- */
  const anchor = () => {
    const sel = doc.objects.filter(o => selection.has(o.id));
    return boundsOf(sel.length ? sel : doc.objects.filter(o => o.kind !== 'group'));
  };
  function add(o) {
    doc.objects.push(o);
    mount(o);
    setSelection([o.id]);
    root.querySelector(`[data-id="${o.id}"]`)?.animate?.([{ opacity: 0, transform: 'scale(.96)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.22,1,.36,1)' });
    revealObject(o);
    save();
  }
  function revealObject(o) {
    const s = size(), i = safe();
    const l = cam.x + i.left / cam.zoom, t = cam.y + i.top / cam.zoom, r = cam.x + (s.width - i.right) / cam.zoom, b = cam.y + (s.height - i.bottom) / cam.zoom;
    if (o.x >= l && o.y - LABEL_SPACE >= t && o.x + o.width <= r && o.y + o.height <= b) return;
    const all = boundsOf([o, ...doc.objects.filter(x => x.kind !== 'group')]);
    animateTo(cameraFitting(all));
  }
  let ids = Date.now() % 100000;
  const newId = k => `${k}${++ids}`;
  root.querySelector('[data-add-note]').addEventListener('click', () => {
    const r = placeNear(anchor(), { width: 280, height: 160 }, doc.objects.filter(o => o.kind !== 'group'));
    add({ id: newId('n'), kind: 'note', text: '', ...r });
    setTimeout(() => root.querySelector(`[data-id="${[...selection][0]}"] textarea`)?.focus({ preventScroll: true }), 300);
  });
  root.querySelector('[data-fit-all]').addEventListener('click', fitAll);
  const menu = root.querySelector('[data-open-menu]');
  const openBtn = root.querySelector('[data-open-folder]');
  openBtn.addEventListener('click', () => {
    menu.hidden = !menu.hidden;
    openBtn.setAttribute('aria-expanded', !menu.hidden);
    if (!menu.hidden) menu.querySelector('button')?.focus();
  });
  menu.querySelectorAll('[data-folder]').forEach(b => b.addEventListener('click', () => {
    menu.hidden = true; openBtn.setAttribute('aria-expanded', 'false');
    const path = b.dataset.folder;
    const r = placeNear(anchor(), { width: 520, height: 300 }, doc.objects.filter(o => o.kind !== 'group'));
    add({ id: newId('f'), kind: 'folder', path, view: path === 'Photos' ? 'grid' : 'list', ...r });
  }));
  menu.addEventListener('keydown', e => { if (e.key === 'Escape') { menu.hidden = true; openBtn.focus(); } });
  document.addEventListener('pointerdown', e => { if (!menu.hidden && !e.target.closest('[data-open-menu], [data-open-folder]')) menu.hidden = true; });

  /* ---------- Quick Look ---------- */
  const ql = root.querySelector('[data-quicklook]');
  const quickLook = {
    frame: null, list: [], i: 0, opener: null,
    open(frame, path) {
      this.frame = frame;
      this.list = entriesOf(frame).filter(p => LIB[p].kind !== 'folder');
      this.i = Math.max(0, this.list.indexOf(path));
      this.opener = document.activeElement;
      ql.hidden = false;
      this.render();
      ql.querySelector('[data-ql-close]').focus({ preventScroll: true });
    },
    render() {
      const p = this.list[this.i], f = LIB[p];
      ql.querySelector('[data-ql-icon]').innerHTML = fileGlyph(p);
      ql.querySelector('[data-ql-name]').textContent = nameOf(p);
      ql.querySelector('[data-ql-meta]').textContent = `${KIND_LABEL[f.kind] || 'File'} · ${f.size} · ${f.modified}`;
      ql.querySelector('[data-ql-count]').textContent = `${this.i + 1} of ${this.list.length}`;
      ql.querySelector('[data-ql-stage]').innerHTML = f.kind === 'image' ? `<img src="${f.src}" alt="${esc(nameOf(p))}, ${esc(f.credit)}">` : `<div class="ql-doc">${f.kind === 'markdown' ? `<div class="md">${markdown(f.md)}</div>` : `<pre class="txt">${esc(f.text)}</pre>`}</div>`;
      ql.querySelector('[data-ql-strip]').innerHTML = this.list.map((q, i) => `<button type="button" class="ql-thumb" data-i="${i}" aria-current="${i === this.i}" aria-label="${esc(nameOf(q))}">${thumb(q)}</button>`).join('');
      ql.querySelectorAll('[data-i]').forEach(b => b.addEventListener('click', () => { this.i = +b.dataset.i; this.render(); }));
      const pinned = doc.objects.some(o => o.kind === 'file' && o.path === p);
      const pin = ql.querySelector('[data-ql-pin]');
      pin.disabled = pinned;
      pin.lastChild.textContent = pinned ? ' On the board' : ' Pin to board';
      const st = frameState(this.frame); st.picked = p;
    },
    step(d) { this.i = (this.i + d + this.list.length) % this.list.length; this.render(); },
    close() {
      ql.hidden = true;
      if (this.frame && els.has(this.frame.id)) renderBody(this.frame);
      const again = this.frame && els.get(this.frame.id)?.querySelector(`[data-entry="${CSS.escape(this.list[this.i])}"]`);
      (again || this.opener)?.focus?.({ preventScroll: true });
    },
    pin() {
      const p = this.list[this.i], f = LIB[p];
      const sz = f.kind === 'image' ? { width: 320, height: 320 } : { width: 420, height: 260 };
      const r = placeNear(this.frame, sz, doc.objects.filter(o => o.kind !== 'group'));
      this.close();
      add({ id: newId('i'), kind: 'file', path: p, ...r });
    },
  };
  ql.querySelector('[data-ql-close]').addEventListener('click', () => quickLook.close());
  ql.querySelector('[data-ql-pin]').addEventListener('click', () => quickLook.pin());
  ql.querySelector('[data-ql-prev]').addEventListener('click', () => quickLook.step(-1));
  ql.querySelector('[data-ql-next]').addEventListener('click', () => quickLook.step(1));
  ql.addEventListener('keydown', e => {
    if (e.key === 'Escape' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); quickLook.close(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); quickLook.step(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); quickLook.step(-1); }
  });
  ql.addEventListener('pointerdown', e => { if (e.target === ql || e.target.matches('[data-ql-stage]')) quickLook.close(); });

  /* ---------- Reset and start ---------- */
  resetBtn?.addEventListener('click', () => {
    try { localStorage.removeItem(STORE_KEY); } catch {}
    els.forEach(el => el.remove()); els.clear(); local.clear(); selection.clear(); focus = null;
    doc = DEFAULT();
    doc.objects.forEach(mount);
    renderSelection();
    animateTo(startCamera());
    resetBtn.hidden = true;
    root.querySelector('[data-saved]').dataset.state = 'saved';
  });
  if (load()) resetBtn.hidden = false;

  doc.objects.forEach(mount);
  let started = false;
  new ResizeObserver(() => {
    if (!started && viewport.clientWidth > 0) {
      started = true;
      setCamera(doc.camera && doc.camera.zoom ? doc.camera : startCamera(), false);
    } else applyCamera();
  }).observe(viewport);
  root.dataset.ready = '';
})();
