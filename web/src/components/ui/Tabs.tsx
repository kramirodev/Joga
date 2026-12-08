import { useEffect, useRef, type FocusEvent, type KeyboardEvent } from "react";

import { tabId, tabPanelId } from "./tab-ids";

export interface TabItem {
  id: string;
  label: string;
  count?: number;
  countLabel?: string;
}

export function Tabs({
  items,
  active,
  onChange,
  idBase,
  ariaLabel,
}: {
  items: TabItem[];
  active: string;
  onChange: (id: string) => void;
  idBase: string;
  ariaLabel: string;
}) {
  const listRef = useRef<HTMLDivElement>(null);

  function reveal(element: HTMLElement | null) {
    const list = listRef.current;
    if (!list || !element) return;
    if (list.scrollWidth <= list.clientWidth) return;
    const listRect = list.getBoundingClientRect();
    const itemRect = element.getBoundingClientRect();
    if (itemRect.left >= listRect.left && itemRect.right <= listRect.right) return;
    // Mantém o item inteiro na viewport: centraliza só quando ele está fora.
    list.scrollLeft += itemRect.left - listRect.left - (listRect.width - itemRect.width) / 2;
  }

  // Ao trocar de aba por clique, atalho ou deep link, a aba ativa (inclusive a
  // que estava fora da faixa rolável no celular) fica inteira na tela.
  useEffect(() => {
    reveal(listRef.current?.querySelector<HTMLElement>(`#${tabId(idBase, active)}`) ?? null);
  }, [active, idBase, items.length]);

  function onFocus(event: FocusEvent<HTMLDivElement>) {
    const target = event.target;
    if (target instanceof HTMLElement) reveal(target.closest<HTMLElement>('[role="tab"]'));
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = items.findIndex((item) => item.id === active);
    if (index < 0) return;
    let next: number;
    if (event.key === "ArrowRight") next = (index + 1) % items.length;
    else if (event.key === "ArrowLeft") next = (index - 1 + items.length) % items.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = items.length - 1;
    else return;
    event.preventDefault();
    const target = items[next];
    if (!target) return;
    onChange(target.id);
    listRef.current?.querySelector<HTMLButtonElement>(`#${tabId(idBase, target.id)}`)?.focus();
  }

  return (
    <div
      ref={listRef}
      className="tabs"
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
    >
      {items.map((item) => {
        const selected = active === item.id;
        return (
          <button
            key={item.id}
            id={tabId(idBase, item.id)}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={tabPanelId(idBase, item.id)}
            tabIndex={selected ? 0 : -1}
            className={selected ? "tab tab--active" : "tab"}
            onClick={() => onChange(item.id)}
          >
            {item.label}
            {item.count !== undefined ? (
              <span className="tab__count" aria-label={item.countLabel}>
                {item.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
