import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BarChart3,
  Bell,
  Building2,
  Calculator,
  Check,
  Copy,
  CreditCard,
  DollarSign,
  Eye,
  FileSpreadsheet,
  Landmark,
  Loader2,
  Mail,
  RefreshCw,
  RotateCcw,
  ShoppingCart,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { CarteraDataState, CarteraRecord, CustomerSummary } from '../types';
import { formatCompactCurrency, formatCurrency, formatNumber } from '../lib/carteraApi';
import {
  fetchClientesBatchPBI,
  fetchCuentasPagarEdadesPBI,
  getCachedSisgerenteClients,
  isProvexpressEmail,
  normalizeNit,
  type BatchSyncProgress,
  type CxPSummaryState,
  type EnrichedSisgerenteClient,
} from '../lib/sisgerenteApi';
import { getAllClientContacts, parseAndNormalizeEmails } from '../lib/clientContactsStorage';

interface Props {
  carteraData: CarteraDataState;
  onSelectRecord?: (record: CarteraRecord) => void;
}

const STORAGE_KEY = 'provexpress_informe_german_inputs_v1';

interface WeeklyRowInput {
  id: string;
  label: string;
  metaSemanal: number;
  pendienteIdentificar: number;
  historico2025: number;
  recibosManualOverride?: number | null;
}

interface TreasuryRowInput {
  key: string;
  label: string;
  sem1: number;
  sem2: number;
}

interface GermanEditableState {
  // Bloque 1: % Recaudo por Mora y Factor Riesgo
  moraPcts: Record<string, number>;
  factorRiesgoPct: number;
  // Bloque 2: Recaudo Semanal
  semanas: WeeklyRowInput[];
  // Bloque 3: Recaudo Mensual 2026 vs 2025
  mensual2026: Record<string, number>;
  mensual2025: Record<string, number>;
  // Bloque 4: Tesorería Lisberth y Bancos
  semana1Label: string;
  semana2Label: string;
  tesoreriaRubros: TreasuryRowInput[];
  bancoBogota: number;
  bancoBancolombia: number;
  bancoBbva: number;
  bancosSemanaAnterior: number;
  // Bloque 5: E-Commerce y Cruce % CARTERA
  remisiones: number;
  pteRecibo2024: number;
  pteRecibo2025: number;
  pteRecibo2026: number;
  ecomCxpVencido: number;
  ecomCxpCorriente: number;
  ecomBancolombiaAhorros: number;
  ecomRecaudoHistorico: number;
}

const MONTHS = [
  'ENERO',
  'FEBRERO',
  'MARZO',
  'ABRIL',
  'MAYO',
  'JUNIO',
  'JULIO',
  'AGOSTO',
  'SEPTIEMBRE',
  'OCTUBRE',
  'NOVIEMBRE',
  'DICIEMBRE',
];

const DEFAULT_EDITABLE_STATE: GermanEditableState = {
  moraPcts: {
    '30': 65,
    '60': 60,
    '90': 60,
    '120': 60,
    '150': 10,
    '180': 0,
  },
  factorRiesgoPct: 10,
  semanas: [
    { id: 'sem1', label: 'Semana 1', metaSemanal: 3600000000, pendienteIdentificar: 293282264, historico2025: 1582754807 },
    { id: 'sem2', label: 'Semana 2', metaSemanal: 3600000000, pendienteIdentificar: 0, historico2025: 0 },
    { id: 'sem3', label: 'Semana 3', metaSemanal: 3600000000, pendienteIdentificar: 0, historico2025: 0 },
    { id: 'sem4', label: 'Semana 4', metaSemanal: 3600000000, pendienteIdentificar: 0, historico2025: 0 },
  ],
  mensual2026: {
    ENERO: 8445596820,
    FEBRERO: 5900559771,
    MARZO: 10235887241,
    ABRIL: 10145298702,
    MAYO: 11482054639,
    JUNIO: 0,
    JULIO: 0,
    AGOSTO: 0,
    SEPTIEMBRE: 0,
    OCTUBRE: 0,
    NOVIEMBRE: 0,
    DICIEMBRE: 0,
  },
  mensual2025: {
    ENERO: 8707219352,
    FEBRERO: 6947193387,
    MARZO: 7067937384,
    ABRIL: 9563887067,
    MAYO: 10717210447,
    JUNIO: 0,
    JULIO: 0,
    AGOSTO: 0,
    SEPTIEMBRE: 0,
    OCTUBRE: 0,
    NOVIEMBRE: 0,
    DICIEMBRE: 0,
  },
  semana1Label: 'Semana Actual',
  semana2Label: 'Próxima Semana',
  tesoreriaRubros: [
    { key: 'mayoristas', label: 'Mayoristas', sem1: 2787747046, sem2: 705096466 },
    { key: 'otros', label: 'Otros Proveedores', sem1: 1082209627, sem2: 1162923580 },
    { key: 'obligaciones', label: 'Obligaciones Financieras', sem1: 355607126, sem2: 75000000 },
    { key: 'impuestos', label: 'Impuestos', sem1: 0, sem2: 400000000 },
    { key: 'margen_no_pago', label: 'Margen No Pago', sem1: 0, sem2: 0 },
    { key: 'ecommerce', label: 'E-Commerce', sem1: 74406191, sem2: 0 },
    { key: 'aportes', label: 'Aportes', sem1: 0, sem2: 0 },
    { key: 'nomina', label: 'Nómina', sem1: 0, sem2: 0 },
  ],
  bancoBogota: 21306925,
  bancoBancolombia: 441111966,
  bancoBbva: 27029151,
  bancosSemanaAnterior: 649856714,
  remisiones: 3014895749,
  pteRecibo2024: 208147,
  pteRecibo2025: 18002766,
  pteRecibo2026: 314958657,
  ecomCxpVencido: 74406191,
  ecomCxpCorriente: 340829341,
  ecomBancolombiaAhorros: 64211007,
  ecomRecaudoHistorico: 1707353652,
};

function loadEditableState(): GermanEditableState {
  if (typeof window === 'undefined') return DEFAULT_EDITABLE_STATE;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_EDITABLE_STATE;
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_EDITABLE_STATE,
      ...parsed,
      moraPcts: { ...DEFAULT_EDITABLE_STATE.moraPcts, ...(parsed.moraPcts || {}) },
      mensual2026: { ...DEFAULT_EDITABLE_STATE.mensual2026, ...(parsed.mensual2026 || {}) },
      mensual2025: { ...DEFAULT_EDITABLE_STATE.mensual2025, ...(parsed.mensual2025 || {}) },
      semanas: Array.isArray(parsed.semanas) && parsed.semanas.length > 0 ? parsed.semanas : DEFAULT_EDITABLE_STATE.semanas,
      tesoreriaRubros:
        Array.isArray(parsed.tesoreriaRubros) && parsed.tesoreriaRubros.length > 0
          ? parsed.tesoreriaRubros
          : DEFAULT_EDITABLE_STATE.tesoreriaRubros,
    };
  } catch {
    return DEFAULT_EDITABLE_STATE;
  }
}

function MoneyInput({
  value,
  onChange,
  width = 130,
}: {
  value: number;
  onChange: (val: number) => void;
  width?: number;
}) {
  return (
    <input
      type="number"
      value={Math.round(value || 0)}
      onChange={(e) => onChange(Number(e.target.value) || 0)}
      style={{
        width,
        padding: '4px 7px',
        borderRadius: 6,
        border: '1px solid #cbd5e1',
        backgroundColor: '#fffbeb',
        fontSize: 12,
        fontWeight: 700,
        textAlign: 'right',
        color: '#0f172a',
        fontFamily: 'inherit',
      }}
    />
  );
}

