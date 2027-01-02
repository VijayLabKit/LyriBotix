import { useEffect, useRef } from "react";

let layerSeq = 0;
const closedLayers = new Set();

export function isClosedOverlayLayer(id) {
  return Boolean(id) && closedLayers.has(id);
}

export function forgetClosedOverlayLayer(id) {
  closedLayers.delete(id);
}

/**
 * Gives an overlay (dialog, sheet, menu, queue, lyrics, player) its own
 * browser history entry. Phone Back / browser Back closes only the top
 * overlay; closing it with the UI pops that history entry.
 */
export default function useOverlayBack(open, setOpen) {
  const layerIdRef = useRef(null);

  useEffect(() => {
    if (open) {
      if (!layerIdRef.current) {
        layerSeq += 1;
        const id = `lb-overlay-${Date.now()}-${layerSeq}`;
        layerIdRef.current = id;
        closedLayers.delete(id);
        const base =
          window.history.state && typeof window.history.state === "object"
            ? window.history.state
            : { lbPage: true, page: "home", options: {}, depth: 0 };
        window.history.pushState({ ...base, lbOverlay: true, layerId: id }, "");
      }
      return;
    }
    if (layerIdRef.current) {
      const id = layerIdRef.current;
      layerIdRef.current = null;
      // This layer is no longer visible. If another layer or page was pushed
      // above it, remember it so Back skips the stale entry automatically.
      closedLayers.add(id);
      if (window.history.state?.layerId === id) {
        window.history.back();
      }
    }
  }, [open]);

  useEffect(() => {
    const onPop = (event) => {
      const id = layerIdRef.current;
      if (!id) return;
      const state = event.state;
      if (state && state.layerId === id) return; // moved forward back onto this layer
      layerIdRef.current = null;
      closedLayers.add(id);
      setOpen(false);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [setOpen]);

  // If the overlay unmounts without toggling open=false, pop its layer.
  useEffect(
    () => () => {
      const id = layerIdRef.current;
      layerIdRef.current = null;
      if (!id) return;
      closedLayers.add(id);
      if (window.history.state?.layerId === id) {
        window.history.back();
      }
    },
    []
  );
}
