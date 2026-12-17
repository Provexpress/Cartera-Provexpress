/**
 * Módulo de dominio puro (SOLID / SRP) para métricas cronológicas de cohorte,
 * agregación temporal (Mes / Semana / Últimos 15d / Diario por Mes) y
 * clasificación de recaudos por edad de vencimiento.
 */

import type { AgeBucketKey, CarteraRecord, ReciboCajaRecord } from '../types';

export interface BaseCohortPoint {
  cutoff: string;
  stillOpenPending: number;
  stillOpenCount: number;
  withdrawnPending: number;
  withdrawnCount: number;
  recoveryPct: number;
  dailyWithdrawnPending: number;
  dailyWithdrawnCount: number;
  dailyDelta?: number;
  dailyDeltaPct?: number;
}

export type CohortGranularity = 'month' | 'week' | 'last15' | 'day_month';

export interface AggregatedCohortPoint {
  id: string;
  label: string;
  fullLabel: string;
  cutoff: string; // Fecha de cierre representativa del bucket
  monthKey: string;
  stillOpenPending: number;
  stillOpenCount: number;
  withdrawnPending: number;
  withdrawnCount: number;
  recoveryPct: number;
  periodWithdrawnPending: number;
  periodWithdrawnCount: number;
  daysCount: number;
  containsSelected: boolean;
}

export interface CohortMonthOption {
  key: string; // 'YYYY-MM'
  shortLabel: string; // 'Oct 2026'
  longLabel: string; // 'Octubre 2026'
  count: number;
  latestCutoff: string;
}

export interface DesmonteAgingBucketItem {
  key: AgeBucketKey;
  label: string;
  shortLabel: string;
  color: string;
  badgeClass: string;
  totalValor: number;
  count: number;
  percent: number;
}

export interface DesmonteAgingBreakdown {
  items: DesmonteAgingBucketItem[];
  totalReducido: number;
  totalCount: number;
}

const MONTHS_SHORT = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const MONTHS_LONG = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

export function formatCutoffText(iso: string): string {
  if (!iso) return '';
  const parts = iso.split('-');
  if (parts.length < 3) return iso;
  const y = parts[0];
  const m = parseInt(parts[1], 10);
  const d = parseInt(parts[2], 10);
  const shortLower = (MONTHS_SHORT[m - 1] || String(m)).toLowerCase();
  return `${d} de ${shortLower} de ${y}`;
}

export function formatCutoffShort(iso: string): string {
  if (!iso) return '';
  const parts = iso.split('-');
  if (parts.length < 3) return iso;
  return `${parts[2]}/${parts[1]}`;
}

export function formatMonthShort(ym: string): string {
  if (!ym || !ym.includes('-')) return ym;
  const [y, mStr] = ym.split('-');
  const m = parseInt(mStr, 10);
  return `${MONTHS_SHORT[m - 1] || mStr} ${y}`;
}

export function formatMonthLong(ym: string): string {
  if (!ym || !ym.includes('-')) return ym;
  const [y, mStr] = ym.split('-');
  const m = parseInt(mStr, 10);
  return `${MONTHS_LONG[m - 1] || mStr} ${y}`;
}

/**
 * Extrae los meses presentes en una serie cronológica ordenados cronológicamente.
 */
