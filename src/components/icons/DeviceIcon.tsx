import {
  BatteryCharging,
  Camera,
  Cloud,
  Cpu,
  Database,
  Globe,
  HardDrive,
  Laptop,
  Layers,
  Monitor,
  Network,
  Phone,
  PhoneCall,
  Printer,
  Radio,
  Router,
  Scale,
  Server,
  Shield,
  Smartphone,
  Tablet,
  Tv,
  Video,
  Wifi,
} from 'lucide-react';
import type { DeviceCategory } from '../../types/network';

interface DeviceIconProps {
  category: DeviceCategory;
  className?: string;
}

export function DeviceIcon({ category, className = 'w-4 h-4' }: DeviceIconProps) {
  switch (category) {
    case 'Firewall':
      return <Shield className={className} />;
    case 'Router':
      return <Router className={className} />;
    case 'Switch':
      return <Network className={className} />;
    case 'Wireless AP':
      return <Wifi className={className} />;
    case 'Controller':
      return <Cpu className={className} />;
    case 'Server':
      return <Server className={className} />;
    case 'PC':
      return <Monitor className={className} />;
    case 'Laptop':
      return <Laptop className={className} />;
    case 'IP Phone':
      return <Phone className={className} />;
    case 'Printer':
      return <Printer className={className} />;
    case 'Camera':
      return <Camera className={className} />;
    case 'NVR':
      return <Video className={className} />;
    case 'NAS':
      return <HardDrive className={className} />;
    case 'SAN':
      return <Database className={className} />;
    case 'UPS':
      return <BatteryCharging className={className} />;
    case 'ISP ONT':
      return <Globe className={className} />;
    case 'Cloud':
      return <Cloud className={className} />;
    case 'Load Balancer':
      return <Scale className={className} />;
    case 'IP PBX':
      return <PhoneCall className={className} />;
    case 'Smartphone':
      return <Smartphone className={className} />;
    case 'Tablet':
      return <Tablet className={className} />;
    case 'Smart TV':
      return <Tv className={className} />;
    case 'IoT':
      return <Radio className={className} />;
    case 'Hypervisor':
      return <Layers className={className} />;
    default:
      return <Server className={className} />;
  }
}

export function getCategoryAccent(category: DeviceCategory): string {
  switch (category) {
    case 'Firewall':
      return 'text-[#F59E0B] bg-[#F59E0B]/10';
    case 'Router':
      return 'text-[#60A5FA] bg-[#2585F5]/12';
    case 'Switch':
      return 'text-[#38BDF8] bg-[#38BDF8]/10';
    case 'Wireless AP':
    case 'Controller':
      return 'text-[#A78BFA] bg-[#A78BFA]/10';
    case 'Server':
    case 'NAS':
    case 'SAN':
    case 'Load Balancer':
    case 'Hypervisor':
      return 'text-[#34D399] bg-[#22C55E]/10';
    case 'ISP ONT':
    case 'Cloud':
      return 'text-[#FBBF24] bg-[#F59E0B]/12';
    case 'UPS':
      return 'text-[#FB923C] bg-[#FB923C]/12';
    case 'Camera':
    case 'NVR':
      return 'text-[#F87171] bg-[#EF4444]/10';
    case 'IP Phone':
    case 'IP PBX':
      return 'text-[#2DD4BF] bg-[#2DD4BF]/10';
    case 'Smartphone':
    case 'Tablet':
    case 'Smart TV':
    case 'IoT':
      return 'text-[#818CF8] bg-[#818CF8]/12';
    default:
      return 'text-[#94A3B8] bg-[#94A3B8]/10';
  }
}
