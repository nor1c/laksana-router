"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { Card, Button, Input, Modal, CardSkeleton, ConfirmModal, SegmentedControl, Select, Tooltip } from "@/shared/components";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import EndpointRow from "./components/EndpointRow.js";
import { buildProviderList } from "@/shared/utils/aclProviderList";
import { ACTIVE_DAY_MS, BAN_REASON_LIMIT, CONTACT_LIMIT } from "@/shared/constants/apiKeys.js";
import { CUSTOMER_LOGIN_PATH } from "@/shared/constants/customerPortal.js";
import TokenPacksModal from "./components/TokenPacksModal.js";
import TokenPackFields, { ValidityFields } from "./components/TokenPackFields.js";
import { defaultPeriod, periodPatch, unchangedPeriod } from "./components/PeriodFields.js";

const tokenCount = new Intl.NumberFormat();
const initialCustomerForm = {
  contact: "", firstPackTokens: "1000000", unlimitedTokens: false,
  keyPeriod: defaultPeriod, packPeriod: defaultPeriod, rpm: "", isSuperUser: false,
};
const tokenModes = [{ value: "limited", label: "Limited" }, { value: "unlimited", label: "Unlimited" }];
const accessFilters = [
  { value: "all", label: "All statuses" },
  { value: "Active", label: "Active" },
  { value: "Banned", label: "Banned" },
  { value: "Expired", label: "Expired" },
];
const customerTypeFilters = [
  { value: "all", label: "All account types" },
  { value: "standard", label: "Standard customers" },
  { value: "superuser", label: "SuperUsers" },
];
const customerSortOptions = [
  { value: "created-asc", label: "Oldest created" },
  { value: "created-desc", label: "Newest created" },
  { value: "last-order", label: "Latest order" },
  { value: "name-asc", label: "Name A–Z" },
  { value: "name-desc", label: "Name Z–A" },
];
const customerFilterStyle = "h-9 py-0! border-border-subtle!";
const customerNameOrder = new Intl.Collator(undefined, { sensitivity: "base" });
const createKeyInputStyle = "h-9 rounded-lg bg-surface-2/40 py-0 shadow-none ring-1 ring-inset ring-border-subtle";

function RequestLimitInput({ value, onChange, disabled }) {
  return <Input label="Requests per minute" type="number" min={1} step={1}
    placeholder="Unlimited" hint="Leave blank for unlimited. Shared across this customer’s API keys."
    value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled}
    inputClassName={createKeyInputStyle} />;
}

function SuperUserCheckbox({ checked, onChange, disabled }) {
  return (
    <label className="flex items-start gap-2 rounded-lg bg-surface-2/45 p-3 text-sm">
      <input className="mt-1" type="checkbox" checked={checked} disabled={disabled}
        onChange={(event) => onChange(event.target.checked)} />
      <span>
        <span className="font-medium">SuperUser</span>
        <span className="block text-xs text-text-muted">Bypasses request limits, token limits, access expiry, and model permissions.</span>
      </span>
    </label>
  );
}

function formatActivePeriod(customer) {
  if (!customer) return "—";
  const { remainingActiveMs } = customer;
  if (remainingActiveMs === null) return "Permanent";
  if (remainingActiveMs === 0) return "0 days";
  if (remainingActiveMs < ACTIVE_DAY_MS) return "Less than 1 day";
  const days = Math.ceil(remainingActiveMs / ACTIVE_DAY_MS);
  return `${days} ${days === 1 ? "day" : "days"}`;
}

function KeyAction({ icon, label, keyName, onClick, disabled, className = "" }) {
  return (
    <Tooltip text={label}>
      <Button
        icon={icon}
        variant="ghost"
        size="xs"
        className={`h-7! w-7 shrink-0 px-0! [&_.material-symbols-outlined]:text-base! ${className}`}
        aria-label={`${label} for ${keyName}`}
        disabled={disabled}
        onClick={onClick}
      />
    </Tooltip>
  );
}
function maskKey(secret) {
  const suffix = secret.length > 8 ? secret.slice(-4) : "";
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap align-middle">
      <span className="sr-only">{suffix ? "API key ending in " : "API key hidden"}</span>
      <span aria-hidden="true" className="inline-flex items-center gap-0.5">
        {Array.from({ length: 8 }, (_, index) => (
          <span key={index} className="size-1 shrink-0 rounded-full bg-current" />
        ))}
      </span>
      <span className="w-[4ch] text-left">{suffix}</span>
    </span>
  );
}

