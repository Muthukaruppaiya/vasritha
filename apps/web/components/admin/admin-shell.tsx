"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  History,
  LayoutDashboard,
  Package,
  Tags,
  ShoppingBag,
  Receipt,
  Users,
  UserRound,
  Warehouse,
  TicketPercent,
  RotateCcw,
  MessageSquareQuote,
  PanelsTopLeft,
  Settings,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  ChevronDown,
  Bell,
  FileText,
  FilePenLine,
  SlidersHorizontal,
  Plug,
  Store,
  Sparkles,
  Truck,
  ArrowDownToLine,
  ArrowUpRight,
  BookOpen,
  ClipboardCheck,
  Landmark,
  Printer,
  Wallet,
  ChartColumn,
  Palette,
  Clock3,
  type LucideIcon
} from "lucide-react";
import {
  adminFetch,
  clearAdminSession,
  formatDate,
  formatMoney,
  getAdminToken,
  getAdminUser,
  ensureAdminSession,
  isAdminSessionIdleExpired,
  touchAdminActivity,
  type AdminSessionUser
} from "@/lib/admin-api";
import {
  canAccessAdminPath,
  isAppRole,
  type AppRole
} from "@/lib/auth/rbac";
import { OPS_PLATFORM_NAME } from "@/lib/platform";
import { BrandSplash } from "../brand-splash";
import { AdminHoverTip } from "./admin-hover-tip";

type NavLeaf = {
  label: string;
  href: string;
  icon: LucideIcon;
};

type NavModule = {
  id: string;
  label: string;
  icon: LucideIcon;
  href?: string;
  children?: NavLeaf[];
};

type OrderNotice = {
  id: string;
  order_number: string;
  status: string;
  total_amount: string;
  created_at: string;
  customer_name: string | null;
  customer_email: string | null;
};

type OrderNotifications = {
  activeCount: number;
  pendingCount: number;
  recent: OrderNotice[];
};

const SEEN_KEY = "vasritha_admin_orders_seen_at";

