import { motion } from 'framer-motion';
import { Settings2, Trophy } from 'lucide-react';

export type TabId = 'studio' | 'hub';

interface TabBarProps {
  active: TabId;
  onChange: (tab: TabId) => void;
}

const TABS: { id: TabId; label: string; icon: React.ReactNode }[] = [
  { id: 'hub', label: 'Loyalty Hub', icon: <Trophy size={16} /> },
  { id: 'studio', label: 'Strategy Studio', icon: <Settings2 size={16} /> },
];

export function TabBar({ active, onChange }: TabBarProps) {
  return (
    <div className="fixed bottom-0 left-0 right-0 z-50 px-4 pb-4 pt-2 flex justify-center">
      <div className="glass flex gap-1 p-1 rounded-2xl w-full max-w-md">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            className="relative flex-1 flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold cursor-pointer rounded-xl transition-colors duration-200"
            onClick={() => onChange(tab.id)}
            style={{ color: active === tab.id ? '#000' : 'rgba(255,255,255,0.45)' }}
          >
            {active === tab.id && (
              <motion.div
                className="absolute inset-0 rounded-xl bg-[#00FF87]"
                layoutId="tab-indicator"
                transition={{ type: 'spring', stiffness: 400, damping: 30 }}
                style={{ boxShadow: '0 0 16px #00FF8780' }}
              />
            )}
            <span className="relative z-10">{tab.icon}</span>
            <span className="relative z-10">{tab.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
