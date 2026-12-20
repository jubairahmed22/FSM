'use client';

import { useEffect, useState } from 'react';

/**
 * Every page is server-rendered and shows before its scripts have loaded. Anything typed or chosen in a
 * form during that gap is reset when React takes over, and on a slow phone connection the gap
 * can be seconds. Until then the content is `inert`: visible and readable, but not yet
 * focusable or editable, so nothing a person enters can be silently lost.
 */
export function HydrationGate({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    // Runs once, after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setReady(true);
  }, []);
  return (
    <div inert={!ready} data-hydration-gate="" className="contents">
      {children}
    </div>
  );
}
