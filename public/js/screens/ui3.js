/* global VinylAnim, AppFlow */
//UI3 es la pantalla de ruleta del sorteo
window.UI3 = {
  create(root, app) {
    const el = document.createElement('section');
    el.className = 'screen';
    el.id = 'screen-ui3';
    el.innerHTML = `
      <div class="disco-stage"></div>
      <div class="spotlight left"></div>
      <div class="spotlight right"></div>
      <div class="rainbow-arcs"></div>
      <div class="disco-ball"></div>
      <div class="disco-floor"></div>
       <img class="gif-fondo" src="/fondo.gif" alt="fondo">
      <div class="ruleta-stage">
        <p class="eyebrow">El gran sorteo</p>
        <h1 class="brand-title" style="font-size:clamp(1.25rem,2.8vw,2rem)">Disco y Destino <span class="retro" style="display:inline;font-size:0.7em">70's</span></h1>
        <div class="marquee"><span class="label" id="ui3-question" style="font-size:1rem;letter-spacing:0.12em">¿QUÉ PREMIOS SALDRÁN?</span></div>
        <div class="prize-picks" id="ui3-picks"></div>
        <aside class="prize-board" id="ui3-board-left" aria-label="Premios disponibles, lado izquierdo"></aside>
        <div class="ruleta-wheel-slot">
          <div class="ruleta-pointer" aria-hidden="true"></div>
          <div class="ruleta-wheel-wrap">
            <div id="ui3-wheel" style="width:100%;height:100%"></div>
          </div>
        </div>
        <aside class="prize-board" id="ui3-board-right" aria-label="Premios disponibles, lado derecho"></aside>
      </div>
      <footer class="app-footer">
        <div class="footer-actions">
          <button type="button" class="btn-icon" data-fs title="Pantalla completa">⛶</button>
        </div>
      </footer>
      <div class="blocking-overlay" id="ui3-block"></div>
    `;
    root.appendChild(el);
    el.querySelector('[data-fs]').onclick = () => app.toggleFullscreen();

    async function onShow(opts = {}) {
      const lote = activeLote(opts, app);
      const sorteo = lote[0] || opts.sorteo || app.state.currentSorteo;
      if (!sorteo) {
        app.beginRaffle();
        return;
      }
      const question = el.querySelector('#ui3-question');
      question.textContent = '¿QUÉ PREMIOS SALDRÁN?';
      const snap = app.state.snapshot || (await app.refreshSnapshot());
      const stock = roundStock(snap.premios || [], lote);
      const prizes = buildWheel(stock);
      const picks = el.querySelector('#ui3-picks');
      const inks = ['#241225', '#241225', '#FFE5B8'];
      picks.innerHTML = lote
        .map(
          (item, index) =>
            `<div class="prize-pick" hidden data-index="${index}" style="--draw-color:${item.color};--draw-ink:${inks[index % inks.length]}"></div>`
        )
        .join('');

      paintBoards(el, snap.premios || [], lote);
      const host = el.querySelector('#ui3-wheel');
      for (let i = 0; i < lote.length; i += 1) {
        if (app.state.abortAnim) return;
        question.textContent = '¿QUÉ PREMIOS SALDRÁN?';
        const winnerName = lote[i].premio && lote[i].premio.nombre;
        const winnerId = prizeKey(winnerName);
        ensureOnWheel(prizes, stock, winnerId, winnerName);
        const zoom = i === 0 ? 'in' : i === 2 ? 'out' : 'hold';
        const direction = i % 2 === 0 ? -1 : 1;
        let spent = Promise.resolve();
        await VinylAnim.spin(host, prizes, winnerId, () => {
          const box = picks.children[i];
          if (box) {
            box.hidden = false;
            box.classList.add('is-on');
            box.innerHTML = `<span>${esc(lote[i].premio.nombre)}</span>`;
          }
          question.textContent = lote[i].premio.nombre;
          const result = spendPrize(el, winnerName);
          const finished = noteSpend(stock, winnerId);
          if (finished) {
            const stillComing = lote.slice(i + 1).some((item) => prizeKey(item.premio && item.premio.nombre) === winnerId);
            if (!stillComing) replaceSpent(prizes, stock, winnerId);
            else {
              const row = prizes.find((prize) => prize.id === winnerId);
              if (row) row.agotado = true;
            }
            VinylAnim.markSpent(host, winnerId);
          }
          spent = result.done;
        }, { duration: i === 0 ? 2 : 2, spins: 2, zoom, direction }); //tiempo de giro 3.4 primer giro, 3.5 son los giros 2 y 3, 3 vueltas extras que da el disco
        if (app.state.abortAnim) return;
        await spent;
        await wait(i === lote.length - 1 ? 500 : 350);
      }
      if (app.state.abortAnim) return;
      AppFlow.afterPrize();
    }

    return { el, onShow };
  },
};

