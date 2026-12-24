import { Soup } from "lucide-react";
export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <span className="brand">
      <span className="brand-mark">
        <Soup size={23} strokeWidth={1.8} />
      </span>
      {!compact && (
        <span>
          今天吃什么<span className="brand-sub">CAMPUS BITES</span>
        </span>
      )}
    </span>
  );
}
