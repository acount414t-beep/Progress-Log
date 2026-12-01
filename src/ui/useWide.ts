import { useEffect, useState } from 'react';

/** Wide enough for the map to sit beside the app (maximised, full screen, landscape tablet). */
export const WIDE_QUERY = '(min-width: 1100px)';

export function useWide() {
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia(WIDE_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(WIDE_QUERY);
    const on = () => setWide(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return wide;
}
