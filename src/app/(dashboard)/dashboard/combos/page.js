"use client";

import { useState, useEffect } from "react";
import { Card, Button, CardSkeleton, ConfirmModal, ComboFormModal } from "@/shared/components";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";

export default function CombosPage() {
  const [combos, setCombos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingCombo, setEditingCombo] = useState(null);
  const [activeProviders, setActiveProviders] = useState([]);
  const [confirmState, setConfirmState] = useState(null);
  const [searchQuery, setSearchQuery] = useState("");
  const { copied, copy } = useCopyToClipboard();

  /* eslint-disable react-hooks/immutability --
     One-time bootstrap fetch on mount; fetchData is declared below. */
  useEffect(() => {
    fetchData();
  }, []);

  // Case-insensitive search over the combo name and its model ids, so both
  // "deepseek" and "deepseek-v4.1-flash" find the right rows.
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredCombos = normalizedQuery
    ? combos.filter((c) => {
        if (String(c.name || "").toLowerCase().includes(normalizedQuery)) return true;
        return (c.models || []).some((m) => String(m).toLowerCase().includes(normalizedQuery));
      })
    : combos;

  const fetchData = async () => {
    try {
      const [combosRes, providersRes] = await Promise.all([
        fetch("/api/combos", { cache: "no-store" }),
        fetch("/api/providers", { cache: "no-store" }),
      ]);

      const combosData = await combosRes.json();
      const providersData = await providersRes.json();
      
      if (combosRes.ok) setCombos((combosData.combos || []).filter(c => !c.kind || c.kind === "llm"));
      if (providersRes.ok) {
        setActiveProviders((providersData.connections || []).filter((c) => c.isActive !== false));
      }
    } catch (error) {
      console.log("Error fetching data:", error);
    } finally {
      setLoading(false);
    }
  };

  const handleCreate = async (data) => {
    try {
      const res = await fetch("/api/combos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (res.ok) {
        await fetchData();
        setShowCreateModal(false);
      } else {
        const err = await res.json();
        alert(err.error || "Failed to create combo");
      }
    } catch (error) {
      console.log("Error creating combo:", error);
    }
  };

  const handleUpdate = async (id, data) => {
    try {
      const res = await fetch(`/api/combos/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (res.ok) {
        await fetchData();
        setEditingCombo(null);
      } else {
        const err = await res.json();
        alert(err.error || "Failed to update combo");
      }
    } catch (error) {
      console.log("Error updating combo:", error);
    }
  };

  const handleDelete = async (id) => {
    const combo = combos.find((c) => c.id === id);
    setConfirmState({
      title: "Delete Combo",
      message: combo ? `Delete combo "${combo.name}"?` : "Delete this combo?",
      onConfirm: async () => {
        setConfirmState((prev) => (prev ? { ...prev, loading: true } : null));
        try {
          const res = await fetch(`/api/combos/${id}`, { method: "DELETE" });
          if (res.ok) {
            setCombos((prev) => prev.filter((c) => c.id !== id));
            setEditingCombo(null);
          } else {
            alert("Failed to delete combo");
          }
          setConfirmState(null);
        } catch (error) {
          console.log("Error deleting combo:", error);
          alert("Failed to delete combo");
          setConfirmState((prev) => (prev ? { ...prev, loading: false } : null));
        }
      }
    });
  };

  if (loading) {
    return (
      <div className="flex flex-col gap-6">
        <CardSkeleton />
        <CardSkeleton />
        <CardSkeleton />
        <CardSkeleton />
        <CardSkeleton />
        <CardSkeleton />
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-4 px-1 sm:px-0">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:w-64">
          <span className="material-symbols-outlined pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[18px] text-text-muted">
            search
          </span>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search combos…"
            aria-label="Search combos"
            className="h-10 w-full rounded-[10px] border border-border-subtle bg-surface pl-10 pr-9 text-sm text-text-main placeholder-text-muted/70 focus:border-brand-500/40 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-text-muted transition-colors hover:text-text-main"
            >
              <span className="material-symbols-outlined text-[16px]">close</span>
            </button>
          )}
        </div>
        <Button icon="add" onClick={() => setShowCreateModal(true)} className="w-full sm:w-auto whitespace-nowrap">
          New Combo
        </Button>
      </div>

      {filteredCombos.length ? (
        <div className="flex flex-col gap-3">
          {filteredCombos.map((combo) => (
            <ComboCard key={combo.id} combo={combo} copied={copied} onCopy={copy}
              onEdit={() => setEditingCombo(combo)} />
          ))}
        </div>
      ) : (
        <Card>
          <p className="py-6 text-center text-sm text-text-muted">
            {normalizedQuery ? "No matching combos" : "No combos yet"}
          </p>
        </Card>
      )}

      {/* Create Modal - Use key to force remount and reset state */}
      {showCreateModal && (
        <ComboFormModal
          key="create"
          isOpen={showCreateModal}
          onClose={() => setShowCreateModal(false)}
          onSave={handleCreate}
          activeProviders={activeProviders}
        />
      )}

      {editingCombo && (
        <ComboFormModal
          key={editingCombo.id}
          isOpen={!confirmState}
          combo={editingCombo}
          onClose={() => setEditingCombo(null)}
          onSave={(data) => handleUpdate(editingCombo.id, data)}
          onDelete={() => handleDelete(editingCombo.id)}
          activeProviders={activeProviders}
        />
      )}

      {confirmState && (
        <ConfirmModal
          isOpen
          onClose={() => !confirmState.loading && setConfirmState(null)}
          onConfirm={confirmState.onConfirm}
          title={confirmState.title}
          message={confirmState.message}
          confirmText="Delete"
          loading={confirmState.loading}
        />
      )}
    </div>
  );
}

function ComboCard({ combo, copied, onCopy, onEdit }) {
  const actionClass = "inline-flex size-8 items-center justify-center rounded-md text-text-muted transition-colors hover:bg-surface-2 hover:text-text-main focus-visible:outline-2 focus-visible:outline-primary";

  return (
    <Card padding="none" className="px-4 py-3">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2">
          <h2 className="max-w-full wrap-anywhere text-sm font-semibold leading-snug tracking-tight text-text-main">
            {combo.name}
          </h2>
          {combo.models.length > 0 ? (
            <ol role="list" aria-label="Configured model order" className="flex min-w-0 max-w-full flex-wrap gap-1.5">
              {combo.models.map((model, index) => (
                <li key={index} className={`flex min-w-0 max-w-full items-baseline gap-1.5 rounded-md px-2 py-1 text-xs leading-4 ${index === 0 ? "bg-primary/10 text-primary" : "bg-surface-2 text-text-muted"}`}>
                  <span aria-hidden="true" className="shrink-0 text-[10px] tabular-nums">{index + 1}</span>
                  <code className="min-w-0 wrap-anywhere font-sans">{model}</code>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-xs text-text-muted">No models configured</p>
          )}
        </div>
        <div className="flex shrink-0 gap-1">
          <button type="button" onClick={() => onCopy(combo.name, combo.id)} className={actionClass}
            aria-label="Copy model name" title="Copy model name">
            <span aria-hidden="true" className="material-symbols-outlined text-[16px]">
              {copied === combo.id ? "check" : "content_copy"}
            </span>
          </button>
          <button type="button" onClick={onEdit} className={actionClass} aria-label="Edit combo" title="Edit combo">
            <span aria-hidden="true" className="material-symbols-outlined text-[16px]">edit</span>
          </button>
        </div>
      </div>
    </Card>
  );
}
