/* global gsap */
/**
 * Tablero vertical tipo Plinko / pinball.
 * El recorrido es solo visual: el área ganadora ya viene del motor.
 */
(function () {
  const CFG = {
    ballR: 12,
    pegR: 6.4,
    flowerR: 18,
    smileR: 15,
    peaceR: 14,
    gravity: 2300,
    dt: 1 / 120,
    margin: 26,
    pocketH: 64,
    band: 188,
    firstPocketY: 320,
    maxHops: 28,
    minHops: 7,
  };

  function mulberry32(a) {
    let t = a >>> 0;
    return function rng() {
      t += 0x6d2b79f5;
      let x = Math.imul(t ^ (t >>> 15), 1 | t);
      x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashString(value) {
    const str = String(value || 'ruleta');
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function separateBalls(points, minDist) {
    const next = points.map((point) => ({ x: point.x, y: point.y }));
    for (let pass = 0; pass < 8; pass += 1) {
      for (let i = 0; i < next.length; i += 1) {
        for (let j = i + 1; j < next.length; j += 1) {
          let dx = next[j].x - next[i].x;
          let dy = next[j].y - next[i].y;
          let dist = Math.hypot(dx, dy);
          if (dist < 0.001) {
            dx = (i + j) % 2 === 0 ? 1 : -1;
            dy = 0.35;
            dist = Math.hypot(dx, dy);
          }
          if (dist >= minDist) continue;
          const push = (minDist - dist) / 2;
          const nx = dx / dist;
          const ny = dy / dist;
          next[i].x -= nx * push;
          next[i].y -= ny * push;
          next[j].x += nx * push;
          next[j].y += ny * push;
        }
      }
    }
    return next;
  }

  function clamp(v, a, b) {
    return Math.max(a, Math.min(b, v));
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function chooseCols(n, width) {
    const bySpace = Math.max(2, Math.min(5, Math.floor((width - 28) / 172)));
    if (n <= 1) return 1;
    if (n <= 4) return Math.min(n, bySpace, 3);
    if (n <= 8) return Math.min(3, bySpace);
    if (n <= 16) return Math.min(4, bySpace);
    return bySpace;
  }

  function brickPlan(n, wide) {
    const plan = [];
    let left = Math.max(n, 1);
    let shifted = false;
    while (left > 0) {
      const cap = shifted && wide > 1 ? wide - 1 : wide;
      const count = Math.min(left, Math.max(1, cap));
      plan.push({ count, shifted: shifted && wide > 1 });
      left -= count;
      shifted = !shifted;
    }
    return plan;
  }

  function brickMetrics(wide, usable) {
    if (wide <= 1) {
      const w = clamp(usable * 0.42, 108, 210);
      return { w, pitch: w, origin: (usable - w) / 2 };
    }
    let gap = 96;
    let w = (usable - (wide - 1) * gap) / wide;
    if (w > 210) {
      w = 210;
      gap = (usable - wide * w) / (wide - 1);
    } else if (w < 108) {
      w = 108;
      gap = Math.max(40, (usable - wide * w) / (wide - 1));
    }
    const pitch = w + gap;
    const rowWidth = wide * w + (wide - 1) * gap;
    return { w, pitch, origin: Math.max(0, (usable - rowWidth) / 2) };
  }

  function splitPocketLines(words) {
    if (!words.length) return ['Área'];
    const lines = words.slice();
    while (lines.length > 4) {
      let best = 0;
      let bestLen = Infinity;
      for (let i = 0; i < lines.length - 1; i += 1) {
        const len = lines[i].length + lines[i + 1].length;
        if (len < bestLen) {
          bestLen = len;
          best = i;
        }
      }
      lines.splice(best, 2, lines[best] + ' ' + lines[best + 1]);
    }
    return lines;
  }

  function pocketCopy(nombre, width) {
    const words = String(nombre || 'Área')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const lines = splitPocketLines(words);
    const inner = Math.max(44, width - 42);
    const longest = lines.reduce((max, line) => Math.max(max, line.length), 1);
    const size = clamp(inner / (longest * 1.05), 6, 12);
    const h = clamp(Math.ceil(lines.length * size * 1.12 + 30), CFG.pocketH, 120);
    return { lines, size, h };
  }

  function layoutBoard(areas, boardWidth) {
    const width = Math.max(340, Math.min(960, Math.round(boardWidth || 880)));
    const source = (areas || []).map((a) => ({
      id: a.id,
      nombre: a.nombre || 'Área',
      dimmed: !!a.dimmed,
    }));
    source.sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const n = Math.max(source.length, 1);
    const cols = chooseCols(n, width);
    const edge = 56;
    const usable = width - CFG.margin * 2 - edge * 2;
    const plan = brickPlan(source.length, cols);
    const rows = plan.length;
    const metrics = brickMetrics(cols, usable);
    const pockets = [];
    let index = 0;
    plan.forEach((course, row) => {
      const capacity = course.shifted ? Math.max(1, cols - 1) : cols;
      const extra = Math.max(0, capacity - course.count) * metrics.pitch / 2;
      const shift = course.shifted ? metrics.pitch / 2 : 0;
      for (let col = 0; col < course.count; col++) {
        const area = source[index] || { id: 'area', nombre: 'Área', dimmed: false };
        index += 1;
        const w = metrics.w;
        const copy = pocketCopy(area.nombre, w);
        const mouth = clamp(w * 0.42, CFG.ballR * 2 + 8, 72);
        const x = clamp(
          CFG.margin + edge + metrics.origin + shift + extra + w / 2 + col * metrics.pitch,
          CFG.margin + w / 2,
          width - CFG.margin - w / 2
        );
        pockets.push({
          id: area.id,
          nombre: area.nombre,
          dimmed: area.dimmed,
          row,
          col,
          w,
          h: copy.h,
          lines: copy.lines,
          fontSize: copy.size,
          mouth,
          x,
          y: CFG.firstPocketY + row * CFG.band,
        });
      }
    });

    let floor = CFG.firstPocketY;
    for (const pocket of pockets) floor = Math.max(floor, pocket.y + pocket.h);
    const height = floor + 48;

    const pegs = [];
    const gapX = 52;
    const gapY = 44;
    let pr = 0;
    for (let y = 72; y < height - 24; y += gapY, pr++) {
      const shift = (pr % 2) * (gapX / 2);
      let k = 0;
      for (let x = CFG.margin + 8 + shift; x < width - CFG.margin - 4; x += gapX, k++) {
        const jx = ((hashString(pr + ':' + k + ':x') % 1000) / 1000 - 0.5) * 10;
        const jy = ((hashString(pr + ':' + k + ':y') % 1000) / 1000 - 0.5) * 6;
        const px = x + jx;
        const py = y + jy;
        if (px < CFG.margin || px > width - CFG.margin) continue;
        let blocked = false;
        for (const p of pockets) {
          const inCup =
            Math.abs(px - p.x) < p.w / 2 + 6 && py > p.y - 8 && py < p.y + p.h + 6;
          const inMouth =
            Math.abs(px - p.x) < p.mouth / 2 + CFG.ballR && py > p.y - 34 && py < p.y + 8;
          if (inCup || inMouth) {
            blocked = true;
            break;
          }
        }
        if (blocked) continue;
        const r = CFG.pegR + ((hashString('r' + pr + ':' + k) % 100) / 100) * 1.6;
        pegs.push({ x: px, y: py, r, i: pegs.length, kind: 'peg' });
      }
    }
    assignObstacles(pegs, pockets, width);

    return {
      width,
      height,
      cols,
      rows,
      pockets,
      pegs,
      ballR: CFG.ballR,
      ids: source.map((a) => a.id),
    };
  }

  function flowerFits(peg, pockets, width, rad) {
    if (peg.x < rad + 12 || peg.x > width - rad - 12 || peg.y < rad + 14) return false;
    for (const pocket of pockets) {
      const left = pocket.x - pocket.w / 2 - 4;
      const right = pocket.x + pocket.w / 2 + 4;
      const top = pocket.y - 8;
      const bottom = pocket.y + pocket.h + 4;
      const nx = clamp(peg.x, left, right);
      const ny = clamp(peg.y, top, bottom);
      if (Math.hypot(peg.x - nx, peg.y - ny) < rad + 1) return false;
    }
    return true;
  }

  function shuffleInPlace(list, seedKey) {
    const rng = mulberry32(hashString(seedKey));
    for (let i = list.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      const swap = list[i];
      list[i] = list[j];
      list[j] = swap;
    }
  }

  function pickSpread(eligible, count, taken, selfR) {
    const pool = eligible.slice();
    const picked = [];
    while (picked.length < count && pool.length) {
      let bestI = -1;
      let bestD = -1;
      for (let i = 0; i < pool.length; i += 1) {
        const peg = pool[i];
        let blocked = false;
        for (const other of taken) {
          if (Math.hypot(other.x - peg.x, other.y - peg.y) < selfR + other.r + 3) {
            blocked = true;
            break;
          }
        }
        if (blocked) continue;
        let nearest = Infinity;
        for (const other of picked) {
          nearest = Math.min(nearest, Math.hypot(other.x - peg.x, other.y - peg.y));
        }
        if (nearest > bestD) {
          bestD = nearest;
          bestI = i;
        }
      }
      if (bestI < 0) break;
      picked.push(pool.splice(bestI, 1)[0]);
    }
    return picked;
  }

  function assignObstacles(pegs, pockets, width) {
    const rad = CFG.flowerR;
    const eligible = pegs.filter((peg) => flowerFits(peg, pockets, width, rad));
    shuffleInPlace(eligible, 'obstaculos');
    const flowerCount = Math.min(eligible.length, Math.round(pegs.length * 0.15));
    for (const peg of pickSpread(eligible, flowerCount, [], rad)) {
      peg.kind = 'flower';
      peg.r = rad;
    }
    const pins = pegs.filter((peg) => peg.kind !== 'flower');
    const smileRad = CFG.smileR;
    const smileEligible = pins.filter((peg) => flowerFits(peg, pockets, width, smileRad));
    shuffleInPlace(smileEligible, 'caritas');
    const smileCount = Math.min(smileEligible.length, Math.round(pins.length * 0.15));
    const flowers = pegs.filter((peg) => peg.kind === 'flower');
    for (const peg of pickSpread(smileEligible, smileCount, flowers, smileRad)) {
      peg.kind = 'smile';
      peg.r = smileRad;
    }
    const stillPins = pegs.filter((peg) => peg.kind !== 'flower' && peg.kind !== 'smile');
    const peaceReach = CFG.peaceR * 1.42;
    const peaceEligible = stillPins.filter((peg) => flowerFits(peg, pockets, width, peaceReach));
    shuffleInPlace(peaceEligible, 'paz');
    const peaceCount = Math.min(peaceEligible.length, Math.round(stillPins.length * 0.1));
    const placed = pegs.filter((peg) => peg.kind === 'flower' || peg.kind === 'smile');
    for (const peg of pickSpread(peaceEligible, peaceCount, placed, peaceReach)) {
      peg.kind = 'peace';
      peg.r = CFG.peaceR;
    }
  }

  function peaceIcon(s) {
    const n = (v) => v.toFixed(2);
    const rays = 16;
    const colors = ['#f6a8c4', '#f47d20', '#e8894a', '#f3b7c8'];
    const inner = s * 1.05;
    const outer = s * 1.42;
    let burst = '';
    for (let i = 0; i < rays; i += 1) {
      const a0 = (i / rays) * Math.PI * 2;
      const a1 = ((i + 0.58) / rays) * Math.PI * 2;
      const p = (ang, rad) => `${n(Math.cos(ang) * rad)} ${n(Math.sin(ang) * rad)}`;
      burst += `<path d="M${p(a0, inner)} L${p(a0, outer)} L${p(a1, outer)} L${p(a1, inner)} Z" fill="${colors[i % colors.length]}" stroke="#3a2418" stroke-width="${n(Math.max(0.45, s * 0.04))}" stroke-linejoin="round"/>`;
    }
    const ring = s * 0.72;
    const arm = `M0 ${n(-ring * 0.68)} V${n(ring * 0.68)} M0 ${n(ring * 0.04)} L${n(-ring * 0.52)} ${n(ring * 0.62)} M0 ${n(ring * 0.04)} L${n(ring * 0.52)} ${n(ring * 0.62)}`;
    return `${burst}
      <circle r="${n(ring + s * 0.1)}" fill="#3a2418"/>
      <circle r="${n(ring)}" fill="#c9962e"/>
      <circle r="${n(ring * 0.74)}" fill="#f4ecd4" stroke="#3a2418" stroke-width="${n(Math.max(0.6, s * 0.05))}"/>
      <path d="${arm}" fill="none" stroke="#3a2418" stroke-width="${n(Math.max(1.5, s * 0.16))}" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="${arm}" fill="none" stroke="#c9962e" stroke-width="${n(Math.max(0.9, s * 0.09))}" stroke-linecap="round" stroke-linejoin="round"/>`;
  }

  function smileIcon(s) {
    const n = (v) => v.toFixed(2);
    return `<circle r="${n(s)}" fill="#c6a36a"/>
      <circle r="${n(s * 0.9)}" fill="#8d6840"/>
      <circle r="${n(s * 0.82)}" fill="#ffe14a"/>
      <ellipse cx="${n(-s * 0.26)}" cy="${n(-s * 0.2)}" rx="${n(s * 0.08)}" ry="${n(s * 0.15)}" fill="#1a120c"/>
      <ellipse cx="${n(s * 0.26)}" cy="${n(-s * 0.2)}" rx="${n(s * 0.08)}" ry="${n(s * 0.15)}" fill="#1a120c"/>
      <path d="M${n(-s * 0.4)} ${n(s * 0.02)} Q0 ${n(s * 0.52)} ${n(s * 0.4)} ${n(s * 0.02)}" fill="none" stroke="#1a120c" stroke-width="${n(Math.max(1.1, s * 0.12))}" stroke-linecap="round"/>`;
  }

  function flowerIcon(s, id) {
    const n = (v) => v.toFixed(2);
    const sw = Math.max(0.7, s * 0.055);
    const colors = ['#f6c56a', '#f47d20', '#ffe08a', '#e45712'];
    const bandW = (s * 0.64) / colors.length;
    let petals = '';
    for (let i = 0; i < 6; i += 1) {
      const clip = `flower-${id}-${i}`;
      const stripes = colors
        .map((color, band) => {
          const x = -s * 0.32 + band * bandW;
          return `<rect x="${n(x)}" y="${n(-s)}" width="${n(bandW + 0.5)}" height="${n(s * 0.62)}" fill="${color}"/>`;
        })
        .join('');
      petals += `<g transform="rotate(${i * 60})">
        <ellipse cx="0" cy="${n(-s * 0.48)}" rx="${n(s * 0.4)}" ry="${n(s * 0.48)}" fill="#ef3d16" stroke="#24140f" stroke-width="${n(sw)}"/>
        <clipPath id="${clip}"><ellipse cx="0" cy="${n(-s * 0.46)}" rx="${n(s * 0.3)}" ry="${n(s * 0.36)}"/></clipPath>
        <g clip-path="url(#${clip})">${stripes}</g>
        <ellipse cx="0" cy="${n(-s * 0.46)}" rx="${n(s * 0.3)}" ry="${n(s * 0.36)}" fill="none" stroke="#24140f" stroke-width="${n(sw * 0.65)}"/>
      </g>`;
    }
    return `${petals}<circle r="${n(s * 0.3)}" fill="#f4b7c9" stroke="#24140f" stroke-width="${n(sw)}"/>`;
  }

  function syncDim(layout, areas) {
    const byId = new Map((areas || []).map((a) => [a.id, a]));
    for (const pocket of layout.pockets) {
      const area = byId.get(pocket.id);
      if (!area) continue;
      pocket.dimmed = !!area.dimmed;
      pocket.nombre = area.nombre || pocket.nombre;
    }
    return layout;
  }

  function pocketAt(layout, id) {
    return layout.pockets.find((p) => p.id === id) || layout.pockets[0];
  }

  function ballHitsPocket(s, p, pad) {
    const r = pad == null ? CFG.ballR - 0.5 : pad;
    const left = p.x - p.w / 2;
    const right = p.x + p.w / 2;
    const top = p.y;
    const bot = p.y + p.h;
    const nx = clamp(s.x, left, right);
    const ny = clamp(s.y, top, bot);
    const dx = s.x - nx;
    const dy = s.y - ny;
    return dx * dx + dy * dy < r * r;
  }

  function hitsForeignPocket(samples, layout, winner, allowWinner, pad) {
    for (const s of samples) {
      for (const p of layout.pockets) {
        if (!ballHitsPocket(s, p, pad)) continue;
        if (allowWinner && p.id === winner.id) continue;
        return true;
      }
    }
    return false;
  }

  function sampleHop(x0, y0, x1, y1, rot0, rng, g, maxRise) {
    const dy = y1 - y0;
    const dx = x1 - x0;
    const cap = Math.min(maxRise == null ? 22 : maxRise, 28);
    const dist = Math.hypot(dx, dy);
    const tFloor = Math.sqrt(Math.max(0, (2 * Math.max(dy, 0)) / g)) + 0.04;
    let t;
    let vy0;
    if (dy > 4 && dist > 12 && cap >= 10) {
      const rise = Math.min(cap, 6 + rng() * 4);
      vy0 = -Math.sqrt(2 * g * rise);
      t = (-vy0 + Math.sqrt(vy0 * vy0 + 2 * g * dy)) / g;
      t = clamp(t, 0.12, 0.48);
      vy0 = (dy - 0.5 * g * t * t) / t;
    } else {
      const extra = 0.02 + rng() * 0.05;
      t = clamp(tFloor + extra, 0.1, 0.34);
      vy0 = (dy - 0.5 * g * t * t) / t;
    }
    let guard = 0;
    while (vy0 < 0 && (vy0 * vy0) / (2 * g) > cap && guard < 6) {
      t = Math.max(tFloor + 0.02, t * 0.8);
      vy0 = (dy - 0.5 * g * t * t) / t;
      guard++;
    }
    const vx = dx / t;
    const steps = Math.max(5, Math.round(t / CFG.dt));
    const bow = 0;
    const samples = [];
    let rot = rot0;
    for (let i = 1; i <= steps; i++) {
      const u = (i / steps) * t;
      const along = i / steps;
      const x = x0 + vx * u;
      const y = y0 + vy0 * u + 0.5 * g * u * u - Math.sin(Math.PI * along) * bow;
      rot += vx * CFG.dt * 2.4;
      samples.push({ x, y, rot, vx, vy: vy0 + g * u });
    }
    return { samples, t, vx, vy0, rot };
  }

  function channelsFor(pockets, width) {
    const sorted = pockets.slice().sort((a, b) => a.x - b.x);
    const pad = CFG.ballR + 4;
    const out = [];
    for (let i = 0; i < sorted.length - 1; i++) {
      const a = sorted[i].x + sorted[i].w / 2 + pad;
      const b = sorted[i + 1].x - sorted[i + 1].w / 2 - pad;
      if (b - a >= 8) out.push({ x0: a, x1: b, mid: (a + b) / 2 });
    }
    const left = CFG.margin + pad;
    const right = width - CFG.margin - pad;
    if (sorted.length) {
      const before = sorted[0].x - sorted[0].w / 2 - pad;
      if (before - left >= 8) out.unshift({ x0: left, x1: before, mid: (left + before) / 2 });
      const after = sorted[sorted.length - 1].x + sorted[sorted.length - 1].w / 2 + pad;
      if (right - after >= 8) out.push({ x0: after, x1: right, mid: (after + right) / 2 });
    }
    return out;
  }

  function nearestChannel(list, x) {
    if (!list.length) return null;
    let best = list[0];
    let bestD = Math.abs(best.mid - x);
    for (const channel of list) {
      const dist = Math.abs(channel.mid - x);
      if (dist < bestD) {
        best = channel;
        bestD = dist;
      }
    }
    return best;
  }

  function pickSidePeg(x, y, yMax, layout, rng, used, aimX) {
    const pool = [];
    for (const peg of layout.pegs) {
      if (used && used.has(peg.i) && rng() < 0.82) continue;
      const dy = peg.y - y;
      if (dy < 22 || dy > 68 || peg.y > yMax - 4) continue;
      const score = Math.abs(peg.x - aimX) * 0.85 + Math.abs(dy - 40) * 0.25 + rng() * 28;
      pool.push({ peg, score });
    }
    if (!pool.length) return [];
    pool.sort((a, b) => a.score - b.score);
    return pool.slice(0, Math.min(4, pool.length)).map((item) => item.peg);
  }

  function contactOnPeg(fromX, fromY, peg) {
    let dx = fromX - peg.x;
    let dy = fromY - peg.y;
    if (dy > -4) dy = -Math.abs(dx) * 0.35 - 8;
    const dist = Math.hypot(dx, dy) || 1;
    const min = CFG.ballR + peg.r;
    return {
      x: peg.x + (dx / dist) * min,
      y: peg.y + (dy / dist) * min,
      peg,
    };
  }

  function hopOk(samples, layout, winner, allowWinner) {
    if (!samples.length) return false;
    for (const s of samples) {
      if (s.x < CFG.ballR || s.x > layout.width - CFG.ballR) return false;
      if (s.y < -30) return false;
    }
    for (let i = 1; i < samples.length; i++) {
      const a = samples[i - 1];
      const b = samples[i];
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 4));
      for (let step = 1; step <= steps; step++) {
        const t = step / steps;
        if (hitsForeignPocket([{ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }], layout, winner, allowWinner, CFG.ballR + 2)) {
          return false;
        }
      }
    }
    return true;
  }

  function settleSamples(x, y, rot, rng) {
    const samples = [];
    const base = y;
    const frames = 12;
    for (let i = 1; i <= frames; i++) {
      rot += (rng() - 0.5) * 1.2;
      samples.push({ x, y: base, rot, vx: 0, vy: 0 });
    }
    return samples;
  }

  function lineHop(x0, y0, x1, y1, rot0) {
    const dist = Math.hypot(x1 - x0, y1 - y0);
    const n = Math.max(2, Math.ceil(dist / 5));
    const samples = [];
    let rot = rot0;
    const vx = x1 - x0;
    const vy = y1 - y0;
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      rot += vx * 0.02;
      samples.push({
        x: x0 + (x1 - x0) * t,
        y: y0 + (y1 - y0) * t,
        rot,
        vx,
        vy,
      });
    }
    return { samples, rot };
  }


  function fallNaturally(layout, winner, rng, lane) {
    const samples = [];
    const hits = [];
    const laneN = Number.isFinite(lane) ? lane : 0;
    const restShift = clamp(laneN * 0.34, -(winner.mouth / 2 - CFG.ballR - 4), winner.mouth / 2 - CFG.ballR - 4);
    const restX = winner.x + restShift;
    const restY = winner.y + CFG.ballR + 8;
    const step = 10;
    const baseMoves = [[1, 0], [0, 1], [1, 1], [2, 1], [1, 2], [3, 1], [2, -1]];
    const moves = [];
    for (const move of baseMoves) {
      moves.push(move, [-move[0], move[1]], [move[0], -move[1]], [-move[0], -move[1]]);
    }

    function key(px, py) {
      return px + ',' + py;
    }

    function openCell(nx, ny) {
      if (nx < 18 || nx > layout.width - 18 || ny < 8 || ny > layout.height - 8) return false;
      for (const peg of layout.pegs) {
        if (Math.hypot(nx - peg.x, ny - peg.y) < CFG.ballR + peg.r - 2) return false;
      }
      for (const pocket of layout.pockets) {
        if (pocket.id === winner.id) continue;
        const left = pocket.x - pocket.w / 2 - 14;
        const right = pocket.x + pocket.w / 2 + 14;
        if (nx > left && nx < right && ny > pocket.y - 12 && ny < pocket.y + pocket.h + 12) return false;
      }
      return true;
    }

    function fieldFrom(goalX, goalY) {
      const gx = clamp(Math.round(goalX / step) * step, 20, layout.width - 20);
      const gy = Math.round(goalY / step) * step;
      const start = openCell(gx, gy) ? [gx, gy] : [gx, gy + step];
      const dist = new Map();
      const queue = [start];
      dist.set(key(start[0], start[1]), 0);
      let head = 0;
      while (head < queue.length && head < 8000) {
        const [cx, cy] = queue[head];
        head += 1;
        const base = dist.get(key(cx, cy));
        for (const move of moves) {
          const nx = cx + move[0] * step;
          const ny = cy + move[1] * step;
          const id = key(nx, ny);
          if (dist.has(id) || !openCell(nx, ny)) continue;
          dist.set(id, base + 1);
          queue.push([nx, ny]);
        }
      }
      return dist;
    }

    function nearest(dist, px, py) {
      let best = null;
      let score = 1e9;
      dist.forEach((value, id) => {
        const parts = id.split(',');
        const cx = Number(parts[0]);
        const cy = Number(parts[1]);
        const gap = Math.abs(cx - px) + Math.abs(cy - py);
        if (gap < score) {
          score = gap;
          best = [cx, cy, value];
        }
      });
      return best;
    }

    const home = fieldFrom(restX, restY);
    let swingX = layout.width * 0.5;
    if (Math.abs(restX - layout.width / 2) < 90) swingX = rng() < 0.5 ? layout.width * 0.24 : layout.width * 0.76;
    else swingX = restX < layout.width / 2 ? layout.width * 0.78 : layout.width * 0.22;

    let here = nearest(home, layout.width / 2, 28);
    const route = here ? [{ x: here[0], y: here[1] }] : [{ x: layout.width / 2, y: 24 }];
    let dir = Math.sign(swingX - route[0].x) || 1;
    let phase = 1;
    let guard = 0;
    let legStart = 0;
    while (here && here[2] > 0 && guard < 90) {
      guard += 1;
      if (phase === 1 && (Math.abs(here[0] - swingX) < 40 || here[1] > 180)) {
        phase = 2;
        dir = -dir;
        legStart = route.length - 1;
      }
      if (phase === 2 && here[1] > winner.y - 70) break;
      let pick = null;
      for (const move of moves) {
        const nx = here[0] + move[0] * step;
        const ny = here[1] + move[1] * step;
        const next = home.get(key(nx, ny));
        if (next == null) continue;
        const drop = ny - here[1];
        const vx = Math.sign(nx - here[0]) || dir;
        if (phase === 1) {
          if (drop < 8) continue;
          const toward = Math.abs(swingX - here[0]) - Math.abs(swingX - nx);
          const score = drop * 2 + toward * 4 + Math.abs(nx - here[0]) + rng() * 4;
          if (!pick || score > pick.score) pick = { nx, ny, next, score, vx };
        } else if (drop >= 8 && vx === dir && next <= here[2] + 2) {
          const score = drop * 4 + Math.abs(nx - here[0]) * 2 + (next < here[2] ? 10 : 0) + rng() * 3;
          if (!pick || score > pick.score) pick = { nx, ny, next, score, vx };
        }
      }
      if (!pick && phase === 2) {
        for (const move of moves) {
          const nx = here[0] + move[0] * step;
          const ny = here[1] + move[1] * step;
          const next = home.get(key(nx, ny));
          if (next == null || next >= here[2] || ny + 1 < here[1]) continue;
          const vx = Math.sign(nx - here[0]) || -dir;
          const score = (here[2] - next) * 5 + Math.max(0, ny - here[1]) * 2;
          if (!pick || score > pick.score) pick = { nx, ny, next, score, vx };
        }
        if (pick) dir = pick.vx;
      }
      if (!pick) break;
      const anchor = route[legStart] || route[0];
      if (phase === 2 && Math.hypot(here[0] - anchor.x, here[1] - anchor.y) > 48) {
        dir = -dir;
        legStart = route.length;
      }
      here = [pick.nx, pick.ny, pick.next];
      route.push({ x: pick.nx, y: pick.ny });
    }
    let guard2 = 0;
    let finishDir = -dir || 1;
    let finishAnchor = route[route.length - 1];
    while (here && here[2] > 0 && guard2 < 50) {
      guard2 += 1;
      if (Math.hypot(here[0] - finishAnchor.x, here[1] - finishAnchor.y) > 46) {
        finishDir = -finishDir;
        finishAnchor = { x: here[0], y: here[1] };
      }
      let pick = null;
      for (const move of moves) {
        const nx = here[0] + move[0] * step;
        const ny = here[1] + move[1] * step;
        const next = home.get(key(nx, ny));
        if (next == null || next >= here[2]) continue;
        const drop = ny - here[1];
        const vx = Math.sign(nx - here[0]) || finishDir;
        const score = (here[2] - next) * 6 + drop * 3 + (vx === finishDir ? 16 : 0);
        if (!pick || score > pick.score) pick = { nx, ny, next, score };
      }
      if (!pick) break;
      here = [pick.nx, pick.ny, pick.next];
      route.push({ x: pick.nx, y: pick.ny });
    }
    const tail = route[route.length - 1];
    if (tail && Math.hypot(tail.x - restX, tail.y - restY) < 28) route.push({ x: restX, y: restY });

    function segmentClear(a, b) {
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      const n = Math.max(1, Math.ceil(dist / 4));
      for (let i = 0; i <= n; i += 1) {
        const t = i / n;
        if (!openCell(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)) return false;
      }
      return true;
    }

    function rayHit(x, y, dirX, dirY, ignore) {
      const len = Math.hypot(dirX, dirY) || 1;
      const ux = dirX / len;
      const uy = dirY / len;
      if (ignore != null) {
        const left = layout.pegs.find((peg) => peg.i === ignore);
        if (left) {
          const ox = x - left.x;
          const oy = y - left.y;
          if (ox * ux + oy * uy < 1) return null;
        }
      }
      for (let travel = 8; travel <= 170; travel += 4) {
        const px = x + ux * travel;
        const py = y + uy * travel;
        if (px < 20 || px > layout.width - 20 || py > layout.height - 10) return null;
        let blocked = false;
        for (const pocket of layout.pockets) {
          if (pocket.id === winner.id) continue;
          const left = pocket.x - pocket.w / 2 - 12;
          const right = pocket.x + pocket.w / 2 + 12;
          if (px > left && px < right && py > pocket.y - 10 && py < pocket.y + pocket.h + 10) blocked = true;
        }
        if (blocked) return null;
        for (const peg of layout.pegs) {
          if (ignore != null && peg.i === ignore) continue;
          const rad = CFG.ballR + peg.r - 1.05;
          if (Math.hypot(px - peg.x, py - peg.y) > rad) continue;
          let lo = Math.max(0, travel - 4);
          let hi = travel;
          for (let k = 0; k < 6; k += 1) {
            const mid = (lo + hi) / 2;
            const qx = x + ux * mid;
            const qy = y + uy * mid;
            if (Math.hypot(qx - peg.x, qy - peg.y) <= rad) hi = mid;
            else lo = mid;
          }
          return {
            touch: { x: x + ux * lo, y: y + uy * lo, peg: peg.i },
            t: lo,
          };
        }
      }
      return null;
    }

    function cutsOther(a, b, skipA, skipB) {
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      const n = Math.max(1, Math.ceil(dist / 3));
      for (let i = 1; i < n; i += 1) {
        const t = i / n;
        const px = a.x + (b.x - a.x) * t;
        const py = a.y + (b.y - a.y) * t;
        for (const peg of layout.pegs) {
          if (peg.i === skipA || peg.i === skipB) continue;
          if (Math.hypot(px - peg.x, py - peg.y) < CFG.ballR + peg.r - 1.5) return true;
        }
      }
      return false;
    }

    const mood = rng();
    const steep = rng() < 0.5;
    const awayCap = 22 + Math.floor(rng() * 28);
    const openAway = rng() < 0.55;

    function castBounce(x, y, dir, ignore) {
      const toward = dir === (Math.sign(restX - x) || dir);
      const needX = Math.abs(restX - x);
      const far = toward && needX > 80;
      function search(minDeg, maxDeg, step, capAway) {
        let best = null;
        for (let deg = minDeg; deg <= maxDeg; deg += step) {
          const rad = (deg * Math.PI) / 180;
          const hit = rayHit(x, y, dir * Math.sin(rad), Math.cos(rad), ignore);
          if (!hit || hit.t < 12 || hit.t > 160) continue;
          if (cutsOther({ x, y }, hit.touch, ignore, hit.touch.peg)) continue;
          const peg = layout.pegs.find((item) => item.i === hit.touch.peg);
          if (!peg) continue;
          const nx = hit.touch.x - peg.x;
          const ny = hit.touch.y - peg.y;
          const nlen = Math.hypot(nx, ny) || 1;
          const outDir = Math.sign(nx) || dir;
          let leaves = false;
          for (let leave = 16; leave <= 78; leave += 8) {
            const lr = (leave * Math.PI) / 180;
            const dx = outDir * Math.sin(lr);
            const dy = Math.cos(lr);
            if ((nx * dx + ny * dy) / nlen > 0.25) leaves = true;
          }
          if (!leaves) continue;
          if (!toward && capAway && hit.t > awayCap) continue;
          const closer = Math.abs(restX - x) - Math.abs(restX - hit.touch.x);
          if (toward && closer < -8 && needX > 40) continue;
          let score = rng() * 14 + closer * 1.6;
          if (toward) score += steep ? 36 - Math.abs(hit.t - 44) : hit.t * (far ? 0.55 : 0.35);
          else score += awayCap - Math.abs(hit.t - awayCap * 0.55);
          if (!best || score > best.score) best = hit;
        }
        return best;
      }
      const minDeg = steep ? 16 : far ? 36 : 14;
      const maxDeg = steep ? 62 : far ? 82 : 72;
      const found = search(minDeg, maxDeg, steep ? 7 : 5, true);
      if (found) return found;
      return search(14, 76, 6, false);
    }

    function bounceFrom(startX, firstDir) {
      let x = clamp(startX, 80, layout.width - 80);
      let y = route[0].y;
      let dir = firstDir || Math.sign(restX - x) || 1;
      let prevPeg = null;
      const path = [{ x, y }];
      let guard = 0;
      while (guard < 48 && y < restY + 8) {
        if (y > winner.y - 4 && Math.abs(x - restX) < winner.mouth / 2) break;
        guard += 1;
        const hit = castBounce(x, y, dir, prevPeg) || castBounce(x, y, -dir, prevPeg);
        if (!hit) break;
        const peg = layout.pegs.find((item) => item.i === hit.touch.peg);
        const out = Math.sign(hit.touch.x - (peg ? peg.x : x)) || -Math.sign(hit.touch.x - x) || dir;
        path.push(hit.touch);
        prevPeg = hit.touch.peg;
        x = hit.touch.x;
        y = hit.touch.y;
        dir = out || 1;
      }
      return { path, x, y, hits: path.filter((mark) => mark.peg).length, prevPeg };
    }

    function closeRun(run) {
      const path = run.path.map((point) => ({ x: point.x, y: point.y, peg: point.peg }));
      let x = run.x;
      let y = run.y;
      const hits = run.hits;
      if (hits >= 4 && Math.abs(x - restX) < winner.mouth / 2 + 18 && y < restY) {
        let guardD = 0;
        while (guardD < 24 && y < restY - 4) {
          guardD += 1;
          const ny = Math.min(restY, y + 18);
          const nx = x + (restX - x) * 0.35;
          if (!segmentClear({ x, y }, { x: nx, y: ny })) break;
          path.push({ x: nx, y: ny });
          x = nx;
          y = ny;
        }
      }
      if (hits >= 3 && !segmentClear(path[path.length - 1], { x: restX, y: restY })) {
        let guardF = 0;
        while (guardF < 24 && Math.hypot(restX - x, restY - y) > 12) {
          guardF += 1;
          const dx = restX - x;
          const dy = Math.max(8, restY - y);
          const dist = Math.hypot(dx, dy) || 1;
          const options = [
            [x + (dx / dist) * 18, y + (dy / dist) * 18],
            [x + (dx / dist) * 10, y + (dy / dist) * 10],
            [x + Math.sign(dx) * 22, y + 14],
            [x - Math.sign(dx || 1) * 22, y + 14],
            [x + Math.sign(dx) * 36, y + 10],
            [x, y + 16],
          ];
          let moved = false;
          for (const [nx, ny] of options) {
            if (!segmentClear({ x, y }, { x: nx, y: ny })) continue;
            path.push({ x: nx, y: ny });
            x = nx;
            y = ny;
            moved = true;
            break;
          }
          if (!moved) break;
        }
      }
      if (hits >= 4 && Math.hypot(restX - x, restY - y) > 12 && Math.hypot(restX - x, restY - y) < 170) {
        let here = nearest(home, x, y);
        let guardT = 0;
        while (here && here[2] > 0 && guardT < 40) {
          guardT += 1;
          let pick = null;
          const prev = path[path.length - 1];
          for (const move of moves) {
            const nx = here[0] + move[0] * step;
            const ny = here[1] + move[1] * step;
            const next = home.get(key(nx, ny));
            if (next == null || next >= here[2]) continue;
            if (!segmentClear(prev, { x: nx, y: ny })) continue;
            const score = (here[2] - next) * 6 + (ny - here[1]);
            if (!pick || score > pick.score) pick = { nx, ny, next, score };
          }
          if (!pick) break;
          path.push({ x: pick.nx, y: pick.ny });
          x = pick.nx;
          y = pick.ny;
          here = [pick.nx, pick.ny, pick.next];
        }
      }
      if (hits >= 3 && segmentClear({ x, y }, { x: restX, y: restY })) path.push({ x: restX, y: restY });
      const end = path[path.length - 1];
      const arrived = Math.abs(end.x - restX) < winner.mouth / 2 && end.y >= winner.y - 10;
      return { path, hits, arrived };
    }

    const side = Math.sign(restX - layout.width / 2) || (openAway ? -1 : 1);
    const reach = 80 + mood * 150;
    const approach = openAway ? -side : side;
    const base = clamp(restX - approach * reach + laneN * 0.45, 80, layout.width - 80);
    const opening = Math.sign(restX - base) * (openAway ? -1 : 1) || 1;
    let best = closeRun(bounceFrom(base, opening));
    if (!best.arrived || best.hits < 4) {
      best = null;
      const fallbacks = [route[0].x, base - 90, base + 90, restX - side * 140];
      for (const startX of fallbacks) {
        const closed = closeRun(bounceFrom(startX, Math.sign(restX - startX) || 1));
        if (!closed.arrived || closed.hits < 4) continue;
        best = closed;
        break;
      }
    }
    const marks = best ? best.path : [];
    const pegHits = best ? best.hits : 0;
    const landed = !!best;

    function straighten(points) {
      if (points.length < 3) return points.slice();
      const out = [points[0]];
      let i = 0;
      while (i < points.length - 1) {
        let best = i + 1;
        const ax = points[best].x - points[i].x;
        const ay = points[best].y - points[i].y;
        const alen = Math.hypot(ax, ay) || 1;
        for (let j = i + 2; j < points.length; j += 1) {
          if (!segmentClear(points[i], points[j])) break;
          const bx = points[j].x - points[i].x;
          const by = points[j].y - points[i].y;
          const dot = (ax * bx + ay * by) / (alen * (Math.hypot(bx, by) || 1));
          if (dot < 0.9) break;
          best = j;
        }
        out.push(points[best]);
        i = best;
      }
      return out;
    }

    const shots = [landed ? marks[0] : route[0]];
    const source = landed ? marks : straighten(route);
    for (let i = 1; i < source.length; i += 1) {
      const from = shots[shots.length - 1];
      const to = source[i];
      if (!landed && !segmentClear(from, to)) {
        shots.push({ x: to.x, y: to.y });
        continue;
      }
      const dist = Math.hypot(to.x - from.x, to.y - from.y);
      const n = Math.max(1, Math.round(dist / 6));
      for (let s = 1; s <= n; s += 1) {
        const t = s / n;
        shots.push({
          x: from.x + (to.x - from.x) * t,
          y: from.y + (to.y - from.y) * t,
          peg: s === n ? to.peg : 0,
        });
      }
    }

    let rot = 0;
    let prevSign = 0;
    shots.forEach((point, index) => {
      const prev = shots[Math.max(0, index - 1)];
      const dx = point.x - prev.x;
      const sign = Math.abs(dx) > 0.4 ? Math.sign(dx) : 0;
      rot += dx * 0.16;
      samples.push({ x: point.x, y: point.y, rot, vx: (sign || prevSign || 1) * 180, vy: 160 });
      if (point.peg) hits.push({ i: samples.length - 1, peg: point.peg });
      if (sign) prevSign = sign;
    });

    const last = samples[samples.length - 1];
    const settle = settleSamples(last.x, last.y, rot, rng);
    for (const point of settle) point.y = Math.max(point.y, last.y - 2);
    samples.push(...settle);
    const parked = samples[samples.length - 1];
    const crossed = Math.abs(parked.x - winner.x) < winner.mouth / 2 && parked.y >= winner.y - 8;
    return { samples, hits, hops: hits.length, crossed };
  }


  function planDrop(layout, winnerId, seed, lane) {
    const winner = pocketAt(layout, winnerId);
    const numeric = typeof seed === 'number' ? seed >>> 0 : hashString(seed);
    const rng = mulberry32(numeric || 1);
    const sim = fallNaturally(layout, winner, rng, lane);
    return {
      samples: sim.samples,
      hits: sim.hits,
      dt: CFG.dt,
      winnerId: winner.id,
      crossed: sim.crossed,
      hops: sim.hops,
    };
  }


  function applyCamera(world, cam, scale, offsetX, offsetY) {
    const y = offsetY == null ? -cam * scale : offsetY;
    world.style.transform = `translate(${offsetX}px, ${y}px) scale(${scale})`;
  }

  function pocketLights(w, h) {
    const insetX = 7;
    const insetY = 7;
    const innerW = Math.max(20, w - insetX * 2);
    const innerH = Math.max(16, h - insetY * 2);
    const topN = Math.max(3, Math.round(innerW / 16));
    const sideN = innerH >= 52 ? 2 : innerH >= 36 ? 1 : 0;
    const pts = [];
    const push = (x, y) => pts.push([x, y]);
    for (let k = 0; k < topN; k += 1) push(insetX + (innerW * k) / (topN - 1), insetY);
    for (let k = 1; k <= sideN; k += 1) push(w - insetX, insetY + (innerH * k) / (sideN + 1));
    for (let k = topN - 2; k >= 1; k -= 1) push(insetX + (innerW * k) / (topN - 1), h - insetY);
    for (let k = sideN; k >= 1; k -= 1) push(insetX, insetY + (innerH * k) / (sideN + 1));
    return pts
      .map((pt, i) => `<i class="bulb" style="left:${pt[0].toFixed(1)}px;top:${pt[1].toFixed(1)}px;animation-delay:${(-i * 0.11).toFixed(2)}s"></i>`)
      .join('');
  }

  function pocketArch() {
    return `<svg class="pocket-arch" viewBox="0 0 80 44" aria-hidden="true">
      <path d="M4 42 A36 36 0 0 1 76 42" fill="none" stroke="#3a1810" stroke-width="8" stroke-linecap="round"/>
      <path d="M6 42 A34 34 0 0 1 74 42" fill="none" stroke="#e45712" stroke-width="6" stroke-linecap="round"/>
      <path d="M14 42 A26 26 0 0 1 66 42" fill="none" stroke="#f6c14a" stroke-width="5.5" stroke-linecap="round"/>
      <path d="M22 42 A18 18 0 0 1 58 42" fill="none" stroke="#9a2460" stroke-width="5" stroke-linecap="round"/>
      <path d="M29 42 A11 11 0 0 1 51 42" fill="none" stroke="#f47d20" stroke-width="4.5" stroke-linecap="round"/>
    </svg>`;
  }

  function render(layout) {
    const pegs = layout.pegs
      .map((p) => {
        if (!p.kind || p.kind === 'peg') {
          return `<circle class="plinko-peg" data-peg="${p.i}" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${p.r.toFixed(2)}"/>`;
        }
        if (p.kind === 'smile') {
          return `<g class="plinko-peg plinko-mark peg-smile" data-peg="${p.i}" transform="translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})">${smileIcon(p.r)}</g>`;
        }
        if (p.kind === 'peace') {
          return `<g class="plinko-peg plinko-mark peg-peace" data-peg="${p.i}" transform="translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})">${peaceIcon(p.r)}</g>`;
        }
        const sway = (2.4 + (hashString('sway' + p.i) % 180) / 100).toFixed(2);
        const delay = ((hashString('delay' + p.i) % 180) / 100).toFixed(2);
        return `<g class="plinko-peg plinko-mark peg-flower" data-peg="${p.i}" transform="translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})"><g class="peg-spin" style="animation-duration:${sway}s;animation-delay:-${delay}s">${flowerIcon(p.r, p.i)}</g></g>`;
      })
      .join('');
    const pockets = layout.pockets
      .map((p) => {
        const cls = p.dimmed ? 'plinko-pocket is-dim' : 'plinko-pocket';
        const lines = (p.lines && p.lines.length ? p.lines : [p.nombre])
          .map((line) => `<b>${escapeHtml(line)}</b>`)
          .join('');
        return `<div class="${cls}" data-id="${escapeHtml(p.id)}" style="left:${(p.x - p.w / 2).toFixed(1)}px;top:${p.y.toFixed(1)}px;width:${p.w.toFixed(1)}px;height:${p.h}px" title="${escapeHtml(p.nombre)}">${pocketArch()}${pocketLights(p.w, p.h)}<span class="pocket-name" style="font-size:${(p.fontSize || 12).toFixed(1)}px">${lines}</span></div>`;
      })
      .join('');
    const mid = layout.width / 2;
    return `
      <div class="plinko-world" style="width:${layout.width}px;height:${layout.height}px">
        <svg class="plinko-svg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}">
          <defs>
            <radialGradient id="plinkoPeg" cx="35%" cy="30%" r="70%">
              <stop offset="0%" stop-color="#fff6df"/>
              <stop offset="38%" stop-color="#d9dde6"/>
              <stop offset="72%" stop-color="#8d93a3"/>
              <stop offset="100%" stop-color="#4c5160"/>
            </radialGradient>
            <linearGradient id="plinkoRail" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#ffe5b8"/>
              <stop offset="40%" stop-color="#e7a15a"/>
              <stop offset="100%" stop-color="#a85a22"/>
            </linearGradient>
          </defs>
          <rect x="8" y="8" width="${layout.width - 16}" height="${layout.height - 16}" rx="18" fill="none" stroke="url(#plinkoRail)" stroke-width="3" opacity="0.85"/>
          <path d="M${mid - 34} 8 L${mid - 16} 42 L${mid + 16} 42 L${mid + 34} 8" fill="none" stroke="#ffc354" stroke-width="3" stroke-linejoin="round"/>
          ${pegs}
        </svg>
        ${pockets}
        <div class="plinko-trail" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
        <div class="plinko-ball" aria-hidden="true"><i></i></div>
      </div>
    `;
  }

  function play(host, opts) {
    const options = opts || {};
    const areas = options.areas || [];
    const winnerId = options.winnerId;
    if (host._plinkoStop) host._plinkoStop();

    return new Promise((resolve) => {
      let stopped = false;
      let settled = false;
      let ticker = null;
      let landingHold = null;
      const camState = { y: 0 };
      const stop = () => {
        stopped = true;
        if (landingHold) landingHold.kill();
        finish({ aborted: true });
      };
      host._plinkoStop = stop;

      const finish = (payload) => {
        if (settled) return;
        settled = true;
        if (ticker) gsap.ticker.remove(ticker);
        if (landingHold) landingHold.kill();
        gsap.killTweensOf(camState);
        if (host._plinkoStop === stop) host._plinkoStop = null;
        resolve(payload);
      };

      const boardW = host.clientWidth || options.boardWidth || 880;
      let layout = options.layout;
      const ids = areas
        .map((a) => a.id)
        .slice()
        .sort()
        .join('|');
      const key = ids + '@' + Math.round(boardW / 80) + '@texto2';
      if (!layout || layout._key !== key) {
        layout = layoutBoard(areas, boardW);
        layout._key = key;
      } else {
        syncDim(layout, areas);
      }

      function sampleAt(plan, time) {
        if (time <= 0) {
          const first = plan.samples[0];
          return { x: first.x, y: first.y, rot: first.rot || 0, done: false };
        }
        const dt = plan.dt;
        const max = plan.samples.length - 1;
        const idx = Math.min(max, Math.floor(time / dt));
        const next = Math.min(max, idx + 1);
        const frac = idx >= max ? 0 : time / dt - idx;
        const a = plan.samples[idx];
        const b = plan.samples[next];
        return {
          x: a.x + (b.x - a.x) * frac,
          y: a.y + (b.y - a.y) * frac,
          rot: a.rot + (b.rot - a.rot) * frac,
          done: idx >= max,
        };
      }

      function runBalls(specs) {
        const plans = specs.map((spec, index) => {
          const lane = (index - (specs.length - 1) / 2) * 42;
          return planDrop(layout, spec.winnerId, spec.seed || spec.winnerId || String(index), lane);
        });
        host.innerHTML = render(layout);
        const world = host.querySelector('.plinko-world');
        const stockBall = host.querySelector('.plinko-ball');
        const stockTrail = host.querySelector('.plinko-trail');
        if (stockTrail) stockTrail.remove();
        if (stockBall) stockBall.remove();
        const nodes = specs.map((spec) => {
          const el = document.createElement('div');
          el.className = 'plinko-ball';
          el.innerHTML = '<i></i>';
          el.style.background = `radial-gradient(circle at 32% 28%, #fff 0 8%, ${spec.color} 48%, #2a1020 100%)`;
          el.style.boxShadow = `inset -4px -5px 8px rgba(40, 16, 24, 0.45), 0 8px 12px rgba(0,0,0,.35), 0 0 14px ${spec.color}`;
          world.appendChild(el);
          return el;
        });
        const radius = CFG.ballR;
        const minDist = radius * 2 + 2;
        const pegNodes = host.querySelectorAll('.plinko-peg');
        const trails = specs.map((spec) => {
          const box = document.createElement('div');
          box.className = 'plinko-trail';
          box.innerHTML = '<i></i><i></i><i></i><i></i><i></i>';
          box.querySelectorAll('i').forEach((dot) => {
            dot.style.background = spec.color;
            dot.style.boxShadow = `0 0 8px ${spec.color}`;
          });
          world.insertBefore(box, nodes[0]);
          return box;
        });
        const positions = plans.map((plan) => ({ x: plan.samples[0].x, y: plan.samples[0].y, rot: plan.samples[0].rot || 0 }));
        const offsets = specs.map(() => ({ x: 0, y: 0 }));
        const clocks = specs.map((_, index) => -index * 0.12);
        const cursors = plans.map(() => 0);
        const tucked = specs.map(() => false);
        const histories = specs.map(() => []);
        const longest = Math.max(
          ...plans.map((plan) => Math.max(plan.dt, (plan.samples.length - 1) * plan.dt))
        );
        const pace = 6;
        const desired = clamp(longest * (pace / CFG.dt) / 230, 2.6, 4.4);
        const rate = longest / desired;
        const pockets = plans.map((plan) => pocketAt(layout, plan.winnerId));
        let arrived = false;
        let shownScale = 0;
        let camY = 0;
        let camVel = 0;
        let seenY = 0;
        let lockedView = null;
        let justSettled = null;
        const camState = { y: 0 };
        world.style.transformOrigin = 'top left';

        function glide(current, target, delta, dead, speed) {
          const gap = target - current;
          if (Math.abs(gap) < dead) return current + gap * 0.02;
          const step = Math.min(Math.abs(gap), speed * Math.max(delta, 0.016));
          return current + Math.sign(gap) * step;
        }

        function frameBalls(delta) {
          if (lockedView) return lockedView;
          const viewW = host.clientWidth || layout.width;
          const viewH = host.clientHeight || 640;
          const scale = viewW / layout.width || 1;
          const offsetX = (viewW - layout.width * scale) / 2;
          const viewVirtual = viewH / scale;
          let focus = 0;
          let count = 0;
          for (let i = 0; i < positions.length; i += 1) {
            if (tucked[i]) continue;
            focus += positions[i].y;
            count += 1;
          }
          if (!count) focus = justSettled ? justSettled.y : layout.height * 0.55;
          else focus /= count;
          let deepest = 0;
          let falling = 0;
          for (let i = 0; i < positions.length; i += 1) {
            if (tucked[i]) continue;
            deepest = Math.max(deepest, positions[i].y);
            falling += 1;
          }
          seenY = Math.max(seenY, deepest);
          if (!falling) {
            for (let i = 0; i < pockets.length; i += 1) {
              if (pockets[i]) seenY = Math.max(seenY, pockets[i].y + pockets[i].h * 0.45);
            }
          }
          const camTarget = clamp(seenY - viewVirtual * 0.42, 0, Math.max(0, layout.height - viewVirtual));
          const step = delta || 0.016;
          if (camTarget > camY) {
            const gap = camTarget - camY;
            const want = Math.min(260, gap * 1.6);
            camVel += (want - camVel) * Math.min(1, step * 2.2);
            if (camVel < 0) camVel = 0;
            camY = Math.min(camTarget, camY + camVel * step);
          } else {
            camVel = 0;
          }
          const frame = { scale, offsetX, cam: camY };
          if (!falling && camTarget - camY < 12) lockedView = frame;
          return frame;
        }

        function paintMany() {
          nodes.forEach((el, index) => {
            const s = positions[index];
            el.style.width = radius * 2 + 'px';
            el.style.height = radius * 2 + 'px';
            el.style.transform = `translate(${s.x - radius}px, ${s.y - radius}px) rotate(${s.rot}deg)`;
          });
        }

        function finishMany() {
          plans.forEach((plan) => {
            const node = host.querySelector(`.plinko-pocket[data-id="${CSS.escape(String(plan.winnerId))}"]`);
            if (node) node.classList.add('is-win');
          });
          const pockets = plans.map((plan) => pocketAt(layout, plan.winnerId));
          if (options.onArrive) options.onArrive(pockets);
          finish({ aborted: false, layout, pockets });
        }

        paintMany();
        const firstView = frameBalls();
        applyCamera(world, firstView.cam, firstView.scale, firstView.offsetX);

        const tickerMany = function tick(_time, deltaMs) {
          if (stopped || (options.shouldAbort && options.shouldAbort())) {
            gsap.ticker.remove(tickerMany);
            finish({ aborted: true, layout });
            return;
          }
          const delta = Math.min(0.05, (deltaMs || 16) / 1000);
          const bases = plans.map((plan, index) => {
            clocks[index] += delta * rate;
            return sampleAt(plan, clocks[index]);
          });
          for (let i = 0; i < offsets.length; i += 1) {
            if (bases[i].done) {
              offsets[i].x = 0;
              offsets[i].y = 0;
              continue;
            }
            offsets[i].x *= 0.94;
            offsets[i].y *= 0.94;
          }
          const maxStep = 7;
          for (let pass = 0; pass < 3; pass += 1) {
            for (let i = 0; i < bases.length; i += 1) {
              for (let j = i + 1; j < bases.length; j += 1) {
                let dx = bases[j].x + offsets[j].x - (bases[i].x + offsets[i].x);
                let dy = bases[j].y + offsets[j].y - (bases[i].y + offsets[i].y);
                let dist = Math.hypot(dx, dy);
                if (dist >= minDist) continue;
                if (dist < 0.001) {
                  dx = i % 2 === 0 ? 1 : -1;
                  dy = 0.15;
                  dist = Math.hypot(dx, dy);
                }
                const push = Math.min((minDist - dist) / 2, maxStep);
                const nx = dx / dist;
                const ny = dy / dist * 0.35;
                const horiz = nx === 0 ? (i % 2 === 0 ? 1 : -1) : nx;
                offsets[i].x -= horiz * push;
                offsets[i].y -= ny * push;
                offsets[j].x += horiz * push;
                offsets[j].y += ny * push;
              }
            }
          }
          for (let i = 0; i < positions.length; i += 1) {
            positions[i].x = clamp(bases[i].x + offsets[i].x, CFG.margin + radius, layout.width - CFG.margin - radius);
            positions[i].y = clamp(bases[i].y + offsets[i].y, radius, layout.height - radius);
            for (const peg of layout.pegs) {
              const dx = positions[i].x - peg.x;
              const dy = positions[i].y - peg.y;
              const min = radius + peg.r + 1;
              const dist = Math.hypot(dx, dy);
              if (dist >= min || dist < 0.01) continue;
              const push = min - dist;
              positions[i].x += (dx / dist) * push;
              positions[i].y += (dy / dist) * push * 0.15;
            }
            positions[i].rot = bases[i].rot;
            const pocket = pockets[i];
            if (!tucked[i] && pocket && Math.abs(positions[i].x - pocket.x) < pocket.w / 2 - 2 && positions[i].y > pocket.y + 4) {
              tucked[i] = true;
              justSettled = { x: positions[i].x, y: positions[i].y };
              nodes[i].classList.add('is-behind');
              trails[i].classList.add('is-behind');
              const sign = host.querySelector(`.plinko-pocket[data-id="${CSS.escape(String(pocket.id))}"]`);
              if (sign) {
                sign.classList.add('is-win');
                sign.style.borderColor = specs[i].color;
                sign.style.boxShadow = `inset 0 0 0 2px ${specs[i].color}, 0 0 18px ${specs[i].color}`;
              }
            }
            const hist = histories[i];
            hist.push({ x: positions[i].x, y: positions[i].y });
            if (hist.length > 5) hist.shift();
            const dots = trails[i].querySelectorAll('i');
            for (let d = 0; d < dots.length; d += 1) {
              const point = hist[hist.length - 1 - d];
              if (!point) {
                dots[d].style.opacity = '0';
                continue;
              }
              dots[d].style.opacity = String(0.42 - d * 0.07);
              dots[d].style.transform = `translate(${point.x}px, ${point.y}px)`;
            }
            const idx = Math.floor(Math.max(0, clocks[i]) / plans[i].dt);
            while (cursors[i] < plans[i].hits.length && plans[i].hits[cursors[i]].i <= idx) {
              const peg = pegNodes[plans[i].hits[cursors[i]].peg];
              if (peg) peg.classList.add('is-hot');
              const hot = peg;
              gsap.delayedCall(0.34, () => { if (hot) hot.classList.remove('is-hot'); });
              cursors[i] += 1;
            }
          }
          paintMany();
          const view = frameBalls(delta);
          applyCamera(world, view.cam, view.scale, view.offsetX);
          if (!arrived && bases.every((point) => point.done)) {
            arrived = true;
            gsap.ticker.remove(tickerMany);
            landingHold = gsap.delayedCall(0.75, () => {
              if (stopped || (options.shouldAbort && options.shouldAbort())) {
                finish({ aborted: true, layout });
                return;
              }
              finishMany();
            });
          }
        };
        gsap.ticker.add(tickerMany);
      }

      const ballSpecs = Array.isArray(options.balls) && options.balls.length
        ? options.balls
        : [{ winnerId, color: '#FFC354', seed: options.seed || winnerId || 'area' }];
      if (ballSpecs.length > 1) {
        runBalls(ballSpecs);
        return;
      }

      const plan = planDrop(layout, winnerId, options.seed || winnerId || 'area');
      host.innerHTML = render(layout);
      const slot = host.querySelector(`.plinko-pocket[data-id="${CSS.escape(String(plan.winnerId))}"]`);
      if (slot) slot.classList.add('is-slot');
      const world = host.querySelector('.plinko-world');
      const ball = host.querySelector('.plinko-ball');
      const trailBox = host.querySelector('.plinko-trail');
      const winnerPocket = pocketAt(layout, plan.winnerId);
      let tucked = false;
      function tuckBehind(sample) {
        if (tucked || !winnerPocket) return;
        const insideX = Math.abs(sample.x - winnerPocket.x) < winnerPocket.w / 2 - 2;
        const intoSign = sample.y > winnerPocket.y + 4;
        if (!insideX || !intoSign) return;
        tucked = true;
        ball.classList.add('is-behind');
        if (trailBox) trailBox.classList.add('is-behind');
        const node = host.querySelector(`.plinko-pocket[data-id="${CSS.escape(String(winnerPocket.id))}"]`);
        if (node) node.classList.add('is-win');
      }
      const shine = ball.querySelector('i');
      const trailNodes = host.querySelectorAll('.plinko-trail i');
      const trail = [];
      const pegNodes = host.querySelectorAll('.plinko-peg');
      world.style.transformOrigin = 'top left';
      let scale = 1;
      let offsetX = 0;
      let viewVirtual = 640;
      let needsCamera = false;
      let cam = 0;

      function fit() {
        const viewW = host.clientWidth || layout.width;
        const viewH = host.clientHeight || 640;
        scale = viewW / layout.width || 1;
        offsetX = Math.max(0, (viewW - layout.width * scale) / 2);
        viewVirtual = viewH / scale;
        needsCamera = layout.height > viewVirtual + 12;
      }

      let deepestY = 0;
      let camVel = 0;
      function targetCam(ballY) {
        if (!needsCamera) return 0;
        deepestY = Math.max(deepestY, ballY);
        const desired = deepestY - viewVirtual * 0.46;
        return clamp(desired, 0, Math.max(0, layout.height - viewVirtual));
      }

      function placeBall(s) {
        const r = CFG.ballR;
        ball.style.width = r * 2 + 'px';
        ball.style.height = r * 2 + 'px';
        ball.style.transform = `translate(${s.x - r}px, ${s.y - r}px) rotate(${s.rot}deg)`;
        shine.style.transform = `rotate(${-s.rot}deg)`;
        trail.push(s);
        if (trail.length > trailNodes.length) trail.shift();
        for (let i = 0; i < trailNodes.length; i++) {
          const point = trail[trail.length - 1 - i];
          const node = trailNodes[i];
          if (!point) {
            node.style.opacity = '0';
            continue;
          }
          node.style.opacity = String(0.42 - i * 0.07);
          node.style.transform = `translate(${point.x}px, ${point.y}px)`;
        }
      }

      fit();
      applyCamera(world, 0, scale, offsetX);
      placeBall(plan.samples[0]);

      const dt = plan.dt;
      const simT = Math.max(dt, (plan.samples.length - 1) * dt);
      const desired = clamp(simT * (6 / dt) / 230, 2.6, 4.4);
      const rate = simT / desired;
      let elapsed = 0;
      let hitCursor = 0;
      let arrived = false;

      function flash(index) {
        const node = pegNodes[index];
        if (!node) return;
        node.classList.add('is-hot');
        ball.classList.add('is-spark');
        gsap.delayedCall(0.34, () => {
          node.classList.remove('is-hot');
          ball.classList.remove('is-spark');
        });
      }

      function centerOnPocket() {
        fit();
        const pocket = pocketAt(layout, plan.winnerId);
        const node = host.querySelector(`.plinko-pocket[data-id="${CSS.escape(String(pocket.id))}"]`);
        if (node) node.classList.add('is-win');
        if (options.onArrive) options.onArrive(pocket);
        const dest = needsCamera
          ? clamp(pocket.y + pocket.h / 2 - viewVirtual * 0.42, 0, Math.max(0, layout.height - viewVirtual))
          : 0;
        camState.y = cam;
        gsap.to(camState, {
          y: dest,
          duration: needsCamera ? 0.9 : 0.35,
          ease: 'power2.inOut',
          onUpdate: () => {
            if (stopped || (options.shouldAbort && options.shouldAbort())) {
              finish({ aborted: true, layout });
              return;
            }
            fit();
            cam = camState.y;
            applyCamera(world, cam, scale, offsetX);
          },
          onComplete: () => finish({ aborted: false, layout, pocket }),
        });
      }

      ticker = function tick(_time, deltaMs) {
        if (stopped || (options.shouldAbort && options.shouldAbort())) {
          finish({ aborted: true, layout });
          return;
        }
        const delta = Math.min(0.05, (deltaMs || 16) / 1000);
        elapsed += delta * rate;
        let idx = Math.floor(elapsed / dt);
        if (idx >= plan.samples.length - 1) {
          if (!arrived) {
            arrived = true;
            const last = plan.samples[plan.samples.length - 1];
            placeBall(last);
            tuckBehind(last);
            gsap.ticker.remove(ticker);
            ticker = null;
            centerOnPocket();
          }
          return;
        }
        const frac = elapsed / dt - idx;
        const a = plan.samples[idx];
        const b = plan.samples[idx + 1];
        const sample = {
          x: a.x + (b.x - a.x) * frac,
          y: a.y + (b.y - a.y) * frac,
          rot: a.rot + (b.rot - a.rot) * frac,
        };
        placeBall(sample);
        tuckBehind(sample);
        fit();
        const follow = targetCam(sample.y);
        if (follow > cam) {
          const gap = follow - cam;
          const want = Math.min(260, gap * 1.6);
          camVel += (want - camVel) * Math.min(1, delta * 2.2);
          if (camVel < 0) camVel = 0;
          cam = Math.min(follow, cam + camVel * delta);
        } else {
          camVel = 0;
        }
        applyCamera(world, cam, scale, offsetX);
        while (hitCursor < plan.hits.length && plan.hits[hitCursor].i <= idx) {
          flash(plan.hits[hitCursor].peg);
          hitCursor++;
        }
      };

      gsap.ticker.add(ticker);
    });
  }

  const api = { layoutBoard, planDrop, play, syncDim, hashString, separateBalls };
  if (typeof window !== 'undefined') window.PlinkoAnim = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
