import { useEffect, useState } from 'react';
import { ArrowUp } from 'lucide-react';

/**
 * Botón flotante global "Volver arriba" (SRP).
 * Aparece suavemente al desplazarse más de 420px en cualquier vista.
 */
export function ScrollToTopButton() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      setVisible(window.scrollY > 420);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  if (!visible) return null;

  return (
    <button
      type="button"
      onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
      className="floating-scroll-top-btn"
      aria-label="Volver arriba"
      title="Volver al inicio de la página"
    >
      <ArrowUp size={17} />
      <span>Subir</span>
    </button>
  );
}
