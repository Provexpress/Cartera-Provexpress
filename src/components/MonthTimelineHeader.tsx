import { CalendarDays, ChevronDown, ChevronUp } from 'lucide-react';
import { formatCutoffText, type CohortMonthOption } from '../lib/cohortMetrics';

interface Props {
  months: CohortMonthOption[];
  selectedMonthKey: string;
  onSelectMonth: (monthKey: string, latestCutoff: string) => void;
  totalDatesCount: number;
  visibleMonthCount: number;
  selectedCutoff: string;
  isExpanded: boolean;
  onToggleExpanded: () => void;
}

/**
 * Cabecera reutilizable para tarjetas de seguimiento agrupadas por mes (SOLID / SRP).
 * Evita desplegar 58+ tarjetas verticales sin control: permite navegar por Mes y
 * desplegar las tarjetas del mes seleccionado dentro de un contenedor con scroll acotado.
 */
export function MonthTimelineHeader({
  months,
  selectedMonthKey,
  onSelectMonth,
  totalDatesCount,
  visibleMonthCount,
  selectedCutoff,
  isExpanded,
  onToggleExpanded,
}: Props) {
  const activeMonth = months.find((m) => m.key === selectedMonthKey) || months[months.length - 1];

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        marginBottom: 10,
        padding: '8px 12px',
        backgroundColor: '#f8fafc',
        borderRadius: 12,
        border: '1px solid #e2e8f0',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <CalendarDays size={15} color="#0071e3" />
          <span style={{ fontSize: 13, fontWeight: 750, color: '#1e293b' }}>
            Seguimiento por Mes ({totalDatesCount} fechas)
          </span>
          <span
            style={{
              fontSize: 11,
              color: '#475569',
              background: '#ffffff',
              border: '1px solid #e2e8f0',
              padding: '2px 9px',
              borderRadius: 999,
              fontWeight: 650,
            }}
          >
            {isExpanded
              ? `Mostrando ${visibleMonthCount} fechas de ${activeMonth?.longLabel || ''}`
              : `Fecha activa: ${formatCutoffText(selectedCutoff)}`}
          </span>
        </div>

        <button
          type="button"
          onClick={onToggleExpanded}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 12,
            fontWeight: 700,
            padding: '6px 13px',
            borderRadius: 8,
            background: isExpanded ? '#ffffff' : '#eff6ff',
            color: isExpanded ? '#475569' : '#1d4ed8',
            border: `1px solid ${isExpanded ? '#cbd5e1' : '#bfdbfe'}`,
            cursor: 'pointer',
            transition: 'all 0.15s ease',
          }}
        >
          {isExpanded ? (
            <>
              <ChevronUp size={15} /> Mostrar solo fecha activa
            </>
          ) : (
            <>
              <ChevronDown size={15} /> Ver {activeMonth?.shortLabel || 'mes'} ({visibleMonthCount} fechas)
            </>
          )}
        </button>
      </div>

      {/* Pills de Meses para salto inmediato */}
      {months.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {months.map((m) => {
            const isSelected = m.key === activeMonth?.key;
            return (
              <button
                key={m.key}
                type="button"
                onClick={() => onSelectMonth(m.key, m.latestCutoff)}
                style={{
                  padding: '4px 11px',
                  borderRadius: 999,
                  fontSize: 11.5,
                  fontWeight: 700,
                  border: `1px solid ${isSelected ? '#003366' : '#cbd5e1'}`,
                  backgroundColor: isSelected ? '#003366' : '#ffffff',
                  color: isSelected ? '#ffffff' : '#334155',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                }}
              >
                {m.shortLabel} ({m.count})
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
