import { useEffect, useMemo, useState } from "react";
import { ChevronDown, Plus } from "lucide-react";
import { Button } from "../../components/ui/Button";
import {
  navigateToPosPage,
  useNavigationStore,
} from "../../lib/stores/navigationStore";
import { navigateToNewRequest, navigateToStock, newRequestPath, stockRoute, type StockView } from "./navigation";
import { StockTransactionDetails } from "./StockTransactionDetails";
import { StockReceiptDetails } from "./StockReceiptDetails";
import { RequestPage } from "./RequestPage";
import { StockEntryForm } from "./StockEntryForm";
import { ManualStockEntries } from "./ManualStockEntries";
import { entriesPath, submittedEntriesPath, navigateToEntries, submittedRequestsPath, navigateToSubmittedRequests } from "./navigation";
import { ScrollableTabs } from "../../components/ui/ScrollableTabs";
import { StockTransactionList, type StockListKind } from "./StockTransactionList";
import { rememberStockList, resolveStockPath } from "./stockTabPreference";
export function StockOperationsPage({
  profile,
  warehouse,
  canReceive,
  canCreateEntry = false,
  canViewEntries = canCreateEntry,
  canViewRequests,
  canStartRequest = false,
  workflow,
  user = "",
  atTop = true,
}: {
  profile: string;
  warehouse: string;
  canReceive: boolean;
  canCreateEntry?: boolean;
  canViewEntries?: boolean;
  canViewRequests: boolean;
  canStartRequest?: boolean;
  workflow?: string | null;
  backToPOS?: () => void;
  user?: string;
  atTop?: boolean;
}) {
  const currentPath = useNavigationStore((state) => state.currentPath).replace(/\/$/, "");
  const tabKey = "vunapos:stock-tab:" + JSON.stringify([user, profile]);
  const path = useMemo(() => resolveStockPath(currentPath, tabKey, {
    canReceive, canViewEntries, canViewRequests,
  }), [currentPath, tabKey, canReceive, canViewEntries, canViewRequests]);
  useEffect(() => {
    rememberStockList(currentPath, tabKey, { canReceive, canViewEntries, canViewRequests });
  }, [currentPath, tabKey, canReceive, canViewEntries, canViewRequests]);
  const [newEntry, setNewEntry] = useState(false);
  const route = stockRoute(path);
  const submitted = path === submittedEntriesPath || path.startsWith(submittedEntriesPath + "/");
  const entryPath = submitted ? submittedEntriesPath : entriesPath;
  const manual = submitted || path === entriesPath || path.startsWith(entriesPath + "/") || (!route.view && !canReceive && !canViewRequests && canViewEntries);
  const submittedRequests = path.replace(/\/$/, "") === submittedRequestsPath;
  const activeTab = manual ? (submitted ? "submitted" : "drafts") : submittedRequests ? "submittedRequests" : route.view || (canReceive ? "transfers" : "requests");
  const creating = path.replace(/\/$/, "") === newRequestPath;
  const view: StockView = route.view || (canReceive ? "transfers" : "requests");
  const permitted = view === "requests" ? canViewRequests : canReceive;
  if (canViewEntries && path.startsWith(entryPath + "/") && path.length > entryPath.length + 1) {
    const name = decodeURIComponent(path.slice(entryPath.length + 1));
    return <ManualStockEntries key={profile + ":" + name} profile={profile} name={name} submitted={submitted} />;
  }
  if (newEntry && canCreateEntry)
    return <StockEntryForm key={profile} profile={profile} close={() => setNewEntry(false)} />;
  if (creating)
    return canStartRequest ? (
      <RequestPage profile={profile} warehouse={warehouse} workflow={workflow} user={user} atTop={atTop} fromStock />
    ) : (
      <div className="p-4">Stock requests are not enabled for this user and profile. <Button onClick={() => navigateToPosPage("End Transit")}>Back to Stock</Button></div>
    );
  if (route.name && route.editing && permitted)
    return (
      <RequestPage
        key={`${profile}:${route.name}`}
        profile={profile}
        warehouse={warehouse}
        user={user}
        atTop={atTop}
        requestName={route.name}
      />
    );
  if (route.name && permitted)
    if (route.receipt)
      return (
        <StockReceiptDetails
          key={`${profile}:${route.name}:${route.receipt}`}
          profile={profile}
          source={route.name}
          name={route.receipt}
        />
      );
  if (route.name && permitted)
    return (
      <StockTransactionDetails
        key={`${profile}:${view}:${route.name}`}
        profile={profile}
        warehouse={warehouse}
        view={view}
        name={route.name}
        canViewRequests={canViewRequests}
      />
    );
  const tabs = [
    { id: "requests", label: "Draft Requests", allowed: canViewRequests },
    { id: "submittedRequests", label: "Submitted Requests", allowed: canViewRequests },
    { id: "transfers", label: "Incoming Transfers", allowed: canReceive },
    { id: "drafts", label: "Draft Stock Entries", allowed: canViewEntries },
    { id: "submitted", label: "Submitted Stock Entries", allowed: canViewEntries },
  ].filter(tab => tab.allowed);
  return (
    <section className="retail-theme stock-list-page h-full min-h-0 overflow-y-auto bg-surface p-4 text-on-surface">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
        <header className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-lg font-semibold">Stock Transactions</h1>
            <p className="text-sm text-on-surface-variant [overflow-wrap:anywhere]">{warehouse}</p>
          </div>
          <div className="hidden gap-2 md:flex">
            {canCreateEntry && <Button className="gap-2" onClick={() => setNewEntry(true)}><Plus size={16}/>New stock entry</Button>}
            {canStartRequest && <Button variant="secondary" className="gap-2" onClick={navigateToNewRequest}><Plus size={16}/>New material request</Button>}
          </div>
          {(canCreateEntry || canStartRequest) && <details className="relative shrink-0 md:hidden">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 rounded-lg bg-primary px-3 text-sm font-medium text-on-primary"><Plus size={16}/>New<ChevronDown size={14}/></summary>
            <div className="absolute right-0 z-40 mt-2 w-56 rounded-lg border border-outline-variant bg-surface p-1 shadow-md">
              {canCreateEntry && <button className="min-h-11 w-full rounded px-3 text-left text-sm hover:bg-surface-container-low" onClick={() => setNewEntry(true)}>Stock entry</button>}
              {canStartRequest && <button className="min-h-11 w-full rounded px-3 text-left text-sm hover:bg-surface-container-low" onClick={navigateToNewRequest}>Material request</button>}
            </div>
          </details>}
        </header>
        <div className="sticky -top-4 z-20 bg-surface">
          <ScrollableTabs label="Stock views" active={activeTab} tabs={tabs} onSelect={key => {
            if (key === "drafts" || key === "submitted") navigateToEntries(undefined, key === "submitted");
            else if (key === "submittedRequests") navigateToSubmittedRequests();
            else navigateToStock(key as StockView);
          }}/>
        </div>
        {tabs.some(tab => tab.id === activeTab) ? <StockTransactionList key={profile + ":" + activeTab} profile={profile} kind={activeTab as StockListKind}/> : <p role="alert">You do not have access to this stock view.</p>}
      </div>
    </section>
  );
}
