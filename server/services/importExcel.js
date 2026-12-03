'use strict';

const ExcelJS = require('exceljs');
const { v4: uuidv4 } = require('uuid');
const { getDb, getActiveEventId, runTransaction } = require('../db');
const {
  validateEmpleados,
  validatePremios,
  splitEmpleados,
  normalizeAreaName,
  isSistemasArea,
} = require('./validateImport');

const AREA_VACIA = 'Sin departamento';

async function readSheetRows(buffer) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) return { headers: [], rows: [] };

  const rows = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    const values = [];
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      values[colNumber - 1] = cellToString(cell);
    });
    rows.push({ rowNumber, values });
  });
  if (!rows.length) return { headers: [], rows: [] };
  const headers = rows[0].values.map((h) => String(h || '').trim());
  return { headers, rows: rows.slice(1) };
}

function normHeader(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[#º°]+/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cellToString(cell) {
  let v = cell.value;
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if (v.text) v = v.text;
    else if (Array.isArray(v.richText)) v = v.richText.map((part) => part.text || '').join('');
    else if (v.result !== undefined) v = v.result;
  }
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    const text = typeof cell.text === 'string' ? cell.text.trim() : '';
    if (text) return text;
    const y = v.getUTCFullYear();
    const m = String(v.getUTCMonth() + 1).padStart(2, '0');
    const d = String(v.getUTCDate()).padStart(2, '0');
    return `${d}/${m}/${y}`;
  }
  return v == null ? '' : String(v).trim();
}

function headerIndex(headers, candidates) {
  const wanted = new Set(candidates.map(normHeader));
  for (let i = 0; i < headers.length; i++) {
    if (wanted.has(normHeader(headers[i]))) return i;
  }
  return -1;
}

function flagOn(value) {
  return value === true || value === '1' || value === 'true';
}

function saveOmitidos(db, incomplete) {
  db.prepare(
    `INSERT INTO meta (clave, valor) VALUES ('import_omitidos', ?)
     ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor`
  ).run(JSON.stringify(incomplete || []));
}

