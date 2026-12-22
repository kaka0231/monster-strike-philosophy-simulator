import React from 'react';

interface MechanicsGuideProps {
  onBackToSimulator: () => void;
}

export const MechanicsGuide: React.FC<MechanicsGuideProps> = ({ onBackToSimulator }) => {
  return (
    <div className="mx-auto max-w-[1040px] px-6 py-8">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-[#1E2534] pb-6">
        <div>
          <p className="text-xs font-medium text-[#94A3B8]">
            滅絕菲洛索菲亞 · 內部物理與關卡機制指南
          </p>
          <h2 className="mt-1 text-2xl font-bold tracking-tight text-[#F1F5F9]">
            反射角度數學與關卡核心機制
          </h2>
        </div>
        <button
          type="button"
          onClick={onBackToSimulator}
          className="rounded-md bg-[#E5B85C] px-4 py-2 text-xs font-semibold text-[#0B0E14] transition-colors hover:bg-[#F0C76B] whitespace-nowrap"
        >
          返回模擬盤面
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <section className="rounded-lg border border-[#1E2534] bg-[#121620] p-6">
          <h3 className="text-base font-bold text-[#F1F5F9]">
            01. 傷害連結與「書本」
          </h3>
          <p className="mt-2.5 text-sm leading-relaxed text-[#94A3B8]">
            手番角色在移動過程中觸碰到的敵人會彼此建立「傷害連結」，共享受到的傷害並依連結體數均分（1 / N）。
          </p>
          <ul className="mt-4 space-y-2 text-xs leading-relaxed text-[#CBD5E1]">
            <li>・基本順序：先觸碰欲攻擊的目標（首領、殭屍、土偶） → 最後持地雷攻擊「書本」。</li>
            <li>・「書本」具備極高地雷倍率，是全場主要傷害放大器，未持地雷擊中將無法有效削血。</li>
            <li>・首領戰與第 4 關切勿在打書本前誤觸「眼球」，否則傷害會被眼球分流大幅降低輸出。</li>
          </ul>
        </section>

        <section className="rounded-lg border border-[#1E2534] bg-[#121620] p-6">
          <h3 className="text-base font-bold text-[#F1F5F9]">
            02. 壁面蓄力牆（HCW）
          </h3>
          <p className="mt-2.5 text-sm leading-relaxed text-[#94A3B8]">
            第 4 關起登場的關鍵機制。碰觸上、右、下、左壁可累積攻擊倍率（最多 4 面），但一旦觸碰任何敵人就會立刻歸零。
          </p>
          <ul className="mt-4 space-y-2 text-xs leading-relaxed text-[#CBD5E1]">
            <li>・最佳進攻模型：先碰首領連結（此時壁面蓄力歸零） → 連續繞 3～4 面壁蓄力 → 直接貫穿「書本」。</li>
            <li>・若中途撞到眼球或其他小怪，不僅傷害分散，剛剛繞壁累積的倍率也會全數重置。</li>
            <li>・本模擬器會即時計算並高亮命中「書本」前一瞬間所累積的壁面數（0～4 面）。</li>
          </ul>
        </section>

        <section className="rounded-lg border border-[#1E2534] bg-[#121620] p-6">
          <h3 className="text-base font-bold text-[#F1F5F9]">
            03. 怪物彈珠 1:1 盤面比例與真實反射邊界
          </h3>
          <p className="mt-2.5 text-sm leading-relaxed text-[#94A3B8]">
            怪物彈珠戰鬥區域依實機畫面扣除左右黑邊後校正為 <span className="font-mono-num text-[#E5B85C]">640 × 792</span>（實機 232:287，對應 16:9 實機 640×1136 扣去上下介面），彈珠判定半徑 <span className="font-mono-num text-[#E5B85C]">30px</span>。
          </p>
          <ul className="mt-4 space-y-2 text-xs leading-relaxed text-[#CBD5E1]">
            <li>・真實反射線並非最外框，而是彈珠圓心觸及的內縮邊界 <span className="font-mono-num">[30, 610] × [30, 762]</span>。</li>
            <li>・壁面反射嚴格遵守「入射角 ＝ 反射角」，且各段平行線斜率保持一致。</li>
            <li>・透過本工具的「點對稱輔助線」與「實機截圖疊加」，可直接對齊實機畫面複現角落拉射角。</li>
          </ul>
        </section>

        <section className="rounded-lg border border-[#1E2534] bg-[#121620] p-6">
          <h3 className="text-base font-bold text-[#F1F5F9]">
            04. 攻略配置與編成重點
          </h3>
          <p className="mt-2.5 text-sm leading-relaxed text-[#94A3B8]">
            對應陷阱為「掃雷（MS）＋反傳送（AW）＋反風」，並存在反射限制（軟趴趴）與屬性效果超絕提升。
          </p>
          <ul className="mt-4 space-y-2 text-xs leading-relaxed text-[#CBD5E1]">
            <li>・必選「闇屬性・貫通型」角色，首推具備超掃雷起手 4 顆地雷的麥克斯韋、達伽馬。</li>
            <li>・魂之紋章與運極獎勵無效，但可使用守護獸（如延遲類帕克）與英雄果實（速必殺特別重要）。</li>
            <li>・首領第 1 戰切勿在麻痺或睡眠狀態下觸發覺醒，避免弱點異常與眼球持續復活。</li>
          </ul>
        </section>
      </div>
    </div>
  );
};
