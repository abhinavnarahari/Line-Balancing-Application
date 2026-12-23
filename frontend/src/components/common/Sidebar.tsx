import { useState, useEffect, useMemo } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  Users,
  Settings,
  Activity,
  CalendarCheck,
  Star,
  ShoppingBag,
  ClipboardList,
  TrendingUp,
  UserCheck,
  PanelLeftClose,
  PanelLeftOpen,
  Factory,
  Layers,
  Calculator,
  Cpu,
  BarChart3,
  GitFork,
  ShieldCheck,
  CalendarRange,
  PackageCheck,
  ClipboardCheck,
} from "lucide-react";
import { cn } from "../../utils/cn";
import { motion, AnimatePresence } from "framer-motion";
import { useAuth } from "../../features/auth/AuthContext";
import { defaultRouteFor } from "../../features/auth/types";
import { BrandLogo } from "./BrandLogo";
import { BRAND } from "./brand";

type NavItem = {
  name: string;
  href: string;
  icon: React.ElementType;
};

type NavGroup = {
  group: string;
  items: NavItem[];
};

export function Sidebar() {
  const location = useLocation();
  const { user } = useAuth();

  const [isCollapsed, setIsCollapsed] = useState<boolean>(() => {
    const saved = localStorage.getItem("sewnexa_sidebar_collapsed");
    return saved === "true";
  });

  const toggleSidebar = () => {
    setIsCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem("sewnexa_sidebar_collapsed", String(next));
      return next;
    });
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const isActive = (href: string) =>
    href === "/"
      ? location.pathname === "/" || location.pathname === "/overall-dashboard"
      : location.pathname.startsWith(href);

  // ─── Dynamic Role-Based Navigation Groups ──────────────────────────────
  const navigation: NavGroup[] = useMemo(() => {
    const role = user?.role || "INDUSTRIAL_ENGINEER";

    if (role === "LINE_SUPERVISOR") {
      return [
        {
          group: "Floor Execution & Live Tracking",
          items: [
            { name: "Live Monitoring", href: "/monitoring", icon: TrendingUp },
            { name: "Line Operations", href: "/line-dashboard", icon: Layers },
            { name: "Operator Placement", href: "/operator-placement", icon: Users },
            { name: "Day-End Output", href: "/day-end-output", icon: ClipboardCheck },
          ],
        },
        {
          group: "Workforce & Shift Manning",
          items: [
            { name: "Daily Attendance", href: "/attendance", icon: CalendarCheck },
            { name: "Shift Assignment", href: "/shift-assignment", icon: UserCheck },
            { name: "Sewing Skill Matrix", href: "/skill-matrix", icon: Star },
          ],
        },
        {
          group: "Plans & Specifications",
          items: [
            { name: "Planned Balancing", href: "/line-balance", icon: Activity },
            { name: "Operation Bulletins", href: "/operation-bulletins", icon: ClipboardList },
            { name: "Production Orders", href: "/orders", icon: ShoppingBag },
            { name: "Monthly Plan", href: "/monthly-planning", icon: CalendarRange },
          ],
        },
      ];
    }

    if (role === "SYSTEM_ADMIN") {
      return [
        {
          group: "Dashboards & Monitoring",
          items: [
            { name: "Factory Overview", href: "/overall-dashboard", icon: BarChart3 },
            { name: "Plant Executive", href: "/plant-dashboard", icon: Factory },
            { name: "Line Operations", href: "/line-dashboard", icon: Layers },
            { name: "Live Monitoring", href: "/monitoring", icon: TrendingUp },
            { name: "Day-End Output", href: "/day-end-output", icon: ClipboardCheck },
          ],
        },
        {
          group: "Pre-Production & Engineering",
          items: [
            { name: "Production Orders", href: "/orders", icon: ShoppingBag },
            { name: "Operation Bulletins", href: "/operation-bulletins", icon: ClipboardList },
            { name: "Capacity Planning", href: "/capacity-planning", icon: Calculator },
            { name: "Line Architecture", href: "/line-design", icon: Cpu },
            { name: "Monthly Planning", href: "/monthly-planning", icon: CalendarRange },
            { name: "Job Orders", href: "/job-orders", icon: PackageCheck },
          ],
        },
        {
          group: "Line Balancing & Optimization",
          items: [
            { name: "Planned Balancing", href: "/line-balance", icon: Activity },
            { name: "Multi-Line Optimizer", href: "/operator-allocation", icon: GitFork },
            { name: "Operator Placement", href: "/operator-placement", icon: Users },
          ],
        },
        {
          group: "Workforce",
          items: [
            { name: "Daily Attendance", href: "/attendance", icon: CalendarCheck },
            { name: "Shift Assignment", href: "/shift-assignment", icon: UserCheck },
            { name: "Sewing Skill Matrix", href: "/skill-matrix", icon: Star },
          ],
        },
        {
          group: "Administration",
          items: [
            { name: "User Accounts", href: "/settings/users", icon: ShieldCheck },
          ],
        },
      ];
    }

    if (role === "PRODUCTION_MANAGER") {
      return [
        {
          group: "Executive Cockpit & Monitoring",
          items: [
            { name: "Factory Overview", href: "/overall-dashboard", icon: BarChart3 },
            { name: "Plant Executive", href: "/plant-dashboard", icon: Factory },
            { name: "Line Operations", href: "/line-dashboard", icon: Layers },
            { name: "Live Monitoring", href: "/monitoring", icon: TrendingUp },
            { name: "Day-End Output", href: "/day-end-output", icon: ClipboardCheck },
          ],
        },
        {
          group: "Orders & Line Balancing",
          items: [
            { name: "Production Orders", href: "/orders", icon: ShoppingBag },
            { name: "Operation Bulletins", href: "/operation-bulletins", icon: ClipboardList },
            { name: "Capacity Planning", href: "/capacity-planning", icon: Calculator },
            { name: "Line Architecture", href: "/line-design", icon: Cpu },
            { name: "Monthly Planning", href: "/monthly-planning", icon: CalendarRange },
            { name: "Job Orders", href: "/job-orders", icon: PackageCheck },
            { name: "Planned Balancing", href: "/line-balance", icon: Activity },
          ],
        },
        {
          group: "Workforce & Skill Governance",
          items: [
            { name: "Daily Attendance", href: "/attendance", icon: CalendarCheck },
            { name: "Shift Assignment", href: "/shift-assignment", icon: UserCheck },
            { name: "Sewing Skill Matrix", href: "/skill-matrix", icon: Star },
          ],
        },
      ];
    }

    // Default: INDUSTRIAL_ENGINEER (IE)
    return [
      {
        group: "Pre-Production & Engineering",
        items: [
          { name: "Production Orders", href: "/orders", icon: ShoppingBag },
          { name: "Operation Bulletins", href: "/operation-bulletins", icon: ClipboardList },
          { name: "Capacity Planning", href: "/capacity-planning", icon: Calculator },
          { name: "Line Architecture", href: "/line-design", icon: Cpu },
          { name: "Monthly Planning", href: "/monthly-planning", icon: CalendarRange },
          { name: "Job Orders", href: "/job-orders", icon: PackageCheck },
        ],
      },
      {
        group: "Line Balancing & Optimization",
        items: [
          { name: "Planned Balancing", href: "/line-balance", icon: Activity },
          { name: "Multi-Line Optimizer", href: "/operator-allocation", icon: GitFork },
          { name: "Sewing Skill Matrix", href: "/skill-matrix", icon: Star },
          { name: "Operator Placement", href: "/operator-placement", icon: Users },
        ],
      },
      {
        group: "Monitoring & Analytics",
        items: [
          { name: "Live Monitoring", href: "/monitoring", icon: TrendingUp },
          { name: "Line Operations", href: "/line-dashboard", icon: Layers },
          { name: "Day-End Output", href: "/day-end-output", icon: ClipboardCheck },
        ],
      },
    ];
  }, [user?.role]);

  return (
    <>
      <motion.div
        animate={{ width: isCollapsed ? 76 : 264 }}
        transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
        className="flex h-full flex-col bg-[#06202B] border-r border-[#0A2947] relative z-20 shadow-lg select-none shrink-0 overflow-hidden antialiased"
      >
        {/* Logo & Collapse Toggle Header */}
        <div
          className={cn(
            "flex shrink-0 items-center border-b border-[#0A2947] transition-all",
            "h-16",
            isCollapsed ? "justify-center px-2" : "justify-between pl-5 pr-3"
          )}
        >
          {isCollapsed ? (
            <button
              type="button"
              onClick={toggleSidebar}
              className="group relative flex items-center justify-center w-12 h-11 rounded-lg hover:bg-white/5 transition-colors cursor-pointer"
              title="Expand Sidebar (Ctrl+B)"
              aria-label="Expand Sidebar"
            >
              <BrandLogo width={44} showTagline={false} variant="reversed" className="group-hover:opacity-0 transition-opacity" />
              <PanelLeftOpen className="absolute w-4 h-4 text-white opacity-0 group-hover:opacity-100 transition-opacity" />
            </button>
          ) : (
            <>
              <Link to={user ? defaultRouteFor(user.role) : "/"} className="flex items-center cursor-pointer opacity-95 hover:opacity-100 transition-opacity" title={BRAND.name}>
                <BrandLogo width={96} showTagline={false} variant="reversed" />
              </Link>

              <button
                type="button"
                onClick={toggleSidebar}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#0A2947]/80 transition-all cursor-pointer"
                title="Collapse Sidebar (Ctrl+B)"
                aria-label="Collapse Sidebar"
              >
                <PanelLeftClose className="w-4 h-4 text-slate-400 hover:text-white transition-colors" />
              </button>
            </>
          )}
        </div>

        {/* Navigation Links */}
        <div className="flex flex-1 flex-col overflow-y-auto custom-scrollbar overflow-x-hidden">
          <nav className="flex-1 px-3 py-4 space-y-5">
            {navigation.map((section, sectionIndex) => (
              <div key={section.group || "main"}>
                {section.group ? (
                  isCollapsed ? (
                    <div className="my-2 border-t border-[#0A2947]/70" />
                  ) : (
                    <p className="px-3 mb-2 text-[10.5px] font-semibold tracking-[0.08em] text-slate-400/90 uppercase whitespace-nowrap overflow-hidden">
                      {section.group}
                    </p>
                  )
                ) : null}
                <div className="space-y-1">
                  {section.items.map((item, itemIndex) => {
                    const active = isActive(item.href);
                    return (
                      <motion.div
                        key={item.name}
                        initial={{ opacity: 0, x: -4 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{
                          delay: sectionIndex * 0.04 + itemIndex * 0.02,
                          duration: 0.2,
                        }}
                      >
                        <Link
                          to={item.href}
                          title={isCollapsed ? item.name : undefined}
                          className={cn(
                            "group flex items-center text-[13px] transition-all relative overflow-hidden rounded-xl",
                            isCollapsed
                              ? "justify-center py-2.5 px-0 h-10 w-full"
                              : "px-3.5 py-2.5",
                            active
                              ? "text-white bg-[#9C5B3C] font-semibold shadow-sm shadow-[#9C5B3C]/30"
                              : "text-slate-200 font-medium hover:text-white hover:bg-[#0A2947]/75"
                          )}
                        >
                          <item.icon
                            className={cn(
                              "h-[18px] w-[18px] flex-shrink-0 transition-colors",
                              isCollapsed ? "mr-0" : "mr-3",
                              active ? "text-white" : "text-slate-400 group-hover:text-white"
                            )}
                            aria-hidden="true"
                            strokeWidth={active ? 2 : 1.75}
                          />
                          <AnimatePresence>
                            {!isCollapsed && (
                              <motion.span
                                initial={{ opacity: 0, width: 0 }}
                                animate={{ opacity: 1, width: "auto" }}
                                exit={{ opacity: 0, width: 0 }}
                                transition={{ duration: 0.15 }}
                                className="relative z-10 whitespace-nowrap overflow-hidden"
                              >
                                {item.name}
                              </motion.span>
                            )}
                          </AnimatePresence>
                        </Link>
                      </motion.div>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        </div>

        {/* Settings Footer (planners only; supervisors don't change masters) */}
        {user?.role !== "LINE_SUPERVISOR" && <div className="p-3 border-t border-[#0A2947]">
          <Link
            to="/settings"
            title={isCollapsed ? "Settings & Masters" : undefined}
            className={cn(
              "w-full flex items-center text-[13px] transition-colors rounded-xl",
              isCollapsed ? "justify-center py-2.5 px-0 h-10" : "gap-3 px-3.5 py-2.5",
              isActive("/settings")
                ? "text-white bg-[#9C5B3C] font-semibold shadow-sm shadow-[#9C5B3C]/30"
                : "text-slate-200 font-medium hover:text-white hover:bg-[#0A2947]/75"
            )}
          >
            <Settings
              className={cn("w-[18px] h-[18px] shrink-0", isActive("/settings") ? "text-white" : "text-slate-400 group-hover:text-white")}
              strokeWidth={1.75}
            />
            <AnimatePresence>
              {!isCollapsed && (
                <motion.span
                  initial={{ opacity: 0, width: 0 }}
                  animate={{ opacity: 1, width: "auto" }}
                  exit={{ opacity: 0, width: 0 }}
                  transition={{ duration: 0.15 }}
                  className="whitespace-nowrap overflow-hidden"
                >
                  Settings & Masters
                </motion.span>
              )}
            </AnimatePresence>
          </Link>
        </div>}
      </motion.div>
    </>
  );
}

