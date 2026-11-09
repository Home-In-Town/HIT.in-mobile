// Reads the public layout for a slug so entry points can show a plot-layout
// preview / "View Plot Layout" / "Share plot layout" only when the project has
// an overlay (R9.2, R9.14, R9.23).
//
// Uses projectsApiExtended.getLayout, which has a shared 15 s cache and
// in-flight de-duping, so the modal card, the property sheet and the viewer
// screen do not each cost a request. A fetch failure or overlay: null resolves
// to null WITHOUT an error being shown: the entry points simply do not render.
import { useEffect, useState } from 'react';
import { projectsApiExtended } from '../lib/api';
import type { PublicLayout } from '../lib/plotLayout';

/** The layout when it has an overlay, else null (also null while loading / on failure). */
export function usePlotLayoutOverlay(slug: string | null | undefined): PublicLayout | null {
  const [layout, setLayout] = useState<PublicLayout | null>(null);
  const key = String(slug || '').trim();
  useEffect(() => {
    let alive = true;
    setLayout(null);
    if (!key) return undefined;
    projectsApiExtended.getLayout(key)
      .then(l => { if (alive) setLayout(l.overlay ? l : null); })
      .catch(() => { if (alive) setLayout(null); });
    return () => { alive = false; };
  }, [key]);
  return layout;
}
