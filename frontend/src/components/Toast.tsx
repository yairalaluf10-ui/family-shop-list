import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";

type Kind = "info" | "warn" | "error";
interface Ctx {
  show: (text: string, kind?: Kind) => void;
}
const ToastCtx = createContext<Ctx>({ show: () => {} });
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ text: string; kind: Kind; id: number } | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const show = useCallback((text: string, kind: Kind = "info") => {
    window.clearTimeout(timer.current);
    setToast({ text, kind, id: Date.now() });
    timer.current = window.setTimeout(() => setToast(null), 4000);
  }, []);

  return (
    <ToastCtx.Provider value={{ show }}>
      {children}
      <div className="toast-region" role="status" aria-live="polite">
        {toast && (
          <div key={toast.id} className={`toast toast-${toast.kind}`}>
            {toast.text}
          </div>
        )}
      </div>
    </ToastCtx.Provider>
  );
}
