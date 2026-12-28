import { useEffect, useRef } from "react";
import { Menu, X, Lock } from "lucide-react";
import {
  getPosPagePath,
  navigateToPosPage,
  useNavigationStore,
} from "../../lib/stores/navigationStore";
import {
  mobileDestinations,
  isItemActive,
  type NavItem,
  type NavFeatureFlags,
  type PosMode,
} from "./navItems";

type Options = { features?: NavFeatureFlags; mode?: PosMode };
function Destination({
  item,
  drawer,
  dismiss,
}: {
  item: NavItem;
  drawer?: boolean;
  dismiss?: () => void;
}) {
  const page = useNavigationStore((s) => s.activePage);
  const active = isItemActive(item, page);
  return (
    <a
      href={getPosPagePath(item.label)}
      aria-current={active ? "page" : undefined}
      className={
        "nav-link flex min-h-12 min-w-0 items-center gap-1 rounded-md text-center font-medium " +
        (drawer
          ? "flex-row gap-3 px-3 text-sm"
          : "flex-1 flex-col justify-center px-1 text-xs md:flex-none")
      }
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        dismiss?.();
        if (
          item.label !== page ||
          window.location.pathname !== getPosPagePath(page)
        )
          navigateToPosPage(item.label);
      }}
    >
      <item.icon aria-hidden="true" className="size-5 shrink-0" />
      <span>{item.title}</span>
    </a>
  );
}
export function MobilePrimaryNav(props: Options) {
  const { primary } = mobileDestinations(props.features, props.mode);
  const page = useNavigationStore((s) => s.activePage);
  if (!primary.length || (primary.length === 1 && isItemActive(primary[0], page))) return null;
  return (
    <nav aria-label="Primary navigation" className="workspace-nav primary-nav">
      {primary.map((item) => (
        <Destination key={item.label} item={item} />
      ))}
    </nav>
  );
}
export function NavigationMenu({
  posProfile,
  features,
  mode,
  onLock,
}: Options & { posProfile?: string; onLock?: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 64rem)");
    const close = () => dialog.current?.close();
    desktop.addEventListener("change", close);
    return () => desktop.removeEventListener("change", close);
  }, []);
  const close = () => dialog.current?.close();
  const { secondary } = mobileDestinations(features, mode);
  return (
    <div className="workspace-nav mobile-menu lg:hidden">
      <button
        aria-label="Open navigation menu"
        aria-haspopup="dialog"
        className="grid size-11 place-items-center"
        onClick={() => dialog.current?.showModal()}
      >
        <Menu aria-hidden="true" />
      </button>
      <dialog
        ref={dialog}
        aria-label="Navigation menu"
        className="workspace-drawer"
        onClick={(event) => {
          if (
            event.target === dialog.current &&
            event.clientX >= event.currentTarget.getBoundingClientRect().right
          )
            close();
        }}
      >
        <div className="flex items-center justify-between px-3">
          <strong className="min-w-0 flex-1 break-words pr-3">{posProfile || "POS Profile"}</strong>
          <button
            aria-label="Close navigation menu"
            className="grid size-11 shrink-0 place-items-center"
            onClick={close}
          >
            <X />
          </button>
        </div>
        {["Operations", "Account"].map((section) => {
          const links = secondary.filter(
            (item) => (item.label === "Profile") === (section === "Account")
          );
          return (
            links.length > 0 && (
              <section key={section} className="mt-4">
                <h2 className="px-3 text-xs font-semibold text-on-surface-variant">
                  {section}
                </h2>
                {links.map((item) => (
                  <Destination
                    key={item.label}
                    item={item}
                    drawer
                    dismiss={close}
                  />
                ))}
                {section === "Account" && onLock && (
                  <button
                    className="flex min-h-12 items-center gap-3 px-3 text-sm"
                    onClick={() => {
                      close();
                      onLock();
                    }}
                  >
                    <Lock className="size-5" />
                    Lock salesperson session
                  </button>
                )}
              </section>
            )
          );
        })}
      </dialog>
    </div>
  );
}
