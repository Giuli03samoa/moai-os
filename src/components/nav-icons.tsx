import { Activity, BarChart3, Bell, Bot, CheckSquare, CreditCard, Factory, FileText, LayoutDashboard, Megaphone, Package, PenTool, PiggyBank, Plug, ReceiptText, Settings, ShoppingBag, TrendingUp, Truck, type LucideIcon } from "lucide-react";
import type { NavIcon } from "./nav-items";

export const NAV_ICONS: Record<NavIcon, LucideIcon> = {
  overview: LayoutDashboard,
  sales: TrendingUp,
  assistant: Bot,
  alerts: Bell,
  tasks: CheckSquare,
  orders: ShoppingBag,
  payments: CreditCard,
  receipts: ReceiptText,
  invoices: FileText,
  shipping: Truck,
  products: Package,
  production: Factory,
  balance: PiggyBank,
  design: PenTool,
  marketing: Megaphone,
  analytics: BarChart3,
  integrations: Plug,
  sync: Activity,
  settings: Settings,
};