function readOmitidos(db) {
  const row = db.prepare("SELECT valor FROM meta WHERE clave = 'import_omitidos'").get();
  if (!row || !row.valor) return [];
  try {
    const parsed = JSON.parse(row.valor);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function rejectIfLocked(event, replace) {
  if (!event || !['en_curso', 'finalizado'].includes(event.estado)) return null;
  if (event.animacion_en_curso) {
    return {
      ok: false,
      message: 'No se pueden cambiar los archivos mientras hay una animación en curso.',
      errors: [{ row: 0, message: 'No se pueden cambiar los archivos mientras hay una animación en curso.' }],
    };
  }
  if (!replace) {
    return {
      ok: false,
      message:
        'No se pueden reemplazar los archivos con el evento en curso o finalizado. Confirma el reemplazo para reiniciar el sorteo.',
      errors: [
        {
          row: 0,
          message:
            'No se pueden reemplazar los archivos con el evento en curso o finalizado. Confirma el reemplazo para reiniciar el sorteo.',
        },
      ],
    };
  }
  return null;
}

async function importEmpleados(buffer, options = {}) {
  const replace = flagOn(options.replace);
  const skipIncomplete = flagOn(options.skipIncomplete);
  const { headers, rows } = await readSheetRows(buffer);
  const iId = headerIndex(headers, [
    'id',
    'id empleado',
    'id colaborador',
    'empleado id',
    'colaborador id',
    'codigo',
    'n empleado',
    'no empleado',
    'num empleado',
    'nro empleado',
    'numero empleado',
    'numero de empleado',
    'nro de empleado',
  ]);
  const iNombre = headerIndex(headers, [
    'nombre',
    'nombre completo',
    'name',
    'empleado',
    'colaborador',
  ]);
  const iArea = headerIndex(headers, ['area', 'departamento', 'depto']);
  const iDireccion = headerIndex(headers, ['direccion', 'direcciones']);
  const iPuesto = headerIndex(headers, ['puesto', 'cargo', 'puesto de trabajo']);
  const iFecha = headerIndex(headers, [
    'fecha de antiguedad',
    'antiguedad',
    'fecha antiguedad',
    'fecha de ingreso',
  ]);

  if (iId < 0 || iNombre < 0 || iDireccion < 0) {
    return {
      ok: false,
      errors: [
        {
          row: 1,
          message:
            'El Excel debe incluir ID (o N° empleado), Nombre (o Nombre completo) y Dirección. Encontrados: ' +
            (headers.filter(Boolean).join(', ') || 'ninguno'),
        },
      ],
    };
  }

  const parsed = rows.map((r) => ({
    rowNumber: r.rowNumber,
    id: cellAt(r.values, iId),
    nombre: cellAt(r.values, iNombre),
    area: cellAt(r.values, iArea),
    direccion: cellAt(r.values, iDireccion),
    puesto: cellAt(r.values, iPuesto),
    fecha: cellAt(r.values, iFecha),
  }));

  const { incomplete, complete } = splitEmpleados(parsed);
  if (!complete.length) {
    return {
      ok: false,
      errors: incomplete.length
        ? incomplete.map((item) => ({ row: item.row, message: item.message }))
        : [{ row: 0, message: 'El archivo de participantes está vacío.' }],
      message: incomplete.length
        ? 'Ninguna fila tiene ID, Nombre y Dirección. No se cargó a nadie.'
        : 'El archivo de participantes está vacío.',
    };
  }

  const validation = validateEmpleados(complete);
  if (!validation.ok) return validation;

  const db = getDb();
  const event = db.prepare('SELECT * FROM eventos WHERE id = ?').get(getActiveEventId());
  const locked = rejectIfLocked(event, replace);
  if (locked) return locked;

  if (incomplete.length && !skipIncomplete) {
    return {
      ok: false,
      needsConfirm: true,
      incomplete,
      validCount: complete.length,
      message:
        'Faltan ID, Nombre o Dirección en algunas filas. Si continúas, esas personas no se tomarán en cuenta.',
    };
  }

  runTransaction((database) => {
    database.prepare('DELETE FROM sorteos').run();
    database.prepare('DELETE FROM empleados').run();
    database.prepare('DELETE FROM areas').run();

    const areaMap = new Map();
    for (const e of complete) {
      const areaNombre = e.area.trim() || AREA_VACIA;
      const key = normalizeAreaName(areaNombre);
      if (!areaMap.has(key)) {
        const areaId = uuidv4();
        const esSistemas = isSistemasArea(areaNombre) ? 1 : 0;
        database
          .prepare('INSERT INTO areas (id, nombre, es_sistemas) VALUES (?, ?, ?)')
          .run(areaId, areaNombre, esSistemas);
        areaMap.set(key, areaId);
      }
      database
        .prepare(
          `INSERT INTO empleados (id, nombre, area_id, direccion, puesto, fecha_antiguedad, elegible, atenuado)
           VALUES (?, ?, ?, ?, ?, ?, 1, 0)`
        )
        .run(e.id, e.nombre, areaMap.get(key), e.direccion, e.puesto, e.fecha);
    }

    saveOmitidos(database, incomplete);
    updateEventStateAfterImport(database);
  });

  const counts = getImportCounts();
  return { ok: true, ...counts, errors: [], omitidos: incomplete };
}

function cellAt(values, index) {
  if (index < 0) return '';
  return String(values[index] || '').trim();
}

async function importPremios(buffer, options = {}) {
  const replace = options.replace === true || options.replace === '1';
  const { headers, rows } = await readSheetRows(buffer);
  const iId = headerIndex(headers, ['id', 'id articulo', 'id artículo', 'articulo_id', 'codigo']);
  const iNombre = headerIndex(headers, ['nombre', 'articulo', 'artículo', 'premio', 'name']);
  const iCant = headerIndex(headers, ['cantidad', 'qty', 'unidades', 'stock']);

  if (iId < 0 || iNombre < 0 || iCant < 0) {
    return {
      ok: false,
      errors: [
        {
          row: 1,
          message:
            'Encabezados requeridos: ID, Nombre/Artículo, Cantidad. Encontrados: ' +
            headers.join(', '),
        },
      ],
    };
  }

  const parsed = rows.map((r) => ({
    rowNumber: r.rowNumber,
    id: String(r.values[iId] || '').trim(),
    nombre: String(r.values[iNombre] || '').trim(),
    cantidad: Number(String(r.values[iCant] || '').replace(',', '.')),
  }));

  const validation = validatePremios(parsed);
  if (!validation.ok) return validation;

  const db = getDb();
  const event = db.prepare('SELECT * FROM eventos WHERE id = ?').get(getActiveEventId());
  const locked = rejectIfLocked(event, replace);
  if (locked) return locked;

  runTransaction((db) => {
    db.prepare('DELETE FROM sorteos').run();
    db.prepare('DELETE FROM premios').run();
    for (const p of parsed) {
      const cant = Math.floor(p.cantidad);
      db.prepare(
        'INSERT INTO premios (id, nombre, cantidad_inicial, cantidad_disponible) VALUES (?, ?, ?, ?)'
      ).run(p.id, p.nombre, cant, cant);
    }
    db.prepare('UPDATE empleados SET elegible = 1, atenuado = 0').run();
    updateEventStateAfterImport(db);
  });

  const counts = getImportCounts();
  return { ok: true, ...counts, errors: [] };
}

function updateEventStateAfterImport(db) {
  const emp = db.prepare('SELECT COUNT(*) AS c FROM empleados').get().c;
  const prem = db.prepare('SELECT COUNT(*) AS c FROM premios').get().c;
  const eventId = getActiveEventId();
  let estado = 'borrador';
  if (emp > 0 && prem > 0) estado = 'validado';
  else if (emp > 0 || prem > 0) estado = 'borrador';
  db.prepare(
    `UPDATE eventos SET estado = ?, sistemas_cuota_objetivo = NULL, sistemas_ganadores = 0,
     sorteo_en_curso = 0, animacion_en_curso = 0, sorteo_actual_id = NULL,
     iniciado_en = NULL, finalizado_en = NULL, reglas_json = '{}' WHERE id = ?`
  ).run(estado, eventId);
}

function getImportCounts() {
  const db = getDb();
  return {
    participantes: db.prepare('SELECT COUNT(*) AS c FROM empleados').get().c,
    areas: db.prepare('SELECT COUNT(*) AS c FROM areas').get().c,
    premios: db.prepare('SELECT COUNT(*) AS c FROM premios').get().c,
    unidadesPremios: db.prepare('SELECT COALESCE(SUM(cantidad_inicial),0) AS c FROM premios').get().c,
    omitidos: readOmitidos(db),
  };
}

module.exports = {
  importEmpleados,
  importPremios,
  getImportCounts,
  readSheetRows,
};
