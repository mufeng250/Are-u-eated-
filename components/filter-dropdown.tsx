"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

type Option = { value: string; label: string };

export default function FilterDropdown({ label, value, options, onChange, icon, disabled = false, className = "" }: {
  label: string;
  value: string;
  options: Option[];
  onChange: (value: string) => void;
  icon?: ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [position, setPosition] = useState({ left: 0, top: 0, width: 200, maxHeight: 300 });
  const selected = options.findIndex(option => option.value === value);
  const listId = `filter-${id}`;

  function show(index = Math.max(0, selected)) {
    if (disabled || !options.length) return;
    setActive(index);
    setOpen(true);
  }
  function choose(index: number) {
    if (!options[index]) return;
    onChange(options[index].value);
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  useEffect(() => {
    if (!open) return;
    const update = () => {
      const box = trigger.current?.getBoundingClientRect();
      if (!box) return;
      const width = Math.min(Math.max(box.width, 200), window.innerWidth - 24);
      const below = window.innerHeight - box.bottom - 20;
      const above = box.top - 20;
      const height = Math.min(options.length * 40 + 45, 340);
      const upwards = below < Math.min(height, 220) && above > below;
      const maxHeight = Math.min(340, Math.max(100, upwards ? above : below));
      setPosition({
        width,
        maxHeight,
        left: Math.max(12, Math.min(box.left, window.innerWidth - width - 12)),
        top: upwards ? Math.max(12, box.top - Math.min(height, maxHeight) - 8) : box.bottom + 8,
      });
    };
    update();
    const outside = (event: PointerEvent) => {
      if (!trigger.current?.contains(event.target as Node) && !menu.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, options.length]);
  useEffect(() => {
    if (open) document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, listId]);

  function keyboard(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "Tab") { setOpen(false); return; }
    if (event.key === "Escape") { setOpen(false); event.preventDefault(); return; }
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      if (!open) show(event.key === "End" ? options.length - 1 : Math.max(0, selected));
      else setActive(index => event.key === "Home" ? 0 : event.key === "End" ? options.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
    } else if (open && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault(); choose(active);
    }
  }

  return <>
    <button ref={trigger} type="button" role="combobox" aria-label={label} aria-expanded={open} aria-haspopup="listbox" aria-controls={open ? listId : undefined} aria-activedescendant={open ? `${listId}-${active}` : undefined}
      className={`filter-select custom-filter ${selected > 0 ? "has-value" : ""} ${open ? "is-expanded" : ""} ${className}`} disabled={disabled}
      onClick={() => open ? setOpen(false) : show()} onKeyDown={keyboard}>
      {icon}<span className="custom-filter-value">{options[selected]?.label || value || label}</span><ChevronDown className="filter-chevron" size={13}/>
    </button>
    {open && !disabled && createPortal(<div ref={menu} className="filter-popover" style={position}>
      <div className="filter-popover-caption">选择{label}</div>
      <div id={listId} role="listbox" aria-label={label} className="filter-option-list">
        {options.map((option, index) => <div key={option.value} id={`${listId}-${index}`} role="option" aria-selected={value === option.value}
          className={`filter-option ${index === active ? "is-focused" : ""}`} onPointerMove={() => setActive(index)} onPointerDown={event => event.preventDefault()} onClick={() => choose(index)}>
          <span>{option.label}</span>{value === option.value && <Check size={15} strokeWidth={2}/>}
        </div>)}
      </div>
    </div>, trigger.current?.closest("dialog") ?? document.body)}
  </>;
}
