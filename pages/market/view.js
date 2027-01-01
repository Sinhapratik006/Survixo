import { useEffect, useState } from 'react';
import MarketDetail from '../../components/MarketDetail';

/** Serves /market/<id> for models that were not prerendered; the id comes from the address bar. */
export default function MarketViewPage() {
  const [id, setId] = useState(null);
  useEffect(() => {
    const last = window.location.pathname.split('/').filter(Boolean).pop() ?? '';
    try {
      setId(decodeURIComponent(last));
    } catch {
      setId(last);
    }
  }, []);
  return <MarketDetail id={id} />;
}
