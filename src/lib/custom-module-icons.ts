import {
  ClipboardCheck,
  CreditCard,
  Disc,
  FileText,
  Gauge,
  Layers,
  MapPin,
  Package,
  Shield,
  Truck,
  Wallet,
  Wrench,
  type LucideIcon,
} from 'lucide-react';

const ICON_MAP: Record<string, LucideIcon> = {
  Layers,
  Disc,
  Wallet,
  CreditCard,
  Wrench,
  Truck,
  Package,
  FileText,
  Shield,
  ClipboardCheck,
  Gauge,
  MapPin,
};

export function getCustomModuleIcon(iconKey?: string | null): LucideIcon {
  if (!iconKey) return Layers;
  return ICON_MAP[iconKey] || Layers;
}