export function InformeGermanView({ carteraData, onSelectRecord }: Props) {
  const [inputs, setInputs] = useState<GermanEditableState>(loadEditableState);
  const [cxpData, setCxpData] = useState<CxPSummaryState | null>(null);
  const [cxpLoading, setCxpLoading] = useState(false);
  const [cxpError, setCxpError] = useState<string | null>(null);

  const [sisgerenteMap, setSisgerenteMap] = useState<Record<string, EnrichedSisgerenteClient>>(() =>
    getCachedSisgerenteClients()
  );
  const [syncProgress, setSyncProgress] = useState<BatchSyncProgress | null>(null);
  const [isSyncingCriticos, setIsSyncingCriticos] = useState(false);
  const [criticalTab, setCriticalTab] = useState<'plus60' | 'plus20m'>('plus60');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const manualContacts = useMemo(() => getAllClientContacts(), []);

  // Persistir cambios de inputs editables
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(inputs));
    } catch {
      // noop
    }
  }, [inputs]);

  // Cargar API de Cuentas por Pagar por Edades (Tipo_Reporte=D)
  const loadCxP = async (forceRefresh = false) => {
    setCxpLoading(true);
    setCxpError(null);
    try {
      const data = await fetchCuentasPagarEdadesPBI(forceRefresh);
      setCxpData(data);
    } catch (err: any) {
      setCxpError(err?.message || 'Error consultando Cuentas por Pagar (consultaCuentasPagarEdadesPBI)');
    } finally {
      setCxpLoading(false);
    }
  };

  useEffect(() => {
    void loadCxP(false);
  }, []);

  // ───────────────────────────────────────────────────────────────────────────
  // BLOQUE 1: PROYECCIÓN DE RECAUDO POR MORA (30–180 días) - EN VIVO CxC
  // ───────────────────────────────────────────────────────────────────────────
  const moraProjection = useMemo(() => {
    const defs = [
      { key: '30', label: '30 días (1 - 30)', min: 1, max: 30 },
      { key: '60', label: '60 días (31 - 60)', min: 31, max: 60 },
      { key: '90', label: '90 días (61 - 90)', min: 61, max: 90 },
      { key: '120', label: '120 días (91 - 120)', min: 91, max: 120 },
      { key: '150', label: '150 días (121 - 150)', min: 121, max: 150 },
      { key: '180', label: '180+ días (> 150)', min: 151, max: 999999 },
    ];

    const rows = defs.map((d) => {
      let valor = 0;
      let docs = 0;
      const nits = new Set<string>();
      for (const r of carteraData.records) {
        const dv = r.diasVencimientoCalc;
        if (dv >= d.min && dv <= d.max) {
          valor += r.Valor_Saldo;
          docs += 1;
          nits.add(normalizeNit(r.Identificacion));
        }
      }
      const pct = inputs.moraPcts[d.key] ?? 0;
      const proyeccionBruta = valor * (pct / 100);
      return {
        ...d,
        valor,
        docs,
        clientes: nits.size,
        pct,
        proyeccionBruta,
      };
    });

    const totalValorVencido = rows.reduce((s, r) => s + r.valor, 0);
    const totalDocs = rows.reduce((s, r) => s + r.docs, 0);
    const totalProyeccionBruta = rows.reduce((s, r) => s + r.proyeccionBruta, 0);
    const factorRiesgoValor = totalProyeccionBruta * (inputs.factorRiesgoPct / 100);
    const proyeccionNeta = totalProyeccionBruta - factorRiesgoValor;

    return {
      rows,
      totalValorVencido,
      totalDocs,
      totalProyeccionBruta,
      factorRiesgoValor,
      proyeccionNeta,
    };
  }, [carteraData.records, inputs.moraPcts, inputs.factorRiesgoPct]);

  // ───────────────────────────────────────────────────────────────────────────
  // BLOQUE 2: RECAUDO SEMANAL Y META BONO (Recibos ERP + Metas editables)
  // ───────────────────────────────────────────────────────────────────────────
  const weeklyCollection = useMemo(() => {
    // Agrupar recibos reales del mes más reciente disponible en carteraData.recibos por semana (días 1-7, 8-14, 15-21, 22-31)
    const now = new Date();
    const currentYM = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const bucketSums = [0, 0, 0, 0];

    for (const rec of carteraData.recibos) {
      const f = String(rec.Fecha_Recaudo || rec.Fecha_Recibo || '').split('T')[0];
      if (!f.startsWith(currentYM)) continue;
      const day = Number(f.split('-')[2]) || 1;
      const wIdx = day <= 7 ? 0 : day <= 14 ? 1 : day <= 21 ? 2 : 3;
      bucketSums[wIdx] += Number(rec.Valor_Pagado) || 0;
    }

    const rows = inputs.semanas.map((sem, idx) => {
      const recibosAuto = bucketSums[idx] || 0;
      const recibosCaja =
        sem.recibosManualOverride !== undefined && sem.recibosManualOverride !== null
          ? sem.recibosManualOverride
          : recibosAuto;
      const recaudoTotal = recibosCaja + sem.pendienteIdentificar;
      const diferencia = recaudoTotal - sem.metaSemanal;
      const variacionPct = sem.metaSemanal > 0 ? (recaudoTotal / sem.metaSemanal - 1) * 100 : 0;
      const metaBono = sem.metaSemanal * 1.1; // +10%
      const cumpleBono = metaBono > 0 && recaudoTotal > metaBono;
      const difHistorico = recaudoTotal - sem.historico2025;

      return {
        ...sem,
        recibosAuto,
        recibosCaja,
        recaudoTotal,
        diferencia,
        variacionPct,
        metaBono,
        cumpleBono,
        difHistorico,
      };
    });

    const totRecibos = rows.reduce((s, r) => s + r.recibosCaja, 0);
    const totMeta = rows.reduce((s, r) => s + r.metaSemanal, 0);
    const totPendiente = rows.reduce((s, r) => s + r.pendienteIdentificar, 0);
    const totRecaudo = rows.reduce((s, r) => s + r.recaudoTotal, 0);
    const totDif = totRecaudo - totMeta;
    const totVarPct = totMeta > 0 ? (totRecaudo / totMeta - 1) * 100 : 0;
    const totMetaBono = rows.reduce((s, r) => s + r.metaBono, 0);
    const totHist2025 = rows.reduce((s, r) => s + r.historico2025, 0);
    const totDifHist = totRecaudo - totHist2025;
    const pctVsHistorico = totHist2025 > 0 ? (totRecaudo / totHist2025) * 100 : 0;
    const pctCumplimientoBono = totMetaBono > 0 ? (totRecaudo / totMetaBono) * 100 : 0;

    return {
      currentYM,
      rows,
      totRecibos,
      totMeta,
      totPendiente,
      totRecaudo,
      totDif,
      totVarPct,
      totMetaBono,
      totHist2025,
      totDifHist,
      pctVsHistorico,
      pctCumplimientoBono,
    };
  }, [carteraData.recibos, inputs.semanas]);

  // ───────────────────────────────────────────────────────────────────────────
  // BLOQUE 3: RECAUDO MENSUAL 2026 vs 2025 (GERMAN + Hoja1 + Recibos en vivo)
  // ───────────────────────────────────────────────────────────────────────────
  const monthlyComparison = useMemo(() => {
    // Sumar recibos reales por mes del año 2026 si están cargados
    const live2026ByMonth: Record<string, number> = {};
    for (const rec of carteraData.recibos) {
      const f = String(rec.Fecha_Recaudo || rec.Fecha_Recibo || '').split('T')[0];
      if (!f.startsWith('2026-')) continue;
      const mIdx = (Number(f.split('-')[1]) || 1) - 1;
      const mName = MONTHS[mIdx];
      if (mName) {
        live2026ByMonth[mName] = (live2026ByMonth[mName] || 0) + (Number(rec.Valor_Pagado) || 0);
      }
    }

    const rows = MONTHS.map((mes) => {
      const v2026 = inputs.mensual2026[mes] || live2026ByMonth[mes] || 0;
      const v2025 = inputs.mensual2025[mes] || 0;
      const diff = v2026 - v2025;
      const diffPct = v2025 > 0 ? (diff / v2025) * 100 : 0;
      return {
        mes,
        mesCorto: mes.slice(0, 3),
        v2026,
        v2025,
        diff,
        diffPct,
        fromLive: !inputs.mensual2026[mes] && Boolean(live2026ByMonth[mes]),
      };
    });

    const total2026 = rows.reduce((s, r) => s + r.v2026, 0);
    const total2025 = rows.reduce((s, r) => s + r.v2025, 0);
    return { rows, total2026, total2025, diffTotal: total2026 - total2025 };
  }, [carteraData.recibos, inputs.mensual2026, inputs.mensual2025]);

  // ───────────────────────────────────────────────────────────────────────────
  // BLOQUE 4 & 5: TESORERÍA, BANCOS, E-COMMERCE Y CRUCE % CARTERA
  // ───────────────────────────────────────────────────────────────────────────
  const treasuryMetrics = useMemo(() => {
    const totalSem1 = inputs.tesoreriaRubros.reduce((s, r) => s + (r.sem1 || 0), 0);
    const totalSem2 = inputs.tesoreriaRubros.reduce((s, r) => s + (r.sem2 || 0), 0);
    const disponibleBancos = inputs.bancoBogota + inputs.bancoBancolombia + inputs.bancoBbva;
    const necesidadCaja = totalSem1 - disponibleBancos;

    // Saldo Corriente Mayoristas / Otros alimentado 100% desde consultaCuentasPagarEdadesPBI?Tipo_Reporte=D
    const corrienteMayoristas = cxpData?.mayoristas.corriente ?? 0;
    const corrienteOtros = cxpData?.otros.corriente ?? 0;
    const corrienteTotal = corrienteMayoristas + corrienteOtros;

    // Total Pagado Semana = Bancos Sem Anterior + Recaudo Semana 1 - Disponible Bancos Actual
    const recaudoSemanaActual = weeklyCollection.rows[0]?.recaudoTotal || 0;
    const totalPagadoSemana = inputs.bancosSemanaAnterior + recaudoSemanaActual - disponibleBancos;

    // Bloque 5: Cruce % CARTERA
    const cxcBruto = carteraData.totalSaldo;
    const totalSaldoXAplicar = inputs.pteRecibo2024 + inputs.pteRecibo2025 + inputs.pteRecibo2026;
    const porCobrarNeto = cxcBruto - totalSaldoXAplicar;
    const cxpTotal = cxpData?.totalGeneral ?? 0;
    const diffCxcCxp = porCobrarNeto - cxpTotal;
    const brecha = diffCxcCxp + inputs.remisiones;
    const clientesMasRemi = cxcBruto + inputs.remisiones;
    const totalBalanceBase = cxpTotal + clientesMasRemi;
    const pctProveedores = totalBalanceBase > 0 ? (cxpTotal / totalBalanceBase) * 100 : 0;
    const pctClientesRemi = totalBalanceBase > 0 ? (clientesMasRemi / totalBalanceBase) * 100 : 0;

    // E-Commerce
    const ecomTotalCxp = inputs.ecomCxpVencido + inputs.ecomCxpCorriente;
    const ecomNeto = inputs.ecomBancolombiaAhorros - ecomTotalCxp;

    return {
      totalSem1,
      totalSem2,
      disponibleBancos,
      necesidadCaja,
      corrienteMayoristas,
      corrienteOtros,
      corrienteTotal,
      totalPagadoSemana,
      cxcBruto,
      totalSaldoXAplicar,
      porCobrarNeto,
      cxpTotal,
      diffCxcCxp,
      brecha,
      clientesMasRemi,
      pctProveedores,
      pctClientesRemi,
      ecomTotalCxp,
      ecomNeto,
    };
  }, [inputs, cxpData, carteraData.totalSaldo, weeklyCollection.rows]);

  // ───────────────────────────────────────────────────────────────────────────
  // BLOQUE 6: DISTRIBUCIÓN POR PLAZO DE CRÉDITO (Hoja1 / Hoja2) - EN VIVO CxC
  // ───────────────────────────────────────────────────────────────────────────
  const plazoDistribution = useMemo(() => {
    const standardPlazos = [0, 30, 45, 60, 75, 90, 120];
    const map = new Map<number, { plazo: number; label: string; docs: number; nits: Set<string>; valor: number }>();
    standardPlazos.forEach((p) => {
      map.set(p, {
        plazo: p,
        label: p === 0 ? '0 días (Contado / <=15d)' : p === 120 ? '120+ días' : `${p} días`,
        docs: 0,
        nits: new Set<string>(),
        valor: 0,
      });
    });

    for (const r of carteraData.records) {
      const rawPlazo = Number(r.Plazo_PagoCliente ?? r.Plazo_Pago ?? 0) || 0;
      let bucket = 0;
      if (rawPlazo <= 15) bucket = 0;
      else if (rawPlazo <= 35) bucket = 30;
      else if (rawPlazo <= 50) bucket = 45;
      else if (rawPlazo <= 68) bucket = 60;
      else if (rawPlazo <= 82) bucket = 75;
      else if (rawPlazo <= 105) bucket = 90;
      else bucket = 120;

      const entry = map.get(bucket)!;
      entry.docs += 1;
      entry.nits.add(normalizeNit(r.Identificacion));
      entry.valor += r.Valor_Saldo;
    }

    const totalValor = carteraData.totalSaldo || 1;
    const rows = standardPlazos.map((p) => {
      const e = map.get(p)!;
      return {
        plazo: e.plazo,
        label: e.label,
        docs: e.docs,
        clientes: e.nits.size,
        valor: e.valor,
        pct: (e.valor / totalValor) * 100,
      };
    });

    const totalClientes = rows.reduce((s, r) => s + r.clientes, 0);
    const totalDocs = rows.reduce((s, r) => s + r.docs, 0);
    return { rows, totalClientes, totalDocs, totalValor: carteraData.totalSaldo };
  }, [carteraData.records, carteraData.totalSaldo]);

  // ───────────────────────────────────────────────────────────────────────────
  // BLOQUE 7: GESTIÓN CRÍTICA (+60 días y +$20M) + CONTACTOS Y RECORDATORIOS API
  // ───────────────────────────────────────────────────────────────────────────
  const criticalLists = useMemo(() => {
    // Agrupar clientes con saldo vencido > 60 días
    const plus60Map = new Map<
      string,
      {
        customer: CustomerSummary;
        saldoMas60: number;
        docsMas60: number;
        maxDiasMora: number;
        sampleRecord?: CarteraRecord;
      }
    >();

    const custByNit = new Map<string, CustomerSummary>();
    carteraData.customersSummary.forEach((c) => custByNit.set(normalizeNit(c.nit), c));

    for (const r of carteraData.records) {
      if (r.diasVencimientoCalc > 60) {
        const nitNorm = normalizeNit(r.Identificacion);
        const cust = custByNit.get(nitNorm);
        if (!cust) continue;
        const curr = plus60Map.get(nitNorm) || {
          customer: cust,
          saldoMas60: 0,
          docsMas60: 0,
          maxDiasMora: 0,
          sampleRecord: r,
        };
        curr.saldoMas60 += r.Valor_Saldo;
        curr.docsMas60 += 1;
        if (r.diasVencimientoCalc > curr.maxDiasMora) {
          curr.maxDiasMora = r.diasVencimientoCalc;
          curr.sampleRecord = r;
        }
        plus60Map.set(nitNorm, curr);
      }
    }

    const plus60 = Array.from(plus60Map.values()).sort((a, b) => b.saldoMas60 - a.saldoMas60);

    // Clientes con saldo total >= $20.000.000
    const plus20m = carteraData.customersSummary
      .filter((c) => c.totalSaldo >= 20_000_000)
      .map((c) => {
        const recs = carteraData.records.filter((r) => normalizeNit(r.Identificacion) === normalizeNit(c.nit));
        const maxDiasMora = recs.reduce((m, r) => Math.max(m, r.diasVencimientoCalc), 0);
        const saldoMas60 = recs.filter((r) => r.diasVencimientoCalc > 60).reduce((s, r) => s + r.Valor_Saldo, 0);
        return {
          customer: c,
          saldoMas60,
          docsMas60: recs.filter((r) => r.diasVencimientoCalc > 60).length,
          maxDiasMora,
          sampleRecord: recs[0],
        };
      })
      .sort((a, b) => b.customer.totalSaldo - a.customer.totalSaldo);

    return { plus60, plus20m };
  }, [carteraData.records, carteraData.customersSummary]);

  // Sincronizar contactos & recordatorios pendientes solo para NITs críticos (+60 y +$20M) con caché incremental
  const syncCriticalClients = async (forceRefresh = false) => {
    const criticalNits = Array.from(
      new Set([
        ...criticalLists.plus60.map((x) => normalizeNit(x.customer.nit)),
        ...criticalLists.plus20m.map((x) => normalizeNit(x.customer.nit)),
      ].filter(Boolean))
    );
    if (criticalNits.length === 0) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setIsSyncingCriticos(true);

    try {
      const updated = await fetchClientesBatchPBI(criticalNits, {
        concurrency: 10,
        forceRefresh,
        signal: controller.signal,
        onBatchUpdate: (snapshot, progress) => {
          setSisgerenteMap(snapshot);
          setSyncProgress(progress);
        },
      });
      if (!controller.signal.aborted) {
        setSisgerenteMap(updated);
      }
    } catch (err) {
      console.warn('Error sincronizando clientes críticos SISGerente:', err);
    } finally {
      if (!controller.signal.aborted) {
        setIsSyncingCriticos(false);
      }
    }
  };

  useEffect(() => {
    void syncCriticalClients(false);
    return () => abortRef.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [criticalLists.plus60.length, criticalLists.plus20m.length]);

  const handleCopy = (text: string, key: string) => {
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1600);
    });
  };

  const handlePrefillTreasuryFromCxP = () => {
    if (!cxpData) return;
    setInputs((prev) => ({
      ...prev,
      tesoreriaRubros: prev.tesoreriaRubros.map((r) => {
        if (r.key === 'mayoristas') {
          return {
            ...r,
            sem1: Math.round(cxpData.mayoristas.venceSemana1),
            sem2: Math.round(cxpData.mayoristas.venceSemana2),
          };
        }
        if (r.key === 'otros') {
          return {
            ...r,
            sem1: Math.round(cxpData.otros.venceSemana1),
            sem2: Math.round(cxpData.otros.venceSemana2),
          };
        }
        return r;
      }),
    }));
  };

  const handleResetDefaults = () => {
    if (window.confirm('¿Restaurar todos los parámetros editables del Informe Germán a los valores base del Excel?')) {
      setInputs(DEFAULT_EDITABLE_STATE);
    }
  };

  const activeCriticalList = criticalTab === 'plus60' ? criticalLists.plus60 : criticalLists.plus20m;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* HEADER EJECUTIVO INFORME GERMÁN */}
      <div
        className="hero-banner"
        style={{
          background: 'linear-gradient(135deg, #003366 0%, #1e3a8a 100%)',
          color: '#ffffff',
          borderColor: '#003366',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 16,
        }}
      >
        <div>
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '4px 10px',
              borderRadius: 999,
              backgroundColor: 'rgba(255,255,255,0.14)',
              fontSize: 11.5,
              fontWeight: 700,
              letterSpacing: '0.02em',
            }}
          >
            <FileSpreadsheet size={13} />
            <span>INFORME GERMÁN · GERENCIA FINANCIERA & TESORERÍA · CORTE {carteraData.fechaCorte}</span>
          </div>
          <h1 style={{ fontSize: 26, fontWeight: 850, margin: '8px 0 4px', color: '#ffffff' }}>
            Tablero Ejecutivo de Recaudo, Tesorería y Gestión Crítica
          </h1>
          <p style={{ margin: 0, color: '#dbeafe', fontSize: 13 }}>
            Réplica operativa de la plantilla gerencial cruzada en vivo con SISGerente (CxC, Recibos de Caja, CxP por Edades y Contactos/Recordatorios).
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => {
              void loadCxP(true);
              void syncCriticalClients(true);
            }}
            disabled={cxpLoading || isSyncingCriticos}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 7,
              padding: '9px 14px',
              borderRadius: 10,
              border: '1px solid rgba(255,255,255,0.35)',
              backgroundColor: 'rgba(255,255,255,0.12)',
              color: '#ffffff',
              fontSize: 12.5,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <RefreshCw size={14} className={cxpLoading || isSyncingCriticos ? 'spinner' : ''} />
            <span>Actualizar APIs SISGerente</span>
          </button>

          <button
            type="button"
            onClick={handleResetDefaults}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '9px 12px',
              borderRadius: 10,
              border: '1px solid rgba(255,255,255,0.25)',
              backgroundColor: 'transparent',
              color: '#e2e8f0',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
            }}
            title="Restaurar campos editables a valores iniciales del Excel"
          >
            <RotateCcw size={13} />
            <span>Restaurar Base</span>
          </button>
        </div>
      </div>

      {/* BARRA RÁPIDA DE SALTO ENTRE BLOQUES (STICKY QUICK-NAV) */}
      <nav className="german-quick-nav custom-scroll" aria-label="Navegación rápida Informe Germán">
        <span style={{ fontSize: 11, fontWeight: 800, color: '#64748b', textTransform: 'uppercase', marginRight: 4, flexShrink: 0 }}>
          Ir a:
        </span>
        {[
          { id: 'german-b1', label: '1. Proyección Mora' },
          { id: 'german-b2', label: '2. Semanal & Bono' },
          { id: 'german-b3', label: '3. Mensual 26 vs 25' },
          { id: 'german-b4', label: '4. Tesorería & CxP' },
          { id: 'german-b5', label: '5. Brecha & E-Comm' },
          { id: 'german-b6', label: '6. Plazos Crédito' },
          { id: 'german-b7', label: `7. Críticos (+60 / +$20M)` },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => document.getElementById(item.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          >
            {item.label}
          </button>
        ))}
      </nav>

      {/* RESUMEN KPI SUPERIOR */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
        <div className="aging-card" style={{ padding: '15px 18px', borderColor: '#bfdbfe', backgroundColor: '#f8fbff' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span style={{ fontSize: 11.5, fontWeight: 750, color: '#1e3a8a', textTransform: 'uppercase' }}>
              Proyección Neta Recaudo
            </span>
            <Calculator size={17} color="#1e3a8a" />
          </div>
          <div style={{ fontSize: 22, fontWeight: 850, color: '#003366' }}>
            {formatCurrency(moraProjection.proyeccionNeta)}
          </div>
          <span style={{ fontSize: 11.5, color: '#475569' }}>
            Mora 30–180d ({formatCompactCurrency(moraProjection.totalValorVencido)}) · Riesgo {inputs.factorRiesgoPct}%
          </span>
        </div>

        <div className="aging-card" style={{ padding: '15px 18px', borderColor: '#bbf7d0', backgroundColor: '#f0fdf4' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span style={{ fontSize: 11.5, fontWeight: 750, color: '#166534', textTransform: 'uppercase' }}>
              CxP Total (API SISGerente)
            </span>
            <Landmark size={17} color="#15803d" />
          </div>
          <div style={{ fontSize: 22, fontWeight: 850, color: '#14532d' }}>
            {cxpLoading ? 'Cargando...' : formatCurrency(treasuryMetrics.cxpTotal)}
          </div>
          <span style={{ fontSize: 11.5, color: '#166534' }}>
            {cxpData ? `${formatNumber(cxpData.totalDocs)} docs · Vencido: ${formatCompactCurrency(cxpData.totalVencido)}` : 'Conectando API CxP...'}
          </span>
        </div>

        <div
          className="aging-card"
          style={{
            padding: '15px 18px',
            borderColor: treasuryMetrics.necesidadCaja > 0 ? '#fed7aa' : '#bbf7d0',
            backgroundColor: treasuryMetrics.necesidadCaja > 0 ? '#fff7ed' : '#f0fdf4',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span style={{ fontSize: 11.5, fontWeight: 750, color: '#9a3412', textTransform: 'uppercase' }}>
              Necesidad de Caja Sem 1
            </span>
            <Wallet size={17} color="#ea580c" />
          </div>
          <div style={{ fontSize: 22, fontWeight: 850, color: '#9a3412' }}>
            {formatCurrency(treasuryMetrics.necesidadCaja)}
          </div>
          <span style={{ fontSize: 11.5, color: '#7c2d12' }}>
            Disponible Bancos: {formatCompactCurrency(treasuryMetrics.disponibleBancos)}
          </span>
        </div>

        <div
          className="aging-card"
          style={{
            padding: '15px 18px',
            borderColor: treasuryMetrics.brecha < 0 ? '#fecdd3' : '#bbf7d0',
            backgroundColor: treasuryMetrics.brecha < 0 ? '#fff1f2' : '#f0fdf4',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span style={{ fontSize: 11.5, fontWeight: 750, color: '#9f1239', textTransform: 'uppercase' }}>
              Brecha (% Cartera)
            </span>
            <TrendingUp size={17} color="#be123c" />
          </div>
          <div style={{ fontSize: 22, fontWeight: 850, color: treasuryMetrics.brecha < 0 ? '#be123c' : '#15803d' }}>
            {formatCurrency(treasuryMetrics.brecha)}
          </div>
          <span style={{ fontSize: 11.5, color: '#64748b' }}>
            (CxC Neto - CxP) + Remisiones
          </span>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* BLOQUE 1: PROYECCIÓN DE RECAUDO POR MORA (30–180 días)                */}
      {/* ===================================================================== */}
      <section id="german-b1" className="table-card" style={{ borderRadius: 14, border: '1px solid #e2e8f0', backgroundColor: '#ffffff', overflow: 'hidden', scrollMarginTop: 155 }}>
        <div
          style={{
            padding: '14px 20px',
            backgroundColor: '#f8fafc',
            borderBottom: '1px solid #e2e8f0',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Calculator size={18} color="#003366" />
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: '#0f172a' }}>
              1. Proyección de Recaudo por Mora (30 – 180 días)
            </h2>
          </div>
          <span className="badge" style={{ backgroundColor: '#dcfce7', color: '#166534', fontWeight: 700, fontSize: 11 }}>
            🟢 Alimentado en vivo desde CxC activa · % Recaudo editable
          </span>
        </div>

        <div style={{ overflowX: 'auto' }}>
          <table className="cartera-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ backgroundColor: '#003366', color: '#ffffff' }}>
                <th style={{ padding: '10px 14px', textAlign: 'left', color: '#ffffff', backgroundColor: '#003366' }}>Rango Mora</th>
                <th style={{ padding: '10px 14px', textAlign: 'right', color: '#ffffff', backgroundColor: '#003366' }}>Valor Vencido ($ COP)</th>
                <th style={{ padding: '10px 14px', textAlign: 'center', color: '#ffffff', backgroundColor: '#003366' }}># Facturas</th>
                <th style={{ padding: '10px 14px', textAlign: 'center', color: '#ffffff', backgroundColor: '#003366' }}># Clientes</th>
                <th style={{ padding: '10px 14px', textAlign: 'center', color: '#ffffff', backgroundColor: '#003366' }}>% Recaudo</th>
                <th style={{ padding: '10px 14px', textAlign: 'right', color: '#ffffff', backgroundColor: '#003366' }}>Proyección Bruta</th>
              </tr>
            </thead>
            <tbody>
              {moraProjection.rows.map((row, i) => (
                <tr key={row.key} style={{ backgroundColor: i % 2 === 0 ? '#ffffff' : '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                  <td style={{ padding: '9px 14px', fontWeight: 750, color: '#0f172a' }}>{row.label}</td>
                  <td style={{ padding: '9px 14px', textAlign: 'right', fontWeight: 700 }}>{formatCurrency(row.valor)}</td>
                  <td style={{ padding: '9px 14px', textAlign: 'center', color: '#475569' }}>{formatNumber(row.docs)}</td>
                  <td style={{ padding: '9px 14px', textAlign: 'center', fontWeight: 700, color: '#1e3a8a' }}>{formatNumber(row.clientes)}</td>
                  <td style={{ padding: '9px 14px', textAlign: 'center' }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={row.pct}
                        onChange={(e) =>
                          setInputs((prev) => ({
                            ...prev,
                            moraPcts: { ...prev.moraPcts, [row.key]: Math.max(0, Math.min(100, Number(e.target.value) || 0)) },
                          }))
                        }
                        style={{
                          width: 58,
                          padding: '3px 6px',
                          borderRadius: 6,
                          border: '1px solid #cbd5e1',
                          backgroundColor: '#fffbeb',
                          textAlign: 'right',
                          fontWeight: 700,
                          fontSize: 12,
                        }}
                      />
                      <span style={{ fontWeight: 700, color: '#64748b' }}>%</span>
                    </div>
                  </td>
                  <td style={{ padding: '9px 14px', textAlign: 'right', fontWeight: 800, color: '#15803d' }}>
                    {formatCurrency(row.proyeccionBruta)}
                  </td>
                </tr>
              ))}
              <tr style={{ backgroundColor: '#f1f5f9', borderTop: '2px solid #cbd5e1', fontWeight: 800 }}>
                <td style={{ padding: '10px 14px', color: '#0f172a' }}>TOTAL CARTERA VENCIDA</td>
                <td style={{ padding: '10px 14px', textAlign: 'right', color: '#0f172a' }}>
                  {formatCurrency(moraProjection.totalValorVencido)}
                </td>
                <td style={{ padding: '10px 14px', textAlign: 'center' }}>{formatNumber(moraProjection.totalDocs)}</td>
                <td style={{ padding: '10px 14px', textAlign: 'center', color: '#64748b' }}>—</td>
                <td style={{ padding: '10px 14px', textAlign: 'center', color: '#64748b' }}>Bruta</td>
                <td style={{ padding: '10px 14px', textAlign: 'right', color: '#003366', fontSize: 14 }}>
                  {formatCurrency(moraProjection.totalProyeccionBruta)}
                </td>
              </tr>
              <tr style={{ backgroundColor: '#fffbeb', borderTop: '1px solid #fde68a' }}>
                <td colSpan={4} style={{ padding: '10px 14px', fontWeight: 750, color: '#92400e' }}>
                  Factor Riesgo (Descuento de Seguridad) → Proyección Neta de Recaudo
                </td>
                <td style={{ padding: '10px 14px', textAlign: 'center' }}>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={inputs.factorRiesgoPct}
                      onChange={(e) =>
                        setInputs((prev) => ({
                          ...prev,
                          factorRiesgoPct: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                        }))
                      }
                      style={{
                        width: 58,
                        padding: '3px 6px',
                        borderRadius: 6,
                        border: '1px solid #f59e0b',
                        backgroundColor: '#ffffff',
                        textAlign: 'right',
                        fontWeight: 800,
                        fontSize: 12,
                      }}
                    />
                    <span style={{ fontWeight: 700, color: '#92400e' }}>%</span>
                  </div>
                </td>
                <td style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 900, fontSize: 15, color: '#003366' }}>
                  {formatCurrency(moraProjection.proyeccionNeta)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* BLOQUE 2: RECAUDO SEMANAL Y META BONO                                 */}
      {/* ===================================================================== */}
      <section id="german-b2" className="table-card" style={{ borderRadius: 14, border: '1px solid #e2e8f0', backgroundColor: '#ffffff', overflow: 'hidden', scrollMarginTop: 155 }}>
        <div
          style={{
            padding: '14px 20px',
            backgroundColor: '#f8fafc',
            borderBottom: '1px solid #e2e8f0',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Award size={18} color="#003366" />
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: '#0f172a' }}>
              2. Recaudo Semanal y Meta Bono (+10% → SI 25% / NO)
            </h2>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <span className="badge" style={{ backgroundColor: '#e0f2fe', color: '#0369a1', fontWeight: 700, fontSize: 11 }}>
              % Recaudo vs Hist. 2025: {weeklyCollection.pctVsHistorico.toFixed(1)}%
            </span>
            <span className="badge" style={{ backgroundColor: '#dcfce7', color: '#166534', fontWeight: 700, fontSize: 11 }}>
              % Cumplimiento Meta Bono: {weeklyCollection.pctCumplimientoBono.toFixed(1)}%
            </span>
          </div>
        </div>

        <div style={{ overflowX: 'auto' }}>
          <table className="cartera-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
            <thead>
              <tr style={{ backgroundColor: '#003366', color: '#ffffff' }}>
                <th style={{ padding: '9px 10px', textAlign: 'left', color: '#ffffff', backgroundColor: '#003366' }}>Semana ({weeklyCollection.currentYM})</th>
                <th style={{ padding: '9px 10px', textAlign: 'right', color: '#ffffff', backgroundColor: '#003366' }}>Recibos de Caja</th>
                <th style={{ padding: '9px 10px', textAlign: 'right', color: '#ffffff', backgroundColor: '#003366' }}>Meta Semanal</th>
                <th style={{ padding: '9px 10px', textAlign: 'right', color: '#ffffff', backgroundColor: '#003366' }}>Pte x Identificar</th>
                <th style={{ padding: '9px 10px', textAlign: 'right', color: '#ffffff', backgroundColor: '#003366' }}>Recaudo Total</th>
                <th style={{ padding: '9px 10px', textAlign: 'right', color: '#ffffff', backgroundColor: '#003366' }}>Variación %</th>
                <th style={{ padding: '9px 10px', textAlign: 'right', color: '#ffffff', backgroundColor: '#003366' }}>Meta Bono (+10%)</th>
                <th style={{ padding: '9px 10px', textAlign: 'center', color: '#ffffff', backgroundColor: '#003366' }}>Bono</th>
                <th style={{ padding: '9px 10px', textAlign: 'right', color: '#ffffff', backgroundColor: '#003366' }}>Histórico 2025</th>
                <th style={{ padding: '9px 10px', textAlign: 'right', color: '#ffffff', backgroundColor: '#003366' }}>Dif vs 2025</th>
              </tr>
            </thead>
            <tbody>
              {weeklyCollection.rows.map((w, idx) => (
                <tr key={w.id} style={{ backgroundColor: idx % 2 === 0 ? '#ffffff' : '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                  <td style={{ padding: '8px 10px', fontWeight: 700 }}>{w.label}</td>
                  <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 700, color: '#0f172a' }}>
                    {formatCurrency(w.recibosCaja)}
                  </td>
                  <td style={{ padding: '8px 10px', textAlign: 'right' }}>
                    <MoneyInput
                      width={118}
                      value={w.metaSemanal}
                      onChange={(val) =>
                        setInputs((prev) => ({
                          ...prev,
                          semanas: prev.semanas.map((s) => (s.id === w.id ? { ...s, metaSemanal: val } : s)),
                        }))
                      }
                    />
                  </td>
                  <td style={{ padding: '8px 10px', textAlign: 'right' }}>
                    <MoneyInput
                      width={112}
                      value={w.pendienteIdentificar}
                      onChange={(val) =>
                        setInputs((prev) => ({
                          ...prev,
                          semanas: prev.semanas.map((s) => (s.id === w.id ? { ...s, pendienteIdentificar: val } : s)),
                        }))
                      }
                    />
                  </td>
                  <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 800, color: '#003366' }}>
                    {formatCurrency(w.recaudoTotal)}
                  </td>
                  <td
                    style={{
                      padding: '8px 10px',
                      textAlign: 'right',
                      fontWeight: 750,
                      color: w.variacionPct >= 0 ? '#15803d' : '#dc2626',
                    }}
                  >
                    {w.variacionPct >= 0 ? '+' : ''}
                    {w.variacionPct.toFixed(1)}%
                  </td>
                  <td style={{ padding: '8px 10px', textAlign: 'right', color: '#475569' }}>{formatCurrency(w.metaBono)}</td>
                  <td style={{ padding: '8px 10px', textAlign: 'center' }}>
                    <span
                      style={{
                        display: 'inline-block',
                        padding: '3px 8px',
                        borderRadius: 999,
                        fontSize: 11,
                        fontWeight: 800,
                        backgroundColor: w.cumpleBono ? '#dcfce7' : '#fee2e2',
                        color: w.cumpleBono ? '#15803d' : '#b91c1c',
                      }}
                    >
                      {w.cumpleBono ? 'SI 25%' : 'NO'}
                    </span>
                  </td>
                  <td style={{ padding: '8px 10px', textAlign: 'right' }}>
                    <MoneyInput
                      width={112}
                      value={w.historico2025}
                      onChange={(val) =>
                        setInputs((prev) => ({
                          ...prev,
                          semanas: prev.semanas.map((s) => (s.id === w.id ? { ...s, historico2025: val } : s)),
                        }))
                      }
                    />
                  </td>
                  <td
                    style={{
                      padding: '8px 10px',
                      textAlign: 'right',
                      fontWeight: 750,
                      color: w.difHistorico >= 0 ? '#15803d' : '#dc2626',
                    }}
                  >
                    {formatCurrency(w.difHistorico)}
                  </td>
                </tr>
              ))}
              <tr style={{ backgroundColor: '#f1f5f9', borderTop: '2px solid #cbd5e1', fontWeight: 850 }}>
                <td style={{ padding: '10px 10px' }}>TOTAL MES</td>
                <td style={{ padding: '10px 10px', textAlign: 'right' }}>{formatCurrency(weeklyCollection.totRecibos)}</td>
                <td style={{ padding: '10px 10px', textAlign: 'right' }}>{formatCurrency(weeklyCollection.totMeta)}</td>
                <td style={{ padding: '10px 10px', textAlign: 'right' }}>{formatCurrency(weeklyCollection.totPendiente)}</td>
                <td style={{ padding: '10px 10px', textAlign: 'right', color: '#003366' }}>{formatCurrency(weeklyCollection.totRecaudo)}</td>
                <td
                  style={{
                    padding: '10px 10px',
                    textAlign: 'right',
                    color: weeklyCollection.totVarPct >= 0 ? '#15803d' : '#dc2626',
                  }}
                >
                  {weeklyCollection.totVarPct >= 0 ? '+' : ''}
                  {weeklyCollection.totVarPct.toFixed(1)}%
                </td>
                <td style={{ padding: '10px 10px', textAlign: 'right' }}>{formatCurrency(weeklyCollection.totMetaBono)}</td>
                <td style={{ padding: '10px 10px', textAlign: 'center' }}>—</td>
                <td style={{ padding: '10px 10px', textAlign: 'right' }}>{formatCurrency(weeklyCollection.totHist2025)}</td>
                <td
                  style={{
                    padding: '10px 10px',
                    textAlign: 'right',
                    color: weeklyCollection.totDifHist >= 0 ? '#15803d' : '#dc2626',
                  }}
                >
                  {formatCurrency(weeklyCollection.totDifHist)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* BLOQUE 3: RECAUDO MENSUAL 2026 vs 2025 (GERMAN + Hoja1)               */}
      {/* ===================================================================== */}
      <section id="german-b3" className="table-card" style={{ borderRadius: 14, border: '1px solid #e2e8f0', backgroundColor: '#ffffff', overflow: 'hidden', scrollMarginTop: 155 }}>
        <div
          style={{
            padding: '14px 20px',
            backgroundColor: '#f8fafc',
            borderBottom: '1px solid #e2e8f0',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <BarChart3 size={18} color="#003366" />
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: '#0f172a' }}>
              3. Recaudo Mensual Comparativo 2026 vs 2025
            </h2>
          </div>
          <span style={{ fontSize: 12, fontWeight: 700, color: '#003366' }}>
            Acumulado 2026: {formatCurrency(monthlyComparison.total2026)} · 2025: {formatCurrency(monthlyComparison.total2025)}
          </span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(380px, 100%), 1fr))', gap: 18, padding: 18 }}>
          <div style={{ height: 320 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlyComparison.rows} margin={{ top: 10, right: 16, left: 8, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="mesCorto" tick={{ fontSize: 11, fill: '#475569' }} />
                <YAxis tickFormatter={(v) => formatCompactCurrency(Number(v))} tick={{ fontSize: 11, fill: '#475569' }} width={72} />
                <Tooltip formatter={(val: any) => formatCurrency(Number(val) || 0)} />
                <Legend />
                <Bar dataKey="v2026" name="Recaudo 2026" fill="#003366" radius={[4, 4, 0, 0]} />
                <Bar dataKey="v2025" name="Histórico 2025" fill="#94a3b8" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div style={{ overflowX: 'auto', maxHeight: 320 }}>
            <table className="cartera-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead style={{ position: 'sticky', top: 0, zIndex: 2 }}>
                <tr style={{ backgroundColor: '#003366', color: '#ffffff' }}>
                  <th style={{ padding: '8px 10px', textAlign: 'left', color: '#ffffff', backgroundColor: '#003366' }}>Mes</th>
                  <th style={{ padding: '8px 10px', textAlign: 'right', color: '#ffffff', backgroundColor: '#003366' }}>2026</th>
                  <th style={{ padding: '8px 10px', textAlign: 'right', color: '#ffffff', backgroundColor: '#003366' }}>2025</th>
                  <th style={{ padding: '8px 10px', textAlign: 'right', color: '#ffffff', backgroundColor: '#003366' }}>Var %</th>
                </tr>
              </thead>
              <tbody>
                {monthlyComparison.rows.map((r, i) => (
                  <tr key={r.mes} style={{ backgroundColor: i % 2 === 0 ? '#ffffff' : '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                    <td style={{ padding: '6px 10px', fontWeight: 700 }}>{r.mes}</td>
                    <td style={{ padding: '6px 10px', textAlign: 'right' }}>
                      <MoneyInput
                        width={115}
                        value={r.v2026}
                        onChange={(val) =>
                          setInputs((prev) => ({
                            ...prev,
                            mensual2026: { ...prev.mensual2026, [r.mes]: val },
                          }))
                        }
                      />
                    </td>
                    <td style={{ padding: '6px 10px', textAlign: 'right' }}>
                      <MoneyInput
                        width={115}
                        value={r.v2025}
                        onChange={(val) =>
                          setInputs((prev) => ({
                            ...prev,
                            mensual2025: { ...prev.mensual2025, [r.mes]: val },
                          }))
                        }
                      />
                    </td>
                    <td
                      style={{
                        padding: '6px 10px',
                        textAlign: 'right',
                        fontWeight: 700,
                        color: r.diffPct >= 0 ? '#15803d' : '#dc2626',
                      }}
                    >
                      {r.v2025 > 0 ? `${r.diffPct >= 0 ? '+' : ''}${r.diffPct.toFixed(1)}%` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* BLOQUE 4: PROYECCIÓN TESORERÍA (LISBERTH), BANCOS Y CXP POR EDADES    */}
      {/* ===================================================================== */}
      <section id="german-b4" className="table-card" style={{ borderRadius: 14, border: '1px solid #e2e8f0', backgroundColor: '#ffffff', overflow: 'hidden', scrollMarginTop: 155 }}>
        <div
          style={{
            padding: '14px 20px',
            backgroundColor: '#f8fafc',
            borderBottom: '1px solid #e2e8f0',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Landmark size={18} color="#003366" />
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: '#0f172a' }}>
              4. Proyección Tesorería (Lisberth), Disponible Bancos y Cuentas por Pagar (API SISGerente)
            </h2>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {cxpData && (
              <button
                type="button"
                className="button button-xs button-secondary"
                onClick={handlePrefillTreasuryFromCxP}
                style={{ fontSize: 11.5, fontWeight: 700 }}
                title="Cargar en Mayoristas y Otros los vencimientos reales de CxP de los próximos 14 días"
              >
                Precargar vencimientos CxP 2 semanas
              </button>
            )}
            <span className="badge" style={{ backgroundColor: '#dcfce7', color: '#166534', fontWeight: 700, fontSize: 11 }}>
              🟢 API CxP: Tipo_Reporte=D · Edades por Dias_Vencidos
            </span>
          </div>
        </div>

        {cxpError && (
          <div style={{ margin: '12px 18px 0', padding: '10px 14px', borderRadius: 8, backgroundColor: '#fef2f2', color: '#b91c1c', fontSize: 12.5, fontWeight: 600 }}>
            <AlertTriangle size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            {cxpError}
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(420px, 100%), 1fr))', gap: 18, padding: 18 }}>
          {/* SUBPANEL 4A: PROYECCIÓN TESORERÍA 2 SEMANAS + DISPONIBLE BANCOS */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ border: '1px solid #e2e8f0', borderRadius: 10, overflow: 'hidden' }}>
              <div style={{ padding: '9px 12px', backgroundColor: '#003366', color: '#ffffff', fontWeight: 800, fontSize: 13 }}>
                Proyección de Pagos 2 Semanas (Tesorería / Lisberth)
              </div>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
                <thead>
                  <tr style={{ backgroundColor: '#f1f5f9', borderBottom: '1px solid #cbd5e1' }}>
                    <th style={{ padding: '7px 10px', textAlign: 'left' }}>Concepto</th>
                    <th style={{ padding: '7px 10px', textAlign: 'right' }}>{inputs.semana1Label}</th>
                    <th style={{ padding: '7px 10px', textAlign: 'right' }}>{inputs.semana2Label}</th>
                  </tr>
                </thead>
                <tbody>
                  {inputs.tesoreriaRubros.map((rubro) => (
                    <tr key={rubro.key} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={{ padding: '6px 10px', fontWeight: 650, color: '#1e293b' }}>{rubro.label}</td>
                      <td style={{ padding: '6px 10px', textAlign: 'right' }}>
                        <MoneyInput
                          width={120}
                          value={rubro.sem1}
                          onChange={(val) =>
                            setInputs((prev) => ({
                              ...prev,
                              tesoreriaRubros: prev.tesoreriaRubros.map((r) => (r.key === rubro.key ? { ...r, sem1: val } : r)),
                            }))
                          }
                        />
                      </td>
                      <td style={{ padding: '6px 10px', textAlign: 'right' }}>
                        <MoneyInput
                          width={120}
                          value={rubro.sem2}
                          onChange={(val) =>
                            setInputs((prev) => ({
                              ...prev,
                              tesoreriaRubros: prev.tesoreriaRubros.map((r) => (r.key === rubro.key ? { ...r, sem2: val } : r)),
                            }))
                          }
                        />
                      </td>
                    </tr>
                  ))}
                  <tr style={{ backgroundColor: '#f8fafc', borderTop: '2px solid #cbd5e1', fontWeight: 850 }}>
                    <td style={{ padding: '8px 10px' }}>TOTAL SEMANA</td>
                    <td style={{ padding: '8px 10px', textAlign: 'right', color: '#003366' }}>{formatCurrency(treasuryMetrics.totalSem1)}</td>
                    <td style={{ padding: '8px 10px', textAlign: 'right', color: '#003366' }}>{formatCurrency(treasuryMetrics.totalSem2)}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* DISPONIBLE BANCOS + NECESIDAD DE CAJA + TOTAL PAGADO */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div style={{ border: '1px solid #cbd5e1', borderRadius: 10, padding: 12, backgroundColor: '#f8fafc' }}>
                <div style={{ fontSize: 12, fontWeight: 800, color: '#003366', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Wallet size={14} />
                  <span>Disponible Bancos (Manual)</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span>Banco de Bogotá</span>
                    <MoneyInput width={112} value={inputs.bancoBogota} onChange={(v) => setInputs((p) => ({ ...p, bancoBogota: v }))} />
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span>Bancolombia</span>
                    <MoneyInput width={112} value={inputs.bancoBancolombia} onChange={(v) => setInputs((p) => ({ ...p, bancoBancolombia: v }))} />
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span>BBVA</span>
                    <MoneyInput width={112} value={inputs.bancoBbva} onChange={(v) => setInputs((p) => ({ ...p, bancoBbva: v }))} />
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid #cbd5e1', paddingTop: 6, fontWeight: 800 }}>
                    <span>Disponible Total</span>
                    <span style={{ color: '#15803d' }}>{formatCurrency(treasuryMetrics.disponibleBancos)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 850, color: '#c2410c' }}>
                    <span>Necesidad de Caja</span>
                    <span>{formatCurrency(treasuryMetrics.necesidadCaja)}</span>
                  </div>
                </div>
              </div>

              <div style={{ border: '1px solid #bbf7d0', borderRadius: 10, padding: 12, backgroundColor: '#f0fdf4' }}>
                <div style={{ fontSize: 12, fontWeight: 800, color: '#166534', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Building2 size={14} />
                  <span>Saldo Corriente CxP (100% API)</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Mayoristas (6 NITs)</span>
                    <strong>{formatCurrency(treasuryMetrics.corrienteMayoristas)}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Otros Proveedores</span>
                    <strong>{formatCurrency(treasuryMetrics.corrienteOtros)}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid #86efac', paddingTop: 6, fontWeight: 850, color: '#14532d' }}>
                    <span>Total Corriente</span>
                    <span>{formatCurrency(treasuryMetrics.corrienteTotal)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
                    <span style={{ color: '#475569' }}>Bancos Sem. Ant.</span>
                    <MoneyInput
                      width={108}
                      value={inputs.bancosSemanaAnterior}
                      onChange={(v) => setInputs((p) => ({ ...p, bancosSemanaAnterior: v }))}
                    />
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 850, color: '#003366' }}>
                    <span>Total Pagado Sem.</span>
                    <span>{formatCurrency(treasuryMetrics.totalPagadoSemana)}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* SUBPANEL 4B: TABLA DE EDADES CUENTAS POR PAGAR (100% API) */}
          <div style={{ border: '1px solid #e2e8f0', borderRadius: 10, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
            <div style={{ padding: '9px 12px', backgroundColor: '#003366', color: '#ffffff', fontWeight: 800, fontSize: 13, display: 'flex', justifyContent: 'space-between' }}>
              <span>Cuentas por Pagar por Edades (Dias_Vencidos)</span>
              <span style={{ fontSize: 11, fontWeight: 600, color: '#bfdbfe' }}>
                {cxpData ? `${formatNumber(cxpData.totalDocs)} documentos` : 'Consultando...'}
              </span>
            </div>

            {cxpLoading && !cxpData ? (
              <div style={{ padding: 40, textAlign: 'center', color: '#64748b' }}>
                <Loader2 size={24} className="spinner" style={{ marginBottom: 8 }} />
                <div>Consultando Cuentas por Pagar en SISGerente...</div>
              </div>
            ) : cxpData ? (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                  <thead>
                    <tr style={{ backgroundColor: '#f1f5f9', borderBottom: '1px solid #cbd5e1' }}>
                      <th style={{ padding: '7px 10px', textAlign: 'left' }}>Edad (Dias_Vencidos)</th>
                      <th style={{ padding: '7px 8px', textAlign: 'center' }}>Docs</th>
                      <th style={{ padding: '7px 10px', textAlign: 'right' }}>Mayoristas</th>
                      <th style={{ padding: '7px 10px', textAlign: 'right' }}>Otros</th>
                      <th style={{ padding: '7px 10px', textAlign: 'right' }}>Total</th>
                      <th style={{ padding: '7px 8px', textAlign: 'right' }}>%</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cxpData.agingBuckets.map((b, idx) => (
                      <tr key={b.key} style={{ backgroundColor: idx % 2 === 0 ? '#ffffff' : '#f8fafc', borderBottom: '1px solid #f1f5f9' }}>
                        <td style={{ padding: '7px 10px', fontWeight: 700, color: b.key === 'CORRIENTE' ? '#15803d' : '#0f172a' }}>
                          {b.label}
                        </td>
                        <td style={{ padding: '7px 8px', textAlign: 'center', color: '#64748b' }}>{formatNumber(b.count)}</td>
                        <td style={{ padding: '7px 10px', textAlign: 'right', color: '#1e3a8a' }}>{formatCompactCurrency(b.mayoristasValor)}</td>
                        <td style={{ padding: '7px 10px', textAlign: 'right', color: '#475569' }}>{formatCompactCurrency(b.otrosValor)}</td>
                        <td style={{ padding: '7px 10px', textAlign: 'right', fontWeight: 750 }}>{formatCurrency(b.valor)}</td>
                        <td style={{ padding: '7px 8px', textAlign: 'right', color: '#64748b' }}>{b.porcentaje.toFixed(1)}%</td>
                      </tr>
                    ))}
                    <tr style={{ backgroundColor: '#f1f5f9', borderTop: '2px solid #cbd5e1', fontWeight: 850 }}>
                      <td style={{ padding: '8px 10px' }}>TOTAL GENERAL CXP</td>
                      <td style={{ padding: '8px 8px', textAlign: 'center' }}>{formatNumber(cxpData.totalDocs)}</td>
                      <td style={{ padding: '8px 10px', textAlign: 'right', color: '#003366' }}>{formatCompactCurrency(cxpData.mayoristas.total)}</td>
                      <td style={{ padding: '8px 10px', textAlign: 'right', color: '#475569' }}>{formatCompactCurrency(cxpData.otros.total)}</td>
                      <td style={{ padding: '8px 10px', textAlign: 'right', color: '#003366' }}>{formatCurrency(cxpData.totalGeneral)}</td>
                      <td style={{ padding: '8px 8px', textAlign: 'right' }}>100%</td>
                    </tr>
                  </tbody>
                </table>

                {/* Resumen rápido Mayoristas vs Otros y Tipos de Documento */}
                <div style={{ padding: '10px 12px', backgroundColor: '#f8fafc', borderTop: '1px solid #e2e8f0', display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between', fontSize: 11.5 }}>
                  <div>
                    <strong>Mayoristas (6 NITs):</strong> {formatCurrency(cxpData.mayoristas.total)} (
                    {cxpData.totalGeneral > 0 ? ((cxpData.mayoristas.total / cxpData.totalGeneral) * 100).toFixed(1) : 0}%)
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', color: '#475569' }}>
                    {cxpData.byTipoDocumento.map((t) => (
                      <span key={t.tipo}>
                        {t.tipo}: <strong>{t.count}</strong> ({formatCompactCurrency(t.valor)})
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* BLOQUE 5 & BLOQUE 6: E-COMMERCE, CRUCE % CARTERA Y PLAZO DE CRÉDITO   */}
      {/* ===================================================================== */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(420px, 100%), 1fr))', gap: 18 }}>
        {/* BLOQUE 5: CRUCE % CARTERA + E-COMMERCE */}
        <section id="german-b5" className="table-card" style={{ borderRadius: 14, border: '1px solid #e2e8f0', backgroundColor: '#ffffff', overflow: 'hidden', scrollMarginTop: 155 }}>
          <div style={{ padding: '14px 18px', backgroundColor: '#f8fafc', borderBottom: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', gap: 8 }}>
            <ShoppingCart size={17} color="#003366" />
            <h2 style={{ margin: 0, fontSize: 15.5, fontWeight: 800, color: '#0f172a' }}>
              5. Cruce % CARTERA (Brecha) y Bloque E-Commerce
            </h2>
          </div>

          <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
            {/* Cruce % CARTERA */}
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
              <tbody>
                <tr style={{ borderBottom: '1px solid #f1f5f9' }}>
                  <td style={{ padding: '6px 4px', fontWeight: 700 }}>Cuentas por Cobrar Bruto (API CxC)</td>
                  <td style={{ padding: '6px 4px', textAlign: 'right', fontWeight: 800, color: '#003366' }}>
                    {formatCurrency(treasuryMetrics.cxcBruto)}
                  </td>
                </tr>
                <tr style={{ borderBottom: '1px solid #f1f5f9' }}>
                  <td style={{ padding: '5px 4px', color: '#475569' }}>(-) Pte x Recibo 2024 / 2025 / 2026</td>
                  <td style={{ padding: '5px 4px', textAlign: 'right' }}>
                    <div style={{ display: 'inline-flex', gap: 4 }}>
                      <MoneyInput width={82} value={inputs.pteRecibo2024} onChange={(v) => setInputs((p) => ({ ...p, pteRecibo2024: v }))} />
                      <MoneyInput width={92} value={inputs.pteRecibo2025} onChange={(v) => setInputs((p) => ({ ...p, pteRecibo2025: v }))} />
                      <MoneyInput width={104} value={inputs.pteRecibo2026} onChange={(v) => setInputs((p) => ({ ...p, pteRecibo2026: v }))} />
                    </div>
                  </td>
                </tr>
                <tr style={{ borderBottom: '1px solid #cbd5e1', backgroundColor: '#f8fafc' }}>
                  <td style={{ padding: '7px 4px', fontWeight: 800 }}>POR COBRAR NETO</td>
                  <td style={{ padding: '7px 4px', textAlign: 'right', fontWeight: 850, color: '#15803d' }}>
                    {formatCurrency(treasuryMetrics.porCobrarNeto)}
                  </td>
                </tr>
                <tr style={{ borderBottom: '1px solid #f1f5f9' }}>
                  <td style={{ padding: '6px 4px', fontWeight: 700 }}>(-) Cuentas por Pagar Total (API CxP)</td>
                  <td style={{ padding: '6px 4px', textAlign: 'right', fontWeight: 800, color: '#b91c1c' }}>
                    {formatCurrency(treasuryMetrics.cxpTotal)}
                  </td>
                </tr>
                <tr style={{ borderBottom: '1px solid #f1f5f9' }}>
                  <td style={{ padding: '6px 4px', color: '#475569' }}>(+) Remisiones (Manual · Pendiente API)</td>
                  <td style={{ padding: '6px 4px', textAlign: 'right' }}>
                    <MoneyInput width={132} value={inputs.remisiones} onChange={(v) => setInputs((p) => ({ ...p, remisiones: v }))} />
                  </td>
                </tr>
                <tr style={{ backgroundColor: treasuryMetrics.brecha < 0 ? '#fff1f2' : '#f0fdf4', borderTop: '2px solid #cbd5e1' }}>
                  <td style={{ padding: '9px 6px', fontWeight: 900, color: '#0f172a' }}>BRECHA NETA (CxC Neto - CxP + Remisiones)</td>
                  <td
                    style={{
                      padding: '9px 6px',
                      textAlign: 'right',
                      fontWeight: 900,
                      fontSize: 14,
                      color: treasuryMetrics.brecha < 0 ? '#be123c' : '#15803d',
                    }}
                  >
                    {formatCurrency(treasuryMetrics.brecha)}
                  </td>
                </tr>
              </tbody>
            </table>

            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', borderRadius: 8, backgroundColor: '#f1f5f9', fontSize: 12 }}>
              <span>
                Proveedores: <strong>{treasuryMetrics.pctProveedores.toFixed(1)}%</strong>
              </span>
              <span>
                Clientes + Remisiones: <strong>{treasuryMetrics.pctClientesRemi.toFixed(1)}%</strong> ({formatCompactCurrency(treasuryMetrics.clientesMasRemi)})
              </span>
            </div>

            {/* Bloque E-Commerce */}
            <div style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: 12, backgroundColor: '#fafbfc' }}>
              <div style={{ fontSize: 12.5, fontWeight: 800, color: '#003366', marginBottom: 8 }}>Bloque E-Commerce</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>CxP Vencido</span>
                  <MoneyInput width={105} value={inputs.ecomCxpVencido} onChange={(v) => setInputs((p) => ({ ...p, ecomCxpVencido: v }))} />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>CxP Corriente</span>
                  <MoneyInput width={105} value={inputs.ecomCxpCorriente} onChange={(v) => setInputs((p) => ({ ...p, ecomCxpCorriente: v }))} />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>Bancolombia Ahorros</span>
                  <MoneyInput
                    width={105}
                    value={inputs.ecomBancolombiaAhorros}
                    onChange={(v) => setInputs((p) => ({ ...p, ecomBancolombiaAhorros: v }))}
                  />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>Recaudo Histórico</span>
                  <MoneyInput
                    width={105}
                    value={inputs.ecomRecaudoHistorico}
                    onChange={(v) => setInputs((p) => ({ ...p, ecomRecaudoHistorico: v }))}
                  />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 750 }}>
                  <span>Total CxP E-Comm:</span>
                  <span>{formatCurrency(treasuryMetrics.ecomTotalCxp)}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, color: treasuryMetrics.ecomNeto < 0 ? '#dc2626' : '#15803d' }}>
                  <span>Neto E-Comm:</span>
                  <span>{formatCurrency(treasuryMetrics.ecomNeto)}</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* BLOQUE 6: DISTRIBUCIÓN POR PLAZO DE CRÉDITO */}
        <section id="german-b6" className="table-card" style={{ borderRadius: 14, border: '1px solid #e2e8f0', backgroundColor: '#ffffff', overflow: 'hidden', scrollMarginTop: 155 }}>
          <div
            style={{
              padding: '14px 18px',
              backgroundColor: '#f8fafc',
              borderBottom: '1px solid #e2e8f0',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <CreditCard size={17} color="#003366" />
              <h2 style={{ margin: 0, fontSize: 15.5, fontWeight: 800, color: '#0f172a' }}>
                6. Distribución por Plazo de Crédito (0 – 120 días)
              </h2>
            </div>
            <span className="badge" style={{ backgroundColor: '#dcfce7', color: '#166534', fontWeight: 700, fontSize: 10.5 }}>
              🟢 100% en vivo
            </span>
          </div>

          <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
              <thead>
                <tr style={{ backgroundColor: '#003366', color: '#ffffff' }}>
                  <th style={{ padding: '8px 10px', textAlign: 'left', color: '#ffffff', backgroundColor: '#003366' }}>Plazo Crédito</th>
                  <th style={{ padding: '8px 8px', textAlign: 'center', color: '#ffffff', backgroundColor: '#003366' }}># Clientes</th>
                  <th style={{ padding: '8px 8px', textAlign: 'center', color: '#ffffff', backgroundColor: '#003366' }}># Facturas</th>
                  <th style={{ padding: '8px 8px', textAlign: 'right', color: '#ffffff', backgroundColor: '#003366' }}>%</th>
                  <th style={{ padding: '8px 10px', textAlign: 'right', color: '#ffffff', backgroundColor: '#003366' }}>Valor Saldo</th>
                </tr>
              </thead>
              <tbody>
                {plazoDistribution.rows.map((p, idx) => (
                  <tr key={p.plazo} style={{ backgroundColor: idx % 2 === 0 ? '#ffffff' : '#f8fafc', borderBottom: '1px solid #f1f5f9' }}>
                    <td style={{ padding: '8px 10px', fontWeight: 750 }}>{p.label}</td>
                    <td style={{ padding: '8px 8px', textAlign: 'center', fontWeight: 700, color: '#1e3a8a' }}>{formatNumber(p.clientes)}</td>
                    <td style={{ padding: '8px 8px', textAlign: 'center', color: '#64748b' }}>{formatNumber(p.docs)}</td>
                    <td style={{ padding: '8px 8px', textAlign: 'right', fontWeight: 700, color: '#475569' }}>{p.pct.toFixed(1)}%</td>
                    <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 800, color: '#0f172a' }}>{formatCurrency(p.valor)}</td>
                  </tr>
                ))}
                <tr style={{ backgroundColor: '#f1f5f9', borderTop: '2px solid #cbd5e1', fontWeight: 850 }}>
                  <td style={{ padding: '9px 10px' }}>TOTAL CARTERA</td>
                  <td style={{ padding: '9px 8px', textAlign: 'center' }}>{formatNumber(plazoDistribution.totalClientes)}</td>
                  <td style={{ padding: '9px 8px', textAlign: 'center' }}>{formatNumber(plazoDistribution.totalDocs)}</td>
                  <td style={{ padding: '9px 8px', textAlign: 'right' }}>100%</td>
                  <td style={{ padding: '9px 10px', textAlign: 'right', color: '#003366' }}>{formatCurrency(plazoDistribution.totalValor)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* ===================================================================== */}
      {/* BLOQUE 7: GESTIÓN CRÍTICA (+60 días y +$20M) + CONTACTOS Y RECORDAT.  */}
      {/* ===================================================================== */}
      <section id="german-b7" className="table-card" style={{ borderRadius: 14, border: '1px solid #e2e8f0', backgroundColor: '#ffffff', overflow: 'hidden', scrollMarginTop: 155 }}>
        <div
          style={{
            padding: '14px 20px',
            backgroundColor: '#f8fafc',
            borderBottom: '1px solid #e2e8f0',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={18} color="#dc2626" />
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: '#0f172a' }}>
              7. Gestión Crítica (+60 días y +$20M) · Contactos y Recordatorios SISGerente
            </h2>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {syncProgress && (
              <span
                style={{
                  fontSize: 11.5,
                  fontWeight: 700,
                  padding: '4px 10px',
                  borderRadius: 999,
                  backgroundColor: isSyncingCriticos ? '#eff6ff' : '#f0fdf4',
                  color: isSyncingCriticos ? '#1d4ed8' : '#15803d',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                }}
              >
                {isSyncingCriticos ? <Loader2 size={12} className="spinner" /> : <Bell size={12} />}
                <span>
                  API Clientes: {syncProgress.completed}/{syncProgress.total} NITs
                </span>
              </span>
            )}

            <button
              type="button"
              className={`preset-chip ${criticalTab === 'plus60' ? 'active' : ''}`}
              onClick={() => setCriticalTab('plus60')}
            >
              Mora &gt; 60 días ({criticalLists.plus60.length})
            </button>
            <button
              type="button"
              className={`preset-chip ${criticalTab === 'plus20m' ? 'active' : ''}`}
              onClick={() => setCriticalTab('plus20m')}
            >
              <DollarSign size={12} style={{ marginRight: 2 }} />
              Saldo &ge; $20M ({criticalLists.plus20m.length})
            </button>
          </div>
        </div>

        <div className="custom-scroll" style={{ overflowX: 'auto', maxHeight: '60vh' }}>
          <table className="cartera-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
            <thead style={{ position: 'sticky', top: 0, zIndex: 3 }}>
              <tr style={{ backgroundColor: '#003366', color: '#ffffff' }}>
                <th style={{ padding: '10px 12px', textAlign: 'left', color: '#ffffff', backgroundColor: '#003366', minWidth: 230 }}>Cliente / NIT</th>
                <th style={{ padding: '10px 12px', textAlign: 'left', color: '#ffffff', backgroundColor: '#003366', minWidth: 160 }}>Comercial / Grupo</th>
                <th style={{ padding: '10px 12px', textAlign: 'right', color: '#ffffff', backgroundColor: '#003366', minWidth: 130 }}>
                  {criticalTab === 'plus60' ? 'Saldo > 60d' : 'Saldo Total'}
                </th>
                <th style={{ padding: '10px 12px', textAlign: 'center', color: '#ffffff', backgroundColor: '#003366', minWidth: 90 }}>Mora Máx</th>
                <th style={{ padding: '10px 12px', textAlign: 'left', color: '#ffffff', backgroundColor: '#003366', minWidth: 250 }}>Correos de Contacto (SISGerente)</th>
                <th style={{ padding: '10px 12px', textAlign: 'left', color: '#ffffff', backgroundColor: '#003366', minWidth: 240 }}>Recordatorios Pendientes (P)</th>
                <th style={{ padding: '10px 12px', textAlign: 'center', color: '#ffffff', backgroundColor: '#003366', minWidth: 80 }}>Ver</th>
              </tr>
            </thead>
            <tbody>
              {activeCriticalList.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: 32, color: '#64748b' }}>
                    No hay clientes en esta categoría con los datos actuales.
                  </td>
                </tr>
              ) : (
                activeCriticalList.map((item, idx) => {
                  const cust = item.customer;
                  const nitNorm = normalizeNit(cust.nit);
                  const sisg = sisgerenteMap[nitNorm];
                  const manual = manualContacts[cust.nit];
                  const emails =
                    parseAndNormalizeEmails(manual?.correoTesoreria).filter((e) => !isProvexpressEmail(e)).length > 0
                      ? parseAndNormalizeEmails(manual?.correoTesoreria).filter((e) => !isProvexpressEmail(e))
                      : sisg?.allExternalEmails && sisg.allExternalEmails.length > 0
                      ? sisg.allExternalEmails
                      : parseAndNormalizeEmails(cust.correoCliente).filter((e) => !isProvexpressEmail(e));
                  const reminders = sisg?.pendingReminders || [];

                  return (
                    <tr
                      key={cust.nit}
                      style={{
                        backgroundColor: idx % 2 === 0 ? '#ffffff' : '#f8fafc',
                        borderBottom: '1px solid #e2e8f0',
                      }}
                    >
                      <td style={{ padding: '10px 12px', verticalAlign: 'top' }}>
                        <div style={{ fontWeight: 800, color: '#0f172a' }}>{cust.empresa}</div>
                        <div style={{ fontSize: 11, color: '#64748b', fontFamily: 'monospace' }}>
                          NIT {cust.nit}{cust.dv ? `-${cust.dv}` : ''} · {cust.docCount} docs
                        </div>
                      </td>

                      <td style={{ padding: '10px 12px', verticalAlign: 'top' }}>
                        <div style={{ fontWeight: 600, color: '#334155' }}>{cust.comercial}</div>
                        <div style={{ fontSize: 11, color: '#64748b' }}>G{cust.grupo}: {cust.directorNombre}</div>
                      </td>

                      <td style={{ padding: '10px 12px', textAlign: 'right', verticalAlign: 'top' }}>
                        <div style={{ fontWeight: 850, color: criticalTab === 'plus60' ? '#dc2626' : '#003366' }}>
                          {formatCurrency(criticalTab === 'plus60' ? item.saldoMas60 : cust.totalSaldo)}
                        </div>
                        {criticalTab === 'plus20m' && cust.totalVencido > 0 && (
                          <div style={{ fontSize: 11, color: '#dc2626', fontWeight: 650 }}>
                            Vencido: {formatCompactCurrency(cust.totalVencido)}
                          </div>
                        )}
                      </td>

                      <td style={{ padding: '10px 12px', textAlign: 'center', verticalAlign: 'top' }}>
                        <span
                          style={{
                            display: 'inline-block',
                            padding: '2px 8px',
                            borderRadius: 999,
                            fontSize: 11,
                            fontWeight: 800,
                            backgroundColor: item.maxDiasMora > 90 ? '#fee2e2' : item.maxDiasMora > 60 ? '#ffedd5' : '#f1f5f9',
                            color: item.maxDiasMora > 90 ? '#b91c1c' : item.maxDiasMora > 60 ? '#c2410c' : '#475569',
                          }}
                        >
                          {item.maxDiasMora}d
                        </span>
                      </td>

                      <td style={{ padding: '10px 12px', verticalAlign: 'top' }}>
                        {emails.length > 0 ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <a
                                href={`mailto:${emails[0]}`}
                                style={{ color: '#2563eb', fontWeight: 700, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 }}
                              >
                                <Mail size={11} />
                                <span>{emails[0]}</span>
                              </a>
                              <button
                                type="button"
                                onClick={() => handleCopy(emails.join('; '), `crit-${cust.nit}`)}
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 3,
                                  padding: '1px 5px',
                                  fontSize: 10,
                                  borderRadius: 4,
                                  border: '1px solid #cbd5e1',
                                  backgroundColor: '#ffffff',
                                  color: copiedKey === `crit-${cust.nit}` ? '#15803d' : '#475569',
                                  cursor: 'pointer',
                                }}
                              >
                                {copiedKey === `crit-${cust.nit}` ? <Check size={10} /> : <Copy size={10} />}
                                <span>{copiedKey === `crit-${cust.nit}` ? 'Copiado' : 'Copiar'}</span>
                              </button>
                            </div>
                            {sisg?.primaryDependencia && (
                              <span style={{ fontSize: 10.5, color: '#475569' }}>
                                {sisg.primaryDependencia}
                                {sisg.primaryResponsable ? ` · ${sisg.primaryResponsable}` : ''}
                                {sisg.primaryTelefono ? ` · ${sisg.primaryTelefono}` : ''}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span style={{ fontSize: 11.5, color: '#be123c', fontWeight: 600 }}>Sin correo externo</span>
                        )}
                      </td>

                      <td style={{ padding: '10px 12px', verticalAlign: 'top' }}>
                        {reminders.length > 0 ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                            <span
                              style={{
                                alignSelf: 'flex-start',
                                fontSize: 10.5,
                                fontWeight: 800,
                                padding: '2px 7px',
                                borderRadius: 999,
                                backgroundColor: '#fef3c7',
                                color: '#92400e',
                              }}
                            >
                              🔔 {reminders.length} pendiente{reminders.length > 1 ? 's' : ''} ({reminders[0].fechaInicial || 'S/F'})
                            </span>
                            <div style={{ fontSize: 11.5, fontWeight: 700, color: '#1e293b' }}>{reminders[0].asunto}</div>
                            {reminders[0].observaciones && (
                              <div style={{ fontSize: 11, color: '#475569' }} title={reminders[0].observaciones}>
                                {reminders[0].observaciones.length > 90
                                  ? reminders[0].observaciones.slice(0, 90) + '…'
                                  : reminders[0].observaciones}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span style={{ fontSize: 11, color: '#94a3b8' }}>Sin pendientes (P)</span>
                        )}
                      </td>

                      <td style={{ padding: '10px 12px', textAlign: 'center', verticalAlign: 'middle' }}>
                        {item.sampleRecord && onSelectRecord && (
                          <button
                            type="button"
                            className="button button-xs button-secondary"
                            onClick={() => onSelectRecord(item.sampleRecord!)}
                            style={{ padding: '4px 8px', fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4 }}
                            title="Inspeccionar factura crítica"
                          >
                            <Eye size={12} />
                            <span>Ver</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
