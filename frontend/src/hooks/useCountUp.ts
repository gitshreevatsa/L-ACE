import { useEffect, useRef, useState } from 'react';

/**
 * Animates a number from `from` to `to` over `duration` ms.
 * Returns the current animated value (rounded to `decimals` places).
 */
export function useCountUp(
  to: number,
  duration = 800,
  decimals = 0,
): number {
  const [value, setValue] = useState(0);
  const prevTo = useRef(0);
  const raf = useRef<number>(0);

  useEffect(() => {
    const from = prevTo.current;
    prevTo.current = to;
    const start = performance.now();

    const tick = (now: number) => {
      const elapsed = now - start;
      const progress = Math.min(elapsed / duration, 1);
      // Ease out cubic
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = from + (to - from) * eased;
      setValue(parseFloat(current.toFixed(decimals)));
      if (progress < 1) {
        raf.current = requestAnimationFrame(tick);
      }
    };

    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
  }, [to, duration, decimals]);

  return value;
}