export default function APIPageClient() {
  const [keys, setKeys] = useState([]);
  const [customerSearch, setCustomerSearch] = useState("");
  const [accessFilter, setAccessFilter] = useState("all");
  const [customerType, setCustomerType] = useState("all");
  const [customerSort, setCustomerSort] = useState("last-order");
  const [visibleKeys, setVisibleKeys] = useState(() => new Set());
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [newKeyName, setNewKeyName] = useState("");
  const [customers, setCustomers] = useState([]);
  const [customerForm, setCustomerForm] = useState(initialCustomerForm);
  const [createdCustomer, setCreatedCustomer] = useState(null);
  const [customerBusy, setCustomerBusy] = useState(false);
  const [bulkRpm, setBulkRpm] = useState(null);
  const [bulkSaving, setBulkSaving] = useState(false);
  const [bulkError, setBulkError] = useState("");
  const [bulkNotice, setBulkNotice] = useState("");
  const [editRpm, setEditRpm] = useState("");
  const [editSuperUser, setEditSuperUser] = useState(false);
  const [customerError, setCustomerError] = useState("");
  const [confirmState, setConfirmState] = useState(null);

  // ACL Edit Modal state
  const [editingKey, setEditingKey] = useState(null); // key object being edited
  const [editName, setEditName] = useState("");
  const [editProviders, setEditProviders] = useState([]); // selected provider IDs
  const [editProvidersAll, setEditProvidersAll] = useState(true);
  const [editCombos, setEditCombos] = useState(null);
  const [comboList, setComboList] = useState([]);
  const [loadingPermissions, setLoadingPermissions] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [editCustomerContact, setEditCustomerContact] = useState("");
  const [banKey, setBanKey] = useState(null);
  const [banReason, setBanReason] = useState("");
  const [banSaving, setBanSaving] = useState(false);
  const [editUnlimitedTokens, setEditUnlimitedTokens] = useState(false);
  const [editPeriod, setEditPeriod] = useState(unchangedPeriod);
  const [tokenPacksCustomer, setTokenPacksCustomer] = useState(null);
  const [providerList, setProviderList] = useState([]);

  const { copied, copy } = useCopyToClipboard();

  useEffect(() => {
    // eslint-disable-next-line react-hooks/immutability -- initial load after mount.
    fetchData();
  }, []);

  const handleOpenEditKey = async (key) => {
    const customer = key.customerId ? customers.find((item) => item.id === key.customerId) : null;
    setCustomerError("");
    setLoadingPermissions(true);
    try {
      const [providers, nodes, combos] = await Promise.all(
        ["/api/providers", "/api/provider-nodes", "/api/combos"].map(async (url) => {
          const response = await fetch(url, { cache: "no-store" });
          if (!response.ok) throw new Error("Failed to load customer permissions. Try again.");
          return response.json();
        }),
      );
      const providersForEdit = buildProviderList(providers.connections || [], nodes.nodes || []);
      setProviderList(providersForEdit);
      setComboList((combos.combos || []).filter((combo) => !combo.kind || combo.kind === "llm"));
      openEditKey(key, customer, providersForEdit);
    } catch {
      setCustomerError("Failed to load customer permissions. Try again.");
    } finally {
      setLoadingPermissions(false);
    }
  };

  const openEditKey = (key, customer, providersForEdit) => {
    setEditingKey(key);
    setEditName(customer?.name || key.name || "");
    setEditCustomerContact(customer?.contact || "");
    setEditUnlimitedTokens(customer?.configuredTokenQuota === null);
    setEditRpm(customer?.requestsPerMinute?.toString() ?? "");
    setEditSuperUser(customer?.isSuperUser ?? false);
    setEditPeriod(unchangedPeriod);
    setEditCombos(key.allowedCombos ?? null);
    const ap = key.allowedProviders;
    setEditProvidersAll(!ap);

    // Resolve stored ACL provider values to provider IDs in our list
    // Stored access rules can use a node id or its public prefix.
    if (ap) {
      const matched = new Set();
      for (const stored of ap) {
        // Try direct match with provider ID
        const direct = providersForEdit.find((p) => p.id === stored);
        if (direct) { matched.add(direct.id); continue; }
        const byAlias = providersForEdit.find((p) => p.alias === stored);
        if (byAlias) { matched.add(byAlias.id); continue; }
        // Try match by prefix (e.g. "tr" → TokenRouter)
        const byPrefix = providersForEdit.find((p) => p.prefix === stored);
        if (byPrefix) { matched.add(byPrefix.id); continue; }
        // Keep as-is (unknown reference — may be a deleted provider)
        matched.add(stored);
      }
      setEditProviders([...matched]);
    } else {
      setEditProviders([]);
    }
  };

  const handleSaveEditKey = async () => {
    if (!editingKey) return;
    const name = editName.trim();
    if (!name) {
      setCustomerError("Enter the customer name.");
      return;
    }

    setEditSaving(true);
    setCustomerError("");
    try {
      const response = await fetch(`/api/keys/${editingKey.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          allowedProviders: editProvidersAll ? null : editProviders,
          allowedCombos: editCombos,
          customer: {
            name,
            contact: editCustomerContact,
            requestsPerMinute: editRpm === "" ? null : Number(editRpm),
            isSuperUser: editSuperUser,
            ...(editSuperUser ? {} : { unlimitedTokens: editUnlimitedTokens, ...periodPatch(editPeriod) }),
          },
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Failed to save customer key settings");
      setKeys((prev) => prev.map((key) => key.id === editingKey.id ? result.key : key));
      setCustomers((prev) => prev.map((item) => item.id === result.customer.id
        ? { ...item, ...result.customer }
        : item));
      setEditingKey(null);
    } catch (error) {
      setCustomerError(error.message);
    } finally {
      setEditSaving(false);
    }
  };

  const applyBulkRpm = async (event) => {
    event.preventDefault();
    setBulkSaving(true);
    setBulkError("");
    try {
      const requestsPerMinute = bulkRpm === "" ? null : Number(bulkRpm);
      const response = await fetch("/api/customers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestsPerMinute }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Failed to update customer limits");
      setCustomers((previous) => previous.map((customer) => ({ ...customer, requestsPerMinute })));
      setBulkNotice(`Updated ${data.updated} ${data.updated === 1 ? "customer" : "customers"}.`);
      setBulkRpm(null);
    } catch (error) {
      setBulkError(error.message);
    } finally {
      setBulkSaving(false);
    }
  };

  const toggleEditProvider = (id) => {
    setEditProviders((prev) => prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]);
  };

  const fetchData = async () => {
    try {
      const [keysRes, customersRes] = await Promise.all([
        fetch("/api/keys", { cache: "no-store" }),
        fetch("/api/customers", { cache: "no-store" }),
      ]);

      const keysData = await keysRes.json();
      if (keysRes.ok) {
        setKeys(keysData.keys || []);
      }
      if (customersRes.ok) {
        const customersData = await customersRes.json();
        setCustomers(customersData.customers || []);
      }
    } catch (error) {
      console.log("Error fetching data:", error);
    } finally {
      setLoading(false);
    }
  };

  const resetCreateForm = () => {
    setNewKeyName("");
    setCustomerForm(initialCustomerForm);
    setCustomerError("");
  };

  const handleCreateKey = async () => {
    const name = newKeyName.trim();
    const tokens = Number(customerForm.firstPackTokens);
    if (!name || (!customerForm.isSuperUser && !customerForm.unlimitedTokens && (!Number.isSafeInteger(tokens) || tokens < 1))) {
      setCustomerError("Enter a name and at least one token for the first pack.");
      return;
    }
    setCustomerBusy(true);
    setCustomerError("");
    try {
      const access = customerForm.isSuperUser ? { tokenQuota: null } : customerForm.unlimitedTokens
        ? { tokenQuota: null, ...periodPatch(customerForm.keyPeriod) }
        : { firstTokenPack: { tokens, ...periodPatch(customerForm.packPeriod) } };
      const res = await fetch("/api/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, contact: customerForm.contact, isSuperUser: customerForm.isSuperUser,
          requestsPerMinute: customerForm.rpm === "" ? null : Number(customerForm.rpm), ...access }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create API key");
      setCreatedCustomer({ rotated: false, apiKey: data.apiKey || data.key });
      resetCreateForm();
      setShowAddModal(false);
      await fetchData();
    } catch (error) {
      setCustomerError(error.message);
    } finally {
      setCustomerBusy(false);
    }
  };

  const handleDeleteKey = async (key) => {
    setConfirmState({
      title: "Delete API Key",
      message: `Revoke the API key "${key.name}"? Deleting a customer's last key also deletes their account.`,
      onConfirm: async () => {
        setConfirmState(null);
        try {
          const res = await fetch(`/api/keys/${key.id}`, { method: "DELETE" });
          if (!res.ok) throw new Error("Failed to delete API key");
          await fetchData();
        } catch (error) {
          setCustomerError(error.message);
        }
      }
    });
  };

  const toggleKeyVisibility = (id) => {
    setVisibleKeys((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleKeyStatusAction = (key, banned) => {
    if (banned) {
      handleToggleKey(key, true);
      return;
    }
    setCustomerError("");
    setBanReason("");
    setBanKey(key);
  };

  const handleBan = async (event) => {
    event.preventDefault();
    if (!banReason.trim() || banSaving) return;
    setBanSaving(true);
    try {
      if (await handleToggleKey(banKey, false, banReason.trim())) setBanKey(null);
    } finally {
      setBanSaving(false);
    }
  };

  const handleToggleKey = async (key, isActive, reason) => {
    setCustomerError("");
    try {
      const res = await fetch(`/api/keys/${key.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          isActive: isActive || !key.customerId ? isActive : undefined,
          customer: key.customerId ? { isActive, banReason: reason } : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update API key status");
      setKeys((prev) => prev.map((item) => item.id === key.id ? data.key : item));
      if (data.customer) setCustomers((prev) => prev.map((item) => item.id === data.customer.id ? { ...item, ...data.customer } : item));
      return true;
    } catch (error) {
      setCustomerError(error.message);
      return false;
    }
  };

  const handleRotateKey = (key) => {
    setConfirmState({
      title: "Refresh API Key",
      message: `Refresh API key "${key.name}"? The current key will stop working immediately.`,
      onConfirm: async () => {
        setConfirmState(null);
        try {
          const res = await fetch(`/api/keys/${key.id}/rotate`, { method: "POST" });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "Failed to refresh API key");
          setKeys((prev) => prev.map((item) => (item.id === key.id ? { ...item, ...data.key } : item)));
          setCreatedCustomer({ rotated: true, apiKey: data.key.key });
        } catch (error) {
          setCustomerError(error.message);
        }
      },
    });
  };

  const [baseUrl, setBaseUrl] = useState("/v1");

  // Hydration fix: Only access window on client side
  useEffect(() => {
    if (typeof window !== "undefined") {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time client-only hydration; this is the canonical useEffect+setState pattern, not a derived value.
      setBaseUrl(`${window.location.origin}/v1`);
    }
  }, []);

  if (loading) {
    return (
      <div className="flex flex-col gap-8">
        <CardSkeleton />
        <CardSkeleton />
        <CardSkeleton />
        <CardSkeleton />
        <CardSkeleton />
        <CardSkeleton />
      </div>
    );
  }

  const currentEndpoint = baseUrl;
  const customersById = new Map(customers.map((customer) => [customer.id, customer]));
  const query = customerSearch.trim().toLowerCase();
  const hasFilters = Boolean(query || accessFilter !== "all" || customerType !== "all");
  const customerRows = keys.map((key) => {
    const customer = customersById.get(key.customerId);
    const banned = !key.isActive || customer?.status === "banned";
    const status = banned ? "Banned" : customer?.status === "expired" ? "Expired" : "Active";
    return { key, customer, banned, status };
  }).filter(({ key, customer, status }) => {
    if (accessFilter !== "all" && status !== accessFilter) return false;
    if (customerType === "standard" && (!customer || customer.isSuperUser)) return false;
    if (customerType === "superuser" && !customer?.isSuperUser) return false;
    return !query || [key.name, customer?.name, customer?.contact]
      .some((value) => value?.toLowerCase().includes(query));
  });
  customerRows.sort((a, b) => {
    if (customerSort === "last-order") {
      return (b.customer?.lastOrderAt ?? "").localeCompare(a.customer?.lastOrderAt ?? "");
    }
    if (customerSort === "name-asc" || customerSort === "name-desc") {
      const direction = customerSort === "name-asc" ? 1 : -1;
      return direction * customerNameOrder.compare(a.key.name, b.key.name);
    }
    const direction = customerSort === "created-asc" ? 1 : -1;
    const aCreated = a.customer?.createdAt ?? a.key.createdAt ?? "";
    const bCreated = b.customer?.createdAt ?? b.key.createdAt ?? "";
    return direction * aCreated.localeCompare(bCreated);
  });

  const resetCustomerFilters = () => {
    setCustomerSearch("");
    setAccessFilter("all");
    setCustomerType("all");
  };
  return (
    <div className="flex flex-col gap-8">
      {/* API Keys */}
      <Card id="require-api-key">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <span className="material-symbols-outlined text-primary">vpn_key</span>
            API Keys
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <Link href={CUSTOMER_LOGIN_PATH} target="_blank" rel="noopener" prefetch={false}
              className="inline-flex h-9 items-center rounded-lg px-3 text-sm font-medium text-text-muted transition-colors hover:bg-surface-2 hover:text-text-main">
              Customer portal
            </Link>
            <Button variant="secondary" disabled={customers.length === 0}
              onClick={() => { setBulkError(""); setBulkNotice(""); setBulkRpm(""); }}>Set RPM for all</Button>
            <Button icon="add" onClick={() => { resetCreateForm(); setShowAddModal(true); }}>Create Key</Button>
          </div>
        </div>

        <div className="mb-4">
          <EndpointRow url={currentEndpoint} copyId="local_url" copied={copied} onCopy={copy} />
        </div>

        {bulkNotice && <p role="status" className="mb-3 text-sm text-text-muted">{bulkNotice}</p>}
        {loadingPermissions && <p role="status" className="mb-3 text-sm text-text-muted">Loading customer permissions…</p>}
        {customerError && (
          <p role="alert" className="mb-3 border-l-2 border-red-500 px-3 py-2 text-sm text-red-500">{customerError}</p>
        )}
        {keys.length > 0 && (
          <div className="mb-3 grid grid-cols-2 items-center gap-2 sm:grid-cols-[repeat(2,minmax(0,1fr))_minmax(0,1.2fr)] lg:grid-cols-[minmax(0,1.4fr)_repeat(2,minmax(0,1fr))_minmax(0,1.25fr)]">
            <Input type="search" icon="search" aria-label="Search customers by name or contact"
              placeholder="Name or contact" value={customerSearch}
              onChange={(event) => setCustomerSearch(event.target.value)}
              className="col-span-full min-w-0 lg:col-span-1" inputClassName={customerFilterStyle} />
            <Select aria-label="Access status" options={accessFilters} value={accessFilter}
              onChange={(event) => setAccessFilter(event.target.value)} selectClassName={customerFilterStyle} />
            <Select aria-label="Account type" options={customerTypeFilters} value={customerType}
              onChange={(event) => setCustomerType(event.target.value)} selectClassName={customerFilterStyle} />
            <Select aria-label="Sort customers" options={customerSortOptions} value={customerSort}
              onChange={(event) => setCustomerSort(event.target.value)} selectClassName={customerFilterStyle}
              className="col-span-full sm:col-span-1" />
            {hasFilters && (
              <div className="col-span-full flex items-center justify-between gap-2">
                <span role="status" className="text-xs tabular-nums text-text-muted">
                  {customerRows.length} of {keys.length} {keys.length === 1 ? "key" : "keys"}
                </span>
                <Button variant="ghost" size="sm" onClick={resetCustomerFilters}>Clear filters</Button>
              </div>
            )}
          </div>
        )}
        {keys.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-text-muted">
            No API keys yet
          </p>
        ) : customerRows.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-text-muted">
            No customers or API keys match your filters.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-[10px] border border-border-subtle" tabIndex={0} role="region" aria-label="API keys">
            <table className="w-full min-w-[38rem] text-left text-[13px]/5" aria-label="API keys">
              <thead className="border-b border-border-subtle bg-surface-2/70 text-xs text-text-muted">
                <tr>
                  <th scope="col" className="w-[32%] min-w-32 py-2 pl-3 pr-2 font-medium">Customer</th>
                  <th scope="col" className="w-[27%] px-2 py-2 font-medium">API key</th>
                  <th scope="col" className="whitespace-nowrap px-2 py-2 text-right font-medium">Tokens left</th>
                  <th scope="col" className="px-3 py-2 font-medium">Access</th>
                  <th scope="col" className="py-2 pl-2 pr-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {customerRows.map(({ key, customer, banned, status }) => {
                  const remaining = customer?.remainingTokens;
                  return (
                    <tr key={key.id} className="align-middle transition-colors hover:bg-surface-2/30 focus-within:bg-surface-2/30">
                      <th scope="row" className="py-1.5 pl-3 pr-2 font-semibold text-text-main [overflow-wrap:anywhere]">
                        {key.name}
                        {customer && <span className="block text-xs/4 font-normal text-text-muted">
                          {customer.isSuperUser ? "SuperUser" : customer.requestsPerMinute == null ? "Unlimited RPM" : `${tokenCount.format(customer.requestsPerMinute)} RPM`}
                        </span>}
                        {customer?.contact && <span className="block text-xs/4 font-normal text-text-muted">{customer.contact}</span>}
                      </th>
                      <td className="px-2 py-1.5">
                        <div className="inline-flex max-w-full items-center gap-1">
                          <code className="min-w-0 break-all rounded-md bg-surface-2 px-1.5 py-0.5 font-mono text-xs/4 text-text-main">
                            {visibleKeys.has(key.id) ? key.key : maskKey(key.key)}
                          </code>
                          <KeyAction
                            icon={visibleKeys.has(key.id) ? "visibility_off" : "visibility"}
                            label={visibleKeys.has(key.id) ? "Hide API key" : "Show API key"}
                            keyName={key.name}
                            onClick={() => toggleKeyVisibility(key.id)}
                          />
                          <KeyAction
                            icon={copied === key.id ? "check" : "content_copy"}
                            label={copied === key.id ? "Copied API key" : "Copy API key"}
                            keyName={key.name}
                            onClick={() => copy(key.key, key.id)}
                          />
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-2 py-1.5 text-right font-medium tabular-nums">
                        {typeof remaining === "number" ? tokenCount.format(remaining) : customer ? "Unlimited" : "—"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5">
                        <div className="flex flex-col items-start gap-0.5">
                          <span className={`inline-flex items-center gap-1 rounded-full px-1.5 text-[11px]/4 font-medium ${banned
                            ? "bg-red-500/10 text-red-800 dark:text-red-300"
                            : status === "Expired"
                              ? "bg-amber-500/10 text-amber-800 dark:text-amber-300"
                              : "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"}`}>
                            <span aria-hidden="true" className="size-1 rounded-full bg-current" />
                            {status}
                          </span>
                          {customer && (
                            <span className="text-xs/4 tabular-nums text-text-muted">
                              <span className="sr-only">Time remaining: </span>
                              {formatActivePeriod(customer)}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-1.5 pl-2 pr-3">
                        <div className="flex items-center justify-end gap-1 whitespace-nowrap">
                          <KeyAction icon="edit" label="Edit customer" keyName={key.name} disabled={loadingPermissions} onClick={() => handleOpenEditKey(key)} />
                          {customer && <KeyAction icon="paid" label="Manage token packs" keyName={key.name}
                            onClick={() => setTokenPacksCustomer(customer)} />}
                          <KeyAction
                            icon={banned ? "play_arrow" : "block"}
                            label={banned ? "Unban API key" : "Ban API key"}
                            keyName={key.name}
                            onClick={() => handleKeyStatusAction(key, banned)}
                          />
                          <KeyAction icon="refresh" label="Rotate API key" keyName={key.name} onClick={() => handleRotateKey(key)} />
                          <KeyAction icon="delete" label="Delete API key" keyName={key.name} className="text-danger hover:text-danger" onClick={() => handleDeleteKey(key)} />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Create Key Modal */}
      <Modal
        isOpen={showAddModal}
        title="Create API Key"
        size="lg"
        showTrafficLights={false}
        onClose={() => {
          setShowAddModal(false);
          resetCreateForm();
        }}
      >
        <form className="flex flex-col gap-4" onSubmit={(event) => {
          event.preventDefault();
          if (!customerBusy) handleCreateKey();
        }}>
          {customerError && (
            <p role="alert" className="border-l-2 border-red-500 px-3 py-2 text-sm text-red-500">{customerError}</p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Name" aria-label="Name" value={newKeyName} inputClassName={createKeyInputStyle}
              onChange={(e) => setNewKeyName(e.target.value)} placeholder="Acme Corp" />
            <Input label="Contact (optional)" aria-label="Contact" maxLength={CONTACT_LIMIT}
              value={customerForm.contact} inputClassName={createKeyInputStyle}
              onChange={(e) => setCustomerForm({ ...customerForm, contact: e.target.value })}
              placeholder="Email, phone, or handle" />
          </div>
          <SuperUserCheckbox checked={customerForm.isSuperUser} disabled={customerBusy}
            onChange={(isSuperUser) => setCustomerForm({ ...customerForm, isSuperUser })} />
          <RequestLimitInput value={customerForm.rpm} disabled={customerBusy || customerForm.isSuperUser}
            onChange={(rpm) => setCustomerForm({ ...customerForm, rpm })} />
          {!customerForm.isSuperUser && <div className="flex flex-wrap items-center justify-between gap-2" role="group" aria-label="Token balance">
            <span className="text-sm font-medium">Token balance</span>
            <SegmentedControl size="sm" className="border-transparent! bg-surface-2/70!" options={tokenModes}
              value={customerForm.unlimitedTokens ? "unlimited" : "limited"}
              onChange={(value) => setCustomerForm({ ...customerForm, unlimitedTokens: value === "unlimited" })} />
          </div>}
          {!customerForm.isSuperUser && (customerForm.unlimitedTokens ? (
            <ValidityFields label="API key active period" period={customerForm.keyPeriod}
              onPeriodChange={(keyPeriod) => setCustomerForm({ ...customerForm, keyPeriod })} />
          ) : (
            <TokenPackFields title="First token pack" amount={customerForm.firstPackTokens} period={customerForm.packPeriod}
              onAmountChange={(firstPackTokens) => setCustomerForm({ ...customerForm, firstPackTokens })}
              onPeriodChange={(packPeriod) => setCustomerForm({ ...customerForm, packPeriod })} />
          ))}
          <div className="flex items-center justify-end gap-2 pt-1">
            <Button
              onClick={() => {
                setShowAddModal(false);
                resetCreateForm();
              }}
              variant="ghost"
            >
              Cancel
            </Button>
            <Button type="submit" disabled={customerBusy}>
              {customerBusy ? "Creating…" : "Create Key"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* API Key Created Modal */}
      {createdCustomer && (
      <Modal
        isOpen
        title={createdCustomer.rotated ? "API Key Refreshed" : "API Key Created"}
        onClose={() => setCreatedCustomer(null)}
      >
        <div className="flex flex-col gap-4">
          <p className="text-sm font-medium text-text-main">API key</p>
          <div className="flex gap-2">
            <Input value={createdCustomer.apiKey} readOnly className="flex-1 font-mono text-sm" />
            <Button
              variant="secondary"
              icon={copied === "customer_key" ? "check" : "content_copy"}
              onClick={() => copy(createdCustomer.apiKey, "customer_key")}
            >
              {copied === "customer_key" ? "Copied!" : "Copy"}
            </Button>
          </div>
          <p className="text-xs text-text-muted">Store this key securely. You can view or copy it later from the API Keys list.</p>
          <Button onClick={() => setCreatedCustomer(null)} fullWidth>
            Done
          </Button>
        </div>
      </Modal>
      )}

      {/* Edit ACL Modal */}
      <Modal
        isOpen={!!editingKey}
        title="Edit customer"
        size="lg"
        showTrafficLights={false}
        onClose={() => !editSaving && setEditingKey(null)}
      >
        <div className="flex flex-col gap-4">
          {customerError && <p role="alert" className="text-sm text-danger">{customerError}</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Name" aria-label="Name" inputClassName={createKeyInputStyle}
              value={editName} onChange={(e) => setEditName(e.target.value)} />
            <Input label="Contact (optional)" aria-label="Contact" maxLength={CONTACT_LIMIT}
              inputClassName={createKeyInputStyle} value={editCustomerContact}
              onChange={(e) => setEditCustomerContact(e.target.value)} />
          </div>
          <SuperUserCheckbox checked={editSuperUser} onChange={setEditSuperUser} disabled={editSaving} />
          <RequestLimitInput value={editRpm} onChange={setEditRpm} disabled={editSaving || editSuperUser} />
          {!editSuperUser && <>
          <div className="flex flex-wrap items-center justify-between gap-2" role="group" aria-label="Token balance">
            <span className="text-sm font-medium">Token balance</span>
            <SegmentedControl size="sm" className="border-transparent! bg-surface-2/70!" options={tokenModes}
              value={editUnlimitedTokens ? "unlimited" : "limited"}
              onChange={(value) => setEditUnlimitedTokens(value === "unlimited")} />
          </div>
          <ValidityFields allowUnchanged label="API key active period" period={editPeriod}
            onPeriodChange={setEditPeriod} disabled={editSaving} />

          <section aria-label="Permissions" className="divide-y divide-border-subtle rounded-xl bg-surface-2/45 px-3 ring-1 ring-inset ring-border-subtle">
            <div className="space-y-2 py-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">Providers</h3>
                <label className="flex cursor-pointer items-center gap-2 text-xs text-text-muted">
                  <input type="checkbox" checked={editProvidersAll} onChange={(e) => setEditProvidersAll(e.target.checked)} />
                  Allow all providers
                </label>
              </div>
              <p className="text-xs text-text-muted">{editProvidersAll ? `All ${providerList.length} providers allowed` : `${editProviders.length} selected`}</p>
              {!editProvidersAll && (
                <div className="max-h-40 overflow-y-auto rounded-lg bg-surface p-1 ring-1 ring-inset ring-border-subtle">
                  {providerList.length === 0 && <p className="p-2 text-xs text-text-muted">No providers configured.</p>}
                  {providerList.map((provider) => (
                    <label key={provider.id} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-surface-2">
                      <input type="checkbox" checked={editProviders.includes(provider.id)} onChange={() => toggleEditProvider(provider.id)} />
                      <span className="min-w-0 flex-1 break-words">{provider.displayName}</span>
                      {provider.prefix && <span className="font-mono text-xs text-text-muted">{provider.prefix}</span>}
                    </label>
                  ))}
                </div>
              )}
            </div>
            <div className="space-y-2 py-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">Combos</h3>
                <label className="flex cursor-pointer items-center gap-2 text-xs text-text-muted">
                  <input type="checkbox" checked={editCombos === null}
                    onChange={(e) => setEditCombos(e.target.checked ? null : [])} />
                  Allow all combos
                </label>
              </div>
              {editCombos !== null && comboList.length > 0 && (
                <div className="max-h-32 overflow-y-auto rounded-lg bg-surface p-1 ring-1 ring-inset ring-border-subtle">
                  {comboList.map(({ id, name }) => (
                    <label key={id} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-surface-2">
                      <input type="checkbox" checked={editCombos.includes(name)} onChange={(e) => {
                        const enabled = e.target.checked;
                        setEditCombos((prev) => enabled ? [...prev, name] : prev.filter((item) => item !== name));
                      }} />
                      {name}
                    </label>
                  ))}
                </div>
              )}
              <p className="text-xs text-text-muted">
                {editCombos !== null && editCombos.length === 0 ? "No combos allowed. " : ""}Provider permissions apply to combo members.
              </p>
            </div>
          </section>
          </>}

          <div className="flex justify-end gap-2 pt-1">
            <Button onClick={() => setEditingKey(null)} variant="ghost" disabled={editSaving}>Cancel</Button>
            <Button onClick={handleSaveEditKey} disabled={editSaving}>{editSaving ? "Saving…" : "Save changes"}</Button>
          </div>
        </div>
      </Modal>

      <Modal isOpen={bulkRpm !== null} title="Set RPM for all customers"
        onClose={() => !bulkSaving && setBulkRpm(null)} showTrafficLights={false}>
        <form onSubmit={applyBulkRpm} className="space-y-4">
          <p className="text-sm text-text-muted">Replace the saved RPM limit for every existing customer. SuperUsers remain exempt.</p>
          <RequestLimitInput value={bulkRpm ?? ""} onChange={setBulkRpm} disabled={bulkSaving} />
          {bulkError && <p role="alert" className="text-sm text-danger">{bulkError}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" disabled={bulkSaving} onClick={() => setBulkRpm(null)}>Cancel</Button>
            <Button type="submit" disabled={bulkSaving}>{bulkSaving ? "Applying…" : "Apply to all customers"}</Button>
          </div>
        </form>
      </Modal>

      {tokenPacksCustomer && (
        <TokenPacksModal key={tokenPacksCustomer.id} customer={tokenPacksCustomer}
          onClose={() => setTokenPacksCustomer(null)}
          onUpdate={(updated) => setCustomers((prev) => prev.map((item) => item.id === updated.id ? { ...item, ...updated } : item))} />
      )}

      <Modal isOpen={Boolean(banKey)} title="Ban API Key" onClose={() => !banSaving && setBanKey(null)}>
        <form className="space-y-4" onSubmit={handleBan}>
          <p className="text-sm text-text-muted">Ban {banKey?.name} and freeze its remaining tokens and active time?</p>
          {customerError && <p role="alert" className="text-sm text-danger">{customerError}</p>}
          <Input label="Ban reason" aria-label="Ban reason" maxLength={BAN_REASON_LIMIT} required
            hint="The customer will see this message when their request is rejected."
            value={banReason} onChange={(e) => setBanReason(e.target.value)} disabled={banSaving} />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" disabled={banSaving} onClick={() => setBanKey(null)}>Cancel</Button>
            <Button type="submit" variant="danger" disabled={!banReason.trim() || banSaving}>Ban key</Button>
          </div>
        </form>
      </Modal>

      {/* Confirm Modal */}
      <ConfirmModal
        isOpen={!!confirmState}
        onClose={() => setConfirmState(null)}
        onConfirm={confirmState?.onConfirm}
        title={confirmState?.title || "Confirm"}
        message={confirmState?.message}
        variant="danger"
      />
    </div>
  );
}


