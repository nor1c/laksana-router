"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { Button, Modal, Tooltip } from "@/shared/components/index.js";
import { ACTIVE_DAY_MS } from "@/shared/constants/apiKeys.js";
import TokenPackFields, { ValidityFields } from "./TokenPackFields.js";
import TokenAmountInput from "./TokenAmountInput.js";
import { defaultPeriod, periodPatch, unchangedPeriod } from "./PeriodFields.js";

const number = new Intl.NumberFormat();
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function PackExpiry({ pack }) {
  if (pack.expiresAt === null) return "Permanent";
  if (pack.status === "paused" || (pack.suspended && pack.remainingActiveMs > 0)) {
    const days = Math.ceil(pack.remainingActiveMs / ACTIVE_DAY_MS);
    return `Paused · ${days} ${days === 1 ? "day" : "days"} left`;
  }
  return (
    <>
      <time dateTime={pack.expiresAt}>{date.format(new Date(pack.expiresAt))}</time>
      {pack.remainingActiveMs === 0 && <span className="ml-2 text-xs text-text-muted">Expired</span>}
    </>
  );
}

function PackEditor({ pack, saving, error, onCancel, onSave }) {
  const [amount, setAmount] = useState(String(pack.remainingTokens));
  const [period, setPeriod] = useState(unchangedPeriod);
  const remainingTokens = Number(amount);
  const balanceChanged = remainingTokens !== pack.remainingTokens;
  const validAmount = amount !== "" && Number.isSafeInteger(remainingTokens) && remainingTokens <= pack.tokens;
  const changed = balanceChanged || period.mode !== "unchanged";

  return (
    <form className="space-y-3 border-t border-border-subtle pt-3" onSubmit={(event) => {
      event.preventDefault();
      if (saving || !validAmount || !changed) return;
      onSave(pack.id, period, {
        ...(balanceChanged && { remainingTokens, expectedRemainingTokens: pack.remainingTokens }),
      });
    }}>
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
      <TokenAmountInput label="Remaining tokens" required value={amount} onChange={setAmount} disabled={saving}
        hint={`Up to ${number.format(pack.tokens)} tokens from this grant.`} />
      <ValidityFields allowUnchanged label="Pack expiry" period={period} onPeriodChange={setPeriod} disabled={saving} />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" disabled={saving} onClick={onCancel}>Cancel</Button>
        <Button type="submit" size="sm" disabled={saving || !validAmount || !changed}>Save pack</Button>
      </div>
    </form>
  );
}

