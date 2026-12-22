import React from 'react';
import { StageConfig } from '../types/simulator';

interface StageOverviewProps {
  stages: StageConfig[];
  currentStageId: string;
  onSelectStage: (stageId: string, awakened?: boolean) => void;
}

export const StageOverview: React.FC<StageOverviewProps> = ({
  stages,
  currentStageId,
  onSelectStage,
}) => {
  return (
    <div className="mx-auto max-w-[1280px] px-6 py-8">
      <div className="mb-8 flex flex-col gap-2 border-b border-[#1E2534] pb-6">
        <p className="text-xs font-medium text-[#94A3B8]">
          滅絕・滅國大法官 · 全 8 關卡版面配置與推薦路線
        </p>
        <h2 className="text-2xl font-bold tracking-tight text-[#F1F5F9]">
          菲洛索菲亞 關卡速覽
        </h2>
        <p className="max-w-3xl text-sm leading-relaxed text-[#94A3B8]">
          整理各戰區敵人站位、壁面蓄力牆（HCW）啟用區間與傷害連結核心目標。點選任意關卡即可直接載入至 1:1 盤面進行角度與拉角練習，也可搭配實機截圖微調精準站位。
        </p>
      </div>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-4">
        {stages.map((stage) => {
          const isCurrent = stage.id === currentStageId;
          return (
            <div
              key={stage.id}
              className={`flex flex-col justify-between rounded-lg border p-5 transition-colors ${
                isCurrent
                  ? 'border-[#E5B85C]/60 bg-[#171C28]'
                  : 'border-[#1E2534] bg-[#121620] hover:border-[#313B52]'
              }`}
            >
              <div>
                <div className="mb-2 flex items-center justify-between text-xs text-[#94A3B8]">
                  <span className="font-mono-num font-semibold text-[#E5B85C]">
                    {stage.shortTitle}
                  </span>
                  <span>
                    {stage.difficulty} · {stage.hasHcw ? 'HCW 壁面蓄力' : '傷害連結基礎'}
                  </span>
                </div>

                <h3 className="text-base font-bold text-[#F1F5F9]">{stage.title}</h3>
                <p className="mt-0.5 text-xs text-[#A5B4FC]">{stage.subtitle}</p>
                <p className="mt-3 text-xs leading-relaxed text-[#94A3B8]">
                  {stage.summary}
                </p>

                <div className="mt-4 border-t border-[#1E2534] pt-3">
                  <div className="text-[11px] font-medium text-[#CBD5E1]">
                    主要配置敵人（{stage.enemies.filter((e) => e.kind !== 'mine' && e.kind !== 'warp' && e.kind !== 'wind').length}體）
                  </div>
                  <div className="mt-1.5 text-xs leading-relaxed text-[#94A3B8]">
                    {Array.from(new Set(stage.enemies.filter((e) => e.kind !== 'mine' && e.kind !== 'warp').map((e) => e.label.replace(/[左上右下]/g, '')))).join(' · ')}
                  </div>
                </div>
              </div>

              <div className="mt-5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onSelectStage(stage.id, false)}
                  className="flex-1 rounded-md bg-[#E5B85C] px-3 py-2 text-xs font-semibold text-[#0B0E14] transition-colors hover:bg-[#F0C76B] whitespace-nowrap"
                >
                  進入練習
                </button>
                {stage.awakenedEnemies && (
                  <button
                    type="button"
                    onClick={() => onSelectStage(stage.id, true)}
                    className="rounded-md border border-[#2C3548] bg-[#1A202E] px-3 py-2 text-xs font-medium text-[#E2E8F0] transition-colors hover:border-[#E5B85C]/50 hover:text-[#FDE68A] whitespace-nowrap"
                  >
                    覺醒盤面
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
