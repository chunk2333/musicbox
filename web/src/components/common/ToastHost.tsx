/** Toast 通知宿主：挂在 App 根部 */
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';
import { useToastStore } from '../../state/toast';

export function ToastHost() {
  const toasts = useToastStore((s) => s.toasts);
  const dismiss = useToastStore((s) => s.dismiss);

  if (toasts.length === 0) return null;
  return (
    <div className="toast-container" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`}>
          {t.kind === 'success' ? (
            <CheckCircle2 size={17} className="text-accent" />
          ) : t.kind === 'error' ? (
            <AlertCircle size={17} className="text-error" />
          ) : (
            <Info size={17} />
          )}
          <span className="grow">{t.message}</span>
          <button className="icon-btn toast-close" onClick={() => dismiss(t.id)} aria-label="关闭提示">
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}