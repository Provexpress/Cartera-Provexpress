import React, { useState, useMemo, useEffect } from 'react';
import {
  CalendarRange,
  CalendarClock,
  Calendar,
  CheckCircle2,
  TrendingDown,
  ArrowDownLeft,
  ArrowUpRight,
  Package,
  Search,
  Building2,
  Download,
  Zap,
  RefreshCw,
  X,
  Layers,
  Filter,
  Info,
  FileText,
  RotateCcw,
  CircleDollarSign,
  ArrowDownRight,
} from 'lucide-react';
import type { CarteraRecord, ReciboCajaRecord, AgeBucketKey } from '../types';
import {
  formatCompactCurrency,
  formatCurrency,
  formatNumber,
  formatPercent,
  isReciboSaldado,
  buildInvoiceTotalPaidMap,
  computeCarteraMetrics,
} from '../lib/carteraApi';
import {
  classifyReciboAgingBucket,
  computeDesmonteAgingBreakdown,
  formatCutoffShort,
  formatCutoffText,
  getAvailableCohortMonths,
} from '../lib/cohortMetrics';
import { LISTA_DIRECTORES } from '../lib/commercialDirectory';
import { AgingCards } from './AgingCards';
import { CarteraCharts } from './CarteraCharts';
import { CohortEvolutionChart } from './CohortEvolutionChart';
import { DesmonteAgingCard } from './DesmonteAgingCard';
import { MonthTimelineHeader } from './MonthTimelineHeader';

interface Props {
  records: CarteraRecord[];
  recibos: ReciboCajaRecord[];
  fechaBase?: string;
  selectedDirectorProp?: string;
  onSelectRecord?: (record: CarteraRecord) => void;
  onSync?: () => Promise<void>;
  isLoading?: boolean;
  onNavigateToEvolucion?: () => void;
  onViewFullTable?: () => void;
  onSelectDirector?: (dir: string | 'all') => void;
}

interface CohortPoint {
  cutoff: string;
  portfolioPending: number;
  portfolioCount: number;
  stillOpenPending: number;
  stillOpenCount: number;
  dailyWithdrawnPending: number;
  dailyWithdrawnCount: number;
  dailyNewInvoicesPending: number;
  dailyNewInvoicesCount: number;
  dailyNotasPending: number;
  dailyNotasCount: number;
  dailyNewPending: number;
  dailyNewCount: number;
  dailyDelta: number;
  dailyDeltaPct: number;
  isDeltaDown: boolean;
  initialPending: number;
  initialCount: number;
  withdrawnPending: number;
  withdrawnCount: number;
  recoveryPct: number;
  stillOpenPct: number;
}