const navModules: NavModule[] = [
  {
    id: "overview",
    label: "Dashboard",
    icon: LayoutDashboard,
    href: "/admin"
  },
  {
    id: "catalogue",
    label: "Catalogue",
    icon: Package,
    children: [
      { label: "Product Master", href: "/admin/products", icon: Package },
      { label: "Categories", href: "/admin/categories", icon: Tags },
      { label: "Inventory", href: "/admin/inventory", icon: Warehouse },
      { label: "GRN entry", href: "/admin/inventory/grn", icon: ArrowDownToLine },
      { label: "GRN approvals", href: "/admin/inventory/approvals", icon: ClipboardCheck },
      { label: "GRN history", href: "/admin/inventory/grn/history", icon: History },
      { label: "Stock ledger", href: "/admin/inventory/ledger", icon: BookOpen },
      { label: "Print barcodes", href: "/admin/barcodes", icon: Printer },
      { label: "Supplier Master", href: "/admin/suppliers", icon: Truck }
    ]
  },
  {
    id: "sales",
    label: "Sales",
    icon: ShoppingBag,
    children: [
      { label: "Online Orders", href: "/admin/orders", icon: ShoppingBag },
      { label: "Store POS", href: "/admin/billing", icon: Receipt },
      { label: "Shift handover", href: "/admin/billing/shift", icon: History },
      { label: "Credit dues", href: "/admin/billing/dues", icon: Wallet },
      { label: "Exchanges", href: "/admin/returns", icon: RotateCcw },
      { label: "Gift vouchers", href: "/admin/coupons", icon: TicketPercent },
      { label: "Loyalty", href: "/admin/loyalty", icon: Sparkles }
    ]
  },
  {
    id: "invoices",
    label: "Invoice",
    icon: FileText,
    children: [
      { label: "Online Invoice", href: "/admin/invoices/online", icon: FileText },
      { label: "Store Invoice", href: "/admin/invoices/store", icon: Receipt },
      { label: "Amend invoice", href: "/admin/invoices/amend", icon: FilePenLine }
    ]
  },
  {
    id: "finance",
    label: "Finance",
    icon: Wallet,
    children: [
      { label: "Dashboard", href: "/admin/finance", icon: Wallet },
      { label: "Sales", href: "/admin/finance/incoming", icon: ArrowDownToLine },
      { label: "Receivables", href: "/admin/finance/receivables", icon: ArrowDownToLine },
      { label: "Payables", href: "/admin/finance/payables", icon: ArrowUpRight },
      { label: "Expenses", href: "/admin/finance/expenses", icon: ArrowUpRight },
      { label: "Cash & Bank", href: "/admin/finance/cash-bank", icon: Landmark },
      { label: "Profit & Loss", href: "/admin/finance/pnl", icon: FileText },
      { label: "Finance reports", href: "/admin/finance/reports", icon: BookOpen }
    ]
  },
  {
    id: "reports",
    label: "Reports",
    icon: ChartColumn,
    href: "/admin/reports",
    children: [
      { label: "All reports", href: "/admin/reports", icon: ChartColumn },
      { label: "Sales", href: "/admin/reports/sales", icon: ShoppingBag },
      { label: "Sales by salesman", href: "/admin/reports/salesman", icon: Users },
      { label: "P&L", href: "/admin/reports/profit", icon: FileText },
      { label: "Stock value", href: "/admin/reports/stock_value", icon: Warehouse },
      { label: "Purchases", href: "/admin/reports/purchases", icon: Truck },
      { label: "Inventory", href: "/admin/reports/inventory", icon: Warehouse },
      { label: "Customer outstanding", href: "/admin/reports/customer_outstanding", icon: Users }
    ]
  },
  {
    id: "people",
    label: "People",
    icon: Users,
    children: [
      { label: "Customers", href: "/admin/customers", icon: UserRound },
      { label: "Users", href: "/admin/users", icon: Users },
      { label: "Login log", href: "/admin/login-log", icon: History }
    ]
  },
  {
    id: "content",
    label: "Content",
    icon: PanelsTopLeft,
    children: [
      { label: "Configuration", href: "/admin/configuration", icon: SlidersHorizontal },
      { label: "Reviews", href: "/admin/reviews", icon: MessageSquareQuote },
      { label: "CMS", href: "/admin/cms", icon: PanelsTopLeft }
    ]
  },
  {
    id: "system",
    label: "System",
    icon: Settings,
    children: [
      { label: "Settings", href: "/admin/settings", icon: Settings },
      { label: "Colours", href: "/admin/settings?tab=colours", icon: Palette },
      { label: "Coming soon", href: "/admin/settings?tab=coming-soon", icon: Clock3 },
      { label: "Brands", href: "/admin/brands", icon: Sparkles },
      { label: "Shops", href: "/admin/shops", icon: Store },
      { label: "Integrations", href: "/admin/integrations", icon: Plug }
    ]
  }
];

function sessionRoles(user: AdminSessionUser | null): AppRole[] {
  return (user?.roles || []).filter(isAppRole);
}

function pathMatches(pathname: string, href: string) {
  const path = href.split("?")[0];
  if (path === "/admin") return pathname === "/admin";
  if (pathname === path) return true;
  if (!pathname.startsWith(`${path}/`)) return false;
  // GRN entry must not stay active on /grn/history
  if (href === "/admin/inventory/grn") return false;
  return true;
}

function moduleContainsPath(module: NavModule, pathname: string) {
  if (module.href && pathMatches(pathname, module.href)) return true;
  return (module.children || []).some((child) => pathMatches(pathname, child.href));
}

