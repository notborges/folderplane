// Folderplane site: the setup slider and section entrances. The board lives in board.js.
(() => {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- Setup slider ---------- */
  const run = document.querySelector('[data-run]');
  if (run) {
    const range = run.querySelector('[data-range]');
    const clauses = [...run.querySelectorAll('[data-clause]')];
    const panes = [...run.querySelectorAll('[data-pane]')];
    const names = [...run.querySelectorAll('.stage-names li')];
    const update = () => {
      const v = Number(range.value);
      clauses.forEach((c, i) => c.classList.toggle('active', i === v));
      panes.forEach((p, i) => p.classList.toggle('active', i === v));
      names.forEach((n, i) => n.classList.toggle('on', i === v));
      range.style.setProperty('--p', `${(v / 3) * 100}%`);
      range.setAttribute('aria-valuetext', names[v].textContent);
    };
    range.addEventListener('input', update);
    names.forEach((n, i) => { n.addEventListener('click', () => { range.value = i; update(); }); n.style.cursor = 'pointer'; });
    update();
  }

  // Some browsers treat a click on <summary> as keyboard focus; remember how the visitor last
  // interacted so the FAQ shows its focus ring only for the keyboard.
  addEventListener('pointerdown', () => document.documentElement.setAttribute('data-pointer', ''), true);
  addEventListener('keydown', e => { if (e.key === 'Tab') document.documentElement.removeAttribute('data-pointer'); }, true);

  /* ---------- FAQ: one answer open at a time, opening and closing by height ---------- */
  const faqs = [...document.querySelectorAll('.faq-list details')];
  const running = new Map();
  const summaryHeight = d => d.querySelector('summary').offsetHeight;
  function animate(d, from, to, done) {
    running.get(d)?.cancel();
    if (reduce || !d.animate) { done?.(); return; }
    const a = d.animate({ height: [`${from}px`, `${to}px`] }, { duration: 280, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    running.set(d, a);
    a.onfinish = () => { running.delete(d); done?.(); };
    a.oncancel = () => running.delete(d);
  }
  function openFaq(d) {
    const from = d.offsetHeight;
    d.removeAttribute('data-closing');
    d.open = true;
    animate(d, from, d.scrollHeight);
  }
  function closeFaq(d) {
    const from = d.offsetHeight;
    d.setAttribute('data-closing', '');
    animate(d, from, summaryHeight(d), () => { d.open = false; d.removeAttribute('data-closing'); });
    if (reduce || !d.animate) { d.open = false; d.removeAttribute('data-closing'); }
  }
  faqs.forEach(d => {
    d.removeAttribute('name'); // exclusivity is handled here so the closing one can animate
    d.querySelector('summary').addEventListener('click', e => {
      e.preventDefault();
      const opening = !d.open || d.hasAttribute('data-closing');
      if (opening) {
        faqs.forEach(o => { if (o !== d && o.open && !o.hasAttribute('data-closing')) closeFaq(o); });
        openFaq(d);
      } else closeFaq(d);
    });
  });

  /* ---------- Entrances ---------- */
  const groups = [...document.querySelectorAll('.reveal')];
  document.querySelectorAll('.feature-list .reveal').forEach((el, i) => el.style.setProperty('--d', `${i * 70}ms`));
  const batches = [
    [...document.querySelectorAll('.faq-list details')],
    [...document.querySelectorAll('.footer .tile')],
    [...document.querySelectorAll('.hints li')],
  ];
  if (!reduce && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver(entries => {
      entries.forEach(e => {
        if (!e.isIntersecting) return;
        e.target.classList.add('in');
        e.target.classList.remove('enter');
        io.unobserve(e.target);
      });
    }, { rootMargin: '0px 0px -8% 0px' });
    groups.forEach(el => io.observe(el));
    batches.forEach(list => list.forEach((el, i) => {
      el.style.setProperty('--d', `${(i % 6) * 60}ms`);
      el.classList.add('enter');
      io.observe(el);
    }));
  } else {
    groups.forEach(el => el.classList.add('in'));
  }
})();
