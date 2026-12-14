import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { usePhoneLayout } from "../../lib/usePhoneLayout";

// Keep an opened finance item in browser history; the shell restores list scroll.
export function useFinanceNavigation(parameter: "expense" | "payment") {
  const isPhone = usePhoneLayout();
  const location = useLocation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const selected = params.get(parameter);
  function open(id: string) {
    setParams(current => {
      const next = new URLSearchParams(current); next.set(parameter, id); return next;
    }, { state: { financeReturn: `${location.pathname}${location.search}`, financeParameter: parameter } });
  }
  function close() {
    if (location.state?.financeParameter === parameter && typeof location.state?.financeReturn === "string") {
      navigate(-1);
    } else {
      setParams(current => {
        const next = new URLSearchParams(current); next.delete(parameter); return next;
      }, { replace: true });
    }
  }
  return { isPhone, selected, open, close };
}
