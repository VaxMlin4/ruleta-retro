'use strict';

const { getDb } = require('../db');
const { assessViability } = require('./sistemasQuota');

/**
 * Documenta probabilidades reales del modelo (prep).
 * Cada elegible tiene la misma chance; Sistemas se tope a su cuota.
 */
function computeProbabilities(cuotaHint) {
  const db = getDb();
  const viability = assessViability({ chooseCuota: false });
  const premios = db.prepare('SELECT id, nombre, cantidad_disponible AS unidades FROM premios WHERE cantidad_disponible > 0').all();
  const totalUnits = premios.reduce((s, p) => s + p.unidades, 0);

  const premioProbs = premios.map((p) => ({
    id: p.id,
    nombre: p.nombre,
    unidades: p.unidades,
    probabilidad: totalUnits ? p.unidades / totalUnits : 0,
  }));

  const areas = viability.areas.filter((a) => a.elegibles > 0);
  const totalEleg = areas.reduce((s, a) => s + a.elegibles, 0);
  const areaProbs = areas.map((a) => ({
    id: a.id,
    nombre: a.nombre,
    elegibles: a.elegibles,
    esSistemas: a.esSistemas,
    probabilidad: totalEleg ? a.elegibles / totalEleg : 0,
    nota: a.esSistemas
      ? `Misma chance por persona; tope de cuota Sistemas (${viability.cuotaRango || cuotaHint}).`
      : 'Misma chance por cada colaborador elegible.',
  }));

  return {
    modelo:
      'Cada colaborador elegible tiene la misma probabilidad de ganar. Sistemas de Información solo puede obtener su cuota de 2 o 3 ganadores y luego queda fuera. El tipo de premio se elige según unidades disponibles.',
    aviso: 'No hay favoritismo por área o dirección. Sistemas de Información tiene cuota máxima 2–3.',
    cuotaSistemas: viability.cuotaRango,
    elegibles: viability.elegibles,
    unidades: viability.unidades,
    premios: premioProbs,
    areas: areaProbs,
    viability,
  };
}

module.exports = { computeProbabilities };
