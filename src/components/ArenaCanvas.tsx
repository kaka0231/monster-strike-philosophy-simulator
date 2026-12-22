import React, { useEffect, useRef, useState } from 'react';
import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  AllyUnit,
  BALL_RADIUS,
  EnemyEntity,
  InteractionMode,
  OverlayConfig,
  RouteEvaluation,
  Vec2,
  WALL_MAX_X,
  WALL_MAX_Y,
  WALL_MIN_X,
  WALL_MIN_Y,
  WallBounds,
  WallSide,
} from '../types/simulator';
import {
  DEFAULT_WALL_BOUNDS,
  angleToVector,
  clampBallPosition,
  samplePositionAlongSegments,
  vectorToAngle,
} from '../engine/physics';

import { PHILOSOPHIA_STAGES } from '../data/stages';

interface ArenaCanvasProps {
  enemies: EnemyEntity[];
  allies: AllyUnit[];
  activeSlot: 1 | 2 | 3 | 4;
  angleDeg: number;
  evaluation: RouteEvaluation;
  hasHcw: boolean;
  interactionMode: InteractionMode;
  showGrid: boolean;
  showSymmetry: boolean;
  showHitboxes: boolean;
  isPlaying: boolean;
  animDistance: number;
  overlay: OverlayConfig;
  stageReference?: { url: string; arenaHeightRatio: number; cropLeft?: number; cropRight?: number };
  showStageRefBg?: boolean;
  wallBounds?: WallBounds;
  onAngleChange: (deg: number) => void;
  onAllyMove: (slot: 1 | 2 | 3 | 4, pos: Vec2) => void;
  onSelectAlly: (slot: 1 | 2 | 3 | 4) => void;
  onEnemyMove: (enemyId: string, pos: Vec2) => void;
  onDeleteEnemy?: (enemyId: string) => void;
  onQuickLaunch?: () => void;
}

type DragState =
  | { kind: 'none' }
  | { kind: 'pull'; origin: Vec2; current: Vec2 }
  | { kind: 'aim' }
  | { kind: 'ally'; slot: 1 | 2 | 3 | 4; offset: Vec2 }
  | { kind: 'enemy'; id: string; offset: Vec2 };

