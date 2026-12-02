/* SQUAD Pub & Grill. Plain JS, no build step. Everything here is an enhancement: the page reads and books without it. */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const root = document.documentElement;
  // ?static renders the page with no scroll film, entrances or cursor (for full-page screenshots and print)
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches || new URLSearchParams(location.search).has('static');
  if (new URLSearchParams(location.search).has('static')) root.classList.add('is-static');
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)').matches;
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };

  /* ---------- hours (Windsor time) ---------- */
  // day: 0 Sunday … 6 Saturday. close is hours past midnight of the opening day.
  const HOURS = { 4: [16, 24], 5: [16, 24], 6: [16, 26], 0: [16, 24] };
  const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const fmtHour = (h) => { const x = h % 24; return `${x % 12 || 12} ${x < 12 ? 'am' : 'pm'}`; };

  function windsorNow() {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
      .formatToParts(new Date()).map((x) => [x.type, x.value]));
    return { day: DAY.indexOf(p.weekday), h: +p.hour + +p.minute / 60 };
  }

  function openStatus({ day, h }) {
    const yesterday = HOURS[(day + 6) % 7];
    if (yesterday && h < yesterday[1] - 24) return { open: true, text: `Open now until ${fmtHour(yesterday[1])}` };
    const today = HOURS[day];
    if (today && h >= today[0]) return { open: true, text: `Open now until ${fmtHour(today[1])}` };
    if (today) return { open: false, text: `Open today ${fmtHour(today[0])} to ${fmtHour(today[1])}` };
    for (let i = 1; i < 7; i++) {
      const d = (day + i) % 7;
      if (HOURS[d]) return { open: false, text: `Closed today. Opens ${i === 1 ? 'tomorrow' : DAY[d]} at ${fmtHour(HOURS[d][0])}` };
    }
  }

  try {
    const now = windsorNow();
    const s = openStatus(now);
    $('#open-status').textContent = s.text;
    $('#visit-status').textContent = s.text + '.';
    // hours run past midnight: before 2 am Sunday still counts as Saturday's row
    const rowDay = HOURS[(now.day + 6) % 7] && now.h < HOURS[(now.day + 6) % 7][1] - 24 ? (now.day + 6) % 7 : now.day;
    $(`.hours tr[data-day="${rowDay}"]`)?.classList.add('is-today');
  } catch { /* static hours stay in the markup */ }

  /* ---------- header ---------- */
  const head = $('#site-head');
  const nav = $('#site-nav');
  const toggle = $('.nav-toggle');
  const thumb = $('.thumb-bar');
  const setNav = (open) => { nav.classList.toggle('is-open', open); toggle.setAttribute('aria-expanded', open); };
  toggle.addEventListener('click', () => setNav(toggle.getAttribute('aria-expanded') !== 'true'));
  nav.addEventListener('click', (e) => { if (e.target.closest('a')) setNav(false); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && nav.classList.contains('is-open')) { setNav(false); toggle.focus(); } });

  /* ---------- scroll film ---------- */
  const hero = $('.hero');
  const pin = $('.hero-pin');
  const video = $('.arch-film');
  const heroCopy = $('.hero-copy'), band = $('.foil-band'), shade = $('.arch-shade'), cue = $('.scroll-cue');
  const FILM_END = 9; // the glide reaches the stage by ~9s; the rest of the clip is a hold
  let target = 0, shown = -1, filmReady = false, progress = 0;


  function heroProgress() {
    const total = hero.offsetHeight - innerHeight;
    return total > 0 ? clamp(-hero.getBoundingClientRect().top / total) : 0;
  }

  function paintHero() {
    const p = progress;
    // The hero opens on the window and film alone. The invitation (headline, buttons, address) arrives as the
    // film reaches the stage, mapped 1:1 to scroll so it follows the hand and reverses on the way back up.
    // Styles go straight on each element: only transform and opacity change, nothing inherits a recalculation.
    const end = smooth(0.78, 0.9, p);
    heroCopy.style.opacity = end.toFixed(3);
    heroCopy.style.transform = `translateY(${((1 - end) * 28).toFixed(1)}px)`;
    band.style.opacity = Math.min(1, end * 1.4).toFixed(3);
    band.style.transform = `translateY(${((1 - end) * 100).toFixed(1)}%)`;
    shade.style.opacity = end.toFixed(3);
    cue.style.opacity = (1 - smooth(0, 0.035, p)).toFixed(3);
    pin.classList.toggle('is-end', end > 0.6);
    target = smooth(0.015, 0.8, p) * FILM_END;
  }

  function tick() {
    // ease the playhead toward the scroll position so scrubbing feels weighted, not twitchy
    if (filmReady) {
      const cur = shown < 0 ? 0 : shown;
      const next = cur + (target - cur) * 0.14;
      if (Math.abs(next - shown) > 1 / 60 && !video.seeking) { video.currentTime = next; shown = next; }
    }
    if (Math.abs(target - shown) > 1 / 60 || !filmReady) requestAnimationFrame(tick); else ticking = false;
  }
  let ticking = false;
  const kick = () => { if (!ticking) { ticking = true; requestAnimationFrame(tick); } };

  function onScroll() {
    const y = scrollY;
    const stuck = root.classList.contains('has-scrub') ? y > hero.offsetHeight - innerHeight * 0.9 : y > innerHeight * 0.55;
    head.classList.toggle('is-stuck', stuck);
    thumb.classList.toggle('is-in', y > 240);
    if (root.classList.contains('has-scrub')) { progress = heroProgress(); paintHero(); kick(); }
  }

  // A panel or tab can load the page at zero width; decide on the desktop extras once it has a real size.
  const whenSized = (fn) => (innerWidth ? fn() : addEventListener('resize', fn, { once: true }));
  const wideMouse = () => !reduced && finePointer && innerWidth >= 941;

  whenSized(() => {
    if (!wideMouse() || (navigator.connection && navigator.connection.saveData)) return;
    root.classList.add('has-scrub');
    // Fetch the whole film as a Blob so every seek is served from memory, never the network.
    fetch(innerWidth >= 1500 ? 'assets/video/hero-scrub.mp4' : 'assets/video/hero-scrub-720.mp4')
      .then((r) => { if (!r.ok) throw new Error(r.status); return r.blob(); })
      .then((blob) => {
        video.src = URL.createObjectURL(blob);
        video.addEventListener('loadeddata', () => { filmReady = true; root.classList.add('has-film'); shown = -1; kick(); }, { once: true });
        video.load();
      })
      .catch(() => { /* the still stays; captions and copy still scrub */ });
    onScroll();
  });
  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', onScroll);
  onScroll();

  /* ---------- room switcher ---------- */
  const roomImg = $('#room-img');
  function swap(img, src, alt) {
    if (img.getAttribute('src') === src) return;
    img.classList.add('is-swapping');
    const next = new Image();
    next.onload = next.onerror = () => { img.src = src; if (alt) img.alt = alt; requestAnimationFrame(() => img.classList.remove('is-swapping')); };
    next.src = src;
  }
  $$('.room-tabs .chip').forEach((chip) => chip.addEventListener('click', () => {
    $$('.room-tabs .chip').forEach((c) => { const on = c === chip; c.classList.toggle('is-on', on); c.setAttribute('aria-pressed', on); });
    swap(roomImg, `assets/img/venue-${chip.dataset.room}.webp`, chip.dataset.alt);
  }));

  /* ---------- menu photos ---------- */
  const dishImg = $('#dish-img'), dishName = $('#dish-name'), dishPrice = $('#dish-price');
  const dishItems = $$('.menu-group li[data-dish]');
  function showDish(li) {
    dishItems.forEach((x) => x.classList.toggle('is-shown', x === li));
    const name = $('.mi-name', li).textContent;
    swap(dishImg, `assets/img/food-${li.dataset.dish}.webp`, name);
    dishName.textContent = name;
    dishPrice.textContent = $('.mi-price', li).textContent;
  }
  // The photo is a visual extra for pointer users on wide screens (phones get the dish strip instead).
  // Rows stay plain list items so screen readers hear the menu as a list with prices.
  dishItems.forEach((li) => {
    li.addEventListener('pointerenter', () => finePointer && showDish(li));
    li.addEventListener('click', () => showDish(li));
  });
  const firstDish = $('.menu-group li[data-dish="manchurian"]');
  if (firstDish) firstDish.classList.add('is-shown');

  /* ---------- forms (demo mode: validate, confirm, send nothing) ---------- */
  const localISO = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const parseISO = (v) => { const [y, m, d] = v.split('-').map(Number); return new Date(y, m - 1, d); };
  const niceDate = (v) => parseISO(v).toLocaleDateString('en-CA', { weekday: 'long', day: 'numeric', month: 'long' });
  $$('input[type="date"]').forEach((i) => { i.min = localISO(new Date()); });

  const tableDate = $('#table-date'), tableTime = $('#table-time');
  function fillTimes() {
    const v = tableDate.value;
    const hrs = v ? HOURS[parseISO(v).getDay()] : null;
    tableTime.innerHTML = '';
    if (!hrs) { tableTime.add(new Option(v ? 'Closed' : 'Pick a date', '')); return; }
    tableTime.add(new Option('Choose time', ''));
    for (let t = hrs[0]; t <= hrs[1] - 1; t += 0.5) {
      const h = Math.floor(t) % 24, m = t % 1 ? '30' : '00';
      tableTime.add(new Option(`${h % 12 || 12}:${m} ${h < 12 ? 'am' : 'pm'}`));
    }
  }
  tableDate.addEventListener('change', () => { fillTimes(); check(tableDate); });

  const REQUIRED = { Name: 'Please add your name.', Phone: 'Please add a phone number so SQUAD can confirm.', Date: 'Please pick a date.', Guests: 'About how many guests?', People: 'How many people?', Time: 'Please choose a time.' };
  function message(el) {
    const v = el.value.trim();
    if (el.required && !v) return REQUIRED[el.name] || 'Please choose one.';
    if (!v) return '';
    if (el.type === 'tel' && v.replace(/\D/g, '').length < 10) return 'That phone number looks short. Include the area code.';
    if (el.type === 'number') {
      const n = Number(v);
      if (!Number.isInteger(n) || n < +el.min) return `Please enter ${el.min} or more.`;
      if (el.max && n > +el.max) return `For more than ${el.max}, please call 519-252-1555.`;
    }
    if (el.type === 'date') {
      if (v < el.min) return 'That date has passed. Pick a later one.';
      if (el === tableDate && !HOURS[parseISO(v).getDay()]) return 'SQUAD is closed Monday to Wednesday. Pick Thursday to Sunday.';
    }
    return '';
  }
  function check(el) {
    const msg = message(el);
    const err = $(`#${el.id}-err`);
    el.setAttribute('aria-invalid', msg ? 'true' : 'false');
    if (err) { err.textContent = msg; el.setAttribute('aria-describedby', err.id); }
    return !msg;
  }

  $$('form.reply-card').forEach((form) => {
    const fields = $$('input:not([type="checkbox"]), select, textarea', form);
    fields.forEach((el) => {
      el.addEventListener('blur', () => { if (el.value || el.getAttribute('aria-invalid') === 'true') check(el); });
      el.addEventListener('input', () => { if (el.getAttribute('aria-invalid') === 'true') check(el); });
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const bad = fields.filter((el) => !check(el));
      if (bad.length) { bad[0].focus(); return; }
      const rows = $$('input, select, textarea', form)
        .filter((el) => (el.type === 'checkbox' ? el.checked : el.value.trim()))
        .map((el) => [el.name, el.type === 'date' ? niceDate(el.value) : el.value.trim()]);
      const first = (form.elements.Name.value.trim().split(/\s+/)[0] || '').slice(0, 24);
      const done = document.createElement('div');
      done.className = 'reply-done';
      done.setAttribute('role', 'status');
      const h = document.createElement('h3'); h.tabIndex = -1; h.textContent = `Thank you, ${first}.`;
      const p = document.createElement('p'); p.className = 'rc-intro'; p.textContent = `Here is your ${form.dataset.kind.toLowerCase()} as SQUAD would receive it.`;
      const dl = document.createElement('dl');
      rows.forEach(([k, v]) => { const dt = document.createElement('dt'); dt.textContent = k; const dd = document.createElement('dd'); dd.textContent = v; dl.append(dt, dd); });
      const next = document.createElement('p'); next.className = 'done-next';
      next.innerHTML = '<strong>Pitch preview: nothing was sent.</strong> To book for real today, call <a href="tel:+15192521555">519-252-1555</a>.';
      const again = document.createElement('button'); again.type = 'button'; again.className = 'link-btn'; again.textContent = 'Start another';
      done.append(h, p, dl, next, again);
      const kept = $$(':scope > :not(.rc-corner)', form);
      kept.forEach((n) => { n.hidden = true; });
      form.append(done);
      h.focus();
      again.addEventListener('click', () => {
        done.remove(); kept.forEach((n) => { n.hidden = false; }); form.reset(); fillTimes();
        fields.forEach((el) => { el.removeAttribute('aria-invalid'); const er = $(`#${el.id}-err`); if (er) er.textContent = ''; });
        fields[0].focus();
      });
    });
  });

  // "Tell me about the next one" preselects the night on the list form
  $$('[data-rsvp]').forEach((b) => b.addEventListener('click', () => {
    const sel = $('#rsvp-event');
    sel.value = b.dataset.rsvp;
    check(sel);
    $('#rsvp').scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' });
    $('#rsvp-name').focus({ preventScroll: true });
  }));

  /* ---------- section entrances: content is visible by default; this only adds the arrival ---------- */
  // skipped when the page loads in a background tab: observers do not fire there and content must never stay hidden
  if (!reduced && 'IntersectionObserver' in window && document.visibilityState === 'visible') {
    root.classList.add('js-reveal');
    let first = true;
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (!en.isIntersecting) return;
        const el = en.target;
        // anything already on screen at load (deep links, reloads) appears without a late entrance
        if (first) { el.style.transition = 'none'; requestAnimationFrame(() => requestAnimationFrame(() => { el.style.transition = ''; })); }
        el.classList.add('is-in');
        io.unobserve(el);
      });
      first = false;
    }, { rootMargin: '0px 0px -12% 0px', threshold: 0.08 });
    $$('[data-reveal]').forEach((el) => io.observe(el));
  }

  /* ---------- touch and wayfinding details ---------- */
  // iOS only shows :active press states when the page listens for touches.
  document.addEventListener('touchstart', () => {}, { passive: true });

  if ('IntersectionObserver' in window) {
    // Phone: while a booking form is on screen its own button is the action, so the bottom bar steps aside.
    const formsInView = new Set();
    const formWatch = new IntersectionObserver((entries) => {
      entries.forEach((en) => (en.isIntersecting ? formsInView.add(en.target) : formsInView.delete(en.target)));
      thumb.classList.toggle('over-form', formsInView.size > 0);
    }, { rootMargin: '-25% 0px -25% 0px' });
    $$('form.reply-card').forEach((f) => formWatch.observe(f));

    // The nav marks the section being read.
    const navLinks = new Map($$('.site-nav a').map((a) => [a.getAttribute('href').slice(1), a]));
    const spy = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (!en.isIntersecting) return;
        navLinks.forEach((a, id) => (id === en.target.id ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')));
      });
    }, { rootMargin: '-45% 0px -50% 0px' });
    navLinks.forEach((_, id) => { const sec = document.getElementById(id); if (sec) spy.observe(sec); });
  }

  /* ---------- liquid cursor for desktop pointers, liquid swipe for touch screens; never with reduced motion ---------- */
  whenSized(() => {
    const load = () => { const s = document.createElement('script'); s.src = 'js/fluid.js'; document.head.append(s); };
    if (wideMouse()) return load();
    if (reduced || !matchMedia('(pointer: coarse)').matches) return;
    // phones: never on Save-Data or a low-memory device, and only once the page has loaded and gone quiet,
    // so setting up the water never competes with the first paint or the first scroll
    if ((navigator.connection && navigator.connection.saveData) || navigator.deviceMemory <= 2) return;
    const later = () => ('requestIdleCallback' in window ? requestIdleCallback(load, { timeout: 2500 }) : setTimeout(load, 1200));
    if (document.readyState === 'complete') later(); else addEventListener('load', later, { once: true });
  });
})();
