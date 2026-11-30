"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { RequestLogger, CardSkeleton, SegmentedControl } from "@/shared/components";
import UsageStats from "@/shared/components/UsageStats";
import RequestDetailsTab from "./components/RequestDetailsTab";
import CustomerFilter from "./components/CustomerFilter.js";

const PERIODS = [
  { value: "today", label: "Today" },
  { value: "24h", label: "24h" },
  { value: "7d", label: "7D" },
  { value: "30d", label: "30D" },
  { value: "60d", label: "60D" },
  { value: "all", label: "All" },
];

export default function UsagePage() {
  return (
    <Suspense fallback={<CardSkeleton />}>
      <UsageContent />
    </Suspense>
  );
}

function UsageContent() {
  const searchParams = useSearchParams();
  const router = useRouter();

  const toolbarRef = useRef(null);
  const pageRef = useRef(null);

  useEffect(() => {
    const toolbar = toolbarRef.current;
    const page = pageRef.current;
    const updateHeight = () => page.style.setProperty("--usage-toolbar-height", toolbar.offsetHeight + "px");
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(toolbar);
    return () => observer.disconnect();
  }, []);

  const [period, setPeriod] = useState("today");

  const customerId = searchParams.get("customerId") || "";
  const [customers, setCustomers] = useState([]);
  const [customerError, setCustomerError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/usage/customers?view=options", { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error("Could not load customers");
        return response.json();
      })
      .then((data) => {
        if (!controller.signal.aborted) setCustomers(data.customers);
      })
      .catch(() => {
        if (!controller.signal.aborted) setCustomerError(true);
      });
    return () => controller.abort();
  }, []);

  function selectCustomer(id) {
    const params = new URLSearchParams(searchParams);
    if (id) params.set("customerId", id);
    else params.delete("customerId");
    router.replace(`/dashboard/usage${params.size ? `?${params}` : ""}`, { scroll: false });
  }

  const tabFromUrl = searchParams.get("tab");
  const activeTab = tabFromUrl === "details" || tabFromUrl === "logs" ? tabFromUrl : "overview";

  const handleTabChange = (value) => {
    if (value === activeTab) return;
    const params = new URLSearchParams(searchParams);
    params.set("tab", value);
    router.push(`/dashboard/usage?${params.toString()}`, { scroll: false });
  };

  return (
    <div ref={pageRef} className="flex min-w-0 flex-col gap-6 px-1 sm:px-0">
      <div ref={toolbarRef} className="sticky top-0 z-40 -mx-1 flex flex-wrap items-end justify-between gap-3 border-b border-border bg-bg px-1 py-3 sm:mx-0 sm:px-0">
        <div className="flex flex-wrap items-center gap-2 sm:gap-4">
          <SegmentedControl
            options={[
              { value: "overview", label: "Overview" },
              { value: "details", label: "Details" },
            ]}
            value={activeTab}
            onChange={handleTabChange}
          />

        </div>
        <div className="flex w-full flex-wrap items-end gap-2 sm:w-auto">
          <CustomerFilter customers={customers} value={customerId} onChange={selectCustomer} />
          {activeTab === "overview" && (
            <SegmentedControl options={PERIODS} value={period} onChange={setPeriod} size="sm" className="max-w-full" />
          )}
        </div>
        {customerError && <p role="alert" className="w-full text-sm text-error">Could not load customers.</p>}
      </div>

      {activeTab === "overview" && (
        <UsageStats period={period} setPeriod={setPeriod} customerId={customerId} hidePeriodSelector />
      )}
      {activeTab === "logs" && <RequestLogger key={customerId} customerId={customerId} />}
      {activeTab === "details" && <RequestDetailsTab key={customerId} customerId={customerId} />}
    </div>
  );
}