function resolveTopbarMeta(pathname: string, modules: NavModule[]) {
  const extras: Array<{ href: string; kicker: string; title: string }> = [
    { href: "/admin/products/new", kicker: "Catalogue", title: "Add product" },
    { href: "/admin/inventory/grn/history", kicker: "Catalogue", title: "GRN history" },
    { href: "/admin/inventory/grn", kicker: "Catalogue", title: "GRN entry" },
    { href: "/admin/inventory/approvals", kicker: "Catalogue", title: "GRN approvals" },
    { href: "/admin/inventory/ledger", kicker: "Catalogue", title: "Stock ledger" },
    { href: "/admin/billing/shift", kicker: "Sales", title: "Shift handover" },
    { href: "/admin/billing/dues", kicker: "Sales", title: "Credit dues" },
    { href: "/admin/invoices/amend", kicker: "Invoice", title: "Amend invoice" },
    { href: "/admin/login-log", kicker: "People", title: "Login log" }
  ];

  if (/^\/admin\/products\/[^/]+\/edit$/.test(pathname)) {
    return { kicker: "Catalogue", title: "Edit product" };
  }
  if (/^\/admin\/reports\/[^/]+$/.test(pathname)) {
    const slug = pathname.split("/").pop() || "report";
    const known = modules
      .flatMap((m) => m.children || [])
      .find((c) => c.href === pathname);
    return {
      kicker: "Reports",
      title: known?.label || slug.replace(/_/g, " ")
    };
  }

  for (const extra of extras) {
    if (pathname === extra.href || pathname.startsWith(`${extra.href}/`)) {
      return { kicker: extra.kicker, title: extra.title };
    }
  }

  const leaves = modules
    .flatMap((module) =>
      (module.children || []).map((child) => ({
        href: child.href,
        kicker: module.label,
        title: child.label
      }))
    )
    .concat(
      modules
        .filter((module) => module.href)
        .map((module) => ({
          href: module.href!,
          kicker: `${OPS_PLATFORM_NAME} workspace`,
          title: module.label
        }))
    )
    .sort((a, b) => b.href.length - a.href.length);

  for (const leaf of leaves) {
    if (pathMatches(pathname, leaf.href)) {
      return { kicker: leaf.kicker, title: leaf.title };
    }
  }

  return { kicker: `${OPS_PLATFORM_NAME} workspace`, title: "Admin console" };
}

function statusLabel(status: string) {
  if (status === "processing") return "Packing";
  return status.charAt(0).toUpperCase() + status.slice(1);
}

function readSeenAt() {
  if (typeof window === "undefined") return 0;
  const raw = window.localStorage.getItem(SEEN_KEY);
  const value = raw ? Date.parse(raw) : 0;
  return Number.isFinite(value) ? value : 0;
}

function writeSeenAt(iso: string) {
  window.localStorage.setItem(SEEN_KEY, iso);
}

