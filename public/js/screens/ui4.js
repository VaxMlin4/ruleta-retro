/* global PlinkoAnim, AppFlow, gsap */
//UI4 es la pantalla de las pelotas de plinko
window.UI4 = {
  create(root, app) {
    const el = document.createElement('section');
    el.className = 'screen';
    el.id = 'screen-ui4';
    el.innerHTML = `
      <div class="disco-stage"></div>
      <div class="spotlight left"></div>
      <div class="spotlight right"></div>
      <div class="disco-ball"></div>
      <div class="plinko-screen">
        <header class="plinko-head">
          <div class="plinko-prize" id="ui4-prize"></div>
          <h1 class="plinko-question">¿QUÉ DIRECCIONES SERÁN LAS AFORTUNADAS?</h1>
        </header>
        <div class="plinko-viewport" id="ui4-board"></div>
        <div class="plinko-result" id="ui4-result" hidden>
          <span>Direcciones seleccionadas</span>
          <strong id="ui4-result-name"></strong>
        </div>
      </div>
      <footer class="app-footer">
        <div class="footer-actions">
          <button type="button" class="btn-icon" data-fs title="Pantalla completa">⛶</button>
        </div>
      </footer>
    `;
    root.appendChild(el);
    el.querySelector('[data-fs]').onclick = () => app.toggleFullscreen();

    let seq = 0;

    async function onShow(opts = {}) {
      const token = ++seq;
      const board = el.querySelector('#ui4-board');
      const question = el.querySelector('.plinko-question');
      const result = el.querySelector('#ui4-result');
      const resultName = el.querySelector('#ui4-result-name');
      question.textContent = '¿QUÉ DIRECCIONES SERÁN LAS AFORTUNADAS?';
      result.hidden = true;
      result.classList.remove('is-on');
      if (board._plinkoStop) board._plinkoStop();

      const lote = activeLote(opts, app);
      const sorteo = lote[0] || opts.sorteo || app.state.currentSorteo;
      if (!sorteo || !sorteo.area) {
        app.beginRaffle();
        return;
      }

      el.querySelector('#ui4-prize').innerHTML = lote
        .map((item) => `<span style="color:${item.color}">${escapeHtml(item.premio && item.premio.nombre)}</span>`)
        .join('<i class="plinko-dot">·</i>');

      const snap = app.state.snapshot || (await app.refreshSnapshot());
      if (token !== seq || app.state.abortAnim) return;

      const winnerDirs = new Set(lote.map((item) => directionId(item.direccion && item.direccion.nombre)));
      const eleg = {};
      const names = {};
      for (const empleado of snap.empleados || []) {
        const nombre = empleado.direccion || empleado.area;
        const id = directionId(nombre);
        names[id] = nombre;
        if (empleado.elegible) eleg[id] = (eleg[id] || 0) + 1;
      }
      lote.forEach((item) => {
        const nombre = item.direccion && item.direccion.nombre;
        const id = directionId(nombre);
        names[id] = nombre;
      });
      let areas = Object.keys(names).map((id) => ({
        id,
        nombre: names[id],
        dimmed: (eleg[id] || 0) <= 0 && !winnerDirs.has(id),
      }));
      if (!areas.length) {
        const nombre = (sorteo.direccion && sorteo.direccion.nombre) || sorteo.area.nombre;
        areas = [{ id: directionId(nombre), nombre, dimmed: false }];
      }

      await new Promise((r) => requestAnimationFrame(r));
      if (token !== seq || app.state.abortAnim) return;

      const ids = areas
        .map((a) => a.id)
        .slice()
        .sort()
        .join('|');
      let layout = app.state.plinkoLayout;
      const width = board.clientWidth > 200 ? board.clientWidth : 880;
      const key = ids + '@' + Math.round(width / 80) + '@texto2';
      if (!layout || layout._key !== key) {
        layout = PlinkoAnim.layoutBoard(areas, width);
        layout._key = key;
        app.state.plinkoLayout = layout;
      }

      const run = await PlinkoAnim.play(board, {
        areas,
        winnerId: directionId(sorteo.direccion && sorteo.direccion.nombre),
        seed: sorteo.sorteoId || sorteo.secuencia || directionId(sorteo.direccion && sorteo.direccion.nombre),
        balls: lote.map((item, index) => ({
          winnerId: directionId(item.direccion && item.direccion.nombre),
          color: item.color,
          seed: `${item.sorteoId || item.secuencia || 'ball'}-${index}-${item.color}`,
        })),
        layout,
        shouldAbort: () => token !== seq || !!app.state.abortAnim,
        onArrive() {
          if (token !== seq) return;
          resultName.innerHTML = lote
            .map((item) => {
              const ink = readableInk(item.color);
              return `<b class="plinko-area" style="background:${item.color};color:${ink};border-color:${item.color}">${escapeHtml(item.direccion && item.direccion.nombre)}</b>`;
            })
            .join('');
          result.hidden = false;
          requestAnimationFrame(() => result.classList.add('is-on'));
        },
      });

      if (!run || run.aborted || token !== seq || app.state.abortAnim) return;
      await wait(2400);
      if (token !== seq || app.state.abortAnim) return;
      AppFlow.afterArea();
    }

    return { el, onShow };
  },
};

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function readableInk(color) {
  const hex = String(color || '').replace('#', '');
  if (hex.length < 6) return '#FFF6E4';
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  const light = (r * 299 + g * 587 + b * 114) / 1000;
  return light > 140 ? '#241225' : '#FFF6E4';
}

function directionId(nombre) {
  const slug = String(nombre || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `dir-${slug || 'sin'}`;
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
