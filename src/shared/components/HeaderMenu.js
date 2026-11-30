"use client";

export default function HeaderMenu({ onLogout }) {
  return (
    <button
      type="button"
      onClick={onLogout}
      className="flex size-10 items-center justify-center rounded-full text-text-muted transition-colors hover:bg-surface-2 hover:text-danger"
      aria-label="Logout"
      title="Logout"
    >
      <span className="material-symbols-outlined text-[22px]" aria-hidden="true">logout</span>
    </button>
  );
}