export function AdminShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<AdminSessionUser | null>(null);
  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openModules, setOpenModules] = useState<Record<string, boolean>>({});
  const [brandLogo, setBrandLogo] = useState("/vasritha-logo.svg");
  const [notifications, setNotifications] = useState<OrderNotifications>({
    activeCount: 0,
    pendingCount: 0,
    recent: []
  });
  const [seenAt, setSeenAt] = useState(0);
  const [notifOpen, setNotifOpen] = useState(false);
  const [highlightIds, setHighlightIds] = useState<string[]>([]);
  const notifRef = useRef<HTMLDivElement | null>(null);
  const isLogin = pathname === "/admin/login";
  const expanded = pinned || hovered || mobileOpen;
  const roles = useMemo(() => sessionRoles(user), [user]);
  const canViewOrders = useMemo(
    () => canAccessAdminPath(roles, "/admin/orders"),
    [roles]
  );

  const visibleModules = useMemo(() => {
    return navModules
      .map((module) => {
        if (module.href) {
          return canAccessAdminPath(roles, module.href) ? module : null;
        }
        const children = (module.children || []).filter((child) =>
          canAccessAdminPath(roles, child.href)
        );
        if (!children.length) return null;
        return { ...module, children };
      })
      .filter(Boolean) as NavModule[];
  }, [roles]);

  const topbarMeta = useMemo(
    () => resolveTopbarMeta(pathname, visibleModules),
    [pathname, visibleModules]
  );

  const signOut = () => {
    clearAdminSession();
    router.replace("/admin/login");
  };

  const unreadCount = useMemo(() => {
    return notifications.recent.filter((order) => Date.parse(order.created_at) > seenAt)
      .length;
  }, [notifications.recent, seenAt]);

  const salesBadgeCount = notifications.activeCount;

  useEffect(() => {
    fetch("/api/site-branding")
      .then((res) => res.json())
      .then((payload) => {
        const path = payload?.data?.logoPath as string | undefined;
        if (path) setBrandLogo(path);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (isLogin) {
      setReady(true);
      return;
    }

    const token = getAdminToken();
    const sessionUser = getAdminUser();
    if (!token || !sessionUser) {
      router.replace("/admin/login");
      return;
    }

    const isStaff = (sessionUser.roles || []).some((role) => role !== "customer");
    if (!isStaff) {
      clearAdminSession();
      router.replace("/admin/login");
      return;
    }

    if (isAdminSessionIdleExpired()) {
      clearAdminSession();
      router.replace("/admin/login");
      return;
    }

    touchAdminActivity();
    setUser(sessionUser);
    setSeenAt(readSeenAt());
    setReady(true);
  }, [isLogin, pathname, router]);

  useEffect(() => {
    if (isLogin || !ready) return;

    const forceLogout = () => {
      clearAdminSession();
      router.replace("/admin/login");
    };

    const onActivity = () => {
      touchAdminActivity();
      void ensureAdminSession();
    };

    const events: Array<keyof WindowEventMap> = [
      "pointermove",
      "mousemove",
      "mousedown",
      "keydown",
      "input",
      "touchstart",
      "wheel",
      "scroll",
      "click"
    ];
    for (const event of events) {
      window.addEventListener(event, onActivity, { passive: true, capture: true });
    }

    const idleTimer = window.setInterval(() => {
      if (isAdminSessionIdleExpired()) forceLogout();
    }, 5000);

    // Renew the login while staff are active. Do not treat this timer as activity,
    // so 5 minutes with no mouse or typing still logs out.
    const refreshTimer = window.setInterval(() => {
      if (isAdminSessionIdleExpired()) return;
      void ensureAdminSession({ touchActivity: false });
    }, 60_000);

    return () => {
      for (const event of events) {
        window.removeEventListener(event, onActivity, true);
      }
      window.clearInterval(idleTimer);
      window.clearInterval(refreshTimer);
    };
  }, [isLogin, ready, router]);

  useEffect(() => {
    setMobileOpen(false);
    setNotifOpen(false);
  }, [pathname]);

  useEffect(() => {
    setOpenModules((current) => {
      let changed = false;
      const next = { ...current };
      for (const module of visibleModules) {
        if (module.children?.length && moduleContainsPath(module, pathname) && !next[module.id]) {
          next[module.id] = true;
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [pathname, visibleModules]);

  useEffect(() => {
    if (isLogin || !ready || !canViewOrders) return;

    let cancelled = false;

    const load = async () => {
      const result = await adminFetch<OrderNotifications>("/api/admin/order-notifications");
      if (cancelled || result.error || !result.data) return;
      setNotifications({
        activeCount: result.data.activeCount || 0,
        pendingCount: result.data.pendingCount || 0,
        recent: result.data.recent || []
      });
    };

    void load();
    const timer = window.setInterval(() => {
      void load();
    }, 30000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [isLogin, ready, canViewOrders, pathname]);

  useEffect(() => {
    if (!notifOpen) return;

    const onPointer = (event: MouseEvent) => {
      if (!notifRef.current?.contains(event.target as Node)) {
        setNotifOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setNotifOpen(false);
    };

    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [notifOpen]);

  const toggleModule = (id: string) => {
    setOpenModules((current) => ({ ...current, [id]: !current[id] }));
  };

  const openNotifications = () => {
    setNotifOpen((open) => {
      const next = !open;
      if (next) {
        const unreadIds = notifications.recent
          .filter((order) => Date.parse(order.created_at) > seenAt)
          .map((order) => order.id);
        setHighlightIds(unreadIds);
        const latest = notifications.recent[0]?.created_at || new Date().toISOString();
        writeSeenAt(latest);
        setSeenAt(Date.parse(latest) || Date.now());
      }
      return next;
    });
  };

  if (!ready) {
    return <BrandSplash compact label="Opening admin workspace" />;
  }

  if (isLogin) return <>{children}</>;

  return (
    <div className={`admin ${expanded ? "is-nav-open" : "is-nav-collapsed"} ${pinned ? "is-nav-pinned" : ""}`}>
      <AdminHoverTip />
      <button
        type="button"
        className="admin-nav-fab"
        aria-label={expanded ? "Collapse navigation" : "Open navigation"}
        aria-expanded={expanded}
        onClick={() => {
          if (window.matchMedia("(max-width: 980px)").matches) {
            setMobileOpen((v) => !v);
            return;
          }
          setPinned((v) => !v);
        }}
        onMouseEnter={() => setHovered(true)}
      >
        <Menu size={18} strokeWidth={2} />
      </button>

      {mobileOpen && (
        <button
          type="button"
          className="admin-nav-backdrop"
          aria-label="Close navigation"
          onClick={() => setMobileOpen(false)}
        />
      )}

      <aside
        className={`admin-sidebar ${expanded ? "is-expanded" : ""}`}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      >
        <div className="admin-sidebar-top">
          <Link href="/admin" className="admin-brand" aria-label={`${OPS_PLATFORM_NAME} home`}>
            <img className="brand-logo" src={brandLogo} alt={OPS_PLATFORM_NAME} />
            <div className="admin-brand-copy">
              <strong>{OPS_PLATFORM_NAME}</strong>
              <span>Operations</span>
            </div>
          </Link>

          <button
            type="button"
            className="admin-nav-pin"
            aria-label={pinned ? "Unpin navigation" : "Pin navigation open"}
            title={pinned ? "Unpin" : "Pin open"}
            onClick={() => setPinned((v) => !v)}
          >
            {pinned ? <PanelLeftClose size={18} /> : <PanelLeftOpen size={18} />}
          </button>
        </div>

        <nav className="admin-nav" aria-label="Admin">
          {visibleModules.map((module) => {
            const ModuleIcon = module.icon;
            const hasChildren = Boolean(module.children?.length);
            const isOpen = Boolean(openModules[module.id]);
            const moduleActive = moduleContainsPath(module, pathname);
            const showSalesBadge = module.id === "sales" && salesBadgeCount > 0;

            if (!hasChildren && module.href) {
              const active = pathMatches(pathname, module.href);
              return (
                <Link
                  key={module.id}
                  href={module.href}
                  className={`admin-nav-link${active ? " is-active" : ""}`}
                  title={module.label}
                  onClick={() => setMobileOpen(false)}
                >
                  <span className="admin-nav-icon">
                    <ModuleIcon size={18} strokeWidth={1.9} />
                  </span>
                  <span className="admin-nav-label">{module.label}</span>
                </Link>
              );
            }

            const firstChild = module.children?.[0];

            return (
              <div
                key={module.id}
                className={`admin-nav-module${moduleActive ? " is-active-module" : ""}${
                  isOpen ? " is-open" : ""
                }`}
              >
                <button
                  type="button"
                  className="admin-nav-module-btn"
                  title={
                    showSalesBadge
                      ? `${module.label} · ${salesBadgeCount} active online orders`
                      : module.label
                  }
                  aria-expanded={isOpen}
                  onClick={() => {
                    if (!expanded && firstChild) {
                      router.push(firstChild.href);
                      setMobileOpen(false);
                      return;
                    }
                    toggleModule(module.id);
                  }}
                >
                  <span className="admin-nav-icon admin-nav-icon--badge">
                    <ModuleIcon size={18} strokeWidth={1.9} />
                    {showSalesBadge ? (
                      <span className="admin-nav-count" aria-hidden>
                        {salesBadgeCount > 99 ? "99+" : salesBadgeCount}
                      </span>
                    ) : null}
                  </span>
                  <span className="admin-nav-label">{module.label}</span>
                  {showSalesBadge ? (
                    <span className="admin-nav-count admin-nav-count--inline" aria-hidden>
                      {salesBadgeCount > 99 ? "99+" : salesBadgeCount}
                    </span>
                  ) : null}
                  <span className="admin-nav-chevron" aria-hidden>
                    <ChevronDown size={16} strokeWidth={2} />
                  </span>
                </button>

                {hasChildren && (
                  <div className={`admin-nav-sub${isOpen ? " is-open" : ""}`}>
                    {module.children!.map((child) => {
                      const active = pathMatches(pathname, child.href);
                      const ChildIcon = child.icon;
                      const isOnlineOrders = child.href === "/admin/orders";
                      return (
                        <Link
                          key={child.href}
                          href={child.href}
                          className={`admin-nav-link admin-nav-sublink${active ? " is-active" : ""}`}
                          title={child.label}
                          onClick={() => setMobileOpen(false)}
                        >
                          <span className="admin-nav-icon">
                            <ChildIcon size={16} strokeWidth={1.9} />
                          </span>
                          <span className="admin-nav-label">{child.label}</span>
                          {isOnlineOrders && salesBadgeCount > 0 ? (
                            <span className="admin-nav-count admin-nav-count--inline" aria-hidden>
                              {salesBadgeCount > 99 ? "99+" : salesBadgeCount}
                            </span>
                          ) : null}
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        <div className="admin-sidebar-foot">
          <div className="admin-sidebar-user" title={user?.email || user?.fullName || "Account"}>
            <span className="admin-user-avatar">
              {(user?.fullName || user?.email || "A").charAt(0).toUpperCase()}
            </span>
            <div className="admin-user-meta">
              <strong>{user?.fullName || `${OPS_PLATFORM_NAME} Admin`}</strong>
              <span>{user?.email || "Signed in"}</span>
            </div>
          </div>
          <button
            type="button"
            className="admin-logout admin-logout--icon"
            title="Sign out"
            aria-label="Sign out"
            onClick={signOut}
          >
            <LogOut size={16} strokeWidth={2} />
          </button>
        </div>
      </aside>

      <div className="admin-main">
        <header className="admin-topbar">
          <div className="admin-topbar-left">
            <p className="admin-topbar-kicker">{topbarMeta.kicker}</p>
            <strong className="admin-topbar-title">{topbarMeta.title}</strong>
          </div>

          <div className="admin-topbar-right">
            {canViewOrders ? (
              <div className="admin-notif" ref={notifRef}>
                <button
                  type="button"
                  className={`admin-notif-btn${notifOpen ? " is-open" : ""}`}
                  aria-label={
                    unreadCount > 0
                      ? `${unreadCount} new online order notifications`
                      : "Online order notifications"
                  }
                  aria-expanded={notifOpen}
                  onClick={openNotifications}
                >
                  <Bell size={17} strokeWidth={2} />
                  {unreadCount > 0 ? (
                    <span className="admin-notif-dot">{unreadCount > 9 ? "9+" : unreadCount}</span>
                  ) : salesBadgeCount > 0 ? (
                    <span className="admin-notif-dot admin-notif-dot--soft">
                      {salesBadgeCount > 9 ? "9+" : salesBadgeCount}
                    </span>
                  ) : null}
                </button>

                {notifOpen ? (
                  <div className="admin-notif-panel" role="dialog" aria-label="Online order notifications">
                    <div className="admin-notif-head">
                      <div>
                        <strong>Online orders</strong>
                        <p className="muted">
                          {notifications.pendingCount} pending · {notifications.activeCount} in queue
                        </p>
                      </div>
                      <Link href="/admin/orders" onClick={() => setNotifOpen(false)}>
                        View all
                      </Link>
                    </div>

                    {notifications.recent.length === 0 ? (
                      <div className="admin-notif-empty">No online orders yet.</div>
                    ) : (
                      <ul className="admin-notif-list">
                        {notifications.recent.map((order) => {
                          const isNew = highlightIds.includes(order.id);
                          return (
                            <li key={order.id}>
                              <Link
                                href="/admin/orders"
                                className={`admin-notif-item${isNew ? " is-new" : ""}`}
                                onClick={() => setNotifOpen(false)}
                              >
                                <div className="admin-notif-item-top">
                                  <strong>{order.order_number}</strong>
                                  <span>{formatMoney(order.total_amount)}</span>
                                </div>
                                <p>
                                  {order.customer_name || order.customer_email || "Customer"} ·{" "}
                                  {statusLabel(order.status)}
                                </p>
                                <span className="admin-notif-time">{formatDate(order.created_at)}</span>
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </header>
        {children}
      </div>
    </div>
  );
}
