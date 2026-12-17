import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
  LabelList,
} from 'recharts';
import { CalendarDays } from 'lucide-react';
import {
  aggregateCohortSeries,
  formatCutoffText,
  getAvailableCohortMonths,
  type AggregatedCohortPoint,
  type BaseCohortPoint,
  type CohortGranularity,
} from '../lib/cohortMetrics';
import { formatCompactCurrency, formatCurrency, formatNumber, formatPercent } from '../lib/carteraApi';

interface Props<T extends BaseCohortPoint> {
  series: T[];
  selectedCutoff: string;
  onSelectCutoff: (cutoff: string) => void;
  title?: string;
}

/**
 * Gráfica dual-axis reutilizable (SOLID / SRP & OCP) con agregación inteligente por período:
 * - Por Mes (default automático cuando hay > 16 fechas, evitando apilamiento de 50+ barras)
 * - Por Semana
 * - Últimos 15 días
 * - Diario por Mes (con selector de mes + scroll horizontal suave)
 * - Regla anti-solapamiento: solo renderiza LabelList permanente cuando hay <= 12 barras visibles.
 */
export function CohortEvolutionChart<T extends BaseCohortPoint>({
  series,
  selectedCutoff,
  onSelectCutoff,
  title = 'Evolución Gráfica del Desmonte Corte a Corte',
}: Props<T>) {
  const months = useMemo(() => getAvailableCohortMonths(series), [series]);
  const latestMonthKey = months.length ? months[months.length - 1].key : '';

  const [granularity, setGranularity] = useState<CohortGranularity>(() =>
    series.length > 18 ? 'month' : 'last15'
  );
  const [selectedMonthKey, setSelectedMonthKey] = useState<string>(latestMonthKey);
  const [chartMode, setChartMode] = useState<'both' | 'money' | 'docs'>('both');

  // Sincronizar mes por defecto al cargar datos iniciales
  useEffect(() => {
    if (!selectedMonthKey && latestMonthKey) {
      setSelectedMonthKey(latestMonthKey);
    }
  }, [latestMonthKey, selectedMonthKey]);

  // Si hay muchas fechas al cargar desde vacío, preferir vista mensual limpia
  useEffect(() => {
    if (series.length > 20 && granularity === 'last15' && !selectedMonthKey) {
      setGranularity('month');
    }
  }, [series.length, granularity, selectedMonthKey]);

  const activeMonthKey = selectedMonthKey || latestMonthKey;

  const chartData = useMemo(
    () => aggregateCohortSeries(series, granularity, selectedCutoff, activeMonthKey),
    [series, granularity, selectedCutoff, activeMonthKey]
  );

  // Regla anti-solapamiento: etiquetas encima de la barra solo si caben cómodamente
  const maxLabelsForMode = chartMode === 'both' ? 10 : 14;
  const showBarLabels = chartData.length <= maxLabelsForMode;

  // Si hay más de 14 barras (p. ej. un mes entero con 22 días), garantizar ancho mínimo cómodo
  // usando width: 100% + minWidth para llenar toda la pantalla en monitores grandes y hacer scroll en pantallas angostas.
  const needsMinWidth = chartData.length > 14;
  const minChartWidth = needsMinWidth ? Math.max(760, chartData.length * 62) : undefined;

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [hasOverflow, setHasOverflow] = useState(false);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const checkOverflow = () => {
      setHasOverflow(el.scrollWidth > el.clientWidth + 4);
    };
    checkOverflow();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(checkOverflow);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', checkOverflow);
    return () => window.removeEventListener('resize', checkOverflow);
  }, [chartData.length, minChartWidth]);

  const handleBarSelect = (entry: AggregatedCohortPoint) => {
    onSelectCutoff(entry.cutoff);
    if (granularity === 'month') {
      setSelectedMonthKey(entry.monthKey);
    }
  };

  return (
    <div style={{ marginTop: 20, marginBottom: 16 }}>
      {/* Cabecera con selector de granularidad (Mes / Semana / 15d / Diario del Mes) y métrica */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 10,
          marginBottom: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13.5, fontWeight: 750, color: '#1d1d1f' }}>{title}</span>
          <span
            style={{
              fontSize: 11,
              fontWeight: 650,
              color: '#475569',
              backgroundColor: '#f1f5f9',
              padding: '2px 8px',
              borderRadius: 999,
            }}
          >
            {chartData.length} {granularity === 'month' ? 'meses' : granularity === 'week' ? 'semanas' : 'cortes'} de {series.length} fechas
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {/* Granularidad Temporal */}
          <div className="evolution-chart-type-pill" role="group" aria-label="Agrupación temporal">
            <button
              type="button"
              className={granularity === 'month' ? 'active' : ''}
              onClick={() => setGranularity('month')}
              title="Agrupar por cierre de cada mes"
            >
              Por Mes
            </button>
            <button
              type="button"
              className={granularity === 'week' ? 'active' : ''}
              onClick={() => setGranularity('week')}
              title="Agrupar por semanas"
            >
              Por Semana
            </button>
            <button
              type="button"
              className={granularity === 'last15' ? 'active' : ''}
              onClick={() => setGranularity('last15')}
              title="Últimos 15 cortes diarios"
            >
              Últimos 15d
            </button>
            <button
              type="button"
              className={granularity === 'day_month' ? 'active' : ''}
              onClick={() => setGranularity('day_month')}
              title="Detalle diario filtrado por un mes específico"
            >
              Diario por Mes
            </button>
          </div>

          {/* Modo de Métrica */}
          <div className="evolution-chart-type-pill" role="group" aria-label="Métrica gráfica">
            <button
              type="button"
              className={chartMode === 'both' ? 'active' : ''}
              onClick={() => setChartMode('both')}
            >
              Ambos
            </button>
            <button
              type="button"
              className={chartMode === 'money' ? 'active' : ''}
              onClick={() => setChartMode('money')}
            >
              Dinero ($)
            </button>
            <button
              type="button"
              className={chartMode === 'docs' ? 'active' : ''}
              onClick={() => setChartMode('docs')}
            >
              Facturas (#)
            </button>
          </div>
        </div>
      </div>

      {/* Selector de Mes cuando estamos en vista Diario por Mes */}
      {granularity === 'day_month' && months.length > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            flexWrap: 'wrap',
            marginBottom: 10,
            padding: '8px 12px',
            backgroundColor: '#f8fafc',
            borderRadius: 10,
            border: '1px solid #e2e8f0',
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, fontWeight: 700, color: '#475569', marginRight: 4 }}>
            <CalendarDays size={13} color="#0071e3" />
            Mes a inspeccionar:
          </span>
          {months.map((m) => {
            const isActive = m.key === activeMonthKey;
            return (
              <button
                key={m.key}
                type="button"
                onClick={() => {
                  setSelectedMonthKey(m.key);
                  onSelectCutoff(m.latestCutoff);
                }}
                style={{
                  padding: '4px 10px',
                  borderRadius: 999,
                  fontSize: 11.5,
                  fontWeight: 700,
                  border: `1px solid ${isActive ? '#0071e3' : '#cbd5e1'}`,
                  backgroundColor: isActive ? '#0071e3' : '#ffffff',
                  color: isActive ? '#ffffff' : '#334155',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                }}
              >
                {m.shortLabel} ({m.count}d)
              </button>
            );
          })}
          {hasOverflow && (
            <span style={{ marginLeft: 'auto', fontSize: 11, color: '#64748b' }}>
              ← Desliza horizontalmente para ver todos los días →
            </span>
          )}
        </div>
      )}

      {/* Contenedor full-width en pantallas grandes, con scroll horizontal suave en pantallas angostas */}
      <div
        ref={scrollContainerRef}
        className="custom-scroll"
        style={{
          width: '100%',
          overflowX: 'auto',
          paddingBottom: hasOverflow ? 6 : 0,
        }}
      >
        <div
          style={{
            width: '100%',
            minWidth: minChartWidth ? `${minChartWidth}px` : undefined,
            height: 280,
          }}
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={chartData}
              margin={{ top: showBarLabels ? 26 : 12, right: 24, left: 10, bottom: 6 }}
              barGap={6}
            >
              <CartesianGrid stroke="#ededf0" vertical={false} strokeDasharray="3 3" />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={{ stroke: '#e5e5ea' }}
                tick={{ fontSize: 11.5, fill: '#475569', fontWeight: 600 }}
                interval={0}
              />

              {(chartMode === 'both' || chartMode === 'money') && (
                <YAxis
                  yAxisId="moneyAxis"
                  orientation="left"
                  tickFormatter={(val) => formatCompactCurrency(val)}
                  tickLine={false}
                  axisLine={false}
                  width={78}
                  tick={{ fontSize: 11, fill: '#0071e3', fontWeight: 650 }}
                />
              )}

              {(chartMode === 'both' || chartMode === 'docs') && (
                <YAxis
                  yAxisId="docsAxis"
                  orientation={chartMode === 'both' ? 'right' : 'left'}
                  tickFormatter={(val) => `${formatNumber(val)} f.`}
                  tickLine={false}
                  axisLine={false}
                  width={74}
                  tick={{ fontSize: 11, fill: '#7928ca', fontWeight: 650 }}
                />
              )}

              <Tooltip
                cursor={{ fill: 'rgba(0, 113, 227, 0.06)' }}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const pt = payload[0].payload as AggregatedCohortPoint;
                  return (
                    <div
                      style={{
                        background: '#ffffff',
                        border: '1px solid #e2e8f0',
                        borderRadius: 12,
                        padding: '10px 14px',
                        boxShadow: '0 8px 24px rgba(15, 23, 42, 0.12)',
                        minWidth: 220,
                      }}
                    >
                      <strong style={{ fontSize: 12.5, color: '#0f172a', display: 'block', marginBottom: 4 }}>
                        {pt.fullLabel}
                      </strong>
                      {pt.daysCount > 1 && (
                        <div style={{ fontSize: 10.5, color: '#64748b', marginBottom: 6 }}>
                          {pt.daysCount} fechas agrupadas · Cierre {formatCutoffText(pt.cutoff)}
                        </div>
                      )}
                      <div style={{ fontSize: 11.5, color: '#0071e3', fontWeight: 700 }}>
                        Saldo al cierre: {formatCurrency(pt.stillOpenPending)}
                      </div>
                      <div style={{ fontSize: 11.5, color: '#7928ca', fontWeight: 700 }}>
                        Facturas abiertas: {formatNumber(pt.stillOpenCount)}
                      </div>
                      <div
                        style={{
                          fontSize: 11.5,
                          color: '#15803d',
                          fontWeight: 700,
                          marginTop: 6,
                          borderTop: '1px solid #f1f5f9',
                          paddingTop: 5,
                        }}
                      >
                        {pt.daysCount > 1 ? 'Recaudado en este período:' : 'Recaudado ese día:'} -
                        {formatCurrency(pt.periodWithdrawnPending)} ({formatNumber(pt.periodWithdrawnCount)} rec.)
                      </div>
                      <div style={{ fontSize: 11, color: '#475569', marginTop: 2 }}>
                        Acumulado total: -{formatCurrency(pt.withdrawnPending)} ({formatPercent(pt.recoveryPct * 100)})
                      </div>
                    </div>
                  );
                }}
              />

              {(chartMode === 'both' || chartMode === 'money') && (
                <Bar
                  yAxisId="moneyAxis"
                  dataKey="stillOpenPending"
                  name="Saldo en Dinero ($)"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={46}
                  cursor="pointer"
                >
                  {showBarLabels && (
                    <LabelList
                      dataKey="stillOpenPending"
                      position="top"
                      formatter={(val: any) => formatCompactCurrency(Number(val))}
                      style={{ fontSize: '10.5px', fontWeight: 750, fill: '#005bb5' }}
                    />
                  )}
                  {chartData.map((entry) => (
                    <Cell
                      key={`money-${entry.id}`}
                      fill={entry.containsSelected ? '#0071e3' : '#93c5fd'}
                      onClick={() => handleBarSelect(entry)}
                    />
                  ))}
                </Bar>
              )}

              {(chartMode === 'both' || chartMode === 'docs') && (
                <Bar
                  yAxisId="docsAxis"
                  dataKey="stillOpenCount"
                  name="Facturas Restantes (#)"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={46}
                  cursor="pointer"
                >
                  {showBarLabels && (
                    <LabelList
                      dataKey="stillOpenCount"
                      position="top"
                      formatter={(val: any) => `${formatNumber(Number(val))} f.`}
                      style={{ fontSize: '10.5px', fontWeight: 750, fill: '#7928ca' }}
                    />
                  )}
                  {chartData.map((entry) => (
                    <Cell
                      key={`docs-${entry.id}`}
                      fill={entry.containsSelected ? '#7928ca' : '#d8b4fe'}
                      onClick={() => handleBarSelect(entry)}
                    />
                  ))}
                </Bar>
              )}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Tip rápido cuando se ocultaron etiquetas por densidad o cuando se está en vista Mensual */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
        <span style={{ fontSize: 11, color: '#64748b' }}>
          {!showBarLabels
            ? 'Pasa el cursor sobre cualquier barra para ver cifras exactas o selecciona "Por Mes" / "Por Semana" para vista ejecutiva.'
            : 'Haz clic sobre cualquier barra para fijar ese corte en las tarjetas y tablas inferiores.'}
        </span>
        {granularity === 'month' && months.length > 0 && (
          <button
            type="button"
            onClick={() => setGranularity('day_month')}
            style={{
              background: 'none',
              border: 'none',
              color: '#0071e3',
              fontSize: 11.5,
              fontWeight: 700,
              cursor: 'pointer',
              padding: 0,
            }}
          >
            Ver detalle diario del mes seleccionado →
          </button>
        )}
      </div>
    </div>
  );
}