export const ArenaCanvas: React.FC<ArenaCanvasProps> = ({
  enemies,
  allies,
  activeSlot,
  angleDeg,
  evaluation,
  hasHcw,
  interactionMode,
  showGrid,
  showSymmetry,
  showHitboxes,
  isPlaying,
  animDistance,
  overlay,
  stageReference,
  showStageRefBg = false,
  wallBounds,
  onAngleChange,
  onAllyMove,
  onSelectAlly,
  onEnemyMove,
  onDeleteEnemy,
}) => {
  const bounds = wallBounds ?? DEFAULT_WALL_BOUNDS;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayImgRef = useRef<HTMLImageElement | null>(null);
  const stageRefImgRef = useRef<HTMLImageElement | null>(null);
  const stageRefCacheRef = useRef<Record<string, HTMLImageElement>>({});
  const stageRefUrlRef = useRef<string | undefined>(stageReference?.url);
  stageRefUrlRef.current = stageReference?.url;
  const [overlayLoaded, setOverlayLoaded] = useState(false);
  const [loadedStageRefUrl, setLoadedStageRefUrl] = useState<string | null>(null);
  const [dragState, setDragState] = useState<DragState>({ kind: 'none' });
  const [hoverHint, setHoverHint] = useState<string | null>(null);

  const activeAlly = allies.find((a) => a.slot === activeSlot) ?? allies[0];

  // Preload all real stage screenshots on mount so stage switching is instant with zero fake screen
  useEffect(() => {
    for (const st of PHILOSOPHIA_STAGES) {
      const url = st.referenceScreenshot?.url;
      if (!url || stageRefCacheRef.current[url]) continue;
      const img = new Image();
      img.onload = () => {
        stageRefCacheRef.current[url] = img;
        if (stageRefUrlRef.current === url) {
          stageRefImgRef.current = img;
          setLoadedStageRefUrl(url);
        }
      };
      img.src = url;
    }
  }, []);

  // Load calibrated 1:1 stage reference screenshot when available
  useEffect(() => {
    const url = stageReference?.url;
    if (!url) {
      stageRefImgRef.current = null;
      setLoadedStageRefUrl(null);
      return;
    }

    const cached = stageRefCacheRef.current[url];
    if (cached && cached.complete && cached.naturalWidth > 0) {
      stageRefImgRef.current = cached;
      setLoadedStageRefUrl(url);
      return;
    }

    let cancelled = false;
    stageRefImgRef.current = null;
    setLoadedStageRefUrl(null);

    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      stageRefCacheRef.current[url] = img;
      stageRefImgRef.current = img;
      setLoadedStageRefUrl(url);
    };
    img.src = url;

    return () => {
      cancelled = true;
    };
  }, [stageReference?.url]);

  // Load user screenshot overlay if provided
  useEffect(() => {
    if (!overlay.imageUrl) {
      overlayImgRef.current = null;
      setOverlayLoaded(false);
      return;
    }
    const img = new Image();
    img.src = overlay.imageUrl;
    img.onload = () => {
      overlayImgRef.current = img;
      setOverlayLoaded(true);
    };
  }, [overlay.imageUrl]);

  // Convert pointer event into exact 640x792 arena coordinates
  const getArenaPoint = (e: React.PointerEvent<HTMLCanvasElement>): Vec2 => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: ARENA_WIDTH / 2, y: ARENA_HEIGHT / 2 };
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * ARENA_WIDTH;
    const y = ((e.clientY - rect.top) / rect.height) * ARENA_HEIGHT;
    return { x, y };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getArenaPoint(e);

    // Edit board mode: delete books via × badge or grab enemies/ball to drag
    if (interactionMode === 'edit_board') {
      for (let i = enemies.length - 1; i >= 0; i--) {
        const en = enemies[i];
        if (en.kind === 'book' && onDeleteEnemy) {
          const bx = Math.min(ARENA_WIDTH - 16, en.x + en.radius * 0.78);
          const by = Math.max(16, en.y - en.radius * 0.78);
          if (Math.hypot(pt.x - bx, pt.y - by) <= 14) {
            onDeleteEnemy(en.id);
            return;
          }
        }
      }
      for (let i = enemies.length - 1; i >= 0; i--) {
        const en = enemies[i];
        if (Math.hypot(pt.x - en.x, pt.y - en.y) <= Math.max(en.radius, 24)) {
          setDragState({ kind: 'enemy', id: en.id, offset: { x: pt.x - en.x, y: pt.y - en.y } });
          return;
        }
      }
      if (Math.hypot(pt.x - activeAlly.x, pt.y - activeAlly.y) <= BALL_RADIUS + 6) {
        setDragState({
          kind: 'ally',
          slot: activeAlly.slot,
          offset: { x: pt.x - activeAlly.x, y: pt.y - activeAlly.y },
        });
        return;
      }
      return;
    }

    // Move ally mode: grab active ball or tap to teleport it
    if (interactionMode === 'move_ally') {
      if (Math.hypot(pt.x - activeAlly.x, pt.y - activeAlly.y) <= BALL_RADIUS + 10) {
        setDragState({
          kind: 'ally',
          slot: activeAlly.slot,
          offset: { x: pt.x - activeAlly.x, y: pt.y - activeAlly.y },
        });
        return;
      }
      onAllyMove(activeSlot, clampBallPosition(pt, bounds));
      setDragState({ kind: 'ally', slot: activeSlot, offset: { x: 0, y: 0 } });
      return;
    }

    // Check if clicking directly on the player ball -> allow instant dragging even in pull/aim mode!
    if (Math.hypot(pt.x - activeAlly.x, pt.y - activeAlly.y) <= BALL_RADIUS + 4) {
      setDragState({
        kind: 'ally',
        slot: activeAlly.slot,
        offset: { x: pt.x - activeAlly.x, y: pt.y - activeAlly.y },
      });
      return;
    }

    // Direct aim mode
    if (interactionMode === 'aim') {
      const dx = pt.x - activeAlly.x;
      const dy = pt.y - activeAlly.y;
      if (Math.hypot(dx, dy) > 4) {
        onAngleChange(vectorToAngle(dx, dy));
      }
      setDragState({ kind: 'aim' });
      return;
    }

    // Default Monster Strike Slingshot Pull mode
    setDragState({ kind: 'pull', origin: pt, current: pt });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = getArenaPoint(e);

    if (dragState.kind === 'none') {
      // Hover cursor hint
      if (interactionMode === 'edit_board') {
        for (let i = enemies.length - 1; i >= 0; i--) {
          const en = enemies[i];
          if (en.kind === 'book' && onDeleteEnemy) {
            const bx = Math.min(ARENA_WIDTH - 16, en.x + en.radius * 0.78);
            const by = Math.max(16, en.y - en.radius * 0.78);
            if (Math.hypot(pt.x - bx, pt.y - by) <= 14) {
              setHoverHint(`點擊刪除：${en.label}`);
              return;
            }
          }
        }
        const hitEn = enemies.find((en) => Math.hypot(pt.x - en.x, pt.y - en.y) <= Math.max(en.radius, 24));
        if (hitEn) {
          setHoverHint(`拖曳移動：${hitEn.label}`);
          return;
        }
      }
      if (Math.hypot(pt.x - activeAlly.x, pt.y - activeAlly.y) <= BALL_RADIUS + 4) {
        setHoverHint(`拖曳配置彈珠 (${Math.round(activeAlly.x)}, ${Math.round(activeAlly.y)})`);
      } else {
        setHoverHint(null);
      }
      return;
    }

    if (dragState.kind === 'ally') {
      const nextPos = clampBallPosition({
        x: pt.x - dragState.offset.x,
        y: pt.y - dragState.offset.y,
      }, bounds);
      onAllyMove(dragState.slot, nextPos);
      return;
    }

    if (dragState.kind === 'enemy') {
      const nextPos = {
        x: Math.max(30, Math.min(ARENA_WIDTH - 30, pt.x - dragState.offset.x)),
        y: Math.max(30, Math.min(ARENA_HEIGHT - 30, pt.y - dragState.offset.y)),
      };
      onEnemyMove(dragState.id, nextPos);
      return;
    }

    if (dragState.kind === 'aim') {
      const dx = pt.x - activeAlly.x;
      const dy = pt.y - activeAlly.y;
      if (Math.hypot(dx, dy) > 6) {
        onAngleChange(vectorToAngle(dx, dy));
      }
      return;
    }

    if (dragState.kind === 'pull') {
      // Monster Strike slingshot: pull backwards -> fire opposite direction
      const pullDx = dragState.origin.x - pt.x;
      const pullDy = dragState.origin.y - pt.y;
      if (Math.hypot(pullDx, pullDy) > 8) {
        onAngleChange(vectorToAngle(pullDx, pullDy));
      }
      setDragState({ kind: 'pull', origin: dragState.origin, current: pt });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDragState({ kind: 'none' });
  };

  // Master Canvas Render Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== ARENA_WIDTH * dpr || canvas.height !== ARENA_HEIGHT * dpr) {
      canvas.width = ARENA_WIDTH * dpr;
      canvas.height = ARENA_HEIGHT * dpr;
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    // 1. Background: Calibrated Real Stage Screenshot OR Stone Floor
    ctx.fillStyle = '#0F131D';
    ctx.fillRect(0, 0, ARENA_WIDTH, ARENA_HEIGHT);

    const activeStageRefImg = stageReference?.url
      ? stageRefCacheRef.current[stageReference.url] ??
        (loadedStageRefUrl === stageReference.url ? stageRefImgRef.current : null)
      : null;

    const usingRealStageBg = Boolean(
      showStageRefBg &&
        stageReference &&
        activeStageRefImg &&
        activeStageRefImg.complete &&
        activeStageRefImg.naturalWidth > 0
    );

    if (usingRealStageBg && activeStageRefImg && stageReference) {
      const img = activeStageRefImg;
      const sx = Math.round(img.naturalWidth * (stageReference.cropLeft ?? 0));
      const cropRightPx = Math.round(img.naturalWidth * (stageReference.cropRight ?? 0));
      const sw = Math.max(1, img.naturalWidth - sx - cropRightPx);
      const srcH = Math.round(img.naturalHeight * stageReference.arenaHeightRatio);
      ctx.drawImage(img, sx, 0, sw, srcH, 0, 0, ARENA_WIDTH, ARENA_HEIGHT);
      // Light contrast dim so bright yellow/orange trajectory vectors pop unmistakably
      ctx.fillStyle = 'rgba(8, 11, 18, 0.22)';
      ctx.fillRect(0, 0, ARENA_WIDTH, ARENA_HEIGHT);
    }

    // 2. Optional User Screenshot Reference Overlay
    if (overlayLoaded && overlayImgRef.current && overlay.imageUrl) {
      ctx.save();
      ctx.globalAlpha = overlay.opacity;
      const img = overlayImgRef.current;
      const drawW = ARENA_WIDTH * overlay.scale;
      const drawH = (img.height / img.width) * drawW;
      const dx = (ARENA_WIDTH - drawW) / 2 + overlay.offsetX;
      const dy = (ARENA_HEIGHT - drawH) / 2 + overlay.offsetY;
      ctx.drawImage(img, dx, dy, drawW, drawH);
      ctx.restore();
    }

    // 3. Reflection Playfield Boundary Frame (exact center-of-mass reflection line)
    ctx.save();
    ctx.strokeStyle = 'rgba(229, 184, 92, 0.24)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.strokeRect(
      bounds.minX,
      bounds.minY,
      bounds.maxX - bounds.minX,
      bounds.maxY - bounds.minY
    );
    ctx.restore();

    // 4. Precision Grid & Point-Symmetry Guide Lines
    if (showGrid) {
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
      ctx.lineWidth = 1;
      const cols = 8;
      const rows = 8;
      for (let c = 1; c < cols; c++) {
        const x = (ARENA_WIDTH / cols) * c;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, ARENA_HEIGHT);
        ctx.stroke();
      }
      for (let r = 1; r < rows; r++) {
        const y = (ARENA_HEIGHT / rows) * r;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(ARENA_WIDTH, y);
        ctx.stroke();
      }
      // Center crosshair slightly brighter (centered on active reflection box)
      const cx = (bounds.minX + bounds.maxX) / 2;
      const cy = (bounds.minY + bounds.maxY) / 2;
      ctx.strokeStyle = 'rgba(229, 184, 92, 0.24)';
      ctx.beginPath();
      ctx.moveTo(cx, 0);
      ctx.lineTo(cx, ARENA_HEIGHT);
      ctx.moveTo(0, cy);
      ctx.lineTo(ARENA_WIDTH, cy);
      ctx.stroke();
      ctx.restore();
    }

    if (showSymmetry) {
      // Point-symmetry diagonal & 45-degree corner references (key Philosophia technique!)
      ctx.save();
      ctx.strokeStyle = 'rgba(139, 92, 246, 0.26)';
      ctx.lineWidth = 1;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(bounds.minX, bounds.minY);
      ctx.lineTo(bounds.maxX, bounds.maxY);
      ctx.moveTo(bounds.maxX, bounds.minY);
      ctx.lineTo(bounds.minX, bounds.maxY);
      ctx.stroke();

      // Active ball point-symmetry partner marker (mirror through reflection box center)
      const symX = bounds.minX + bounds.maxX - activeAlly.x;
      const symY = bounds.minY + bounds.maxY - activeAlly.y;
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(229, 184, 92, 0.35)';
      ctx.beginPath();
      ctx.moveTo(activeAlly.x, activeAlly.y);
      ctx.lineTo(symX, symY);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(symX, symY, 7, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(229, 184, 92, 0.65)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = 'rgba(229, 184, 92, 0.85)';
      ctx.font = '600 10px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('點對稱點', symX, symY - 11);
      ctx.restore();
    }

    // 5. Hit Charge Wall (HCW) 4-Edge Perimeter Bars
    if (hasHcw) {
      drawHcwWalls(ctx, evaluation.wallsBeforeBook, evaluation.allWallsTouched, wallBounds);
    } else {
      // Standard subtle outer arena border
      ctx.strokeStyle = '#2A3347';
      ctx.lineWidth = 4;
      ctx.strokeRect(2, 2, ARENA_WIDTH - 4, ARENA_HEIGHT - 4);
    }

    // 6. Enemies & Mines
    const collectedMines = new Set(
      evaluation.events.filter((ev) => ev.type === 'mine').map((ev) => ev.enemyId)
    );
    const linkedSet = new Set(evaluation.linkedEnemyIds);

    for (const enemy of enemies) {
      const renderFullCustomBook = usingRealStageBg && enemy.id.startsWith('custom-book-');
      drawEnemy(
        ctx,
        enemy,
        showHitboxes,
        linkedSet.has(enemy.id),
        collectedMines.has(enemy.id),
        evaluation.eyeballTouchedBeforeBook && enemy.kind === 'eyeball',
        evaluation.hitsBook && enemy.kind === 'book' && evaluation.hasMineAtBook,
        renderFullCustomBook
      );

      // In edit mode, show clear emerald handle & clickable red × delete badge on books
      if (interactionMode === 'edit_board' && enemy.kind === 'book') {
        ctx.save();
        ctx.beginPath();
        ctx.arc(enemy.x, enemy.y, enemy.radius + 3, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(16, 185, 129, 0.16)';
        ctx.fill();
        ctx.strokeStyle = '#34D399';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 3]);
        ctx.stroke();
        ctx.setLineDash([]);

        if (onDeleteEnemy) {
          const bx = Math.min(ARENA_WIDTH - 16, enemy.x + enemy.radius * 0.78);
          const by = Math.max(16, enemy.y - enemy.radius * 0.78);
          ctx.beginPath();
          ctx.arc(bx, by, 11, 0, Math.PI * 2);
          ctx.fillStyle = '#DC2626';
          ctx.fill();
          ctx.strokeStyle = '#FECACA';
          ctx.lineWidth = 1.6;
          ctx.stroke();

          ctx.beginPath();
          ctx.moveTo(bx - 4, by - 4);
          ctx.lineTo(bx + 4, by + 4);
          ctx.moveTo(bx + 4, by - 4);
          ctx.lineTo(bx - 4, by + 4);
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 2;
          ctx.lineCap = 'round';
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    // 8. Trajectory Segments & Exact Wall Reflection Points
    drawTrajectory(ctx, evaluation, activeAlly.shotType);

    // 9. Numbered Wall Reflection Markers along the Trajectory
    drawEventMarkers(ctx, evaluation, bounds);

    // 10. Single Active Player Ball (at start position) + Aim Vector Indicator
    drawAllyOrb(ctx, activeAlly, true, isPlaying ? 0.38 : 0.82);

    // 12. Authentic Monster Strike Pull-Arrow when dragging in Slingshot mode
    if (dragState.kind === 'pull') {
      drawMonsterStrikePullArrow(ctx, activeAlly, dragState.origin, dragState.current, angleDeg);
    } else if (!isPlaying) {
      // Subtle directional nose pointer on active ball
      drawBallDirectionPointer(ctx, activeAlly, angleDeg);
    }

    // 13. Animated Ball Playback (when user launches shot!)
    if (isPlaying) {
      const ballPos = samplePositionAlongSegments(
        evaluation.segments,
        animDistance,
        { x: activeAlly.x, y: activeAlly.y }
      );
      drawAnimatedBall(ctx, activeAlly, ballPos, evaluation, animDistance);
    }

    ctx.restore();
  }, [
    enemies,
    allies,
    activeSlot,
    activeAlly,
    angleDeg,
    evaluation,
    hasHcw,
    interactionMode,
    showGrid,
    showSymmetry,
    showHitboxes,
    isPlaying,
    animDistance,
    dragState,
    overlayLoaded,
    loadedStageRefUrl,
    showStageRefBg,
    stageReference,
    wallBounds,
    overlay,
    onDeleteEnemy,
  ]);

  const cursorClass =
    interactionMode === 'edit_board'
      ? 'cursor-grab active:cursor-grabbing'
      : interactionMode === 'move_ally'
      ? 'cursor-move'
      : 'cursor-crosshair';

  return (
    <div className="relative w-full aspect-[640/792] select-none touch-none overflow-hidden rounded-sm bg-[#0B0E14]">
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className={`block h-full w-full ${cursorClass}`}
      />
      {hoverHint && dragState.kind === 'none' && (
        <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 rounded bg-[#0B0E14]/90 px-2.5 py-1 text-[11px] font-medium text-[#E5B85C] border border-[#E5B85C]/30 whitespace-nowrap">
          {hoverHint}
        </div>
      )}
    </div>
  );
};

function drawHcwWalls(
  ctx: CanvasRenderingContext2D,
  wallsBeforeBook: WallSide[],
  allWalls: WallSide[],
  customBounds?: WallBounds
) {
  const thickness = 8;
  const activeSet = wallsBeforeBook.length > 0 ? new Set(wallsBeforeBook) : new Set(allWalls);

  const leftX = customBounds ? customBounds.minX - 6 : 0;
  const rightX = customBounds ? customBounds.maxX - 2 : ARENA_WIDTH - thickness;
  const topY = customBounds ? customBounds.minY - 6 : 0;
  const botY = customBounds ? customBounds.maxY - 2 : ARENA_HEIGHT - thickness;
  const spanW = customBounds ? rightX - leftX + thickness : ARENA_WIDTH;
  const spanH = customBounds ? botY - topY + thickness : ARENA_HEIGHT;

  const edges: Array<{ side: WallSide; x: number; y: number; w: number; h: number }> = [
    { side: 'top', x: leftX, y: topY, w: spanW, h: thickness },
    { side: 'right', x: rightX, y: topY, w: thickness, h: spanH },
    { side: 'bottom', x: leftX, y: botY, w: spanW, h: thickness },
    { side: 'left', x: leftX, y: topY, w: thickness, h: spanH },
  ];

  for (const edge of edges) {
    const isLit = activeSet.has(edge.side);
    ctx.save();
    if (isLit) {
      ctx.shadowColor = 'rgba(229, 184, 92, 0.85)';
      ctx.shadowBlur = 10;
      ctx.fillStyle = '#E5B85C';
    } else {
      ctx.fillStyle = customBounds ? 'rgba(255, 255, 255, 0.16)' : 'rgba(56, 70, 99, 0.72)';
    }
    ctx.fillRect(edge.x, edge.y, edge.w, edge.h);
    ctx.restore();
  }
}

function drawEnemy(
  ctx: CanvasRenderingContext2D,
  enemy: EnemyEntity,
  showHitboxes: boolean,
  isLinked: boolean,
  isCollectedMine: boolean,
  isEyeballWarning: boolean,
  isBookOptimal: boolean,
  isCustomBook: boolean
) {
  ctx.save();
  const { x, y, radius, kind } = enemy;

  if (kind === 'warp') {
    if (showHitboxes) {
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(192, 132, 252, 0.45)';
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  if (kind === 'mine') {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.strokeStyle = isCollectedMine ? '#34D399' : 'rgba(163, 230, 53, 0.8)';
    ctx.lineWidth = isCollectedMine ? 2.5 : 1.5;
    ctx.stroke();
    if (isCollectedMine) {
      ctx.fillStyle = 'rgba(16, 185, 129, 0.28)';
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  if (isCustomBook) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(13, 43, 34, 0.72)';
    ctx.fill();
    ctx.strokeStyle = '#34D399';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    ctx.fillStyle = '#ECFDF5';
    ctx.font = '700 11px "Noto Sans TC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(enemy.label, x, y - radius - 10);
  }

  if (showHitboxes) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  if (isLinked) {
    ctx.beginPath();
    ctx.arc(x, y, radius + 5, 0, Math.PI * 2);
    ctx.strokeStyle = isEyeballWarning
      ? '#EF4444'
      : isBookOptimal
      ? '#10B981'
      : '#FACC15';
    ctx.lineWidth = 3.2;
    ctx.stroke();
  }

  if (enemy.weakpointRadius) {
    const wx = x + (enemy.weakpointOffset?.x ?? 0);
    const wy = y + (enemy.weakpointOffset?.y ?? 0);
    ctx.beginPath();
    ctx.arc(wx, wy, enemy.weakpointRadius, 0, Math.PI * 2);
    ctx.strokeStyle = '#34D399';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  ctx.restore();
}

function drawTrajectory(
  ctx: CanvasRenderingContext2D,
  evaluation: RouteEvaluation,
  shotType: 'pierce' | 'reflect'
) {
  const color = '#F5D076';
  const alpha = 0.96;

  ctx.save();
  for (let i = 0; i < evaluation.segments.length; i++) {
    const seg = evaluation.segments[i];

    // Subtle soft glow under line
    ctx.beginPath();
    ctx.moveTo(seg.start.x, seg.start.y);
    ctx.lineTo(seg.end.x, seg.end.y);
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.22;
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.setLineDash([]);
    ctx.stroke();

    // Crisp vector line
    ctx.beginPath();
    ctx.moveTo(seg.start.x, seg.start.y);
    ctx.lineTo(seg.end.x, seg.end.y);
    ctx.strokeStyle = color;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = 2.5;
    ctx.setLineDash([]);
    ctx.stroke();

    // Mid-segment directional chevron
    if (seg.length > 55) {
      const mx = (seg.start.x + seg.end.x) / 2;
      const my = (seg.start.y + seg.end.y) / 2;
      const ang = Math.atan2(seg.end.y - seg.start.y, seg.end.x - seg.start.x);
      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(ang);
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(6, 0);
      ctx.lineTo(-4, -4.5);
      ctx.lineTo(-4, 4.5);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.globalAlpha = alpha;
      ctx.fill();
      ctx.restore();
    }

    // Wall bounce reflection point diamond
    if (i < evaluation.segments.length - 1) {
      ctx.save();
      ctx.setLineDash([]);
      ctx.globalAlpha = 0.95;
      ctx.beginPath();
      ctx.arc(seg.end.x, seg.end.y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#0B0E14';
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }
  }

  ctx.restore();
}

function drawEventMarkers(
  ctx: CanvasRenderingContext2D,
  evaluation: RouteEvaluation,
  bounds: WallBounds
) {
  ctx.save();
  // Only number actual wall reflection points — Pierce passes straight through monsters/allies without reflecting
  for (const ev of evaluation.events) {
    if (ev.type !== 'wall' || !ev.wallBounceIndex) continue;

    // Slightly inset badge from wall edge so numbers remain crisp and never clip
    let bx = ev.point.x;
    let by = ev.point.y;
    if (ev.wallSide === 'left') bx = Math.max(bx, bounds.minX + 2);
    if (ev.wallSide === 'right') bx = Math.min(bx, bounds.maxX - 2);
    if (ev.wallSide === 'top') by = Math.max(by, bounds.minY + 2);
    if (ev.wallSide === 'bottom') by = Math.min(by, bounds.maxY - 2);

    ctx.beginPath();
    ctx.arc(bx, by, 10, 0, Math.PI * 2);
    ctx.fillStyle = '#0F172A';
    ctx.fill();
    ctx.strokeStyle = '#E5B85C';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#FDE68A';
    ctx.font = '700 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(ev.wallBounceIndex), bx, by + 0.5);
  }
  ctx.restore();
}

function drawAllyOrb(
  ctx: CanvasRenderingContext2D,
  ally: AllyUnit,
  isActive: boolean,
  opacity = 1
) {
  ctx.save();
  ctx.globalAlpha = opacity;
  const { x, y, slot, shotType, accentColor, superMS } = ally;

  // Outer active turn ring
  if (isActive) {
    ctx.beginPath();
    ctx.arc(x, y, BALL_RADIUS + 6, 0, Math.PI * 2);
    ctx.strokeStyle = '#E5B85C';
    ctx.lineWidth = 2.4;
    ctx.stroke();
  }

  // Dark-element orb body
  const grad = ctx.createRadialGradient(x - 7, y - 7, 3, x, y, BALL_RADIUS);
  grad.addColorStop(0, accentColor);
  grad.addColorStop(1, '#1E1136');

  ctx.beginPath();
  ctx.arc(x, y, BALL_RADIUS, 0, Math.PI * 2);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = isActive ? '#FEF08A' : '#A78BFA';
  ctx.lineWidth = isActive ? 2.5 : 1.6;
  ctx.stroke();

  // Single player ball label
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 11px "Noto Sans TC", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('彈珠', x, y - 3);

  // Pierce / Reflect mini label inside bottom of orb
  ctx.fillStyle = shotType === 'pierce' ? '#93C5FD' : '#FCA5A5';
  ctx.font = '700 9px "Noto Sans TC", sans-serif';
  ctx.fillText(shotType === 'pierce' ? '貫通' : '反射', x, y + 11);

  // Super MS indicator dot top-right of active orb
  if (superMS && isActive) {
    ctx.beginPath();
    ctx.arc(x + BALL_RADIUS * 0.72, y - BALL_RADIUS * 0.72, 8.5, 0, Math.PI * 2);
    ctx.fillStyle = '#581C87';
    ctx.fill();
    ctx.strokeStyle = '#E9D5FF';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = '#FAF5FF';
    ctx.font = '700 8.5px "Noto Sans TC", sans-serif';
    ctx.fillText('雷', x + BALL_RADIUS * 0.72, y - BALL_RADIUS * 0.72 + 0.5);
  }

  ctx.restore();
}

function drawBallDirectionPointer(ctx: CanvasRenderingContext2D, ally: AllyUnit, angleDeg: number) {
  const dir = angleToVector(angleDeg);
  const tipX = ally.x + dir.x * (BALL_RADIUS + 18);
  const tipY = ally.y + dir.y * (BALL_RADIUS + 18);
  const perpX = -dir.y;
  const perpY = dir.x;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(tipX, tipY);
  ctx.lineTo(ally.x + dir.x * (BALL_RADIUS + 6) + perpX * 6, ally.y + dir.y * (BALL_RADIUS + 6) + perpY * 6);
  ctx.lineTo(ally.x + dir.x * (BALL_RADIUS + 6) - perpX * 6, ally.y + dir.y * (BALL_RADIUS + 6) - perpY * 6);
  ctx.closePath();
  ctx.fillStyle = '#FDE047';
  ctx.fill();
  ctx.restore();
}

function drawMonsterStrikePullArrow(
  ctx: CanvasRenderingContext2D,
  ally: AllyUnit,
  origin: Vec2,
  current: Vec2,
  angleDeg: number
) {
  const pullLen = Math.min(180, Math.hypot(origin.x - current.x, origin.y - current.y));
  if (pullLen < 8) return;

  const dir = angleToVector(angleDeg);
  const perpX = -dir.y;
  const perpY = dir.x;

  // Authentic Monster Strike arrow color ramps with pull tension
  const ratio = pullLen / 180;
  const arrowColor = ratio > 0.75 ? '#EF4444' : ratio > 0.45 ? '#F59E0B' : '#38BDF8';

  const startDist = BALL_RADIUS + 6;
  const arrowLen = startDist + pullLen * 0.85;

  ctx.save();
  // Pull anchor circle where finger/mouse started
  ctx.beginPath();
  ctx.arc(origin.x, origin.y, 10, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Pull tether line from origin to current drag point
  ctx.beginPath();
  ctx.moveTo(origin.x, origin.y);
  ctx.lineTo(current.x, current.y);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
  ctx.setLineDash([4, 4]);
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.setLineDash([]);

  // Forward Monster Strike Arrow emanating from active ball
  const baseX = ally.x + dir.x * startDist;
  const baseY = ally.y + dir.y * startDist;
  const shaftEndX = ally.x + dir.x * (arrowLen - 18);
  const shaftEndY = ally.y + dir.y * (arrowLen - 18);
  const tipX = ally.x + dir.x * arrowLen;
  const tipY = ally.y + dir.y * arrowLen;

  ctx.beginPath();
  ctx.moveTo(baseX + perpX * 6, baseY + perpY * 6);
  ctx.lineTo(shaftEndX + perpX * 8, shaftEndY + perpY * 8);
  ctx.lineTo(shaftEndX + perpX * 15, shaftEndY + perpY * 15);
  ctx.lineTo(tipX, tipY);
  ctx.lineTo(shaftEndX - perpX * 15, shaftEndY - perpY * 15);
  ctx.lineTo(shaftEndX - perpX * 8, shaftEndY - perpY * 8);
  ctx.lineTo(baseX - perpX * 6, baseY - perpY * 6);
  ctx.closePath();

  ctx.fillStyle = arrowColor;
  ctx.globalAlpha = 0.82;
  ctx.fill();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Live angle readout near pull handle
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#0B0E14';
  ctx.fillRect(current.x - 32, current.y + 12, 64, 20);
  ctx.strokeStyle = arrowColor;
  ctx.lineWidth = 1;
  ctx.strokeRect(current.x - 32, current.y + 12, 64, 20);
  ctx.fillStyle = '#F8FAFC';
  ctx.font = '700 11px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${angleDeg.toFixed(1)}°`, current.x, current.y + 22);

  ctx.restore();
}

function drawAnimatedBall(
  ctx: CanvasRenderingContext2D,
  ally: AllyUnit,
  pos: Vec2,
  evaluation: RouteEvaluation,
  animDistance: number
) {
  ctx.save();
  // Short glowing motion trail
  const trailSteps = 10;
  for (let i = trailSteps; i >= 1; i--) {
    const d = Math.max(0, animDistance - i * 16);
    const tp = samplePositionAlongSegments(evaluation.segments, d, pos);
    ctx.beginPath();
    ctx.arc(tp.x, tp.y, BALL_RADIUS * (1 - i * 0.06), 0, Math.PI * 2);
    ctx.fillStyle = ally.accentColor;
    ctx.globalAlpha = (1 - i / (trailSteps + 1)) * 0.25;
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  drawAllyOrb(ctx, { ...ally, x: pos.x, y: pos.y }, true, 1);
  ctx.restore();
}
