import { useCallback, useEffect, useRef, useState } from "react";

// Minimal async loader: { status: 'loading'|'ready'|'error', data, error, reload, setData }.
// Stale responses are dropped so fast navigation never shows the wrong prospect.
export function useResource(loader, deps) {
  const [state, setState] = useState({ status: "loading", data: null, error: null });
  const token = useRef(0);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const load = useCallback(async () => {
    const id = ++token.current;
    setState((s) => ({ ...s, status: "loading", error: null }));
    try {
      const data = await loader();
      if (id === token.current) setState({ status: "ready", data, error: null });
    } catch (error) {
      if (id === token.current) setState({ status: "error", data: null, error });
    }
  }, deps);

  useEffect(() => {
    load();
    return () => {
      token.current++;
    };
  }, [load]);

  const setData = useCallback(
    (next) => setState((s) => ({ ...s, data: typeof next === "function" ? next(s.data) : next })),
    [],
  );

  return { ...state, reload: load, setData };
}
