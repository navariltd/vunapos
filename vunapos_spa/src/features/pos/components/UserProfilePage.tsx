import { ChevronDown, DoorClosed, Laptop, Moon, Sun, UserRound } from "lucide-react";
import { useState, type ReactNode } from "react";

import { cn } from "../../../lib/cn";
import { useThemeStore, type ThemeMode } from "../../../lib/stores/themeStore";
import { useThemeSync } from "../hooks/useThemeSync";
import { usePosSessionStatus } from "../hooks/usePosSessionStatus";
import type { BootstrapData, CustomerDTO } from "../types";
import { LogoutButton } from "./LogoutButton";

type UserProfilePageProps = {
  bootstrap?: BootstrapData | null;
  // Restaurant-specific operational context, when available.
  roleLabel?: string;
  onCloseShift?: () => void;
};

export function UserProfilePage({
  bootstrap,
  roleLabel,
  onCloseShift,
}: UserProfilePageProps) {
  const { session } = usePosSessionStatus(bootstrap?.pos_profile, bootstrap?.current_user);
  const defaultCustomer = formatDefaultCustomer(bootstrap?.default_customer);
  const themeMode = useThemeStore((s) => s.mode);
  const { setTheme } = useThemeSync();
  const [configurationOpen, setConfigurationOpen] = useState(false);

  return (
    <section className="retail-theme min-h-0 flex-1 overflow-y-auto overscroll-contain bg-surface p-4 pb-24 md:p-6 md:pb-6">
      <div className="mx-auto max-w-3xl">
        <h1 className="mb-5 text-xl font-semibold text-on-surface">Profile</h1>
        <div className="flex items-start gap-4 border-b border-outline-variant pb-5">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-surface-container text-on-surface-variant">
            <UserRound className="size-6" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="break-words text-lg font-semibold text-on-surface">
              {session?.cashier_full_name || bootstrap?.session?.cashier_full_name ||
                bootstrap?.current_user ||
                "Cashier"}
            </h2>
            <p className="mt-1 text-sm text-on-surface-variant">
              {[bootstrap?.pos_profile, roleLabel].filter(Boolean).join(" · ")}
            </p>
          </div>
        </div>

        <section className="border-b border-outline-variant py-5">
          <h2 className="mb-4 hidden text-base font-semibold md:block">Preferences</h2>
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div>
              <h3 className="text-sm font-semibold text-on-surface">
                Appearance
              </h3>
            </div>
            <div className="grid w-full grid-cols-3 gap-1 rounded-lg border border-outline-variant bg-surface p-1 md:w-auto">
              <ThemeButton
                icon={<Sun className="size-4" />}
                label="Light"
                mode="light"
                activeMode={themeMode}
                onSelect={setTheme}
              />
              <ThemeButton
                icon={<Moon className="size-4" />}
                label="Dark"
                mode="dark"
                activeMode={themeMode}
                onSelect={setTheme}
              />
              <ThemeButton
                icon={<Laptop className="size-4" />}
                label="Auto"
                mode="automatic"
                activeMode={themeMode}
                onSelect={setTheme}
              />
            </div>
          </div>
        </section>

        <section className="border-b border-outline-variant py-5">
          <h2 className="mb-4 hidden text-base font-semibold md:block">POS configuration</h2>
          <button type="button" aria-expanded={configurationOpen} aria-controls="profile-configuration"
            onClick={() => setConfigurationOpen((open) => !open)}
            className="flex min-h-11 w-full items-center justify-between gap-3 text-left focus-visible:outline-2 focus-visible:outline-primary md:hidden">
            <span className="min-w-0"><span className="block text-sm font-semibold">POS configuration</span><span className="block break-words text-sm text-on-surface-variant">{bootstrap?.pos_profile || "View configuration"}</span></span>
            <ChevronDown aria-hidden className={cn("size-5 shrink-0 text-on-surface-variant transition-transform", configurationOpen && "rotate-180")} />
          </button>
          <div id="profile-configuration" className={cn("overflow-hidden rounded-lg bg-surface-container md:grid md:grid-cols-2", configurationOpen ? "mt-4 grid md:mt-0" : "hidden")}>
<section className="p-4">
<h3 className="mb-3 text-sm font-semibold">Workplace</h3>
<dl className="space-y-4">
<ProfileField label="Default customer" value={defaultCustomer} stacked />
<ProfileField label="Warehouse" value={bootstrap?.warehouse} stacked />
</dl>
</section>
<section className="border-t border-outline-variant p-4 md:border-t-0 md:border-l">
<h3 className="mb-3 text-sm font-semibold">Selling defaults</h3>
<dl className="space-y-3">
<ProfileField label="Price list" value={bootstrap?.price_list} />
<ProfileField label="Currency" value={bootstrap?.currency} />
<ProfileField label="Invoice mode" value={bootstrap?.invoice_mode || "Sales Invoice"} />
<ProfileField label="Default sale type" value={bootstrap?.default_sale_type || "Cash Sale"} />
</dl>
</section>
</div>
        </section>
        <section className="py-5">
          <h2 className="mb-3 text-base font-semibold">Account</h2>
          <div className="flex flex-wrap gap-3">
            {" "}
            {onCloseShift ? (
              <button
                type="button"
                className="inline-flex h-10 items-center justify-center gap-2 rounded-md border border-outline-variant px-3 text-sm font-medium text-on-surface hover:bg-surface-container-high"
                onClick={onCloseShift}
              >
                <DoorClosed className="size-4" />
                Close shift
              </button>
            ) : null}
            <LogoutButton quiet />
          </div>
        </section>
      </div>
    </section>
  );
}

function ProfileField({
  label,
  value,
  stacked = false,
}: {
  label: string;
  value?: string | null;
  stacked?: boolean;
}) {
  return (
    <div className={cn("min-w-0", stacked ? "space-y-1" : "grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] items-start gap-3 max-[340px]:grid-cols-1")}>
      <dt className="text-sm text-on-surface-variant">{label}</dt>
      <dd className={cn("break-words text-sm font-medium text-on-surface", !stacked && "text-right max-[340px]:text-left")}>
        {value || "—"}
      </dd>
    </div>
  );
}

function ThemeButton({
  activeMode,
  icon,
  label,
  mode,
  onSelect,
}: {
  activeMode: ThemeMode;
  icon: ReactNode;
  label: string;
  mode: ThemeMode;
  onSelect: (mode: ThemeMode) => void;
}) {
  const active = activeMode === mode;

  return (
    <button
      type="button"
      className={cn(
        "inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary",
        active
          ? "bg-[var(--nav-selected)] text-primary"
          : "text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface",
      )}
      aria-pressed={active}
      onClick={() => onSelect(mode)}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

function formatDefaultCustomer(customer: BootstrapData["default_customer"]) {
  if (!customer) return undefined;
  if (typeof customer === "string") return customer;
  return (
    (customer as CustomerDTO).customer_name ||
    (customer as CustomerDTO).customer
  );
}
