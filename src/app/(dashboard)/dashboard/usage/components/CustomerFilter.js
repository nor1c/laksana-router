"use client";

import { useEffect, useId, useState } from "react";

const control = "min-h-10 rounded-lg px-3 text-sm font-medium shadow-[0_2px_6px_var(--shadow-edge-drop)] focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-primary";

export default function CustomerFilter({ customers, value, onChange }) {
  const id = useId();
  const [query, setQuery] = useState(null);
  const [activeIndex, setActiveIndex] = useState(-1);
  const open = query !== null;
  const options = [{ id: "", name: "All customers" }, ...customers];
  const selected = options.find((option) => option.id === value);
  const search = query?.trim().toLocaleLowerCase() || "";
  const matches = options.filter(({ name }) => name.toLocaleLowerCase().includes(search));
  const listId = `${id}-options`;
  const activeId = open && matches[activeIndex] ? `${listId}-${activeIndex}` : undefined;

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  function close() {
    setQuery(null);
    setActiveIndex(-1);
  }

  function select(customerId) {
    onChange(customerId);
    close();
  }

  function handleKeyDown(event) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) setQuery("");
      const step = event.key === "ArrowDown" ? 1 : -1;
      if (matches.length) {
        const next = activeIndex < 0 && step < 0 ? matches.length - 1 : activeIndex + step;
        setActiveIndex((next + matches.length) % matches.length);
      }
    } else if (open && event.key === "Enter" && (matches[activeIndex] || matches.length === 1)) {
      event.preventDefault();
      select((matches[activeIndex] || matches[0]).id);
    } else if (open && event.key === "Escape") {
      event.preventDefault();
      close();
    }
  }

  return (
    <div className="relative grid w-full min-w-0 gap-1.5 sm:w-56">
      <label htmlFor={id} className="text-xs font-semibold">Customer</label>
      <div className="relative">
        <input
          id={id}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={activeId}
          autoComplete="off"
          placeholder="Search customers"
          className={`${control} w-full min-w-0 bg-surface-2 pr-9 text-text-main`}
          value={query ?? selected?.name ?? "Selected customer"}
          onFocus={() => setQuery("")}
          onClick={() => { if (!open) setQuery(""); }}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(-1);
          }}
          onKeyDown={handleKeyDown}
          onBlur={close}
        />
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-text-muted">
          <span aria-hidden="true" className="material-symbols-outlined text-[18px]!">expand_more</span>
        </span>
      </div>
      {open && (
        <div className="absolute inset-x-0 top-full z-30 mt-1 rounded-lg bg-surface p-1 shadow-(--shadow-elev)">
          <ul id={listId} role="listbox" aria-label="Customers" className="max-h-56 overflow-y-auto">
            {matches.map((option, index) => (
              <li
                key={option.id}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={option.id === value}
                className={`cursor-pointer break-words rounded-md px-3 py-2 text-sm hover:bg-surface-2 ${index === activeIndex ? "bg-surface-3" : ""} ${option.id === value ? "font-semibold" : ""}`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => select(option.id)}
              >
                {option.name}
              </li>
            ))}
          </ul>
          {!matches.length && <p role="status" className="px-3 py-2 text-sm text-text-muted">No matching customers</p>}
        </div>
      )}
    </div>
  );
}