export function GestionDiaADiaView({
  records,
  recibos,
  fechaBase = '2026-10-06',
  selectedDirectorProp,
  onSelectRecord,
  onSync,
  isLoading = false,
  onNavigateToEvolucion,
  onViewFullTable,
  onSelectDirector,
}: Props) {
  // ─── 1. CÁLCULO DE LA LÍNEA BASE INICIAL Y DESMONTE CORTE A CORTE ─────────
  // Todas las facturas cuya emisión fue <= fechaBase formaban la cartera al arrancar la gestión
  const initialBaseRecords = useMemo(() => {
    return records.filter((r) => {
      const emision = r.Fecha_Emision ? r.Fecha_Emision.split('T')[0] : '';
      return emision <= fechaBase;
    });
  }, [records, fechaBase]);

  // Recaudos de caja registrados desde la fecha base
  const recibosDesdeBase = useMemo(() => {
    return recibos.filter((rc) => {
      const fecha = rc.Fecha_Recaudo ? rc.Fecha_Recaudo.split('T')[0] : '';
      return fecha >= fechaBase;
    });
  }, [recibos, fechaBase]);

  // Facturas nuevas emitidas DESPUÉS de la fecha base
  const facturasNuevas = useMemo(() => {
    return records.filter((r) => {
      const emision = r.Fecha_Emision ? r.Fecha_Emision.split('T')[0] : '';
      return emision > fechaBase;
    });
  }, [records, fechaBase]);

  // Fecha de Hoy dinámica
  const todayStr = useMemo(() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }, []);

  // Criterio de fecha para recaudos: 'fecha_recibo' (día en que se elaboró en ERP) vs 'fecha_recaudo' (día que entró al banco)
  const [reciboDateCriterion, setReciboDateCriterion] = useState<'fecha_recibo' | 'fecha_recaudo'>('fecha_recibo');

  // Fechas únicas de corte desde la base (ej. 2026-10-06, 2026-10-07, 2026-10-08...)
  const cohortDates = useMemo(() => {
    const datesSet = new Set<string>();
    datesSet.add(fechaBase);
    datesSet.add(todayStr); // Hoy siempre presente en el seguimiento activo

    // Agregar fechas de recaudos según perspectiva seleccionada
    recibosDesdeBase.forEach((rc) => {
      const f = reciboDateCriterion === 'fecha_recibo'
        ? (rc.Fecha_Recibo || (rc.Fecha_Recaudo ? rc.Fecha_Recaudo.split('T')[0] : ''))
        : (rc.Fecha_Recaudo ? rc.Fecha_Recaudo.split('T')[0] : '');
      if (f && f >= fechaBase) datesSet.add(f);
    });

    // Agregar fechas de nuevas facturas
    facturasNuevas.forEach((r) => {
      const f = r.Fecha_Emision ? r.Fecha_Emision.split('T')[0] : '';
      if (f && f >= fechaBase) datesSet.add(f);
    });

    return Array.from(datesSet).sort();
  }, [fechaBase, todayStr, recibosDesdeBase, facturasNuevas, reciboDateCriterion]);

  // Corte más reciente (ej. hoy)
  const latestCutoffDate = cohortDates.length ? cohortDates[cohortDates.length - 1] : todayStr;

  // Estado de controles de Desmonte y Gráfica (inicia en el corte de Hoy)
  const [selectedCutoff, setSelectedCutoff] = useState<string>(latestCutoffDate);
  const [isDayCardsExpanded, setIsDayCardsExpanded] = useState<boolean>(false);
  const [desmonteAgingScope, setDesmonteAgingScope] = useState<'acumulado' | 'dia'>('acumulado');
  const [selectedCardsMonth, setSelectedCardsMonth] = useState<string>(() => latestCutoffDate.slice(0, 7));
  const [isExportingExcel, setIsExportingExcel] = useState(false);

  // Mantener actualizado al corte más reciente si cohortDates cambia
  useEffect(() => {
    if (latestCutoffDate && selectedCutoff === fechaBase && latestCutoffDate !== fechaBase) {
      setSelectedCutoff(latestCutoffDate);
    }
  }, [latestCutoffDate, selectedCutoff, fechaBase]);

  useEffect(() => {
    if (selectedCutoff) {
      setSelectedCardsMonth(selectedCutoff.slice(0, 7));
    }
  }, [selectedCutoff]);

  // Estado del Monitor Operativo En Vivo (¿Qué Salió y Qué Entró?)
  // Por defecto 'entrantes' para que inmediatamente se vea lo nuevo generado hoy
  const [activeTab, setActiveTab] = useState<'entrantes' | 'salientes' | 'vivas'>('entrantes');
  const [selectedDirector, setSelectedDirector] = useState<string>(
    selectedDirectorProp && selectedDirectorProp !== 'all' ? selectedDirectorProp : 'Todos'
  );
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedDesmonteAging, setSelectedDesmonteAging] = useState<string>('all');
  const [selectedActiveAging, setSelectedActiveAging] = useState<AgeBucketKey | 'CRITICO_30' | 'all'>('all');

  useEffect(() => {
    if (selectedDirectorProp) {
      setSelectedDirector(selectedDirectorProp !== 'all' ? selectedDirectorProp : 'Todos');
    }
  }, [selectedDirectorProp]);

  // Construcción de la Serie Cronológica de la Cartera Viva Día a Día
  const cohortSeries: CohortPoint[] = useMemo(() => {
    if (!cohortDates.length) return [];

    // Total de recaudos aplicados desde la base
    const totalRecaudadoBase = recibosDesdeBase.reduce((sum, rc) => sum + rc.Valor_Pagado, 0);
    const totalOpenPendingInitialBase = initialBaseRecords.reduce((sum, r) => sum + r.Valor_Saldo, 0);

    // Saldo inicial estimado al arranque del corte base
    const initialPending = totalOpenPendingInitialBase + totalRecaudadoBase;
    const initialCount = initialBaseRecords.length + recibosDesdeBase.length;

    let accumulatedWithdrawn = 0;
    let accumulatedWithdrawnCount = 0;
    let prevPortfolioPending = 0;

    return cohortDates.map((cutoff, idx) => {
      // Documentos con emisión <= cutoff
      const activeRecordsAtCutoff = records.filter((r) => {
        const emision = r.Fecha_Emision ? r.Fecha_Emision.split('T')[0] : '';
        return emision <= cutoff;
      });

      // Recaudos posteriores a este corte (dinero que en la fecha 'cutoff' todavía estaba pendiente)
      const recibosAfterCutoff = recibos.filter((rc) => {
        const f = reciboDateCriterion === 'fecha_recibo'
          ? (rc.Fecha_Recibo || (rc.Fecha_Recaudo ? rc.Fecha_Recaudo.split('T')[0] : ''))
          : (rc.Fecha_Recaudo ? rc.Fecha_Recaudo.split('T')[0] : '');
        return f > cutoff;
      });

      // Saldo vivo total de la cartera al cierre de esta fecha
      const portfolioPending =
        activeRecordsAtCutoff.reduce((sum, r) => sum + r.Valor_Saldo, 0) +
        recibosAfterCutoff.reduce((sum, rc) => sum + rc.Valor_Pagado, 0);

      const portfolioCount = activeRecordsAtCutoff.length + recibosAfterCutoff.length;

      // Movimientos específicos de este día:
      // 1. Recaudos que salieron este día
      const dayRecibos = recibosDesdeBase.filter((rc) => {
        const f = reciboDateCriterion === 'fecha_recibo'
          ? (rc.Fecha_Recibo || (rc.Fecha_Recaudo ? rc.Fecha_Recaudo.split('T')[0] : ''))
          : (rc.Fecha_Recaudo ? rc.Fecha_Recaudo.split('T')[0] : '');
        return f === cutoff;
      });
      const dailyWithdrawnPending = dayRecibos.reduce((sum, rc) => sum + rc.Valor_Pagado, 0);
      const dailyWithdrawnCount = dayRecibos.length;

      accumulatedWithdrawn += dailyWithdrawnPending;
      accumulatedWithdrawnCount += dailyWithdrawnCount;

      // 2. Facturas nuevas que entraron este día (saldo positivo) y Notas Crédito (saldo negativo)
      const dayRecords = records.filter((r) => {
        const f = r.Fecha_Emision ? r.Fecha_Emision.split('T')[0] : '';
        return f === cutoff;
      });
      const dayFacturas = dayRecords.filter((r) => r.Valor_Saldo > 0);
      const dayNotas = dayRecords.filter((r) => r.Valor_Saldo < 0);

      const dailyNewInvoicesPending = dayFacturas.reduce((sum, r) => sum + r.Valor_Saldo, 0);
      const dailyNewInvoicesCount = dayFacturas.length;

      const dailyNotasPending = dayNotas.reduce((sum, r) => sum + r.Valor_Saldo, 0);
      const dailyNotasCount = dayNotas.length;

      const dailyNewPending = dailyNewInvoicesPending + dailyNotasPending;
      const dailyNewCount = dailyNewInvoicesCount + dailyNotasCount;

      // Variación neta respecto al saldo del día anterior
      const dailyDelta = idx === 0 ? 0 : portfolioPending - prevPortfolioPending;
      const dailyDeltaPct = prevPortfolioPending > 0 ? Math.abs(dailyDelta) / prevPortfolioPending : 0;
      const isDeltaDown = dailyDelta < 0;

      const recoveryPct = initialPending > 0 ? accumulatedWithdrawn / initialPending : 0;
      const stillOpenPct = initialPending > 0 ? portfolioPending / initialPending : 0;

      prevPortfolioPending = portfolioPending;

      return {
        cutoff,
        portfolioPending,
        portfolioCount,
        stillOpenPending: portfolioPending,
        stillOpenCount: portfolioCount,
        dailyWithdrawnPending,
        dailyWithdrawnCount,
        dailyNewInvoicesPending,
        dailyNewInvoicesCount,
        dailyNotasPending,
        dailyNotasCount,
        dailyNewPending,
        dailyNewCount,
        dailyDelta,
        dailyDeltaPct,
        isDeltaDown,
        initialPending,
        initialCount,
        withdrawnPending: accumulatedWithdrawn,
        withdrawnCount: accumulatedWithdrawnCount,
        recoveryPct,
        stillOpenPct,
      };
    });
  }, [cohortDates, records, recibos, recibosDesdeBase, initialBaseRecords, reciboDateCriterion]);

  const initialPoint: CohortPoint = cohortSeries[0] || {
    cutoff: fechaBase,
    portfolioPending: 0,
    portfolioCount: 0,
    stillOpenPending: 0,
    stillOpenCount: 0,
    dailyWithdrawnPending: 0,
    dailyWithdrawnCount: 0,
    dailyNewInvoicesPending: 0,
    dailyNewInvoicesCount: 0,
    dailyNotasPending: 0,
    dailyNotasCount: 0,
    dailyNewPending: 0,
    dailyNewCount: 0,
    dailyDelta: 0,
    dailyDeltaPct: 0,
    isDeltaDown: false,
    initialPending: 0,
    initialCount: 0,
    withdrawnPending: 0,
    withdrawnCount: 0,
    recoveryPct: 0,
    stillOpenPct: 1,
  };

  const latestPoint = cohortSeries[cohortSeries.length - 1] || initialPoint;

  const selectedPoint = useMemo(() => {
    return cohortSeries.find((pt) => pt.cutoff === selectedCutoff) || latestPoint;
  }, [cohortSeries, selectedCutoff, latestPoint]);

  // ─── 2. MONITOR OPERATIVO EN VIVO: ¿QUÉ SALIÓ Y QUÉ ENTRÓ? ────────────────
  const invoiceTotalPaidMap = useMemo(() => buildInvoiceTotalPaidMap(recibos || []), [recibos]);

  // Modo de filtro: 'dia' (solo el día seleccionado) o 'acumulado' (todo desde la base)
  const [filterMode, setFilterMode] = useState<'dia' | 'acumulado'>('dia');

  // Salientes: Recibos de caja según filterMode y corte seleccionado
  const salientesList = useMemo(() => {
    if (filterMode === 'acumulado') return recibosDesdeBase;
    return recibosDesdeBase.filter((rc) => {
      const f = reciboDateCriterion === 'fecha_recibo'
        ? (rc.Fecha_Recibo || (rc.Fecha_Recaudo ? rc.Fecha_Recaudo.split('T')[0] : ''))
        : (rc.Fecha_Recaudo ? rc.Fecha_Recaudo.split('T')[0] : '');
      return f === selectedCutoff;
    });
  }, [recibosDesdeBase, filterMode, selectedCutoff, reciboDateCriterion]);

  // Entrantes: Nuevas facturas emitidas según filterMode y corte seleccionado
  const entrantesList = useMemo(() => {
    if (filterMode === 'acumulado') return facturasNuevas;
    return facturasNuevas.filter((r) => {
      const f = r.Fecha_Emision ? r.Fecha_Emision.split('T')[0] : '';
      return f === selectedCutoff;
    });
  }, [facturasNuevas, filterMode, selectedCutoff]);

  // Vivas: Todas las facturas actualmente pendientes en cartera
  const vivasList = records;

  // Desglose de entrantes: Facturas de venta (saldo > 0) vs Notas Crédito (saldo < 0)
  const entrantesFacturas = useMemo(
    () => entrantesList.filter((r) => r.Valor_Saldo > 0),
    [entrantesList]
  );
  const entrantesNotas = useMemo(
    () => entrantesList.filter((r) => r.Valor_Saldo < 0),
    [entrantesList]
  );

  const totalSalientesValor = useMemo(
    () => salientesList.reduce((sum, rc) => sum + rc.Valor_Pagado, 0),
    [salientesList]
  );
  const totalFacturasValor = useMemo(
    () => entrantesFacturas.reduce((sum, r) => sum + r.Valor_Saldo, 0),
    [entrantesFacturas]
  );
  const totalNotasValor = useMemo(
    () => entrantesNotas.reduce((sum, r) => sum + r.Valor_Saldo, 0),
    [entrantesNotas]
  );
  const totalEntrantesNeto = useMemo(
    () => totalFacturasValor + totalNotasValor,
    [totalFacturasValor, totalNotasValor]
  );
  const totalEntrantesValor = totalEntrantesNeto;

  const totalVivasValor = useMemo(
    () => vivasList.reduce((sum, r) => sum + r.Valor_Saldo, 0),
    [vivasList]
  );

  const netDifference = useMemo(
    () => totalEntrantesNeto - totalSalientesValor,
    [totalEntrantesNeto, totalSalientesValor]
  );

  const uniqueVivasClients = useMemo(() => {
    const set = new Set<string>();
    vivasList.forEach((r) => set.add(r.Identificacion || r.Empresa));
    return set.size;
  }, [vivasList]);

  // Métricas completas de edades y agrupaciones de la cartera viva en tiempo real
  const activeMetrics = useMemo(() => {
    const listForMetrics = selectedDirector !== 'Todos'
      ? vivasList.filter((r) => (r.directorNombre || '') === selectedDirector)
      : vivasList;
    return computeCarteraMetrics(listForMetrics);
  }, [vivasList, selectedDirector]);

  // Meses disponibles en el timeline (agrupación limpia en lugar de 58 tarjetas sueltas)
  const availableMonths = useMemo(() => getAvailableCohortMonths(cohortSeries), [cohortSeries]);
  const activeMonthSeries = useMemo(() => {
    const key = selectedCardsMonth || latestCutoffDate.slice(0, 7);
    return cohortSeries.filter((pt) => pt.cutoff.slice(0, 7) === key).reverse();
  }, [cohortSeries, selectedCardsMonth, latestCutoffDate]);

  // ─── DESMONTE POR EDADES (COMPOSICIÓN DEL TOTAL QUE HA BAJADO) ───
  // Usa el servicio de dominio puro (SOLID / SRP) y por defecto muestra el acumulado base
  // para coincidir siempre con el KPI superior ("Total Dinero que ha Bajado").
  const desmonteAgingBreakdown = useMemo(() => {
    const dayOnlyRecibos = recibosDesdeBase.filter((rc) => {
      const f = reciboDateCriterion === 'fecha_recibo'
        ? (rc.Fecha_Recibo || (rc.Fecha_Recaudo ? rc.Fecha_Recaudo.split('T')[0] : ''))
        : (rc.Fecha_Recaudo ? rc.Fecha_Recaudo.split('T')[0] : '');
      return f === selectedCutoff;
    });
    const targetRecibos = desmonteAgingScope === 'acumulado' ? recibosDesdeBase : dayOnlyRecibos;
    return computeDesmonteAgingBreakdown(targetRecibos, records);
  }, [records, recibosDesdeBase, desmonteAgingScope, selectedCutoff, reciboDateCriterion]);

  // Lista de Directores para el filtro
  const directorsList = useMemo(() => {
    const set = new Set<string>();
    LISTA_DIRECTORES.forEach((d) => set.add(d.nombre));
    return ['Todos', ...Array.from(set).sort()];
  }, []);

  // Lista activa según pestaña y filtros
  const currentList = useMemo(() => {
    let list: any[] =
      activeTab === 'salientes'
        ? salientesList
        : activeTab === 'entrantes'
        ? entrantesList
        : vivasList;

    if (selectedDirector !== 'Todos') {
      list = list.filter((item) => (item.directorNombre || '') === selectedDirector);
    }

    // Filtro por edad de desmonte cuando se revisan recibos salientes (usando clasificador único SOLID)
    if (activeTab === 'salientes' && selectedDesmonteAging !== 'all') {
      const invMap = new Map<string, CarteraRecord>();
      records.forEach((r) => {
        invMap.set(`${r.Prefijo}-${r.Numero}`.toUpperCase().trim(), r);
      });
      list = list.filter((rc: ReciboCajaRecord) => classifyReciboAgingBucket(rc, invMap) === selectedDesmonteAging);
    }

    // Filtro por edad de cartera viva seleccionada
    if (activeTab === 'vivas' && selectedActiveAging !== 'all') {
      if (selectedActiveAging === 'CRITICO_30') {
        list = (list as CarteraRecord[]).filter((r) => r.categoriaEdad !== 'CORRIENTE' && r.categoriaEdad !== '1_30');
      } else {
        list = (list as CarteraRecord[]).filter((r) => r.categoriaEdad === selectedActiveAging);
      }
    }

    if (!searchTerm.trim()) return list;
    const q = searchTerm.toLowerCase().trim();

    if (activeTab === 'salientes') {
      return (list as ReciboCajaRecord[]).filter(
        (rc) =>
          rc.Empresa?.toLowerCase().includes(q) ||
          rc.Identificacion?.includes(q) ||
          String(rc.Numero_FacturaVenta).includes(q) ||
          String(rc.Numero_ReciboCaja).includes(q) ||
          rc.Nombre_Empleado?.toLowerCase().includes(q) ||
          rc.directorNombre?.toLowerCase().includes(q)
      );
    }

    return (list as CarteraRecord[]).filter(
      (r) =>
        r.Empresa?.toLowerCase().includes(q) ||
        r.Identificacion?.includes(q) ||
        String(r.Numero).includes(q) ||
        r.Prefijo?.toLowerCase().includes(q) ||
        r.Nombre_Empleado?.toLowerCase().includes(q) ||
        r.directorNombre?.toLowerCase().includes(q)
    );
  }, [activeTab, salientesList, entrantesList, vivasList, selectedDirector, selectedDesmonteAging, selectedActiveAging, searchTerm, records]);

  // Exportar a Excel con formato y estética de Remisiones
  const handleExportExcel = async () => {
    try {
      setIsExportingExcel(true);
      const { generateGestionDiaADiaExcel, downloadBufferAsFile } = await import('../lib/excelGenerator');
      const { buffer, filename } = await generateGestionDiaADiaExcel(activeTab, currentList);
      downloadBufferAsFile(buffer, filename);
    } catch (err) {
      console.error('Error exportando Excel:', err);
      alert('Error al generar Excel.');
    } finally {
      setIsExportingExcel(false);
    }
  };

  return (
    <div className="gestion-view-container" style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      {/* ─── BANNER SUPERIOR INFORMATIVO DEL PROCESO OPERATIVO (DÍA A DÍA) ─── */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 16,
          padding: '16px 22px',
          background: 'linear-gradient(135deg, #F0FDF4 0%, #EFF6FF 100%)',
          border: '1.5px solid #86EFAC',
          borderRadius: 16,
          boxShadow: '0 2px 10px rgba(34, 197, 94, 0.08)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div
            style={{
              width: 44,
              height: 44,
              borderRadius: 12,
              backgroundColor: '#16A34A',
              color: '#FFFFFF',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 4px 12px rgba(22, 163, 74, 0.35)',
            }}
          >
            <CalendarRange size={22} />
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="evolution-chip latest" style={{ fontSize: 11, padding: '2px 8px' }}>
                Proceso Diario Activo
              </span>
              <strong style={{ fontSize: 16, color: '#166534' }}>
                Gestión Operativa del Proceso (Seguimiento Día a Día)
              </strong>
            </div>
            <p style={{ margin: '3px 0 0', fontSize: 13, color: '#15803D' }}>
              Base inicial de partida al 06/10: <strong>{formatNumber(initialBaseRecords.length)} facturas</strong> ({formatCurrency(initialBaseRecords.reduce((s, r) => s + r.Valor_Saldo, 0))}). Movimientos del día a día: facturas recaudadas por Recibos de Caja y nuevas emisiones.
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div className="filter-date-badge">
            <span className="filter-date-label">Fecha activa:</span>
            <strong className="filter-date-val">{formatCutoffText(selectedCutoff)}</strong>
            {selectedCutoff === latestCutoffDate ? (
              <span className="filter-status-tag current">Al día</span>
            ) : (
              <button
                type="button"
                className="filter-return-today-btn"
                onClick={() => setSelectedCutoff(latestCutoffDate)}
                title="Volver a la fecha actual más reciente"
              >
                <RotateCcw size={12} /> Volver a hoy ({formatCutoffShort(latestCutoffDate)})
              </button>
            )}
          </div>

          {onNavigateToEvolucion && (
            <button
              type="button"
              className="button button-sm button-secondary"
              onClick={onNavigateToEvolucion}
              style={{
                backgroundColor: '#FAF5FF',
                borderColor: '#D8B4FE',
                color: '#7E22CE',
                fontWeight: 700,
              }}
              title="Ver desmonte exclusivo de la cohorte recibida al 06/10"
            >
              <TrendingDown size={14} />
              <span>Ver Desmonte en Evolución (Base 06/10) →</span>
            </button>
          )}
        </div>
      </div>

      {/* ─── SECCIÓN 1: SEGUIMIENTO CRONOLÓGICO DEL DESMONTE DE LA BASE INICIAL ─── */}
      <div className="management-daily-history-card">
        <div className="management-table-header">
          <div>
            <div className="evolution-tag purple">
              <CalendarRange size={13} />
              <span>Desmonte de la Base Inicial Día a Día</span>
            </div>
            <h3 style={{ margin: '4px 0 2px', fontSize: 18, fontWeight: 800 }}>
              Seguimiento Cronológico del Desmonte ({formatCutoffText(fechaBase)})
            </h3>
            <small style={{ color: '#6e6e73', fontSize: 12 }}>
              Evolución corte a corte de las facturas entregadas inicialmente: saldo restante y facturas recaudadas por recibos de caja.
            </small>
          </div>

          <div className="mgmt-header-actions-row">
            <div className="mgmt-legend-row">
              <span className="mgmt-legend-item favorable-legend">▼ Saldo bajó ese día (Recaudado)</span>
              <span className="mgmt-legend-item blue-legend">Saldo restante</span>
            </div>

            <button
              type="button"
              className="btn-download-excel"
              onClick={handleExportExcel}
              disabled={isExportingExcel || latestPoint.withdrawnCount === 0}
              title="Descargar Excel con detalle de facturas recaudadas"
            >
              <Download size={14} />
              <span>
                {isExportingExcel
                  ? 'Generando...'
                  : `Descargar Excel de Recaudos (${formatNumber(latestPoint.withdrawnCount)})`}
              </span>
            </button>
          </div>
        </div>

        {/* 1.1 Tarjetas de Resumen del Desmonte (Estilo Exacto Remisiones) */}
        <div className="timeline-summary-cards">
          {/* Tarjeta 1: Total Dinero que ha Bajado */}
          <div className="timeline-summary-card tone-green">
            <div className="timeline-summary-top">
              <span className="timeline-summary-label">Total Dinero que ha Bajado</span>
              <span className="cohort-kpi-badge green">Recaudado</span>
            </div>
            <strong className="timeline-summary-value text-green">
              ▼ -{formatCurrency(latestPoint.withdrawnPending)}
            </strong>
            <span className="timeline-summary-sub">
              <strong>{formatPercent(latestPoint.recoveryPct * 100)}</strong> recuperado de la base inicial
            </span>
          </div>

          {/* Tarjeta 2: Total Facturas Recaudadas */}
          <div className="timeline-summary-card tone-green">
            <div className="timeline-summary-top">
              <span className="timeline-summary-label">Total Facturas Recaudadas</span>
              <span className="cohort-kpi-badge green">Saldadas</span>
            </div>
            <strong className="timeline-summary-value text-green">
              ▼ -{formatNumber(latestPoint.withdrawnCount)} facturas
            </strong>
            <span className="timeline-summary-sub">
              <strong>
                {formatPercent(
                  initialPoint.initialCount > 0
                    ? (latestPoint.withdrawnCount / initialPoint.initialCount) * 100
                    : 0
                )}
              </strong>{' '}
              de las facturas iniciales saldadas por recaudo
            </span>
          </div>

          {/* Tarjeta 3: Saldo Restante de la Base */}
          <div className="timeline-summary-card tone-blue">
            <div className="timeline-summary-top">
              <span className="timeline-summary-label">Saldo Restante de la Base</span>
              <span className="cohort-kpi-badge purple">Pendiente</span>
            </div>
            <strong className="timeline-summary-value text-blue">
              {formatCurrency(latestPoint.stillOpenPending)}
            </strong>
            <span className="timeline-summary-sub">
              <strong>{formatNumber(latestPoint.stillOpenCount)} facturas</strong> aún abiertas de la base inicial
            </span>
          </div>
        </div>

        {/* 1.15 COMPOSICIÓN DEL DESMONTE POR EDADES (COMPONENTE REUTILIZABLE SOLID) */}
        <DesmonteAgingCard
          breakdown={desmonteAgingBreakdown}
          scope={desmonteAgingScope}
          onChangeScope={(sc) => setDesmonteAgingScope(sc)}
          selectedCutoff={selectedCutoff}
          selectedAgingKey={selectedDesmonteAging}
          onSelectAgingKey={(key) => {
            setSelectedDesmonteAging(key);
            if (key !== 'all') {
              setActiveTab('salientes');
              if (desmonteAgingScope === 'acumulado') {
                setFilterMode('acumulado');
              }
            }
          }}
        />

        {/* 1.2 GRÁFICA DE EVOLUCIÓN CON GRANULARIDAD MES / SEMANA / 15D / DIARIO POR MES */}
        <CohortEvolutionChart
          series={cohortSeries}
          selectedCutoff={selectedCutoff}
          onSelectCutoff={setSelectedCutoff}
          title="Evolución Gráfica del Desmonte Corte a Corte"
        />

        {/* 1.3 TARJETAS DE SEGUIMIENTO AGRUPADAS POR MES CON SCROLL ACOTADO */}
        <MonthTimelineHeader
          months={availableMonths}
          selectedMonthKey={selectedCardsMonth}
          onSelectMonth={(monthKey, latestInMonth) => {
            setSelectedCardsMonth(monthKey);
            setSelectedCutoff(latestInMonth);
            setIsDayCardsExpanded(true);
          }}
          totalDatesCount={cohortSeries.length}
          visibleMonthCount={activeMonthSeries.length}
          selectedCutoff={selectedCutoff}
          isExpanded={isDayCardsExpanded}
          onToggleExpanded={() => setIsDayCardsExpanded((v) => !v)}
        />

        <div className={`mgmt-day-cards-list ${isDayCardsExpanded ? 'mgmt-day-cards-scroll custom-scroll' : ''}`}>
          {(isDayCardsExpanded
            ? activeMonthSeries
            : cohortSeries.filter((pt) => pt.cutoff === selectedCutoff).length > 0
              ? cohortSeries.filter((pt) => pt.cutoff === selectedCutoff)
              : cohortSeries.slice(-1)
          ).map((pt) => {
            const isSelected = pt.cutoff === selectedCutoff;
            const isInitial = pt.cutoff === initialPoint.cutoff;
            const isLatest = pt.cutoff === latestCutoffDate;
            const dailyWithdrawn = pt.dailyWithdrawnPending || 0;
            const dailyCount = pt.dailyWithdrawnCount || 0;
            const tone = isInitial ? 'base' : pt.isDeltaDown ? 'favorable' : pt.dailyDelta > 0 ? 'alert' : 'neutral';

            return (
              <div
                key={pt.cutoff}
                className={`mgmt-day-card desmonte-card tone-${tone} ${isSelected ? 'selected' : ''}`}
                onClick={() => setSelectedCutoff(pt.cutoff)}
                role="button"
                tabIndex={0}
                title={`Ver gestión al ${formatCutoffText(pt.cutoff)}`}
              >
                {/* Cabecera: Fecha a la izquierda y Balance / Variación del día a la derecha */}
                <div className="mgmt-day-card-header">
                  <div className="mgmt-day-card-date">
                    <strong>{formatCutoffText(pt.cutoff)}</strong>
                    <div className="mgmt-day-chips">
                      {isSelected && <span className="evolution-chip active">Activo</span>}
                      {isInitial && <span className="evolution-chip initial">Base inicial</span>}
                      {isLatest && !isSelected && <span className="evolution-chip latest">Hoy</span>}
                    </div>
                  </div>

                  <div className={`mgmt-day-card-balance tone-${tone}`}>
                    {isInitial ? (
                      <div className="mgmt-balance-body">
                        <strong className="mgmt-balance-amount">$ 0</strong>
                        <small className="mgmt-balance-pct">Línea base</small>
                      </div>
                    ) : pt.isDeltaDown ? (
                      <>
                        <span className="mgmt-balance-icon down-icon">▼</span>
                        <div className="mgmt-balance-body">
                          <strong className="mgmt-balance-amount">
                            -{formatCurrency(Math.abs(pt.dailyDelta))}
                          </strong>
                          <small className="mgmt-balance-pct">
                            Bajó {formatPercent((pt.dailyDeltaPct || 0) * 100)} ese día
                          </small>
                        </div>
                      </>
                    ) : pt.dailyDelta > 0 ? (
                      <>
                        <span className="mgmt-balance-icon up-icon" style={{ color: '#ea580c' }}>▲</span>
                        <div className="mgmt-balance-body">
                          <strong className="mgmt-balance-amount" style={{ color: '#ea580c' }}>
                            +{formatCurrency(pt.dailyDelta)}
                          </strong>
                          <small className="mgmt-balance-pct">
                            Subió {formatPercent((pt.dailyDeltaPct || 0) * 100)} ese día
                          </small>
                        </div>
                      </>
                    ) : (
                      <div className="mgmt-balance-body">
                        <strong className="mgmt-balance-amount">$ 0</strong>
                        <small className="mgmt-balance-pct">Sin variación</small>
                      </div>
                    )}
                  </div>
                </div>

                {/* Métricas clave en rejilla responsiva auto-ajustable */}
                <div className="mgmt-day-card-metrics">
                  <div className="mgmt-day-card-metric-cell">
                    <small className="mgmt-day-card-sublabel">Saldo total cartera</small>
                    <strong className="mgmt-day-card-money">{formatCurrency(pt.portfolioPending)}</strong>
                    <small className="text-muted">{formatNumber(pt.portfolioCount)} facturas abiertas</small>
                  </div>

                  <div className="mgmt-day-card-metric-cell">
                    <small className="mgmt-day-card-sublabel">⬇ Salieron (Recaudos)</small>
                    {isInitial ? (
                      <span className="text-muted" style={{ fontSize: '11px' }}>Base de partida</span>
                    ) : dailyCount > 0 ? (
                      <>
                        <strong className="mgmt-flow-out">-{formatNumber(dailyCount)} facturas</strong>
                        <small style={{ color: '#15803d', fontSize: '10px', fontWeight: 650 }}>
                          -{formatCurrency(dailyWithdrawn)}
                        </small>
                      </>
                    ) : (
                      <span className="text-muted" style={{ fontSize: '11px' }}>
                        {pt.cutoff === todayStr ? 'Recaudos en proceso de asentar' : '0 salidas'}
                      </span>
                    )}
                  </div>

                  {!isInitial && (
                    <div className="mgmt-day-card-metric-cell">
                      <small className="mgmt-day-card-sublabel">⬆ Entraron (Emisiones)</small>
                      {(pt.dailyNewInvoicesCount || 0) > 0 || (pt.dailyNotasCount || 0) > 0 ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                          {(pt.dailyNewInvoicesCount || 0) > 0 && (
                            <div>
                              <strong style={{ color: '#2563EB', fontSize: '11.5px' }}>
                                +{formatNumber(pt.dailyNewInvoicesCount)} fact.
                              </strong>
                              <small style={{ color: '#1D4ED8', fontSize: '10px', fontWeight: 650, marginLeft: 4 }}>
                                +{formatCompactCurrency(pt.dailyNewInvoicesPending)}
                              </small>
                            </div>
                          )}
                          {(pt.dailyNotasCount || 0) > 0 && (
                            <div>
                              <strong style={{ color: '#DC2626', fontSize: '11.5px' }}>
                                {formatNumber(pt.dailyNotasCount)} NC
                              </strong>
                              <small style={{ color: '#B91C1C', fontSize: '10px', fontWeight: 650, marginLeft: 4 }}>
                                {formatCompactCurrency(pt.dailyNotasPending)}
                              </small>
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-muted" style={{ fontSize: '11px' }}>Sin emisiones</span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ─── SECCIÓN 2: MONITOR OPERATIVO EN VIVO (¿QUÉ SALIÓ Y QUÉ ENTRÓ?) ─── */}
      <div className="live-monitor-container" style={{ padding: 0 }}>
        {/* 2.1 Header en Vivo */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 16,
            marginBottom: 16,
            padding: '18px 24px',
            background: 'linear-gradient(135deg, #0F172A 0%, #1E293B 100%)',
            borderRadius: 16,
            color: '#FFFFFF',
            boxShadow: '0 4px 20px -2px rgba(15, 23, 42, 0.25)',
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  backgroundColor: '#22C55E',
                  boxShadow: '0 0 8px #22C55E',
                }}
              />
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  color: '#4ADE80',
                  textTransform: 'uppercase',
                  letterSpacing: '0.04em',
                }}
              >
                En Vivo ERP
              </span>
              <span style={{ fontSize: 13, color: '#94A3B8', marginLeft: 6 }}>
                Base de control activa: <strong style={{ color: '#F8FAFC' }}>{formatCutoffText(fechaBase)}</strong>
              </span>
            </div>
            <h2 style={{ fontSize: 20, fontWeight: 800, margin: 0, color: '#FFFFFF' }}>
              Movimientos en Tiempo Real · ¿Qué Salió y Qué Entró?
            </h2>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <div className="filter-date-badge" style={{ backgroundColor: '#1E293B', borderColor: '#334155', color: '#F8FAFC' }}>
              <span className="filter-date-label" style={{ color: '#94A3B8' }}>Fecha activa:</span>
              <strong className="filter-date-val" style={{ color: '#FFFFFF' }}>{formatCutoffText(selectedCutoff)}</strong>
              {selectedCutoff === latestCutoffDate ? (
                <span className="filter-status-tag current">Al día</span>
              ) : (
                <button
                  type="button"
                  className="filter-return-today-btn"
                  onClick={() => setSelectedCutoff(latestCutoffDate)}
                  title="Volver a la fecha actual más reciente"
                >
                  <RotateCcw size={12} /> Volver a hoy ({formatCutoffShort(latestCutoffDate)})
                </button>
              )}
            </div>

            {onSync && (
              <button
                onClick={onSync}
                disabled={isLoading}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '10px 20px',
                  backgroundColor: '#2563EB',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: 10,
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: isLoading ? 'not-allowed' : 'pointer',
                  boxShadow: '0 4px 12px rgba(37, 99, 235, 0.35)',
                  transition: 'all 0.2s ease',
                  opacity: isLoading ? 0.7 : 1,
                }}
              >
                <RefreshCw size={16} className={isLoading ? 'spin-animation' : ''} />
                {isLoading ? 'Consultando ERP...' : 'Consultar ERP en Vivo Ahora'}
              </button>
            )}
          </div>
        </div>
        {/* Banner Informativo de Situación Operativa del Corte Seleccionado */}
        <div
          style={{
            display: 'flex',
            gap: 14,
            alignItems: 'flex-start',
            padding: '16px 20px',
            backgroundColor: '#F8FAFC',
            borderRadius: 14,
            border: '1.5px solid #CBD5E1',
            marginBottom: 20,
            boxShadow: '0 2px 8px rgba(0,0,0,0.03)',
          }}
        >
          <div
            style={{
              width: 36,
              height: 36,
              borderRadius: 10,
              backgroundColor: '#EFF6FF',
              color: '#2563EB',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              marginTop: 2,
            }}
          >
            <Info size={20} />
          </div>
          <div style={{ flex: 1, fontSize: 13, lineHeight: '1.55', color: '#334155' }}>
            <strong style={{ color: '#0F172A', fontSize: 14, display: 'block', marginBottom: 4 }}>
              Estado Operativo en Tiempo Real · {selectedCutoff === todayStr ? 'Jornada de Hoy' : 'Corte Seleccionado'} ({formatCutoffText(selectedCutoff)})
            </strong>
            <div>
              • <strong>🔵 Nuevas Facturas Emitidas:</strong> En la fecha {formatCutoffText(selectedCutoff)} se {entrantesFacturas.length === 1 ? 'registra' : 'registran'} <strong>{entrantesFacturas.length} {entrantesFacturas.length === 1 ? 'nueva factura' : 'nuevas facturas'}</strong> por un valor de <strong>+{formatCurrency(totalFacturasValor)}</strong> en el ERP.<br />
              {entrantesNotas.length > 0 && (
                <>
                  • <strong>🟠 Notas Crédito / Ajustes:</strong> Se {entrantesNotas.length === 1 ? 'registra' : 'registran'} <strong>{entrantesNotas.length} {entrantesNotas.length === 1 ? 'nota crédito' : 'notas crédito'}</strong> por un valor de <strong>{formatCurrency(totalNotasValor)}</strong> (disminuyen cartera).<br />
                </>
              )}
              • <strong>🟢 Recibos de Caja:</strong> Se registran <strong>{salientesList.length} facturas recaudadas</strong> por <strong>{formatCurrency(totalSalientesValor)}</strong>.
              {selectedCutoff === todayStr && salientesList.length === 0 && (
                <span> (Los recibos emitidos hoy en caja/tesorería permanecen en lote preliminar en Siesa y se reflejarán al momento del cierre diario).</span>
              )}
            </div>
          </div>
        </div>

        {/* 2.2 Tarjetas de Gestión Operativa (Estilo Exacto a Remisiones) */}
        <div className="management-kpis-grid" style={{ marginBottom: 20 }}>
          {/* Tarjeta 1: Saldo Pendiente Total */}
          <div
            className={`mgmt-kpi-item ${activeTab === 'vivas' ? 'favorable' : ''}`}
            role="button"
            tabIndex={0}
            onClick={() => setActiveTab('vivas')}
            title="Ver todas las facturas abiertas de la cartera"
          >
            <div className="mgmt-kpi-top">
              <span className="mgmt-kpi-label">Saldo Pendiente Total</span>
              <span className="mgmt-kpi-badge blue">Día Actual</span>
            </div>
            <strong className="mgmt-kpi-value">{formatCurrency(totalVivasValor)}</strong>
            <div className="mgmt-kpi-foot">
              <CircleDollarSign size={15} />
              <span>
                <strong>{formatNumber(vivasList.length)}</strong> facturas · <strong>{formatNumber(uniqueVivasClients)}</strong> clientes
              </span>
            </div>
          </div>

          {/* Tarjeta 2: Nuevas Facturas y Notas Crédito */}
          <div
            className={`mgmt-kpi-item warning ${activeTab === 'entrantes' ? 'selected' : ''}`}
            role="button"
            tabIndex={0}
            onClick={() => setActiveTab('entrantes')}
            title="Ver nuevas facturas y notas crédito emitidas"
          >
            <div className="mgmt-kpi-top">
              <span className="mgmt-kpi-label">Nuevas Emisiones (Facturas & NC)</span>
              <span className="mgmt-kpi-badge orange">Entradas</span>
            </div>
            <strong className="mgmt-kpi-value text-orange">
              {totalEntrantesNeto >= 0 ? `+${formatCurrency(totalEntrantesNeto)}` : formatCurrency(totalEntrantesNeto)}
            </strong>
            <div className="mgmt-kpi-foot">
              <ArrowUpRight size={15} />
              <span>
                {entrantesNotas.length > 0 ? (
                  <>
                    <strong>{formatNumber(entrantesFacturas.length)}</strong> fact. (+{formatCompactCurrency(totalFacturasValor)}) · <strong>{formatNumber(entrantesNotas.length)}</strong> NC ({formatCompactCurrency(totalNotasValor)})
                  </>
                ) : (
                  <>
                    <strong>{formatNumber(entrantesFacturas.length)}</strong> facturas nuevas emitidas
                  </>
                )}
              </span>
            </div>
          </div>

          {/* Tarjeta 3: Facturas Recaudadas (Salidas) */}
          <div
            className={`mgmt-kpi-item success ${activeTab === 'salientes' ? 'selected' : ''}`}
            role="button"
            tabIndex={0}
            onClick={() => setActiveTab('salientes')}
            title="Ver facturas recaudadas con recibo"
          >
            <div className="mgmt-kpi-top">
              <span className="mgmt-kpi-label">Facturas Recaudadas (Salidas)</span>
              <span className="mgmt-kpi-badge green">Retiradas</span>
            </div>
            <strong className="mgmt-kpi-value text-green">
              -{formatCurrency(totalSalientesValor)}
            </strong>
            <div className="mgmt-kpi-foot">
              <ArrowDownRight size={15} />
              <span>
                <strong>{formatNumber(salientesList.length)}</strong> facturas saldadas con recibo
              </span>
            </div>
          </div>

          {/* Tarjeta 4: ¿Subió o bajó el saldo hoy? */}
          <div className={`mgmt-kpi-item ${netDifference <= 0 ? 'success' : 'warning'}`}>
            <div className="mgmt-kpi-top">
              <span className="mgmt-kpi-label">¿Subió o bajó el saldo hoy?</span>
              <span className={`mgmt-kpi-badge ${netDifference <= 0 ? 'green' : 'orange'}`}>
                {netDifference <= 0 ? 'Disminuyó (Favorable)' : 'Aumentó (Alerta)'}
              </span>
            </div>
            <strong className={`mgmt-kpi-value ${netDifference <= 0 ? 'text-green' : 'text-orange'}`}>
              {netDifference <= 0 ? '▼ -' : '▲ +'}{formatCurrency(Math.abs(netDifference))}
            </strong>
            <div className="mgmt-kpi-foot">
              <span>
                {netDifference <= 0 ? (
                  totalNotasValor < 0 && totalSalientesValor === 0 ? (
                    `Disminuyó: ${formatCompactCurrency(Math.abs(totalNotasValor))} en notas crédito superó +${formatCompactCurrency(totalFacturasValor)} en facturas`
                  ) : (
                    `Favorable: -${formatCompactCurrency(totalSalientesValor)} recaudadas y ${formatCompactCurrency(totalNotasValor)} en notas crédito`
                  )
                ) : (
                  `Subió: +${formatCompactCurrency(totalFacturasValor)} en facturas superó -${formatCompactCurrency(totalSalientesValor)} en recaudos`
                )}
              </span>
            </div>
          </div>
        </div>

        {/* 2.3 DIAGNÓSTICO DE EDADES Y GRÁFICAS DE LA CARTERA VIVA (EN VIVO ERP) */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18, marginBottom: 20 }}>
          <AgingCards
            totalSaldo={activeMetrics.totalSaldo}
            totalCorriente={activeMetrics.totalCorriente}
            totalVencido={activeMetrics.totalVencido}
            porcentajeVencido={activeMetrics.porcentajeVencido}
            totalDocumentos={activeMetrics.totalDocumentos}
            clientesUnicos={activeMetrics.clientesUnicos}
            agingItems={activeMetrics.agingBreakdown}
            selectedAging={selectedActiveAging}
            onSelectAging={(key) => {
              setSelectedActiveAging(key);
              setActiveTab('vivas');
            }}
          />

          <CarteraCharts
            records={vivasList}
            agingItems={activeMetrics.agingBreakdown}
            groups={activeMetrics.groupsSummary}
            customers={activeMetrics.customersSummary}
            executives={activeMetrics.executivesSummary}
            selectedAging={selectedActiveAging}
            onSelectAging={(key) => {
              setSelectedActiveAging(key);
              setActiveTab('vivas');
            }}
            selectedDirector={selectedDirector}
            onSelectDirector={(dir) => {
              const newDir = dir || 'Todos';
              setSelectedDirector(newDir);
              if (onSelectDirector) onSelectDirector(dir || 'all');
            }}
            onSelectRecord={onSelectRecord}
            onViewFullTable={onViewFullTable}
          />
        </div>

        {/* 2.4 Barra de Controles: Selector de Pestaña + Filtro Director + Buscador + Excel */}
        <div
          id="monitor-operativo-tabla"
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
            marginBottom: 16,
            background: '#FFFFFF',
            padding: '12px 16px',
            borderRadius: 12,
            border: '1px solid #E2E8F0',
          }}
        >
          {/* Selector de Pestañas y Modo de Alcance */}
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
            {/* Toggle Día vs Acumulado */}
            <div
              style={{
                display: 'inline-flex',
                backgroundColor: '#F1F5F9',
                borderRadius: 8,
                padding: 3,
                border: '1px solid #E2E8F0',
              }}
            >
              <button
                type="button"
                onClick={() => setFilterMode('dia')}
                style={{
                  padding: '6px 12px',
                  fontSize: 12,
                  fontWeight: 700,
                  borderRadius: 6,
                  border: 'none',
                  cursor: 'pointer',
                  backgroundColor: filterMode === 'dia' ? '#FFFFFF' : 'transparent',
                  color: filterMode === 'dia' ? '#0F172A' : '#64748B',
                  boxShadow: filterMode === 'dia' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                }}
              >
                🗓️ Solo {formatCutoffText(selectedCutoff)}
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('acumulado')}
                style={{
                  padding: '6px 12px',
                  fontSize: 12,
                  fontWeight: 700,
                  borderRadius: 6,
                  border: 'none',
                  cursor: 'pointer',
                  backgroundColor: filterMode === 'acumulado' ? '#FFFFFF' : 'transparent',
                  color: filterMode === 'acumulado' ? '#0F172A' : '#64748B',
                  boxShadow: filterMode === 'acumulado' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                }}
              >
                📊 Acumulado Proceso ({facturasNuevas.length})
              </button>
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => setActiveTab('salientes')}
                style={{
                  padding: '8px 16px',
                  fontSize: 13,
                  fontWeight: 700,
                  borderRadius: 8,
                  border: 'none',
                  cursor: 'pointer',
                  backgroundColor: activeTab === 'salientes' ? '#16A34A' : '#F1F5F9',
                  color: activeTab === 'salientes' ? '#FFFFFF' : '#475569',
                  transition: 'all 0.15s ease',
                }}
              >
                🟢 Facturas Recaudadas ({salientesList.length})
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('entrantes')}
                style={{
                  padding: '8px 16px',
                  fontSize: 13,
                  fontWeight: 700,
                  borderRadius: 8,
                  border: 'none',
                  cursor: 'pointer',
                  backgroundColor: activeTab === 'entrantes' ? '#2563EB' : '#F1F5F9',
                  color: activeTab === 'entrantes' ? '#FFFFFF' : '#475569',
                  transition: 'all 0.15s ease',
                }}
              >
                🔵 Nuevas Emisiones ({entrantesNotas.length > 0 ? `${entrantesFacturas.length} fact · ${entrantesNotas.length} NC` : `${entrantesList.length}`})
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('vivas')}
                style={{
                  padding: '8px 16px',
                  fontSize: 13,
                  fontWeight: 700,
                  borderRadius: 8,
                  border: 'none',
                  cursor: 'pointer',
                  backgroundColor: activeTab === 'vivas' ? '#0F172A' : '#F1F5F9',
                  color: activeTab === 'vivas' ? '#FFFFFF' : '#475569',
                  transition: 'all 0.15s ease',
                }}
              >
                📋 Total en Cartera ({vivasList.length})
              </button>
            </div>
          </div>

          {/* Filtros: Director Comercial + Buscador + Excel */}
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            {/* Filtro Director */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Building2 size={16} color="#64748B" />
              <select
                value={selectedDirector}
                onChange={(e) => setSelectedDirector(e.target.value)}
                style={{
                  padding: '7px 12px',
                  fontSize: 12.5,
                  fontWeight: 600,
                  border: '1px solid #CBD5E1',
                  borderRadius: 8,
                  backgroundColor: '#FFFFFF',
                  color: '#1E293B',
                  outline: 'none',
                }}
              >
                {directorsList.map((d) => (
                  <option key={d} value={d}>
                    {d === 'Todos' ? 'Todos los Directores' : d}
                  </option>
                ))}
              </select>
            </div>

            {/* Buscador */}
            <div style={{ position: 'relative', width: 230 }}>
              <Search
                size={15}
                style={{
                  position: 'absolute',
                  left: 10,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: '#94A3B8',
                }}
              />
              <input
                type="text"
                placeholder="Buscar cliente, NIT, factura, recibo..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                style={{
                  width: '100%',
                  padding: '7px 10px 7px 32px',
                  fontSize: 12.5,
                  border: '1px solid #CBD5E1',
                  borderRadius: 8,
                  outline: 'none',
                }}
              />
            </div>

            {/* Botón Excel */}
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={isExportingExcel}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '7px 14px',
                background: '#FFFFFF',
                color: '#0F172A',
                border: '1px solid #CBD5E1',
                borderRadius: 8,
                fontSize: 12.5,
                fontWeight: 700,
                cursor: isExportingExcel ? 'not-allowed' : 'pointer',
              }}
              title="Descargar listado a Excel"
            >
              <Download size={14} color="#16A34A" />
              Excel ({currentList.length})
            </button>
          </div>
        </div>

        {/* 2.4 Tabla Directa y Detallada de Facturas */}
        <div
          style={{
            backgroundColor: '#FFFFFF',
            borderRadius: 14,
            border: '1px solid #E2E8F0',
            overflow: 'hidden',
            boxShadow: '0 2px 8px rgba(0, 0, 0, 0.04)',
          }}
        >
          <div
            style={{
              padding: '12px 18px',
              background:
                activeTab === 'salientes'
                  ? '#F0FDF4'
                  : activeTab === 'entrantes'
                  ? '#EFF6FF'
                  : '#F8FAFC',
              borderBottom: '1px solid #E2E8F0',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 8,
            }}
          >
            <span style={{ fontSize: 13, color: '#1E293B', fontWeight: 700 }}>
              {activeTab === 'salientes'
                ? `🟢 Facturas Recaudadas (${filterMode === 'dia' ? formatCutoffText(selectedCutoff) : 'Acumulado'}): ${currentList.length} facturas`
                : activeTab === 'entrantes'
                ? `🔵 Nuevas Emisiones (${filterMode === 'dia' ? formatCutoffText(selectedCutoff) : 'Acumulado'}): ${entrantesFacturas.length} facturas · ${entrantesNotas.length} notas crédito`
                : `📋 Total de Facturas Activas en Cartera: ${currentList.length} facturas`}
            </span>
            <span style={{ fontSize: 13, color: '#64748B' }}>
              Suma total:{' '}
              <strong
                style={{
                  color:
                    activeTab === 'salientes'
                      ? '#166534'
                      : activeTab === 'entrantes'
                      ? '#1E40AF'
                      : '#0F172A',
                  fontSize: 14,
                }}
              >
                {formatCurrency(
                  activeTab === 'salientes'
                    ? (currentList as ReciboCajaRecord[]).reduce((s, r) => s + r.Valor_Pagado, 0)
                    : (currentList as CarteraRecord[]).reduce((s, r) => s + r.Valor_Saldo, 0)
                )}
              </strong>
              {activeTab === 'entrantes' && entrantesNotas.length > 0 && (
                <small style={{ marginLeft: 6, fontSize: 11, color: '#64748B' }}>
                  (+{formatCompactCurrency(totalFacturasValor)} facturas · {formatCompactCurrency(totalNotasValor)} NC)
                </small>
              )}
            </span>
          </div>

          <div style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
            <table style={{ width: '100%', minWidth: 980, borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
              <thead>
                <tr style={{ backgroundColor: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>
                  <th style={{ padding: '12px 16px', fontWeight: 700, color: '#475569' }}>#</th>
                  <th style={{ padding: '12px 16px', fontWeight: 700, color: '#475569' }}>No. Factura</th>
                  {activeTab === 'salientes' && (
                    <th style={{ padding: '12px 16px', fontWeight: 700, color: '#475569' }}>
                      Recibo de Caja
                    </th>
                  )}
                  <th style={{ padding: '12px 16px', fontWeight: 700, color: '#475569' }}>
                    Cliente / Razón Social
                  </th>
                  <th style={{ padding: '12px 16px', fontWeight: 700, color: '#475569' }}>NIT</th>
                  <th style={{ padding: '12px 16px', fontWeight: 700, color: '#475569' }}>
                    Comercial Asesor
                  </th>
                  <th style={{ padding: '12px 16px', fontWeight: 700, color: '#475569' }}>
                    Director Comercial
                  </th>
                  <th style={{ padding: '12px 16px', fontWeight: 700, color: '#475569', textAlign: 'right' }}>
                    {activeTab === 'salientes' ? 'Vr. Factura' : 'Saldo Cartera'}
                  </th>
                  {activeTab === 'salientes' && (
                    <th style={{ padding: '12px 16px', fontWeight: 700, color: '#475569', textAlign: 'right' }}>
                      Vr. Pagado
                    </th>
                  )}
                  <th style={{ padding: '12px 16px', fontWeight: 700, color: '#475569', textAlign: 'center' }}>
                    Estado
                  </th>
                  <th style={{ padding: '12px 16px', fontWeight: 700, color: '#475569' }}>
                    {activeTab === 'salientes' ? 'Fecha Recaudo' : 'Fecha Emisión'}
                  </th>
                </tr>
              </thead>
              <tbody>
                {currentList.length === 0 ? (
                  <tr>
                    <td colSpan={activeTab === 'salientes' ? 11 : 9} style={{ textAlign: 'center', padding: '36px 16px', color: '#94A3B8' }}>
                      No se encontraron registros para los filtros seleccionados.
                    </td>
                  </tr>
                ) : (
                  currentList.map((item, idx) => {
                    if (activeTab === 'salientes') {
                      const rc = item as ReciboCajaRecord;
                      const isKilled = isReciboSaldado(rc, invoiceTotalPaidMap);
                      return (
                        <tr
                          key={rc.id || `rc-${idx}`}
                          style={{
                            borderBottom: '1px solid #F1F5F9',
                            backgroundColor: idx % 2 === 0 ? '#FFFFFF' : '#FAFAFA',
                          }}
                        >
                          <td style={{ padding: '10px 16px', color: '#64748B', fontSize: 12 }}>{idx + 1}</td>
                          <td style={{ padding: '10px 16px', fontWeight: 700, color: '#1E293B' }}>
                            {rc.Prefijo_FacturaVenta} {rc.Numero_FacturaVenta}
                          </td>
                          <td style={{ padding: '10px 16px', fontWeight: 650, color: '#15803D' }}>
                            RC-{rc.Numero_ReciboCaja}
                          </td>
                          <td style={{ padding: '10px 16px', fontWeight: 600, color: '#1E293B' }}>
                            {rc.Empresa}
                          </td>
                          <td style={{ padding: '10px 16px', color: '#64748B', fontSize: 12 }}>
                            {rc.Identificacion}
                          </td>
                          <td style={{ padding: '10px 16px', color: '#334155' }}>{rc.Nombre_Empleado}</td>
                          <td style={{ padding: '10px 16px', color: '#475569' }}>{rc.directorNombre}</td>
                          <td style={{ padding: '10px 16px', textAlign: 'right', color: '#64748B' }}>
                            {formatCurrency(rc.Valor_Factura)}
                          </td>
                          <td
                            style={{
                              padding: '10px 16px',
                              textAlign: 'right',
                              fontWeight: 800,
                              color: '#166534',
                            }}
                          >
                            {formatCurrency(rc.Valor_Pagado)}
                          </td>
                          <td style={{ padding: '10px 16px', textAlign: 'center' }}>
                            <span
                              className={`badge ${isKilled ? 'badge-success' : 'badge-warning'}`}
                              style={{ fontSize: 10.5, fontWeight: 750, padding: '3px 8px' }}
                            >
                              {isKilled ? '100% RECAUDADA' : 'ABONO PARCIAL'}
                            </span>
                          </td>
                          <td style={{ padding: '10px 16px', color: '#64748B', fontSize: 12 }}>
                            {rc.Fecha_Recaudo ? rc.Fecha_Recaudo.split('T')[0] : '—'}
                          </td>
                        </tr>
                      );
                    }

                    const r = item as CarteraRecord;
                    return (
                      <tr
                        key={r.id || `inv-${idx}`}
                        style={{
                          borderBottom: '1px solid #F1F5F9',
                          backgroundColor: idx % 2 === 0 ? '#FFFFFF' : '#FAFAFA',
                          cursor: onSelectRecord ? 'pointer' : 'default',
                        }}
                        onClick={() => onSelectRecord && onSelectRecord(r)}
                      >
                        <td style={{ padding: '10px 16px', color: '#64748B', fontSize: 12 }}>{idx + 1}</td>
                        <td style={{ padding: '10px 16px', fontWeight: 700, color: r.Valor_Saldo < 0 ? '#DC2626' : '#0071e3' }}>
                          {r.Prefijo} {r.Numero}
                        </td>
                        <td style={{ padding: '10px 16px', fontWeight: 600, color: '#1E293B' }}>
                          {r.Empresa}
                        </td>
                        <td style={{ padding: '10px 16px', color: '#64748B', fontSize: 12 }}>
                          {r.Identificacion}
                        </td>
                        <td style={{ padding: '10px 16px', color: '#334155' }}>{r.Nombre_Empleado}</td>
                        <td style={{ padding: '10px 16px', color: '#475569' }}>{r.directorNombre}</td>
                        <td
                          style={{
                            padding: '10px 16px',
                            textAlign: 'right',
                            fontWeight: 750,
                            color: r.Valor_Saldo < 0 ? '#DC2626' : '#1E293B',
                          }}
                        >
                          {formatCurrency(r.Valor_Saldo)}
                        </td>
                        <td style={{ padding: '10px 16px', textAlign: 'center' }}>
                          {r.Valor_Saldo < 0 || (r.Tipo_Documento && r.Tipo_Documento.toLowerCase().includes('nota')) ? (
                            <span
                              className="badge"
                              style={{
                                backgroundColor: '#FEF2F2',
                                color: '#991B1B',
                                border: '1px solid #FECACA',
                                fontSize: 10.5,
                                fontWeight: 750,
                                padding: '3px 8px',
                              }}
                            >
                              NOTA CRÉDITO
                            </span>
                          ) : (
                            <span
                              className={`badge ${
                                r.estaVencida
                                  ? 'badge-danger'
                                  : r.categoriaEdad === 'CORRIENTE'
                                  ? 'badge-success'
                                  : 'badge-warning'
                              }`}
                              style={{ fontSize: 10.5, fontWeight: 750, padding: '3px 8px' }}
                            >
                              {r.categoriaEdad === 'CORRIENTE' ? 'AL DÍA' : r.categoriaEdad.replace('_', '-')}
                            </span>
                          )}
                        </td>
                        <td style={{ padding: '10px 16px', color: '#64748B', fontSize: 12 }}>
                          {r.Fecha_Emision ? r.Fecha_Emision.split('T')[0] : '—'}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
