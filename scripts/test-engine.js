'use strict';

/**
 * Pruebas unitarias del motor (sin UI).
 * Usa DB temporal.
 */
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const DATA = path.join(ROOT, 'data');
const TEST_DB = path.join(DATA, 'test-engine.sqlite');

fs.mkdirSync(DATA, { recursive: true });
if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
process.env.RULETA_DB = TEST_DB;

const { getDb, getActiveEventId, getEvent } = require('../server/db');
const { importEmpleados, importPremios } = require('../server/services/importExcel');
const { assessViability, applyCuotaOnStart } = require('../server/services/sistemasQuota');
const { executeDraw, releaseAnimationLock, getSorteoById } = require('../server/services/drawEngine');
const ExcelJS = require('exceljs');

let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (cond) {
    passed++;
    console.log('  ✓', msg);
  } else {
    failed++;
    console.error('  ✗', msg);
  }
}

async function bufferFromRows(headers, rows) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('S');
  ws.addRow(headers);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function main() {
  console.log('\n=== test-engine ===\n');
  getDb();

  const hrBuf = await bufferFromRows(
    ['N# EMPLEADO', 'NOMBRE COMPLETO', 'PUESTO', 'DEPARTAMENTO', 'DIRECCION', 'FECHA DE ANTIGÜEDAD'],
    [
      ['100', 'Ana López', 'Analista', 'Sistemas de Información', 'Tecnología', '01/01/2019'],
      ['101', 'Luis Pérez', '', '', 'Comercial', ''],
      ['102', '', 'Auxiliar', 'Ventas', '', '01/05/2020'],
    ]
  );
  const preview = await importEmpleados(hrBuf);
  assert(preview.needsConfirm === true, 'Faltantes piden confirmación');
  assert(preview.incomplete && preview.incomplete.length === 1 && preview.incomplete[0].row === 4, 'Avisa la fila 4');
  assert(preview.validCount === 2, 'Dos filas válidas antes de continuar');
  assert(getDb().prepare('SELECT COUNT(*) AS c FROM empleados').get().c === 0, 'No inserta hasta confirmar');

  const skipped = await importEmpleados(hrBuf, { skipIncomplete: true });
  assert(skipped.ok && skipped.participantes === 2, 'Continuar omite la fila incompleta');
  assert(skipped.omitidos && skipped.omitidos.length === 1, 'Informa la fila omitida');
  const ana = getDb()
    .prepare('SELECT puesto, fecha_antiguedad, direccion FROM empleados WHERE id = ?')
    .get('100');
  assert(
    ana && ana.puesto === 'Analista' && ana.fecha_antiguedad === '01/01/2019' && ana.direccion === 'Tecnología',
    'Guarda puesto, antigüedad y dirección'
  );
  const luis = getDb()
    .prepare(
      `SELECT e.puesto, e.fecha_antiguedad, a.nombre AS area
       FROM empleados e JOIN areas a ON a.id = e.area_id WHERE e.id = ?`
    )
    .get('101');
  assert(
    luis && luis.area === 'Sin departamento' && luis.puesto === '' && luis.fecha_antiguedad === '',
    'Puesto, departamento y antigüedad vacíos se aceptan'
  );

  // Build sample data
  const empRows = [];
  for (let i = 1; i <= 8; i++) empRows.push([`S${i}`, `Sis Persona ${i}`, 'Sistemas de Información', 'Tecnología']);
  for (let i = 1; i <= 20; i++) empRows.push([`V${i}`, `Ventas Persona ${i}`, 'Ventas', 'Comercial']);
  for (let i = 1; i <= 10; i++) empRows.push([`F${i}`, `Fin Persona ${i}`, 'Finanzas', 'Corporativo']);

  const empBuf = await bufferFromRows(['ID', 'Nombre', 'Área', 'Dirección'], empRows);
  const premBuf = await bufferFromRows(
    ['ID', 'Artículo', 'Cantidad'],
    [
      ['P1', 'Bocinas', 3],
      ['P2', 'Cafeteras', 2],
      ['P3', 'Audífonos', 5],
    ]
  );

  const r1 = await importEmpleados(empBuf);
  assert(r1.ok, 'Import colaboradores OK');
  assert(r1.participantes === 38, `38 participantes (got ${r1.participantes})`);

  const r2 = await importPremios(premBuf);
  assert(r2.ok, 'Import premios OK');
  assert(r2.unidadesPremios === 10, `10 unidades (got ${r2.unidadesPremios})`);

  const v = assessViability({ chooseCuota: true });
  assert(v.ok, 'Viabilidad OK');
  assert(v.cuota === 2 || v.cuota === 3, `Cuota Sistemas de Información 2 o 3 (got ${v.cuota})`);

  const start = applyCuotaOnStart(getActiveEventId());
  assert(start.ok, 'Inicio evento OK');
  assert(getEvent().estado === 'en_curso', 'Estado en_curso');

  const ids = new Set();
  const sistemasWinners = [];
  const areaWins = {};
  for (let i = 0; i < 10; i++) {
    const d = executeDraw();
    assert(d.ok, `Draw ${i + 1} OK`);
    assert(!ids.has(d.empleado.id), `Colaborador único ${d.empleado.id}`);
    assert(d.direccion && d.direccion.nombre, `Draw ${i + 1} trae dirección`);
    ids.add(d.empleado.id);
    areaWins[d.area.nombre] = (areaWins[d.area.nombre] || 0) + 1;
    if (d.area.esSistemas) sistemasWinners.push(d.empleado.id);
    const replay = getSorteoById(d.sorteoId);
    assert(replay.empleado.id === d.empleado.id, `Replay colaborador draw ${i + 1}`);
    assert(replay.premio.id === d.premio.id, `Replay premio draw ${i + 1}`);
    assert(replay.direccion.nombre === d.direccion.nombre, `Replay dirección draw ${i + 1}`);
    releaseAnimationLock();
  }

  const event = getEvent();
  assert(
    event.sistemas_ganadores <= event.sistemas_cuota_objetivo,
    `Sistemas no supera cuota (${event.sistemas_ganadores} de ${event.sistemas_cuota_objetivo})`
  );
  assert(event.estado === 'finalizado' || event.estado === 'en_curso', 'Estado tras agotar');
  assert(Object.keys(areaWins).length >= 1, 'Hubo ganadores de al menos un área');

  // Double-draw lock test on fresh — already finished; try start again N/A
  // Candado: if animacion still on, draw fails
  // Re-import not allowed in en_curso/finalizado
  const bad = await importEmpleados(empBuf);
  assert(!bad.ok, 'Import bloqueado tras evento iniciado/finalizado');

  console.log(`\nResultado: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