function activeLote(opts, app) {
  const colors = ['#FFC354', '#F47D20', '#912C70'];
  const raw = opts.lote && opts.lote.length
    ? opts.lote
    : (app.state.currentLote && app.state.currentLote.length ? app.state.currentLote : null);
  if (raw) {
    return raw.map((item, index) => Object.assign({}, item, { color: colors[index % colors.length] }));
  }
  const one = opts.sorteo || app.state.currentSorteo;
  return one ? [Object.assign({}, one, { color: one.color || colors[0] })] : [];
}

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function prizeKey(nombre) {
  return normName(nombre) || 'premio';
}

const WHEEL_SLOTS = 8;

function toWheelPrize(row) {
  return {
    id: prizeKey(row.nombre),
    nombre: row.nombre,
    pinned: !!row.enSorteo,
    agotado: row.disponible <= 0,
  };
}

function takeSpread(list, count) {
  if (list.length <= count) return list.slice();
  const step = list.length / count;
  const picked = [];
  for (let i = 0; i < count; i += 1) {
    picked.push(list[Math.min(list.length - 1, Math.floor(i * step))]);
  }
  return picked;
}

function buildWheel(rows) {
  const live = rows.filter((row) => row.disponible > 0);
  const pinned = live.filter((row) => row.enSorteo);
  const rest = live.filter((row) => !row.enSorteo);
  const room = Math.max(0, WHEEL_SLOTS - pinned.length);
  return [...pinned, ...takeSpread(rest, room)].map(toWheelPrize);
}

function ensureOnWheel(shown, rows, winnerId, nombre) {
  if (shown.some((prize) => prize.id === winnerId && !prize.agotado)) return;
  const row = rows.find((item) => prizeKey(item.nombre) === winnerId && item.disponible > 0);
  const prize = row
    ? toWheelPrize(row)
    : { id: winnerId, nombre: nombre || 'Premio', pinned: true, agotado: false };
  const slot = shown.findIndex((item) => item.agotado);
  if (slot >= 0) shown.splice(slot, 1, prize);
  else shown.push(prize);
}

function noteSpend(rows, winnerId) {
  const row = rows.find((item) => prizeKey(item.nombre) === winnerId);
  if (!row) return false;
  row.disponible = Math.max(0, row.disponible - 1);
  return row.disponible <= 0;
}

function replaceSpent(shown, rows, spentId) {
  const used = new Set(shown.filter((prize) => prize.id !== spentId && !prize.agotado).map((prize) => prize.id));
  const next = rows.find((row) => row.disponible > 0 && !used.has(prizeKey(row.nombre)));
  const slot = shown.findIndex((prize) => prize.id === spentId);
  if (!next) {
    if (slot >= 0) shown[slot].agotado = true;
    return;
  }
  const prize = toWheelPrize(next);
  if (slot >= 0) shown.splice(slot, 1, prize);
  else shown.push(prize);
}

