import { useEffect, useRef, useState, type FormEvent } from "react";
import type {
  ItemDTO,
  POSClosingPreviewDTO,
  POSProfileOptionDTO,
  POSSessionDTO,
} from "../src/features/pos/types";
import {
  closePosSession,
  getClosingPreview,
  resolveBarcode,
  searchItems,
  unwrapVunaResponse,
  vunaMethods,
} from "../src/services/vunaApi";

import { OpeningShiftForm } from "../src/features/pos/components/PosOpeningEntryDialog";
import { ClosingShiftForm } from "../src/features/pos/components/CloseShiftPage";
import { BasketWorkspace } from "./BasketWorkspace";
import { Button } from "../src/components/ui/Button";
import { Store } from "lucide-react";

declare global {
  interface Window {
    __TAURI__?: {
      core: {
        invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
      };
    };
  }
}

async function invoke<T>(command: string, args?: Record<string, unknown>) {
  if (!window.__TAURI__)
    throw new Error(
      "Open VunaPOS Till from the installed desktop application.",
    );
  try {
    return await window.__TAURI__.core.invoke<T>(command, args);
  } catch (error) {
    throw new Error(errorMessage(error), { cause: error });
  }
}
const call = (method: string) => (params: Record<string, unknown>) =>
  invoke("till_request", { method, params });
const errorMessage = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

export function Till() {
  const [site, setSite] = useState(
    () => localStorage.getItem("till-site") || "",
  );
  const [legacy, setLegacy] = useState(false);
  const [profiles, setProfiles] = useState<POSProfileOptionDTO[]>([]);
  const [profileName, select] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function openSelling(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      // The native handoff closes this launcher after opening the cashier.
      localStorage.setItem("till-site", site);
      await invoke("open_selling", { site });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      await invoke("sign_in", {
        site,
        user: form.get("user"),
        password: form.get("password"),
      });
      const rows = unwrapVunaResponse<POSProfileOptionDTO[]>(
        await call(vunaMethods.getPosProfilesForUser)({}),
      );
      if (!rows.length)
        throw new Error("The cashier has no assigned POS profiles.");
      localStorage.setItem("till-site", site);
      const last = localStorage.getItem("till-profile");
      select(
        (
          rows.find((p) => p.name === last) ||
          rows.find((p) => p.is_default) ||
          rows[0]
        ).name,
      );
      setProfiles(rows);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  async function logout() {
    setBusy(true);
    setError("");
    try {
      await invoke("sign_out");
    } catch {
      setError(
        "Signed out on this till. The site could not confirm remote logout.",
      );
    } finally {
      setProfiles([]);
      setBusy(false);
    }
  }
  return (
    <article className="flex h-dvh flex-col bg-surface-container-low text-on-surface">
      <header className="flex items-center justify-between border-b border-outline-variant bg-surface px-6 py-3">
        <h1 className="flex items-center gap-2 text-lg font-semibold">
          <Store aria-hidden="true" className="size-5" />
          VunaPOS Till
        </h1>
        {profiles.length > 0 && (
          <Button variant="ghost" disabled={busy} onClick={logout}>
            Sign out
          </Button>
        )}
      </header>
      {error && <p role="alert">{error}</p>}
      {!profiles.length ? (
        <form
          className="mx-auto my-auto grid w-full max-w-md gap-4 rounded-xl border border-outline-variant bg-surface p-6 shadow-sm"
          onSubmit={legacy ? login : openSelling}
        >
          <h2 className="text-xl font-semibold">{legacy ? "Earlier pilot baskets" : "Open your till"}</h2>
          <label className="grid gap-1 text-sm font-medium">
            Site address
            <input
              className="rounded-md border border-outline-variant bg-surface px-3 py-2"
              type="url"
              placeholder="https://your-test-site"
              required
              value={site}
              onChange={(e) => setSite(e.target.value.trim())}
            />
          </label>
          {legacy && <>
          <label className="grid gap-1 text-sm font-medium">
            Cashier login
            <input
              className="rounded-md border border-outline-variant bg-surface px-3 py-2"
              name="user"
              autoComplete="username"
              required
            />
          </label>
          <label className="grid gap-1 text-sm font-medium">
            Password
            <input
              className="rounded-md border border-outline-variant bg-surface px-3 py-2"
              name="password"
              type="password"
              autoComplete="current-password"
              required
            />
          </label>
          </>}
          <Button type="submit" disabled={busy}>
            {legacy ? (busy ? "Signing in…" : "Sign in") : (busy ? "Opening…" : "Open selling workspace")}
          </Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => {
            setLegacy(!legacy);
            setError("");
          }}>
            {legacy ? "Back to selling" : "Access earlier pilot baskets"}
          </Button>
        </form>
      ) : (
        <>
          <label className="flex items-center gap-3 bg-surface px-6 py-2 text-sm font-medium">
            POS profile
            <select
              className="rounded-md border border-outline-variant px-3 py-2"
              disabled={busy}
              value={profileName}
              onChange={(e) => {
                select(e.target.value);
                localStorage.setItem("till-profile", e.target.value);
              }}
            >
              {profiles.map((p) => (
                <option key={p.name}>{p.name}</option>
              ))}
            </select>
          </label>
          <Register
            key={profileName}
            site={site}
            profile={profiles.find((p) => p.name === profileName)!}
            busy={busy}
            setBusy={setBusy}
          />
        </>
      )}
    </article>
  );
}

