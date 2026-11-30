import Image from "next/image";
import Link from "next/link";
import ThemeToggle from "@/shared/components/ThemeToggle.js";
import { APP_CONFIG } from "@/shared/constants/config.js";
import { CUSTOMER_PORTAL_PATH } from "@/shared/constants/customerPortal.js";

export const metadata = {
  title: `Customer portal · ${APP_CONFIG.name}`,
};

export default function CustomerPortalLayout({ children }) {
  return (
    <div className="min-h-dvh bg-bg text-text-main">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex h-16 max-w-[76rem] items-center justify-between px-4 sm:px-6 lg:px-8">
          <Link href={CUSTOMER_PORTAL_PATH} prefetch={false} className="flex items-center gap-2.5 text-sm font-semibold">
            <Image src="/favicon.svg" alt="" width={29} height={29} />
            {APP_CONFIG.name}
          </Link>
          <ThemeToggle />
        </div>
      </header>
      {children}
    </div>
  );
}
