import { useLayoutEffect, useRef } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { usePhoneLayout } from "../../lib/usePhoneLayout";

// Keep an opened finance item in browser history; the shell restores list scroll.
export function useFinanceNavigation(parameter: "expense" | "payment") {
  const isPhone = usePhoneLayout();
  const location = useLocation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const selected = params.get(parameter);
  const liveLocation = useRef(location);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useLayoutEffect(() => { liveLocation.current = location; }, [location]);
  function open(id: string) {
    setParams(current => {
      const next = new URLSearchParams(current); next.set(parameter, id); return next;
    }, { state: { financeReturn: `${location.pathname}${location.search}`, financeParameter: parameter } });
  }
  function close() {
    // A completed save may retain this callback after Back, another selection,
    // or navigation away. Only close the same history entry that opened it.
    const current = liveLocation.current;
    if (!mounted.current || !selected || current.key !== location.key || current.pathname !== location.pathname ||
      new URLSearchParams(current.search).get(parameter) !== selected) return;
    if (current.state?.financeParameter === parameter && typeof current.state?.financeReturn === "string") {
      navigate(-1);
    } else {
      setParams(current => {
        const next = new URLSearchParams(current); next.delete(parameter); return next;
      }, { replace: true });
    }
  }
  return { isPhone, selected, open, close };
}