function esc(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function normName(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function groupPrizes(premios) {
  const map = new Map();
  (premios || []).forEach((p) => {
    const nombre = String(p.nombre || '').trim();
    const key = normName(nombre);
    if (!key) return;
    let row = map.get(key);
    if (!row) {
      row = { nombre, disponible: 0 };
      map.set(key, row);
    }
    row.disponible += Math.max(0, Number(p.cantidad_disponible) || 0);
  });
  return [...map.values()].sort((a, b) => {
    const ao = a.disponible <= 0 ? 1 : 0;
    const bo = b.disponible <= 0 ? 1 : 0;
    if (ao !== bo) return ao - bo;
    return a.nombre.localeCompare(b.nombre, 'es');
  });
}

function roundStock(premios, lote) {
  const drawn = new Map();
  (lote || []).forEach((item) => {
    const nombre = item.premio && item.premio.nombre;
    const key = normName(nombre);
    if (!key) return;
    const current = drawn.get(key) || { nombre: String(nombre).trim(), extra: 0 };
    current.extra += 1;
    drawn.set(key, current);
  });
  const rows = groupPrizes(premios).map((row) => {
    const key = normName(row.nombre);
    const extra = drawn.get(key);
    if (extra) drawn.delete(key);
    const disponible = row.disponible + (extra ? extra.extra : 0);
    return { nombre: row.nombre, disponible, enSorteo: !!extra };
  });
  drawn.forEach((extra) => {
    rows.push({ nombre: extra.nombre, disponible: extra.extra, enSorteo: true });
  });
  rows.sort((a, b) => {
    const ao = a.disponible <= 0 ? 1 : 0;
    const bo = b.disponible <= 0 ? 1 : 0;
    if (ao !== bo) return ao - bo;
    return a.nombre.localeCompare(b.nombre, 'es');
  });
  return rows;
}

function paintBoards(root, premios, lote) {
  const rows = roundStock(premios, lote).filter((row) => row.disponible > 0);
  const total = rows.reduce((sum, row) => sum + row.disponible, 0);
  const left = [];
  const right = [];
  rows.forEach((row, index) => (index % 2 === 0 ? left : right).push(row));
  fillBoard(root.querySelector('#ui3-board-left'), left, total);
  fillBoard(root.querySelector('#ui3-board-right'), right, total);
}

function spendPrize(root, nombre) {
  const key = prizeKey(nombre);
  let emptied = false;
  root.querySelectorAll('.prize-board').forEach((board) => {
    const totalEl = board.querySelector('.prize-board-total');
    if (totalEl) {
      totalEl.textContent = String(Math.max(0, (Number(totalEl.textContent) || 0) - 1));
    }
    board.querySelectorAll('.prize-row').forEach((row) => {
      if (row.dataset.key !== key || row.dataset.spent === '1') return;
      const qty = row.querySelector('.qty');
      const next = Math.max(0, (Number(qty && qty.textContent) || 0) - 1);
      if (qty) qty.textContent = String(next);
      row.classList.add('is-hit');
      if (next > 0) return;
      emptied = true;
      row.dataset.spent = '1';
      row.classList.add('is-out');
      window.setTimeout(() => row.classList.add('is-struck'), 700);
      window.setTimeout(() => row.classList.add('is-gone'), 1500);
      window.setTimeout(() => row.remove(), 2000);
    });
  });
  return {
    emptied,
    done: new Promise((resolve) => window.setTimeout(resolve, emptied ? 2100 : 0)),
  };
}

function fillBoard(host, items, total) {
  if (!host) return;
  const rows = items
    .map((it) => {
      const out = it.disponible <= 0;
      return `<li class="prize-row${out ? ' is-out' : ''}" data-key="${esc(prizeKey(it.nombre))}">
        <span class="name" title="${esc(it.nombre)}">${esc(it.nombre)}</span>
        <span class="qty">${it.disponible}</span>
      </li>`;
    })
    .join('');
  host.hidden = items.length === 0;
  host.innerHTML = `
    <div class="prize-board-head">
      <p class="prize-board-kicker">Quedan</p>
      <p class="prize-board-total">${total}</p>
    </div>
    <div class="prize-board-window">
      <div class="prize-board-track">
        <ul class="prize-board-list">${rows}</ul>
      </div>
    </div>
  `;
  const win = host.querySelector('.prize-board-window');
  const track = host.querySelector('.prize-board-track');
  const list = host.querySelector('.prize-board-list');
  if (win && track && list && list.scrollHeight > win.clientHeight + 6) {
    const clone = list.cloneNode(true);
    clone.setAttribute('aria-hidden', 'true');
    track.appendChild(clone);
    track.style.animationDuration = `${Math.max(16, items.length * 1.4)}s`;
    track.classList.add('is-rolling');
  }
}