function Register({
  site,
  profile,
  busy,
  setBusy,
}: {
  site: string;
  profile: POSProfileOptionDTO;
  busy: boolean;
  setBusy: (b: boolean) => void;
}) {
  const [session, setSession] = useState<POSSessionDTO>();
  const [preview, setPreview] = useState<POSClosingPreviewDTO>();
  const [items, setItems] = useState<ItemDTO[]>([]);
  const [query, setQuery] = useState("");
  const [closed, setClosed] = useState<POSClosingPreviewDTO>();
  const inFlight = useRef(false);
  const [error, setError] = useState("");
  const [loadingItems, setLoadingItems] = useState(false);
  const [itemError, setItemError] = useState("");
  const active = useRef(true);
  const profileArgs = { pos_profile: profile.name };
  async function refreshSession() {
    const result = unwrapVunaResponse<{ session: POSSessionDTO }>(
      await call(vunaMethods.getPosSessionStatus)(profileArgs),
    );
    if (active.current) setSession(result.session);
  }
  useEffect(() => {
    active.current = true;
    refreshSession().catch((err) => {
      if (active.current) setError(errorMessage(err));
    });
    return () => {
      active.current = false;
    };
    // Register remounts whenever the selected profile changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!session?.ready || preview) return;
    let current = true;
    const timer = setTimeout(() => {
      setItems([]);
      setLoadingItems(true);
      setItemError("");
      searchItems(call(vunaMethods.searchItems), {
        pos_profile: profile.name,
        query,
        limit: 50,
      })
        .then((rows) => {
          if (current) setItems(rows);
        })
        .catch((err) => {
          if (current) setItemError(errorMessage(err));
        })
        .finally(() => {
          if (current) setLoadingItems(false);
        });
    }, 200);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [session, profile.name, query, preview]);

  async function run(action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  async function loadPreview() {
    const result = await getClosingPreview(
      call(vunaMethods.getClosingPreview),
      profile.name,
    );
    if (result.opening_entry !== session?.opening_entry) {
      setPreview(undefined);
      await refreshSession();
      throw new Error("The active shift changed. Review it before closing.");
    }
    setPreview(result);
  }

  // Recheck the server even if its acknowledgement was lost. A failed status
  // lookup leaves the till on the refresh screen instead of enabling a retry.
  async function writeShift(write: () => Promise<void>) {
    if (inFlight.current) throw new Error("A shift update is in progress.");
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await write();
    } finally {
      try {
        await refreshSession();
      } catch (err) {
        setSession(undefined);
        setError(errorMessage(err));
      }
      inFlight.current = false;
      setBusy(false);
    }
  }

  const amount = (n: number) =>
    [profile.currency, n.toLocaleString()].filter(Boolean).join(" ");
  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-auto">
      {closed && (
        <div
          role="status"
          className="border-b border-outline-variant bg-secondary-container px-6 py-3 text-sm"
        >
          <strong>
            Closing entry {closed.name} · {closed.status}
          </strong>
          {closed.payments.map((row) => (
            <p key={row.mode_of_payment}>
              {row.mode_of_payment} variance: {amount(row.difference)}
            </p>
          ))}
        </div>
      )}
      {error && (
        <p
          role="alert"
          className="bg-error-container px-6 py-3 text-on-error-container"
        >
          {error}
        </p>
      )}
      {!session ||
      session.status === "CLOSING" ||
      session.status === "CLOSING_FAILED" ? (
        <div className="space-y-3 p-6">
          <p>
            {session
              ? "Closing entry " +
                session.closing_entry +
                " · " +
                session.status
              : "Checking shift status"}
          </p>
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => run(refreshSession)}
          >
            Refresh shift
          </Button>
        </div>
      ) : !session.ready ? (
        <OpeningShiftForm
          cashier={session.cashier_full_name || undefined}
          currency={profile.currency}
          embedded
          posProfile={profile.name}
          profiles={[profile]}
          modesOfPayment={profile.modes_of_payment || []}
          createEntry={(args) =>
            writeShift(async () => {
              setClosed(undefined);
              await call("vunapos.api.pos_entry.create_opening_entry")(args);
            })
          }
        />
      ) : preview ? (
        <ClosingShiftForm
          posProfile={profile.name}
          currency={profile.currency}
          preview={preview}
          requireCount
          busy={busy}
          reachable={navigator.onLine}
          loading={false}
          refresh={() => run(loadPreview)}
          onBack={() => setPreview(undefined)}
          submitCounts={(opening_entry, closing_balances) =>
            writeShift(async () => {
              const result = await closePosSession(
                call(vunaMethods.closePosSession),
                { ...profileArgs, opening_entry, closing_balances },
              );
              setClosed(result);
              setPreview(undefined);
            })
          }
        />
      ) : (
        <>
          {itemError && (
            <div role="alert" className="p-3 text-error">
              {itemError}{" "}
              <Button variant="ghost" onClick={() => run(refreshSession)}>
                Retry
              </Button>
            </div>
          )}
          <BasketWorkspace
            key={session.opening_entry}
            storageKey={JSON.stringify([
              "vunapos-basket-v1",
              new URL(site).origin,
              profile.name,
              session.cashier,
              session.opening_entry,
            ])}
            opening={session.opening_entry || ""}
            currency={profile.currency}
            items={items}
            query={query}
            changeQuery={setQuery}
            loading={loadingItems}
            busy={busy}
            closeShift={() => run(loadPreview)}
            lookup={(barcode) =>
              resolveBarcode(call(vunaMethods.resolveBarcode), {
                barcode,
                pos_profile: profile.name,
              })
            }
          />
        </>
      )}
    </section>
  );
}
