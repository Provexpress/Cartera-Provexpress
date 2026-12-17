import { formatCompactCurrency, formatCurrency, formatNumber } from '../lib/carteraApi';
import { formatCutoffShort, type DesmonteAgingBreakdown } from '../lib/cohortMetrics';

interface Props {
  breakdown: DesmonteAgingBreakdown;
  scope: 'acumulado' | 'dia';
  onChangeScope: (scope: 'acumulado' | 'dia') => void;
  selectedCutoff: string;
  selectedAgingKey: string;
  onSelectAgingKey: (key: string) => void;
}

/**
 * Tarjeta reutilizable de Desmonte por Edades (SOLID / SRP).
 * Resuelve la inconsistencia visual de mostrar "$ 0" bajo un KPI acumulado,
 * permitiendo alternar explícitamente entre "Acumulado Base" (default) y "Solo día activo".
 */
export function DesmonteAgingCard({
  breakdown,
  scope,
  onChangeScope,
  selectedCutoff,
  selectedAgingKey,
  onSelectAgingKey,
}: Props) {
  const hasAnyReduction = breakdown.totalReducido > 0;

  return (
    <div
      style={{
        marginTop: 18,
        padding: '18px 22px',
        backgroundColor: '#F8FAFC',
        borderRadius: 16,
        border: '1.5px solid #E2E8F0',
        boxShadow: '0 2px 10px rgba(0, 0, 0, 0.03)',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 12,
          marginBottom: 14,
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span
              style={{
                fontSize: 11,
                fontWeight: 800,
                textTransform: 'uppercase',
                backgroundColor: '#DCFCE7',
                color: '#15803D',
                padding: '3px 8px',
                borderRadius: 6,
                letterSpacing: '0.04em',
              }}
            >
              Desmonte por Edades
            </span>
            <strong style={{ fontSize: 15.5, color: '#0F172A' }}>
              {hasAnyReduction
                ? `¿De qué edades eran los ${formatCurrency(breakdown.totalReducido)} que se redujeron?`
                : `Sin recaudos registrados para el ${formatCutoffShort(selectedCutoff)}`}
            </strong>
          </div>
          <p style={{ margin: '4px 0 0', fontSize: 12.5, color: '#64748B' }}>
            {scope === 'acumulado'
              ? `Composición acumulada de los ${formatNumber(breakdown.totalCount)} recibos desde la base, clasificados por antigüedad al momento del cobro.`
              : `Composición exclusiva del corte ${formatCutoffShort(selectedCutoff)} (${formatNumber(breakdown.totalCount)} recibos).`}
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div className="evolution-chart-type-pill" role="group" aria-label="Alcance del desmonte por edades">
            <button
              type="button"
              className={scope === 'acumulado' ? 'active' : ''}
              onClick={() => onChangeScope('acumulado')}
            >
              Acumulado Base
            </button>
            <button
              type="button"
              className={scope === 'dia' ? 'active' : ''}
              onClick={() => onChangeScope('dia')}
            >
              Solo día ({formatCutoffShort(selectedCutoff)})
            </button>
          </div>

          {selectedAgingKey !== 'all' && (
            <button
              type="button"
              onClick={() => onSelectAgingKey('all')}
              style={{
                padding: '5px 11px',
                borderRadius: 8,
                border: '1px solid #CBD5E1',
                backgroundColor: '#FFFFFF',
                fontSize: 11.5,
                fontWeight: 700,
                color: '#475569',
                cursor: 'pointer',
              }}
            >
              Limpiar filtro ({breakdown.items.find((i) => i.key === selectedAgingKey)?.shortLabel}) ✕
            </button>
          )}
        </div>
      </div>

      {/* Barra Segmentada */}
      <div
        style={{
          height: 12,
          borderRadius: 999,
          backgroundColor: '#E2E8F0',
          display: 'flex',
          overflow: 'hidden',
          marginBottom: 14,
        }}
      >
        {breakdown.items
          .filter((it) => it.totalValor > 0)
          .map((it) => (
            <div
              key={it.key}
              style={{
                width: `${Math.max(1.5, it.percent)}%`,
                backgroundColor: it.color,
                transition: 'width 0.3s ease',
              }}
              title={`${it.label}: ${formatCurrency(it.totalValor)} (${it.percent.toFixed(1)}%)`}
            />
          ))}
      </div>

      {/* Tarjetas por Rango de Edad */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
          gap: 10,
        }}
      >
        {breakdown.items.map((it) => {
          const isSelected = selectedAgingKey === it.key;
          const hasValue = it.totalValor > 0;
          return (
            <div
              key={it.key}
              onClick={() => {
                if (hasValue) {
                  onSelectAgingKey(isSelected ? 'all' : it.key);
                }
              }}
              style={{
                padding: '11px 13px',
                borderRadius: 12,
                backgroundColor: isSelected ? '#EFF6FF' : '#FFFFFF',
                border: isSelected
                  ? '2px solid #2563EB'
                  : hasValue
                  ? '1px solid #E2E8F0'
                  : '1px dashed #CBD5E1',
                opacity: hasValue ? 1 : 0.58,
                cursor: hasValue ? 'pointer' : 'default',
                transition: 'all 0.15s ease',
                boxShadow: isSelected ? '0 2px 8px rgba(37, 99, 235, 0.15)' : 'none',
              }}
              title={hasValue ? `Filtrar recaudos de ${it.label}` : 'Sin recaudos en este rango'}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                <span style={{ fontSize: 12, fontWeight: 800, color: it.color }}>{it.shortLabel}</span>
                <span style={{ fontSize: 11, fontWeight: 750, color: '#64748B' }}>{it.percent.toFixed(1)}%</span>
              </div>
              <strong style={{ display: 'block', fontSize: 14.5, color: '#1E293B', marginBottom: 2 }}>
                {formatCompactCurrency(it.totalValor)}
              </strong>
              <span style={{ fontSize: 11, color: '#64748B' }}>{formatNumber(it.count)} recaudos</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