async function loadPacks(endpoint) {
  const response = await fetch(endpoint, { cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Failed to load token packs");
  return data.customer.tokenPacks;
}

export default function TokenPacksModal({ customer, onClose, onUpdate }) {
  const [packs, setPacks] = useState(null);
  const [amount, setAmount] = useState("");
  const [period, setPeriod] = useState(defaultPeriod);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [editingPack, setEditingPack] = useState(null);
  const purchase = useRef(null);
  const endpoint = `/api/customers/${customer.id}`;

  useEffect(() => {
    let active = true;
    loadPacks(endpoint).then((result) => {
      if (active) setPacks(result);
    }).catch((problem) => {
      if (active) setError(problem.message);
    });
    return () => { active = false; };
  }, [endpoint]);

  const addPack = async (event) => {
    event.preventDefault();
    if (saving) return;
    const tokens = Number(amount);
    if (!Number.isSafeInteger(tokens) || tokens < 1) {
      setError("Enter a positive whole number of tokens.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      if (!purchase.current) {
        const validity = periodPatch(period);
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        const purchaseId = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
        purchase.current = { purchaseId, tokens, ...validity };
      }
      const response = await fetch(endpoint, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ addTokens: purchase.current }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Failed to add token pack");
      onUpdate(data.customer);
      setAmount("");
      setPeriod(defaultPeriod);
      purchase.current = null;
      setPacks(await loadPacks(endpoint));
    } catch (problem) {
      setError(problem.message);
    } finally {
      setSaving(false);
    }
  };

  const savePack = async (id, period, changes, closeEditor = true) => {
    setSaving(true);
    setError("");
    try {
      const response = await fetch(endpoint, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updateTokenPack: { id, ...changes, ...periodPatch(period) } }),
      });
      const data = await response.json();
      if (!response.ok) {
        setPacks(await loadPacks(endpoint));
        throw new Error(data.error || "Failed to update token pack");
      }
      onUpdate(data.customer);
      if (closeEditor) setEditingPack(null);
      setPacks(await loadPacks(endpoint));
    } catch (problem) {
      setError(problem.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen title={`Token packs · ${customer.name}`} size="lg" showTrafficLights={false} onClose={() => !saving && onClose()}>
      <div className="space-y-4">
        <p className="text-sm text-text-muted">Tokens are drawn from the oldest available pack first.</p>
        {error && editingPack === null && <p role="alert" className="text-sm text-danger">{error}</p>}
        <form onSubmit={addPack} className="space-y-3">
          <TokenPackFields title="New token pack" amount={amount} period={period} disabled={saving}
            onAmountChange={(value) => { setAmount(value); purchase.current = null; }}
            onPeriodChange={(value) => { setPeriod(value); purchase.current = null; }} />
          <div className="flex justify-end">
            <Button type="submit" disabled={saving || packs === null || editingPack !== null}>{saving && editingPack === null ? "Adding…" : "Add pack"}</Button>
          </div>
        </form>
        {packs?.length > 0 ? (
          <div className="overflow-hidden rounded-xl ring-1 ring-inset ring-border-subtle">
            <table className="w-full table-fixed text-left text-xs" aria-label="Token pack history">
              <thead className="bg-surface-2 text-text-muted">
                <tr>
                  <th scope="col" className="px-2 py-2 font-medium">Added</th>
                  <th scope="col" className="px-2 py-2 font-medium">Expiry</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Balance</th>
                  <th scope="col" className="w-[3.75rem] px-1 py-2"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {packs.map((pack) => (
                  <Fragment key={pack.id}>
                    <tr className="align-top">
                      <td className="px-2 py-2 text-text-muted [overflow-wrap:anywhere]">
                        <time dateTime={pack.createdAt}>{date.format(new Date(pack.createdAt))}</time>
                      </td>
                      <td className="px-2 py-2 [overflow-wrap:anywhere]">
                        <PackExpiry pack={pack} />
                        {pack.suspended && <span className="mt-1 block font-medium text-text-muted">Suspended</span>}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums [overflow-wrap:anywhere]">
                        <span className="block font-semibold">{number.format(pack.remainingTokens)}</span>
                        <span className="text-text-muted">of {number.format(pack.tokens)}</span>
                      </td>
                      <td className="px-1 py-2">
                        <div className="flex items-center justify-center gap-0.5">
                          <Tooltip text="Edit pack">
                            <Button variant="ghost" size="xs" icon="edit" className="w-6 px-0! [&_.material-symbols-outlined]:text-[14px]!" disabled={saving} onClick={() => {
                              setError("");
                              setEditingPack(editingPack === pack.id ? null : pack.id);
                            }} aria-expanded={editingPack === pack.id} aria-label={`Edit pack ${pack.id}`} />
                          </Tooltip>
                          <Tooltip text={pack.suspended ? "Resume pack" : "Suspend pack"}>
                            <Button variant="ghost" size="xs" icon={pack.suspended ? "play_arrow" : "block"} className="w-6 px-0! [&_.material-symbols-outlined]:text-[14px]!"
                              disabled={saving || (editingPack !== null && editingPack !== pack.id)}
                              aria-label={`${pack.suspended ? "Resume" : "Suspend"} pack ${pack.id}`}
                              onClick={() => savePack(pack.id, unchangedPeriod, { suspended: !pack.suspended }, false)} />
                          </Tooltip>
                        </div>
                      </td>
                    </tr>
                    {editingPack === pack.id && (
                      <tr className="bg-surface-2/40">
                        <td colSpan={4} className="px-3 pb-3">
                          <PackEditor key={`${pack.id}:${pack.remainingTokens}`} pack={pack} saving={saving} error={error}
                            onCancel={() => { setError(""); setEditingPack(null); }} onSave={savePack} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-text-muted">{packs ? "No token packs yet." : error ? "Pack history is unavailable." : "Loading token packs…"}</p>
        )}
      </div>
    </Modal>
  );
}
