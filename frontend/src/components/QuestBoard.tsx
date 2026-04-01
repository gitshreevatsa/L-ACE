import { motion } from 'framer-motion';
import { CheckCircle, Circle } from 'lucide-react';
import type { LoyaltyData, XStatus } from '../lib/api';
import { getXConnectUrl } from '../lib/api';
import { QUEST_DEFINITIONS } from '../lib/constants';

interface QuestBoardProps {
  loyalty: LoyaltyData | null;
  xStatus: XStatus | null;
  wallet: string | null;
}

export function QuestBoard({ loyalty, xStatus, wallet }: QuestBoardProps) {
  const quests = QUEST_DEFINITIONS.map((q) => {
    let done = false;
    if (!loyalty && q.id !== 'bio' && q.id !== 'engage') return { ...q, done };

    switch (q.id) {
      case 'og':
        done = loyalty?.isOg ?? false;
        break;
      case 'hold30':
        done = (loyalty?.holdDays ?? 0) >= 30;
        break;
      case 'hold14':
        done = (loyalty?.holdDays ?? 0) >= 14;
        break;
      case 'bio':
        done = xStatus?.tickerInBio === true;
        break;
      case 'engage':
        done = xStatus?.recentEngagement === true;
        break;
    }
    return { ...q, done };
  });

  // For progress: bio and engage are now always trackable
  const completedCount = quests.filter((q) => q.done).length;
  const trackableCount = quests.length;

  return (
    <div className="flex flex-col gap-3">
      {/* Progress header */}
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-white/60 uppercase tracking-wider">
          Quest Board
        </p>
        <span className="text-xs font-mono text-[#00FF87]">
          {completedCount}/{trackableCount} complete
        </span>
      </div>

      {/* Progress bar */}
      <div className="h-1.5 bg-white/08 rounded-full overflow-hidden">
        <motion.div
          className="h-full rounded-full bg-gradient-to-r from-[#FFD700] to-[#00FF87]"
          initial={{ width: 0 }}
          animate={{ width: `${(completedCount / trackableCount) * 100}%` }}
          transition={{ duration: 0.8, ease: 'easeOut' }}
          style={{ boxShadow: '0 0 8px #00FF8780' }}
        />
      </div>

      {/* Quest items */}
      <div className="flex flex-col gap-2">
        {quests.map((quest, i) => {
          const isSocialQuest = quest.id === 'bio' || quest.id === 'engage';
          const isComingSoon = quest.comingSoon === true;

          // Determine social quest state
          const noWallet = isSocialQuest && !isComingSoon && !wallet;
          const needsXConnect = isSocialQuest && !isComingSoon && !!wallet && !xStatus?.connected;
          const xConnectedNotDone = isSocialQuest && !isComingSoon && xStatus?.connected && !quest.done;
          const xConnectedDone = isSocialQuest && !isComingSoon && xStatus?.connected && quest.done;

          // Opacity logic: dim coming-soon and no-wallet rows
          const rowOpacity = isComingSoon ? 0.45 : noWallet ? 0.35 : quest.done ? 1 : 0.7;

          return (
            <motion.div
              key={quest.id}
              className={`glass-sm flex items-center gap-3 px-3 py-2.5 transition-all duration-300 ${
                quest.done
                  ? 'border-[rgba(0,255,135,0.20)] bg-[rgba(0,255,135,0.04)]'
                  : ''
              }`}
              initial={{ opacity: 0, x: -8 }}
              animate={{ opacity: rowOpacity, x: 0 }}
              transition={{ delay: i * 0.06, duration: 0.3 }}
            >
              {/* Icon */}
              {quest.done ? (
                <CheckCircle size={16} className="text-[#00FF87] shrink-0" />
              ) : (
                <Circle size={16} className="text-white/25 shrink-0" />
              )}

              {/* Text */}
              <div className="flex-1 min-w-0">
                <p className={`text-sm font-medium leading-tight ${quest.done ? 'text-white' : 'text-white/60'}`}>
                  {quest.label}
                </p>
                {isComingSoon && (
                  <p className="text-[10px] text-white/30 leading-tight mt-0.5">
                    {quest.desc}
                  </p>
                )}
                {noWallet && (
                  <p className="text-[10px] text-white/30 leading-tight mt-0.5">
                    Connect wallet first
                  </p>
                )}
                {needsXConnect && (
                  <p className="text-[10px] text-white/30 leading-tight mt-0.5">
                    {quest.desc}
                  </p>
                )}
                {xConnectedNotDone && (
                  <p className="text-[10px] text-white/30 leading-tight mt-0.5">
                    {xStatus?.username ? (
                      <span className="text-white/50">{xStatus.username} · </span>
                    ) : null}
                    {quest.desc}
                  </p>
                )}
                {xConnectedDone && (
                  <p className="text-[10px] text-white/50 leading-tight mt-0.5">
                    {xStatus?.username ?? ''}
                  </p>
                )}
                {!isSocialQuest && (
                  <p className="text-[10px] text-white/30 leading-tight mt-0.5">{quest.desc}</p>
                )}
              </div>

              {/* Right-side action or multiplier */}
              {isComingSoon ? (
                <span className="px-2 py-0.5 text-[10px] font-bold rounded-md shrink-0 border border-white/15 text-white/35 bg-white/05">
                  Coming Soon
                </span>
              ) : needsXConnect ? (
                <button
                  className="btn-neon px-2.5 py-1 text-[10px] font-bold rounded-lg shrink-0 flex items-center gap-1"
                  onClick={() => {
                    window.location.href = getXConnectUrl(wallet!);
                  }}
                >
                  <span>𝕏</span>
                  <span>Connect X</span>
                </button>
              ) : (
                <span
                  className={`text-xs font-bold font-mono shrink-0 ${
                    quest.done ? 'text-[#00FF87]' : 'text-white/25'
                  }`}
                >
                  {quest.multiplier}
                </span>
              )}
            </motion.div>
          );
        })}
      </div>
    </div>
  );
}
