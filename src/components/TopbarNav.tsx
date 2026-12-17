import { useEffect, useRef, useState } from 'react';
import {
  Building,
  CalendarRange,
  CheckCircle2,
  ChevronDown,
  FileSpreadsheet,
  Layers,
  Percent,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { formatNumber } from '../lib/carteraApi';

export type AppViewMode =
  | 'gestion'
  | 'evolucion'
  | 'facturas'
  | 'grupos'
  | 'clientes'
  | 'recibos'
  | 'notas'
  | 'informe_german';

interface Props {
  view: AppViewMode;
  onSelectView: (view: AppViewMode) => void;
  counts: {
    facturas: number;
    clientes: number;
    recibos: number;
    notas: number;
  };
}

interface NavOption {
  id: AppViewMode;
  label: string;
  shortLabel: string;
  description: string;
  icon: typeof CalendarRange;
  badgeText?: string;
  badgeTone?: 'green' | 'blue' | 'purple';
}

interface NavGroup {
  key: 'seguimiento' | 'cartera' | 'movimientos';
  label: string;
  icon: typeof CalendarRange;
  items: NavOption[];
}

/**
 * Navegación principal agrupada y ordenada lógicamente (SOLID / SRP).
 * Elimina el desbordamiento horizontal de 8 pestañas planas y agrupa en 4 bloques claros:
 * Seguimiento · Cartera · Movimientos · Informe Germán
 */
export function TopbarNav({ view, onSelectView, counts }: Props) {
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const navRef = useRef<HTMLElement | null>(null);

  const groups: NavGroup[] = [
    {
      key: 'seguimiento',
      label: 'Seguimiento',
      icon: CalendarRange,
      items: [
        {
          id: 'gestion',
          label: 'Gestión Día a Día',
          shortLabel: 'Día a Día',
          description: 'Operación en vivo: recaudos, emisiones y desmonte',
          icon: CalendarRange,
          badgeText: 'En Vivo',
          badgeTone: 'green',
        },
        {
          id: 'evolucion',
          label: 'Evolución (Base 06/10)',
          shortLabel: 'Base 06/10',
          description: 'Desmonte exclusivo de la cartera base entregada',
          icon: TrendingUp,
        },
      ],
    },
    {
      key: 'cartera',
      label: 'Cartera',
      icon: Layers,
      items: [
        {
          id: 'facturas',
          label: 'Facturas Abiertas',
          shortLabel: 'Facturas',
          description: 'Listado completo de documentos y edades',
          icon: Layers,
          badgeText: formatNumber(counts.facturas),
          badgeTone: 'blue',
        },
        {
          id: 'grupos',
          label: 'Grupos & Directores',
          shortLabel: 'Grupos',
          description: 'Supervisión comercial por grupo y ejecutivos',
          icon: Building,
        },
        {
          id: 'clientes',
          label: 'Clientes & Tesorería',
          shortLabel: 'Clientes',
          description: 'Directorio, correos SISGerente y recordatorios (P)',
          icon: Users,
          badgeText: formatNumber(counts.clientes),
          badgeTone: 'blue',
        },
      ],
    },
    {
      key: 'movimientos',
      label: 'Movimientos',
      icon: Wallet,
      items: [
        {
          id: 'recibos',
          label: 'Recibos de Caja',
          shortLabel: 'Recibos',
          description: 'Comprobantes de recaudo y gestión de cobranza',
          icon: CheckCircle2,
          badgeText: formatNumber(counts.recibos),
          badgeTone: 'green',
        },
        {
          id: 'notas',
          label: 'Notas Crédito',
          shortLabel: 'Notas Crédito',
          description: 'Devoluciones, anulaciones y ajustes aplicados',
          icon: Percent,
          badgeText: formatNumber(counts.notas),
          badgeTone: 'purple',
        },
      ],
    },
  ];

  // Cerrar dropdown al hacer clic fuera o presionar Escape
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setOpenGroup(null);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenGroup(null);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, []);

  const handleChoose = (target: AppViewMode) => {
    onSelectView(target);
    setOpenGroup(null);
  };

  return (
    <nav ref={navRef} className="grouped-nav" aria-label="Menú principal de vistas">
      {groups.map((grp) => {
        const activeChild = grp.items.find((it) => it.id === view);
        const isGroupActive = Boolean(activeChild);
        const isOpen = openGroup === grp.key;
        const GroupIcon = activeChild ? activeChild.icon : grp.icon;

        return (
          <div key={grp.key} className="grouped-nav-item">
            <button
              type="button"
              className={`grouped-nav-trigger ${isGroupActive ? 'active' : ''} ${isOpen ? 'open' : ''}`}
              onClick={() => setOpenGroup(isOpen ? null : grp.key)}
              aria-expanded={isOpen}
              aria-haspopup="menu"
            >
              <GroupIcon size={15} />
              <span className="grouped-nav-label">
                {grp.label}
                {activeChild && (
                  <span className="grouped-nav-active-sub"> · {activeChild.shortLabel}</span>
                )}
              </span>
              {activeChild?.badgeText && (
                <span className={`nav-tab-badge ${activeChild.badgeTone || 'blue'}`}>
                  {activeChild.badgeText}
                </span>
              )}
              <ChevronDown
                size={13}
                style={{
                  transition: 'transform 0.16s ease',
                  transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                  opacity: 0.7,
                }}
              />
            </button>

            {isOpen && (
              <div className="grouped-nav-dropdown" role="menu">
                <div className="grouped-nav-dropdown-header">{grp.label}</div>
                {grp.items.map((item) => {
                  const ItemIcon = item.icon;
                  const isItemActive = view === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="menuitem"
                      className={`grouped-nav-option ${isItemActive ? 'active' : ''}`}
                      onClick={() => handleChoose(item.id)}
                    >
                      <span className={`grouped-nav-option-icon ${isItemActive ? 'active' : ''}`}>
                        <ItemIcon size={16} />
                      </span>
                      <span className="grouped-nav-option-body">
                        <span className="grouped-nav-option-top">
                          <strong>{item.label}</strong>
                          {item.badgeText && (
                            <span className={`nav-tab-badge ${item.badgeTone || 'blue'}`}>
                              {item.badgeText}
                            </span>
                          )}
                        </span>
                        <small>{item.description}</small>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}

      {/* Acceso directo 1-clic a Informe Semanal */}
      <button
        type="button"
        className={`grouped-nav-trigger direct-executive ${view === 'informe_german' ? 'active' : ''}`}
        onClick={() => handleChoose('informe_german')}
        title="Informe Semanal: Proyección de recaudo, Tesorería, CxP por edades y Gestión Crítica"
      >
        <FileSpreadsheet size={15} />
        <span className="grouped-nav-label">Informe Semanal</span>
        <span className="nav-tab-badge blue">Gerencial</span>
      </button>
    </nav>
  );
}