export function getAvailableCohortMonths<T extends BaseCohortPoint>(series: T[]): CohortMonthOption[] {
  const map = new Map<string, CohortMonthOption>();
  for (const pt of series) {
    const key = pt.cutoff.slice(0, 7);
    if (!key || key.length < 7) continue;
    const existing = map.get(key);
    if (existing) {
      existing.count += 1;
      if (pt.cutoff > existing.latestCutoff) {
        existing.latestCutoff = pt.cutoff;
      }
    } else {
      map.set(key, {
        key,
        shortLabel: formatMonthShort(key),
        longLabel: formatMonthLong(key),
        count: 1,
        latestCutoff: pt.cutoff,
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => a.key.localeCompare(b.key));
}

/**
 * Calcula clave de semana calendario dentro del mes (Sem 1..5) para etiquetas legibles.
 */
function getWeekBucketInfo(isoDate: string): { key: string; label: string; fullLabel: string } {
  const [y, mStr, dStr] = isoDate.split('-');
  const m = parseInt(mStr, 10);
  const d = parseInt(dStr, 10) || 1;
  const weekNum = Math.ceil(d / 7);
  const mShort = MONTHS_SHORT[m - 1] || mStr;
  return {
    key: `${y}-${mStr}-W${weekNum}`,
    label: `S${weekNum} ${mShort}`,
    fullLabel: `Semana ${weekNum} de ${MONTHS_LONG[m - 1] || mStr} ${y}`,
  };
}

/**
 * Agrega la serie diaria según granularidad para evitar gráficas saturadas con 50+ barras.
 */
export function aggregateCohortSeries<T extends BaseCohortPoint>(
  series: T[],
  granularity: CohortGranularity,
  selectedCutoff: string,
  selectedMonthKey?: string
): AggregatedCohortPoint[] {
  if (!series.length) return [];

  if (granularity === 'last15') {
    const slice = series.slice(-15);
    return slice.map((pt) => ({
      id: pt.cutoff,
      label: formatCutoffShort(pt.cutoff),
      fullLabel: `Corte al ${formatCutoffText(pt.cutoff)}`,
      cutoff: pt.cutoff,
      monthKey: pt.cutoff.slice(0, 7),
      stillOpenPending: pt.stillOpenPending,
      stillOpenCount: pt.stillOpenCount,
      withdrawnPending: pt.withdrawnPending,
      withdrawnCount: pt.withdrawnCount,
      recoveryPct: pt.recoveryPct,
      periodWithdrawnPending: pt.dailyWithdrawnPending,
      periodWithdrawnCount: pt.dailyWithdrawnCount,
      daysCount: 1,
      containsSelected: pt.cutoff === selectedCutoff,
    }));
  }

  if (granularity === 'day_month') {
    const targetMonth = selectedMonthKey || series[series.length - 1].cutoff.slice(0, 7);
    const slice = series.filter((pt) => pt.cutoff.slice(0, 7) === targetMonth);
    return slice.map((pt) => ({
      id: pt.cutoff,
      label: formatCutoffShort(pt.cutoff),
      fullLabel: `Corte al ${formatCutoffText(pt.cutoff)}`,
      cutoff: pt.cutoff,
      monthKey: targetMonth,
      stillOpenPending: pt.stillOpenPending,
      stillOpenCount: pt.stillOpenCount,
      withdrawnPending: pt.withdrawnPending,
      withdrawnCount: pt.withdrawnCount,
      recoveryPct: pt.recoveryPct,
      periodWithdrawnPending: pt.dailyWithdrawnPending,
      periodWithdrawnCount: pt.dailyWithdrawnCount,
      daysCount: 1,
      containsSelected: pt.cutoff === selectedCutoff,
    }));
  }

  // Agrupación por 'month' o 'week': toma el último cierre del período y acumula lo recaudado en el período
  const groups = new Map<string, { label: string; fullLabel: string; monthKey: string; items: T[] }>();
  for (const pt of series) {
    if (granularity === 'month') {
      const mKey = pt.cutoff.slice(0, 7);
      const entry = groups.get(mKey) || {
        label: formatMonthShort(mKey),
        fullLabel: `Cierre ${formatMonthLong(mKey)}`,
        monthKey: mKey,
        items: [],
      };
      entry.items.push(pt);
      groups.set(mKey, entry);
    } else {
      const w = getWeekBucketInfo(pt.cutoff);
      const entry = groups.get(w.key) || {
        label: w.label,
        fullLabel: w.fullLabel,
        monthKey: pt.cutoff.slice(0, 7),
        items: [],
      };
      entry.items.push(pt);
      groups.set(w.key, entry);
    }
  }

  return Array.from(groups.entries()).map(([id, g]) => {
    const closing = g.items[g.items.length - 1];
    const periodWithdrawnPending = g.items.reduce((s, p) => s + (p.dailyWithdrawnPending || 0), 0);
    const periodWithdrawnCount = g.items.reduce((s, p) => s + (p.dailyWithdrawnCount || 0), 0);
    const containsSelected = g.items.some((p) => p.cutoff === selectedCutoff);

    return {
      id,
      label: g.label,
      fullLabel: `${g.fullLabel} (al ${formatCutoffShort(closing.cutoff)})`,
      cutoff: closing.cutoff,
      monthKey: g.monthKey,
      stillOpenPending: closing.stillOpenPending,
      stillOpenCount: closing.stillOpenCount,
      withdrawnPending: closing.withdrawnPending,
      withdrawnCount: closing.withdrawnCount,
      recoveryPct: closing.recoveryPct,
      periodWithdrawnPending,
      periodWithdrawnCount,
      daysCount: g.items.length,
      containsSelected,
    };
  });
}

/**
 * Clasifica un Recibo de Caja en su rango de edad (fuente única de verdad).
 */
export function classifyReciboAgingBucket(
  rc: ReciboCajaRecord,
  invMap: Map<string, CarteraRecord>
): AgeBucketKey {
  const invKey = `${rc.Prefijo_FacturaVenta}-${rc.Numero_FacturaVenta}`.toUpperCase().trim();
  const matched = invMap.get(invKey);
  if (matched) return matched.categoriaEdad;

  let diasMora = 0;
  if (rc.Fecha_Vencimiento && rc.Fecha_Recaudo) {
    const tRec = new Date(rc.Fecha_Recaudo).getTime();
    const tVenc = new Date(rc.Fecha_Vencimiento).getTime();
    if (!isNaN(tRec) && !isNaN(tVenc)) {
      diasMora = Math.floor((tRec - tVenc) / (1000 * 60 * 60 * 24));
    }
  } else if (rc.Dias_Pago && rc.Dias_PlazoPago) {
    diasMora = Math.max(0, rc.Dias_Pago - rc.Dias_PlazoPago);
  }

  if (diasMora <= 0) return 'CORRIENTE';
  if (diasMora <= 30) return '1_30';
  if (diasMora <= 60) return '31_60';
  if (diasMora <= 90) return '61_90';
  if (diasMora <= 120) return '91_120';
  if (diasMora <= 180) return '121_180';
  return 'MAS_180';
}

/**
 * Calcula la composición del desmonte por edades de vencimiento.
 */
export function computeDesmonteAgingBreakdown(
  targetRecibos: ReciboCajaRecord[],
  records: CarteraRecord[]
): DesmonteAgingBreakdown {
  const invMap = new Map<string, CarteraRecord>();
  for (const r of records) {
    invMap.set(`${r.Prefijo}-${r.Numero}`.toUpperCase().trim(), r);
  }

  const buckets: Record<AgeBucketKey, Omit<DesmonteAgingBucketItem, 'percent'>> = {
    CORRIENTE: {
      key: 'CORRIENTE',
      label: 'No Vencido / Corriente (0 días)',
      shortLabel: 'Corriente',
      color: '#16a34a',
      badgeClass: 'badge-success',
      totalValor: 0,
      count: 0,
    },
    '1_30': {
      key: '1_30',
      label: '1 a 30 días',
      shortLabel: '1-30 d',
      color: '#dc2626',
      badgeClass: 'badge-danger',
      totalValor: 0,
      count: 0,
    },
    '31_60': {
      key: '31_60',
      label: '31 a 60 días',
      shortLabel: '31-60 d',
      color: '#f59e0b',
      badgeClass: 'badge-warning',
      totalValor: 0,
      count: 0,
    },
    '61_90': {
      key: '61_90',
      label: '61 a 90 días',
      shortLabel: '61-90 d',
      color: '#ea580c',
      badgeClass: 'badge-orange',
      totalValor: 0,
      count: 0,
    },
    '91_120': {
      key: '91_120',
      label: '91 a 120 días',
      shortLabel: '91-120 d',
      color: '#b91c1c',
      badgeClass: 'badge-danger',
      totalValor: 0,
      count: 0,
    },
    '121_180': {
      key: '121_180',
      label: '121 a 180 días',
      shortLabel: '121-180 d',
      color: '#9333ea',
      badgeClass: 'badge-purple',
      totalValor: 0,
      count: 0,
    },
    MAS_180: {
      key: 'MAS_180',
      label: 'Más de 180 días (Crítica)',
      shortLabel: '> 180 d',
      color: '#7f1d1d',
      badgeClass: 'badge-critical',
      totalValor: 0,
      count: 0,
    },
  };

  for (const rc of targetRecibos) {
    const bKey = classifyReciboAgingBucket(rc, invMap);
    buckets[bKey].totalValor += rc.Valor_Pagado;
    buckets[bKey].count += 1;
  }

  const totalReducido = Object.values(buckets).reduce((sum, b) => sum + b.totalValor, 0);
  const items: DesmonteAgingBucketItem[] = Object.values(buckets).map((b) => ({
    ...b,
    percent: totalReducido > 0 ? (b.totalValor / totalReducido) * 100 : 0,
  }));

  return {
    items,
    totalReducido,
    totalCount: targetRecibos.length,
  };
}
