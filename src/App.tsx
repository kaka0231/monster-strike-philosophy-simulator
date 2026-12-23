import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Compass,
  Crosshair,
  FlipHorizontal,
  FlipVertical,
  Grid,
  Image as ImageIcon,
  Info,
  Move,
  Play,
  RotateCcw,
  Sliders,
  Square,
  Target,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { PHILOSOPHIA_STAGES } from './data/stages';
import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  AllyUnit,
  EnemyEntity,
  InteractionMode,
  OverlayConfig,
  RoutePreset,
  StageConfig,
  Vec2,
  WALL_MAX_X,
  WALL_MAX_Y,
  WALL_MIN_X,
  WALL_MIN_Y,
} from './types/simulator';
import {
  AutoSolveMineMode,
  AutoSolveWallTarget,
  AutoSolvedRoute,
  DEFAULT_WALL_BOUNDS,
  angleToVector,
  clampBallPosition,
  findBossWallBookRoutes,
  getAxisDeviations,
  getWallLabel,
  normalizeAngle,
  simulateRoute,
} from './engine/physics';
import { ArenaCanvas } from './components/ArenaCanvas';
import { StageOverview } from './components/StageOverview';
import { MechanicsGuide } from './components/MechanicsGuide';
import { soundEngine } from './utils/sound';

type AppTab = 'simulator' | 'stages' | 'guide';

function cloneEnemies(list: EnemyEntity[]): EnemyEntity[] {
  return list.map((e) => ({
    ...e,
    weakpointOffset: e.weakpointOffset ? { ...e.weakpointOffset } : undefined,
  }));
}

function cloneAllies(list: AllyUnit[]): AllyUnit[] {
  return list.map((a) => ({ ...a }));
}

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('simulator');
  const [stageIndex, setStageIndex] = useState<number>(0);
  const [isAwakened, setIsAwakened] = useState<boolean>(false);

  const stage: StageConfig = PHILOSOPHIA_STAGES[stageIndex];

  const [enemies, setEnemies] = useState<EnemyEntity[]>(() => cloneEnemies(stage.enemies));
  const [allies, setAllies] = useState<AllyUnit[]>(() => cloneAllies(stage.defaultAllies));
  const [activeSlot, setActiveSlot] = useState<1 | 2 | 3 | 4>(stage.presets[0]?.shooterSlot ?? 1);
  const [angleDeg, setAngleDeg] = useState<number>(stage.presets[0]?.angleDeg ?? 60);
  const [maxBounces, setMaxBounces] = useState<number>(stage.presets[0]?.bounces ?? 4);
  const [activePresetId, setActivePresetId] = useState<string | null>(stage.presets[0]?.id ?? null);

  // Canvas interaction & visual overlays
  const [interactionMode, setInteractionMode] = useState<InteractionMode>('pull');
  const [showGrid, setShowGrid] = useState<boolean>(true);
  const [showSymmetry, setShowSymmetry] = useState<boolean>(false);
  const [showHitboxes, setShowHitboxes] = useState<boolean>(true);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);

  // Screenshot reference overlay
  const [overlay, setOverlay] = useState<OverlayConfig>({
    imageUrl: null,
    opacity: 0.45,
    scale: 1,
    offsetX: 0,
    offsetY: 0,
  });
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Animated shot playback state
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [animDistance, setAnimDistance] = useState<number>(0);
  const animFrameRef = useRef<number | null>(null);
  const animTimeoutRef = useRef<number | null>(null);
  const firedEventsRef = useRef<Set<number>>(new Set());

  // Auto-solver state (Boss -> 3 or 4 walls -> Book)
  const [autoWallTarget, setAutoWallTarget] = useState<AutoSolveWallTarget>('any');
  const [autoMineMode, setAutoMineMode] = useState<AutoSolveMineMode>('any');
  const [solvedRoutes, setSolvedRoutes] = useState<AutoSolvedRoute[]>([]);
  const [solvedIndex, setSolvedIndex] = useState<number>(0);
  const [solveMessage, setSolveMessage] = useState<string | null>(null);
  const [hiddenBooks, setHiddenBooks] = useState<Record<string, EnemyEntity>>({});
  const [hideEyeballs, setHideEyeballs] = useState<boolean>(false);

  const activeAlly = useMemo(
    () => allies.find((a) => a.slot === activeSlot) ?? allies[0],
    [allies, activeSlot]
  );

  // Sync audio toggle
  useEffect(() => {
    soundEngine.enabled = soundEnabled;
  }, [soundEnabled]);

  const stopPlayback = useCallback(() => {
    if (animFrameRef.current !== null) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (animTimeoutRef.current !== null) {
      window.clearTimeout(animTimeoutRef.current);
      animTimeoutRef.current = null;
    }
    setIsPlaying(false);
    setAnimDistance(0);
    firedEventsRef.current.clear();
  }, []);

  // Load stage & optional awakened state
  const loadStage = useCallback(
    (nextIndex: number, awakenedFlag = false) => {
      stopPlayback();
      const targetStage = PHILOSOPHIA_STAGES[nextIndex];
      const useAwakened = Boolean(awakenedFlag && targetStage.awakenedEnemies);
      const sourceEnemies = useAwakened && targetStage.awakenedEnemies
        ? targetStage.awakenedEnemies
        : targetStage.enemies;

      const matchingPreset =
        targetStage.presets.find((p) => Boolean(p.forAwakened) === useAwakened) ??
        targetStage.presets[0];

      const nextAllies = cloneAllies(targetStage.defaultAllies);
      if (matchingPreset) {
        const idx = nextAllies.findIndex((a) => a.slot === matchingPreset.shooterSlot);
        if (idx >= 0) {
          nextAllies[idx] = {
            ...nextAllies[idx],
            x: matchingPreset.startPos.x,
            y: matchingPreset.startPos.y,
          };
        }
      }

      const defaultHideEyeballs = targetStage.id === 'stage-4';
      const initialEnemies = defaultHideEyeballs
        ? sourceEnemies.filter((e) => e.kind !== 'eyeball')
        : sourceEnemies;

      setStageIndex(nextIndex);
      setIsAwakened(useAwakened);
      setHideEyeballs(defaultHideEyeballs);
      setEnemies(cloneEnemies(initialEnemies));
      setAllies(nextAllies);
      setActiveSlot(matchingPreset?.shooterSlot ?? 1);
      setAngleDeg(matchingPreset?.angleDeg ?? 60);
      setMaxBounces(matchingPreset?.bounces ?? (targetStage.hasHcw ? 5 : 4));
      setActivePresetId(matchingPreset?.id ?? null);
      setSolvedRoutes([]);
      setSolvedIndex(0);
      setSolveMessage(null);
      setHiddenBooks({});
    },
    [stopPlayback]
  );

  const applyPreset = useCallback(
    (preset: RoutePreset) => {
      stopPlayback();
      const needAwakened = Boolean(preset.forAwakened && stage.awakenedEnemies);
      if (needAwakened !== isAwakened) {
        setIsAwakened(needAwakened);
        setEnemies(
          cloneEnemies(
            needAwakened && stage.awakenedEnemies ? stage.awakenedEnemies : stage.enemies
          )
        );
      }
      setActiveSlot(preset.shooterSlot);
      setAllies((prev) =>
        prev.map((a) =>
          a.slot === preset.shooterSlot
            ? { ...a, x: preset.startPos.x, y: preset.startPos.y }
            : a
        )
      );
      setAngleDeg(preset.angleDeg);
      if (preset.bounces) setMaxBounces(preset.bounces);
      setActivePresetId(preset.id);
      setSolvedRoutes([]);
      setSolvedIndex(0);
      setSolveMessage(null);
    },
    [isAwakened, stage, stopPlayback]
  );

  const handleResetStage = useCallback(() => {
    loadStage(stageIndex, isAwakened);
  }, [isAwakened, loadStage, stageIndex]);

  const activeBounds = stage.wallBounds ?? DEFAULT_WALL_BOUNDS;

  // Core 1:1 Physics & Philosophia Route Simulation
  const evaluation = useMemo(() => {
    return simulateRoute({
      startPos: { x: activeAlly.x, y: activeAlly.y },
      angleDeg,
      maxBounces,
      shotType: 'pierce',
      superMS: activeAlly.superMS,
      maxSpeedDistance: activeAlly.speedDistance,
      enemies,
      hasHcw: stage.hasHcw,
      wallBounds: stage.wallBounds,
    });
  }, [activeAlly, angleDeg, maxBounces, enemies, stage.hasHcw, stage.wallBounds]);

  // Start / Stop Animated Shot Playback
  const handleTogglePlayback = useCallback(() => {
    if (isPlaying) {
      stopPlayback();
      return;
    }

    const totalDist = evaluation.totalDistance;
    if (totalDist < 10) return;

    setIsPlaying(true);
    setAnimDistance(0);
    firedEventsRef.current.clear();
    soundEngine.playLaunch();

    let lastTime = performance.now();
    let currentDist = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.04, (now - lastTime) / 1000);
      lastTime = now;

      // Realistic Monster Strike velocity curve (fast launch, gentle decay near end)
      const progress = Math.min(1, currentDist / Math.max(1, totalDist));
      const speedPxPerSec = 1480 * (1 - progress * 0.42);
      currentDist += speedPxPerSec * dt;

      // Trigger synthesized SFX on passed timeline events
      for (const ev of evaluation.events) {
        if (ev.distance <= currentDist && !firedEventsRef.current.has(ev.index)) {
          firedEventsRef.current.add(ev.index);
          if (ev.type === 'wall') {
            soundEngine.playWallBounce(ev.hcwCountAfter);
          } else if (ev.type === 'mine') {
            soundEngine.playMinePickup();
          } else if (ev.type === 'book_hit') {
            soundEngine.playEnemyHit(true, false);
          } else if (ev.type === 'enemy') {
            soundEngine.playEnemyHit(false, ev.enemyKind === 'eyeball');
          }
        }
      }

      if (currentDist >= totalDist) {
        setAnimDistance(totalDist);
        animFrameRef.current = null;
        animTimeoutRef.current = window.setTimeout(() => {
          animTimeoutRef.current = null;
          setIsPlaying(false);
          setAnimDistance(0);
        }, 320);
        return;
      }

      setAnimDistance(currentDist);
      animFrameRef.current = requestAnimationFrame(tick);
    };

    animFrameRef.current = requestAnimationFrame(tick);
  }, [evaluation, isPlaying, stopPlayback]);

  useEffect(() => {
    return () => {
      if (animFrameRef.current !== null) {
        cancelAnimationFrame(animFrameRef.current);
      }
      if (animTimeoutRef.current !== null) {
        window.clearTimeout(animTimeoutRef.current);
      }
    };
  }, []);

  // Keyboard precision controls & 1-8 stage switching
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      // Number keys 1-8 (top row & numpad) switch stages; pressing 6/7 again toggles A/B
      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        const digitMatch = /^(?:Digit|Numpad)([1-8])$/.exec(e.code);
        const battleNum = digitMatch
          ? Number(digitMatch[1])
          : /^[1-8]$/.test(e.key)
          ? Number(e.key)
          : null;
        if (battleNum !== null) {
          e.preventDefault();
          const matchingIndices = PHILOSOPHIA_STAGES.reduce<number[]>((acc, st, i) => {
            if (st.battleNumber === battleNum) acc.push(i);
            return acc;
          }, []);
          if (matchingIndices.length > 0) {
            const currentPos = matchingIndices.indexOf(stageIndex);
            const nextIdx =
              currentPos >= 0
                ? matchingIndices[(currentPos + 1) % matchingIndices.length]
                : matchingIndices[0];
            loadStage(nextIdx, false);
            if (activeTab !== 'simulator') {
              setActiveTab('simulator');
            }
          }
          return;
        }
      }

      if (activeTab !== 'simulator') return;

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const step = e.shiftKey ? 0.1 : 0.5;
        setAngleDeg((a) => normalizeAngle(Number((a + step).toFixed(2))));
        setActivePresetId(null);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        const step = e.shiftKey ? 0.1 : 0.5;
        setAngleDeg((a) => normalizeAngle(Number((a - step).toFixed(2))));
        setActivePresetId(null);
      } else if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlayback();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, handleTogglePlayback, loadStage, stageIndex]);

  // Handlers for ally & enemy updates
  const handleAngleChange = useCallback(
    (nextDeg: number) => {
      if (isPlaying) stopPlayback();
      setAngleDeg(normalizeAngle(Number(nextDeg.toFixed(1))));
      setActivePresetId(null);
    },
    [isPlaying, stopPlayback]
  );

  const handleAllyMove = useCallback(
    (slot: 1 | 2 | 3 | 4, pos: Vec2) => {
      if (isPlaying) stopPlayback();
      const clamped = clampBallPosition(pos, stage.wallBounds);
      setAllies((prev) =>
        prev.map((a) => (a.slot === slot ? { ...a, x: Math.round(clamped.x), y: Math.round(clamped.y) } : a))
      );
      setActivePresetId(null);
      setSolvedRoutes([]);
      setSolvedIndex(0);
      setSolveMessage(null);
    },
    [isPlaying, stage.wallBounds, stopPlayback]
  );

  const handleEnemyMove = useCallback(
    (enemyId: string, pos: Vec2) => {
      if (isPlaying) stopPlayback();
      setEnemies((prev) =>
        prev.map((e) => (e.id === enemyId ? { ...e, x: Math.round(pos.x), y: Math.round(pos.y) } : e))
      );
      setSolvedRoutes([]);
      setSolvedIndex(0);
      setSolveMessage(null);
    },
    [isPlaying, stopPlayback]
  );

  const handleDeleteEnemy = useCallback(
    (enemyId: string) => {
      if (isPlaying) stopPlayback();
      setEnemies((prev) => prev.filter((e) => e.id !== enemyId));
      setSolvedRoutes([]);
      setSolvedIndex(0);
      setSolveMessage(null);
    },
    [isPlaying, stopPlayback]
  );

  const handleAddBook = useCallback(() => {
    if (isPlaying) stopPlayback();
    setEnemies((prev) => {
      const bookCount = prev.filter((e) => e.kind === 'book').length;
      const newBook: EnemyEntity = {
        id: `custom-book-${Date.now()}`,
        kind: 'book',
        label: `自訂書本 ${bookCount + 1}`,
        subLabel: '內部弱點',
        x: 320,
        y: 396,
        radius: 42,
        weakpointRadius: 16,
        auraRadius: 92,
        turnCount: 1,
        linkable: true,
        resetsHcw: true,
        mineBoosted: true,
      };
      return [...prev, newBook];
    });
    setSolvedRoutes([]);
    setSolvedIndex(0);
    setSolveMessage(null);
  }, [isPlaying, stopPlayback]);

  const handleResetEnemies = useCallback(() => {
    if (isPlaying) stopPlayback();
    const sourceEnemies =
      isAwakened && stage.awakenedEnemies ? stage.awakenedEnemies : stage.enemies;
    const defaultHideEyeballs = stage.id === 'stage-4';
    setHideEyeballs(defaultHideEyeballs);
    setEnemies(
      cloneEnemies(
        defaultHideEyeballs
          ? sourceEnemies.filter((e) => e.kind !== 'eyeball')
          : sourceEnemies
      )
    );
    setHiddenBooks({});
    setSolvedRoutes([]);
    setSolvedIndex(0);
    setSolveMessage(null);
  }, [isAwakened, isPlaying, stage.awakenedEnemies, stage.enemies, stage.id, stopPlayback]);

  const handleSetEyeballsHidden = useCallback(
    (nextHidden: boolean) => {
      if (nextHidden === hideEyeballs) return;
      if (isPlaying) stopPlayback();
      setHideEyeballs(nextHidden);
      if (nextHidden) {
        setEnemies((prev) => prev.filter((e) => e.kind !== 'eyeball'));
      } else {
        const sourceEnemies =
          isAwakened && stage.awakenedEnemies ? stage.awakenedEnemies : stage.enemies;
        const stageEyeballs = cloneEnemies(sourceEnemies.filter((e) => e.kind === 'eyeball'));
        setEnemies((prev) => {
          const existingIds = new Set(prev.map((e) => e.id));
          const toAdd = stageEyeballs.filter((e) => !existingIds.has(e.id));
          return [...prev, ...toAdd];
        });
      }
      setSolvedRoutes([]);
      setSolvedIndex(0);
      setSolveMessage(null);
    },
    [hideEyeballs, isAwakened, isPlaying, stage.awakenedEnemies, stage.enemies, stopPlayback]
  );

  const bookCatalog = useMemo(() => {
    const sourceEnemies =
      isAwakened && stage.awakenedEnemies ? stage.awakenedEnemies : stage.enemies;
    const baseBooks = sourceEnemies.filter((e) => e.kind === 'book');
    const seenIds = new Set<string>();
    const list: Array<{ book: EnemyEntity; visible: boolean }> = [];

    for (const baseBook of baseBooks) {
      seenIds.add(baseBook.id);
      const live = enemies.find((e) => e.id === baseBook.id);
      if (live) {
        list.push({ book: live, visible: true });
      } else {
        list.push({ book: hiddenBooks[baseBook.id] ?? baseBook, visible: false });
      }
    }

    for (const live of enemies) {
      if (live.kind === 'book' && !seenIds.has(live.id)) {
        seenIds.add(live.id);
        list.push({ book: live, visible: true });
      }
    }

    for (const cached of Object.values(hiddenBooks)) {
      if (cached.kind === 'book' && !seenIds.has(cached.id)) {
        seenIds.add(cached.id);
        list.push({ book: cached, visible: false });
      }
    }

    return list;
  }, [enemies, hiddenBooks, isAwakened, stage.awakenedEnemies, stage.enemies]);

  const handleToggleBook = useCallback(
    (bookId: string) => {
      if (isPlaying) stopPlayback();
      const liveBook = enemies.find((e) => e.id === bookId);
      if (liveBook) {
        setHiddenBooks((prev) => ({ ...prev, [bookId]: { ...liveBook } }));
        setEnemies((prev) => prev.filter((e) => e.id !== bookId));
      } else {
        const sourceEnemies =
          isAwakened && stage.awakenedEnemies ? stage.awakenedEnemies : stage.enemies;
        const restore =
          hiddenBooks[bookId] ?? sourceEnemies.find((e) => e.id === bookId);
        if (restore) {
          setEnemies((prev) => [...prev, { ...restore }]);
          setHiddenBooks((prev) => {
            const next = { ...prev };
            delete next[bookId];
            return next;
          });
        }
      }
      setSolvedRoutes([]);
      setSolvedIndex(0);
      setSolveMessage(null);
    },
    [enemies, hiddenBooks, isAwakened, isPlaying, stage.awakenedEnemies, stage.enemies, stopPlayback]
  );

  const handleShowAllBooks = useCallback(() => {
    if (isPlaying) stopPlayback();
    const missing = bookCatalog.filter((item) => !item.visible).map((item) => ({ ...item.book }));
    if (missing.length === 0) return;
    setEnemies((prev) => [...prev, ...missing]);
    setHiddenBooks({});
    setSolvedRoutes([]);
    setSolvedIndex(0);
    setSolveMessage(null);
  }, [bookCatalog, isPlaying, stopPlayback]);

  const applySolvedRoute = useCallback(
    (route: AutoSolvedRoute) => {
      if (isPlaying) stopPlayback();
      setAngleDeg(route.angleDeg);
      if (route.requiredBounces > maxBounces) {
        setMaxBounces(Math.min(16, route.requiredBounces));
      }
      setActivePresetId(null);
    },
    [isPlaying, maxBounces, stopPlayback]
  );

  const handleAutoSolve = useCallback(
    (overrideTarget?: AutoSolveWallTarget, overrideMineMode?: AutoSolveMineMode) => {
      const target = overrideTarget ?? autoWallTarget;
      const mineMode = overrideMineMode ?? autoMineMode;
      const hasBoss = enemies.some((e) => e.kind === 'boss' || e.kind === 'midboss');
      const hasBook = enemies.some((e) => e.kind === 'book');
      if (!hasBoss || !hasBook) {
        setSolvedRoutes([]);
        setSolvedIndex(0);
        setSolveMessage(
          !hasBoss
            ? '此關卡沒有 Boss／中首領可連結（請切換至含 Boss 的關卡）'
            : '目前盤面沒有剩餘書本，請先開啟至少一本書再自動計算'
        );
        return;
      }

      const routes = findBossWallBookRoutes({
        startPos: { x: activeAlly.x, y: activeAlly.y },
        enemies,
        hasHcw: stage.hasHcw,
        superMS: activeAlly.superMS,
        maxSpeedDistance: activeAlly.speedDistance,
        maxBounces,
        wallBounds: stage.wallBounds,
        targetWalls: target,
        mineMode,
      });

      if (routes.length === 0) {
        setSolvedRoutes([]);
        setSolvedIndex(0);
        const mineText = mineMode === 'require' ? '（須穿地雷）' : '';
        setSolveMessage(
          `此彈珠位置找不到「穿王 → 3～4 壁 → 打書」${mineText}角度，請微調彈珠位置、切換地雷條件或增加碰壁次數`
        );
        return;
      }

      setSolvedRoutes(routes);
      setSolvedIndex(0);
      setSolveMessage(null);
      applySolvedRoute(routes[0]);
    },
    [
      activeAlly,
      applySolvedRoute,
      autoMineMode,
      autoWallTarget,
      enemies,
      maxBounces,
      stage.hasHcw,
      stage.wallBounds,
    ]
  );

  const handlePrevSolvedRoute = useCallback(() => {
    if (solvedRoutes.length <= 1) return;
    const prevIdx = (solvedIndex - 1 + solvedRoutes.length) % solvedRoutes.length;
    setSolvedIndex(prevIdx);
    applySolvedRoute(solvedRoutes[prevIdx]);
  }, [applySolvedRoute, solvedIndex, solvedRoutes]);

  const handleNextSolvedRoute = useCallback(() => {
    if (solvedRoutes.length <= 1) return;
    const nextIdx = (solvedIndex + 1) % solvedRoutes.length;
    setSolvedIndex(nextIdx);
    applySolvedRoute(solvedRoutes[nextIdx]);
  }, [applySolvedRoute, solvedIndex, solvedRoutes]);

  const toggleActiveAllySuperMS = () => {
    setAllies((prev) =>
      prev.map((a) => (a.slot === activeSlot ? { ...a, superMS: !a.superMS } : a))
    );
    setSolvedRoutes([]);
    setSolvedIndex(0);
    setSolveMessage(null);
  };

  const handleOverlayUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setOverlay((prev) => ({ ...prev, imageUrl: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleClearOverlay = () => {
    setOverlay({ imageUrl: null, opacity: 0.45, scale: 1, offsetX: 0, offsetY: 0 });
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const snapAllyToCorner = (corner: 'tl' | 'tr' | 'bl' | 'br' | 'center') => {
    const map: Record<typeof corner, Vec2> = {
      tl: { x: activeBounds.minX + 26, y: activeBounds.minY + 26 },
      tr: { x: activeBounds.maxX - 26, y: activeBounds.minY + 26 },
      bl: { x: activeBounds.minX + 26, y: activeBounds.maxY - 26 },
      br: { x: activeBounds.maxX - 26, y: activeBounds.maxY - 26 },
      center: {
        x: Math.round((activeBounds.minX + activeBounds.maxX) / 2),
        y: Math.round((activeBounds.minY + activeBounds.maxY) / 2),
      },
    };
    handleAllyMove(activeSlot, map[corner]);
  };

  const deviations = getAxisDeviations(angleDeg);
  const unitVec = angleToVector(angleDeg);

  return (
    <div className="min-h-screen bg-[#0B0E14] text-[#E6E9F0] flex flex-col">
      {/* Top Bar Contract: Header with Navigation + Integrated 1-8 Stage Switcher */}
      <header className="sticky top-0 z-30 border-b border-[#1D2433] bg-[#0D1119]/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-6 px-5 py-2.5">
          {/* Zone 1: Single-line brand wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('simulator')}
            className="text-base font-bold tracking-tight text-[#F1F5F9] whitespace-nowrap shrink-0 hover:text-[#E5B85C] transition-colors"
          >
            滅絕菲洛索菲亞 模擬器
          </button>

          {/* Zone 2: Clean single-line text navigation links */}
          <nav className="flex items-center gap-6 text-sm font-medium">
            <button
              type="button"
              onClick={() => setActiveTab('simulator')}
              className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors ${
                activeTab === 'simulator'
                  ? 'text-[#E5B85C] border-b border-[#E5B85C]'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              模擬盤面
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('stages')}
              className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors ${
                activeTab === 'stages'
                  ? 'text-[#E5B85C] border-b border-[#E5B85C]'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              關卡速覽
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('guide')}
              className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors ${
                activeTab === 'guide'
                  ? 'text-[#E5B85C] border-b border-[#E5B85C]'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              機制說明
            </button>
          </nav>

          {/* Zone 3: Single primary action button */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={handleResetStage}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#E5B85C] px-3.5 py-1.5 text-xs font-semibold text-[#0B0E14] transition-colors hover:bg-[#F0C76B] whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              重置盤面
            </button>
          </div>
        </div>

        {/* Integrated Stage Switcher Strip (Keys 1–8) */}
        <div className="border-t border-[#1A2130] bg-[#0B0F17]/90">
          <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-5 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[11px] font-semibold text-[#CBD5E1] whitespace-nowrap">
                關卡選擇
              </span>
              {PHILOSOPHIA_STAGES.map((st, idx) => {
                const selected = idx === stageIndex && activeTab === 'simulator';
                const hasVariants =
                  PHILOSOPHIA_STAGES.filter((item) => item.battleNumber === st.battleNumber)
                    .length > 1;
                return (
                  <button
                    key={st.id}
                    type="button"
                    title={
                      hasVariants
                        ? `快捷鍵 ${st.battleNumber}（再按一次切換 A/B）`
                        : `快捷鍵 ${st.battleNumber}`
                    }
                    onClick={() => {
                      loadStage(idx, false);
                      if (activeTab !== 'simulator') setActiveTab('simulator');
                    }}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                      selected
                        ? 'bg-[#E5B85C] text-[#0B0E14]'
                        : 'bg-[#191F2E] text-[#94A3B8] hover:bg-[#232B3E] hover:text-[#F1F5F9]'
                    }`}
                  >
                    <span
                      className={`font-mono-num text-[10px] ${
                        selected ? 'text-[#0B0E14]/70' : 'text-[#64748B]'
                      }`}
                    >
                      {st.battleNumber}
                    </span>
                    <span>{st.shortTitle}</span>
                  </button>
                );
              })}
            </div>

            <div className="hidden md:flex items-center gap-2 text-[11px] text-[#94A3B8] whitespace-nowrap">
              <span className="font-semibold text-[#F1F5F9]">{stage.title}</span>
              <span className="text-[#475569]">·</span>
              <span>
                {stage.difficulty} · {stage.hasHcw ? 'HCW 啟用' : '基礎連結'}
              </span>
            </div>
          </div>
        </div>
      </header>

      {/* Secondary Views */}
      {activeTab === 'stages' && (
        <main className="flex-1">
          <StageOverview
            stages={PHILOSOPHIA_STAGES}
            currentStageId={stage.id}
            onSelectStage={(id, awakenedFlag) => {
              const idx = PHILOSOPHIA_STAGES.findIndex((s) => s.id === id);
              if (idx >= 0) loadStage(idx, Boolean(awakenedFlag));
              setActiveTab('simulator');
            }}
          />
        </main>
      )}

      {activeTab === 'guide' && (
        <main className="flex-1">
          <MechanicsGuide onBackToSimulator={() => setActiveTab('simulator')} />
        </main>
      )}

      {/* Primary Simulator Workspace: Enlarged 2-Column Arena & Controls + Bottom Info Grid */}
      {activeTab === 'simulator' && (
        <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-5 px-4 py-4">
          {stage.awakenedEnemies && (
            <section className="rounded-lg border border-[#1E2534] bg-[#121620] px-4 py-2.5">
              <div className="flex max-w-sm items-center gap-1 rounded-md border border-[#1E2534] bg-[#0D1119] p-1">
                <button
                  type="button"
                  onClick={() => loadStage(stageIndex, false)}
                  className={`flex-1 rounded py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    !isAwakened
                      ? 'bg-[#222B3F] text-[#F1F5F9]'
                      : 'text-[#94A3B8] hover:text-[#E2E8F0]'
                  }`}
                >
                  覺醒前（小怪處理）
                </button>
                <button
                  type="button"
                  onClick={() => loadStage(stageIndex, true)}
                  className={`flex-1 rounded py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    isAwakened
                      ? 'bg-[#E5B85C] text-[#0B0E14] font-semibold'
                      : 'text-[#94A3B8] hover:text-[#E2E8F0]'
                  }`}
                >
                  覺醒後（首領削血）
                </button>
              </div>
            </section>
          )}

          {/* ENLARGED 2-COLUMN WORKSPACE: Large Arena + Right Angle/Solver Panel */}
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_370px] xl:grid-cols-[minmax(0,1fr)_400px]">
            {/* FOCAL ANCHOR: Enlarged 1:1 Monster Strike Battlefield */}
            <section className="flex flex-col items-center">
              {/* Compact Interactive Mode & View Toolbar */}
              <div className="mb-3 flex w-full max-w-[660px] flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 rounded-md border border-[#1E2534] bg-[#121620] p-1">
                {(
                  [
                    { id: 'pull', label: '拉扯彈射', icon: Compass },
                    { id: 'aim', label: '點選瞄準', icon: Crosshair },
                    { id: 'move_ally', label: '移動彈珠', icon: Move },
                    { id: 'edit_board', label: '編輯敵人', icon: Sliders },
                  ] as const
                ).map((m) => {
                  const Icon = m.icon;
                  const active = interactionMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setInteractionMode(m.id)}
                      className={`inline-flex items-center gap-1 rounded px-2.5 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-[#E5B85C] text-[#0B0E14] font-semibold'
                          : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                      }`}
                    >
                      <Icon className="h-3 w-3" />
                      {m.label}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={handleResetEnemies}
                  title="重置所有敵人與書本回原本位置"
                  className="inline-flex items-center gap-1 rounded px-2 py-1.5 text-[11px] font-medium text-[#94A3B8] transition-colors hover:bg-[#1C2333] hover:text-[#FDE68A] whitespace-nowrap"
                >
                  <RotateCcw className="h-3 w-3" />
                  重置敵人
                </button>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setShowGrid((v) => !v)}
                  title="顯示 8x8 精準網格"
                  className={`rounded border px-2 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    showGrid
                      ? 'border-[#E5B85C]/50 bg-[#1B2130] text-[#E5B85C]'
                      : 'border-[#1E2534] bg-[#121620] text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  <Grid className="inline h-3 w-3 mr-1" />
                  網格
                </button>
                <button
                  type="button"
                  onClick={() => setShowSymmetry((v) => !v)}
                  title="點對稱輔助線"
                  className={`rounded border px-2 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    showSymmetry
                      ? 'border-[#A78BFA]/60 bg-[#1E1B30] text-[#C4B5FD]'
                      : 'border-[#1E2534] bg-[#121620] text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  點對稱
                </button>
                <button
                  type="button"
                  onClick={() => setShowHitboxes((v) => !v)}
                  title="顯示精準判定半徑"
                  className={`rounded border px-2 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    showHitboxes
                      ? 'border-[#38BDF8]/50 bg-[#132230] text-[#7DD3FC]'
                      : 'border-[#1E2534] bg-[#121620] text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  判定圈
                </button>
                <button
                  type="button"
                  onClick={() => setSoundEnabled((v) => !v)}
                  title={soundEnabled ? '關閉音效' : '開啟音效'}
                  className="rounded border border-[#1E2534] bg-[#121620] p-1.5 text-[#94A3B8] hover:text-[#F1F5F9]"
                >
                  {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>

            {/* Quick Remaining-Book Selector for Stage 4 & Boss Stages */}
            {(stage.isBossStage || stage.id === 'stage-4') && bookCatalog.length > 0 && (
              <div className="mb-2.5 flex w-full max-w-[660px] flex-wrap items-center justify-between gap-2 rounded-lg border border-[#1E2534] bg-[#121620] px-3 py-2">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#CBD5E1] whitespace-nowrap">
                  <span>剩餘書本</span>
                  <span className="font-mono-num text-[10px] text-[#94A3B8]">
                    ({bookCatalog.filter((b) => b.visible).length}/{bookCatalog.length})
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {bookCatalog.length >= 2 && (
                    <button
                      type="button"
                      onClick={handleShowAllBooks}
                      className={`rounded border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                        bookCatalog.every((b) => b.visible)
                          ? 'border-[#E5B85C]/60 bg-[#E5B85C]/20 text-[#FDE68A] font-semibold'
                          : 'border-[#252E42] bg-[#171D2B] text-[#94A3B8] hover:border-[#E5B85C]/40 hover:text-[#F1F5F9]'
                      }`}
                    >
                      全部顯示
                    </button>
                  )}
                  {bookCatalog.map(({ book, visible }) => (
                    <button
                      key={book.id}
                      type="button"
                      onClick={() => handleToggleBook(book.id)}
                      title={visible ? `點擊移除「${book.label}」` : `點擊恢復「${book.label}」`}
                      className={`rounded border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                        visible
                          ? 'border-[#10B981]/55 bg-[#0D2B22] text-[#6EE7B7] font-semibold hover:bg-[#10B981]/25'
                          : 'border-[#252E42] bg-[#0D1119] text-[#64748B] line-through hover:border-[#475569] hover:text-[#CBD5E1]'
                      }`}
                    >
                      {visible ? '✓ ' : '× '}
                      {book.label}
                    </button>
                  ))}
                  {stage.id === 'stage-4' && (
                    <>
                      <span className="mx-0.5 h-4 w-px bg-[#252E42]" />
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleSetEyeballsHidden(true)}
                          className={`rounded border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                            hideEyeballs
                              ? 'border-[#E5B85C]/60 bg-[#E5B85C]/20 text-[#FDE68A] font-semibold'
                              : 'border-[#252E42] bg-[#171D2B] text-[#94A3B8] hover:text-[#F1F5F9]'
                          }`}
                        >
                          隱藏眼球
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSetEyeballsHidden(false)}
                          className={`rounded border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                            !hideEyeballs
                              ? 'border-[#EF4444]/60 bg-[#2A1216] text-[#FCA5A5] font-semibold'
                              : 'border-[#252E42] bg-[#171D2B] text-[#94A3B8] hover:text-[#F1F5F9]'
                          }`}
                        >
                          顯示眼球
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* Book Edit / Delete Inline Strip (visible in Edit Board mode) */}
            {interactionMode === 'edit_board' && (
              <div className="mb-2.5 w-full max-w-[660px] rounded-lg border border-[#10B981]/35 bg-[#101923] px-3 py-2">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-[#6EE7B7]">
                    書本編輯（可拖曳移動、改座標或點 × 刪除）
                  </span>
                  <button
                    type="button"
                    onClick={handleAddBook}
                    className="rounded border border-[#10B981]/50 bg-[#0D2B22] px-2 py-0.5 text-[10px] font-semibold text-[#6EE7B7] hover:bg-[#10B981]/25 whitespace-nowrap"
                  >
                    ＋新增書本
                  </button>
                </div>
                {enemies.filter((e) => e.kind === 'book').length === 0 ? (
                  <p className="text-[11px] text-[#94A3B8]">
                    目前盤面無書本，可點擊「＋新增書本」或「重置敵人」復原。
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {enemies
                      .filter((e) => e.kind === 'book')
                      .map((book) => (
                        <div
                          key={book.id}
                          className="flex items-center justify-between gap-2 rounded bg-[#0B1018] px-2 py-1 text-[11px]"
                        >
                          <span className="truncate font-medium text-[#E2E8F0] min-w-[68px]">
                            {book.label}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <label className="inline-flex items-center gap-1 text-[10px] text-[#94A3B8]">
                              X
                              <input
                                type="number"
                                min={30}
                                max={610}
                                value={Math.round(book.x)}
                                onChange={(e) =>
                                  handleEnemyMove(book.id, {
                                    x: Math.max(30, Math.min(610, Number(e.target.value) || 320)),
                                    y: book.y,
                                  })
                                }
                                className="w-14 rounded border border-[#252E42] bg-[#121826] px-1.5 py-0.5 font-mono-num text-[11px] text-[#F1F5F9] focus:border-[#34D399] focus:outline-none"
                              />
                            </label>
                            <label className="inline-flex items-center gap-1 text-[10px] text-[#94A3B8]">
                              Y
                              <input
                                type="number"
                                min={30}
                                max={762}
                                value={Math.round(book.y)}
                                onChange={(e) =>
                                  handleEnemyMove(book.id, {
                                    x: book.x,
                                    y: Math.max(30, Math.min(762, Number(e.target.value) || 396)),
                                  })
                                }
                                className="w-14 rounded border border-[#252E42] bg-[#121826] px-1.5 py-0.5 font-mono-num text-[11px] text-[#F1F5F9] focus:border-[#34D399] focus:outline-none"
                              />
                            </label>
                            <button
                              type="button"
                              onClick={() => handleDeleteEnemy(book.id)}
                              className="inline-flex items-center gap-0.5 rounded border border-[#EF4444]/40 bg-[#2A1216] px-2 py-0.5 text-[10px] font-semibold text-[#FCA5A5] hover:bg-[#EF4444]/25 whitespace-nowrap"
                            >
                              <Trash2 className="h-2.5 w-2.5" />
                              刪除
                            </button>
                          </div>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            )}

            {/* Monster Strike Mobile Screen Frame (640:792 exact 1:1 battlefield, scaled to 80%) */}
            <div className="w-full max-w-[528px] overflow-hidden rounded-xl border border-[#2A3347] bg-[#0D1119] shadow-2xl">
              {/* Authentic Game Top Battle HUD */}
              <div className="border-b border-[#252E42] bg-[#131824] px-3.5 py-2.5">
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono-num font-bold text-[#E5B85C] whitespace-nowrap">
                      第 {stage.battleNumber}/8 關
                    </span>
                    <span className="text-[#475569]">·</span>
                    <span className="truncate font-semibold text-[#F1F5F9]">
                      {stage.title}
                      {isAwakened ? '（覺醒）' : ''}
                    </span>
                  </div>
                  <span className="font-mono-num text-[11px] text-[#94A3B8] whitespace-nowrap shrink-0">
                    640×792 · 1:1
                  </span>
                </div>

                {/* Boss HP Gauge Bar (on Boss/Midboss stages) or Gimmick strip */}
                {stage.isBossStage ? (
                  <div className="mt-2 flex items-center gap-2.5">
                    <span className="text-[10px] font-bold text-[#FDE68A] whitespace-nowrap">
                      {stage.battleNumber === 4 ? '中首領' : `首領 ${stage.battleNumber - 5}/3`}
                    </span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-[#1E2636]">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          isAwakened ? 'w-3/5 bg-[#EF4444]' : 'w-full bg-[#E5B85C]'
                        }`}
                      />
                    </div>
                    <span className="font-mono-num text-[10px] text-[#CBD5E1] whitespace-nowrap">
                      {stage.hasHcw
                        ? `壁面蓄力 ${evaluation.bestBookHcwCount}/4 面`
                        : `連結 ${evaluation.linkedEnemyIds.length} 體`}
                    </span>
                  </div>
                ) : (
                  <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#94A3B8]">
                    <span>滅國大法官・菲洛索菲亞</span>
                    <span className="font-mono-num text-[#CBD5E1]">
                      連結 {evaluation.linkedEnemyIds.length} 體
                    </span>
                  </div>
                )}
              </div>

              {/* Exact 640:740 Monster Strike Arena Canvas */}
              <ArenaCanvas
                enemies={enemies}
                allies={allies}
                activeSlot={activeSlot}
                angleDeg={angleDeg}
                evaluation={evaluation}
                hasHcw={stage.hasHcw}
                interactionMode={interactionMode}
                showGrid={showGrid}
                showSymmetry={showSymmetry}
                showHitboxes={showHitboxes}
                isPlaying={isPlaying}
                animDistance={animDistance}
                overlay={overlay}
                stageReference={stage.referenceScreenshot}
                showStageRefBg={Boolean(stage.referenceScreenshot && !isAwakened)}
                wallBounds={stage.wallBounds}
                onAngleChange={handleAngleChange}
                onAllyMove={handleAllyMove}
                onSelectAlly={(slot) => setActiveSlot(slot)}
                onEnemyMove={handleEnemyMove}
                onDeleteEnemy={handleDeleteEnemy}
              />

              {/* Single Ball Shooter Properties & Launch Controls */}
              <div className="border-t border-[#252E42] bg-[#131824] p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="rounded border border-[#38BDF8]/40 bg-[#112031] px-2.5 py-1.5 text-[11px] font-medium text-[#93C5FD] whitespace-nowrap">
                      擊種：貫通（穿過怪物）
                    </span>
                    <button
                      type="button"
                      onClick={toggleActiveAllySuperMS}
                      className={`rounded border px-2.5 py-1.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
                        activeAlly.superMS
                          ? 'border-[#A855F7]/60 bg-[#26183A] text-[#E9D5FF]'
                          : 'border-[#2B354A] bg-[#192030] text-[#94A3B8]'
                      }`}
                    >
                      {activeAlly.superMS ? '超MS：起手4雷' : '通常MS：0雷'}
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={handleTogglePlayback}
                    className={`inline-flex items-center gap-1.5 rounded-md px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                      isPlaying
                        ? 'bg-[#DC2626] text-white hover:bg-[#EF4444]'
                        : 'bg-[#E5B85C] text-[#0B0E14] hover:bg-[#F0C76B]'
                    }`}
                  >
                    {isPlaying ? (
                      <>
                        <Square className="h-3 w-3 fill-current" />
                        停止模擬
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5 fill-current" />
                        發射模擬
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>

            <p className="mt-2 text-center text-[11px] text-[#64748B]">
              操作提示：在盤面任意處「反方向拉扯」即可像實機一樣瞄準 · 直接拖曳彈珠可立即移動位置 · 鍵盤 1–8 切換關卡（6/7 重按切換 A/B）· ←/→ 微調角度（Shift 0.1°）· Space 發射
            </p>
          </section>

          {/* RIGHT PANEL: Precision Angle Calculator & Philosophia Route Telemetry */}
          <aside className="flex flex-col gap-4 order-3">
            {/* Precision Angle & Reflection Controls */}
            <section className="rounded-lg border border-[#1E2534] bg-[#121620] p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-xs font-semibold text-[#CBD5E1]">反射角度計算</h2>
                <span className="font-mono-num text-[11px] text-[#94A3B8]">
                  向量 ({unitVec.x.toFixed(2)}, {(-unitVec.y).toFixed(2)})
                </span>
              </div>

              {/* Big Tabular Angle Display */}
              <div className="flex items-baseline justify-between border-b border-[#1E2534] pb-3">
                <div>
                  <div className="font-mono-num text-3xl font-bold tracking-tight text-[#E5B85C]">
                    {angleDeg.toFixed(1)}°
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-[11px] text-[#94A3B8] font-mono-num">
                    <span>水平夾角 {deviations.fromHorizontal.toFixed(1)}°</span>
                    <span>·</span>
                    <span>垂直夾角 {deviations.fromVertical.toFixed(1)}°</span>
                  </div>
                </div>
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => handleAngleChange(180 - angleDeg)}
                    title="水平鏡像翻轉"
                    className="rounded border border-[#263044] bg-[#171D2B] p-2 text-[#CBD5E1] hover:border-[#E5B85C]/50 hover:text-[#E5B85C]"
                  >
                    <FlipHorizontal className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAngleChange(360 - angleDeg)}
                    title="垂直鏡像翻轉"
                    className="rounded border border-[#263044] bg-[#171D2B] p-2 text-[#CBD5E1] hover:border-[#E5B85C]/50 hover:text-[#E5B85C]"
                  >
                    <FlipVertical className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Slider + Precision Step Buttons */}
              <div className="mt-3">
                <input
                  type="range"
                  min={0}
                  max={359.9}
                  step={0.1}
                  value={angleDeg}
                  onChange={(e) => handleAngleChange(Number(e.target.value))}
                  className="tactical-slider w-full"
                />
                <div className="mt-2.5 grid grid-cols-6 gap-1">
                  {[-5, -1, -0.1, 0.1, 1, 5].map((delta) => (
                    <button
                      key={delta}
                      type="button"
                      onClick={() => handleAngleChange(angleDeg + delta)}
                      className="rounded border border-[#242D40] bg-[#171D2B] py-1.5 font-mono-num text-[11px] font-medium text-[#E2E8F0] transition-colors hover:border-[#E5B85C]/50 hover:text-[#E5B85C]"
                    >
                      {delta > 0 ? `+${delta}°` : `${delta}°`}
                    </button>
                  ))}
                </div>
              </div>

              {/* Bounce Prediction Depth */}
              <div className="mt-3 border-t border-[#1E2534] pt-3">
                <div className="mb-1.5 flex items-center justify-between text-[11px]">
                  <span className="text-[#94A3B8]">碰壁反射次數</span>
                  <span className="font-mono-num font-semibold text-[#E5B85C]">
                    {evaluation.wallBounceCount} 次碰壁
                  </span>
                </div>
                <div className="grid grid-cols-8 gap-1">
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].map((b) => (
                    <button
                      key={b}
                      type="button"
                      onClick={() => setMaxBounces(b)}
                      className={`rounded py-1 font-mono-num text-[11px] font-semibold transition-colors ${
                        maxBounces === b
                          ? 'bg-[#E5B85C] text-[#0B0E14]'
                          : 'bg-[#171D2B] text-[#94A3B8] hover:text-[#F1F5F9]'
                      }`}
                    >
                      {b}
                    </button>
                  ))}
                </div>
                <p className="mt-1.5 text-[10px] text-[#64748B]">
                  貫通會直接穿過怪物與隊友，僅計算碰壁反射次數。
                </p>
              </div>

              {/* Auto-Solve Button: Boss -> 3 or 4 Walls -> Book */}
              <div className="mt-3 border-t border-[#1E2534] pt-3">
                <div className="mb-1.5 flex items-center justify-between text-[11px]">
                  <span className="text-[#CBD5E1] font-medium">自動計算（穿王 → 蓄力打書）</span>
                  <div className="flex items-center gap-1">
                    {(
                      [
                        { id: 'any', label: '3~4壁' },
                        { id: 4, label: '限4壁' },
                        { id: 3, label: '限3壁' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={String(opt.id)}
                        type="button"
                        onClick={() => {
                          setAutoWallTarget(opt.id);
                          if (solvedRoutes.length > 0 || solveMessage) {
                            handleAutoSolve(opt.id, autoMineMode);
                          }
                        }}
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                          autoWallTarget === opt.id
                            ? 'bg-[#E5B85C] text-[#0B0E14] font-semibold'
                            : 'bg-[#171D2B] text-[#94A3B8] hover:text-[#F1F5F9]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="mb-2 flex items-center justify-between text-[11px]">
                  <span className="text-[#94A3B8]">場上地雷條件</span>
                  <div className="flex items-center gap-1">
                    {(
                      [
                        { id: 'any', label: '不限' },
                        { id: 'require', label: '穿過地雷' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setAutoMineMode(opt.id);
                          if (solvedRoutes.length > 0 || solveMessage) {
                            handleAutoSolve(autoWallTarget, opt.id);
                          }
                        }}
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                          autoMineMode === opt.id
                            ? 'bg-[#A855F7] text-white font-semibold'
                            : 'bg-[#171D2B] text-[#94A3B8] hover:text-[#F1F5F9]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleAutoSolve()}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-[#E5B85C]/60 bg-[#E5B85C]/15 px-3 py-2 text-xs font-semibold text-[#FDE68A] transition-colors hover:bg-[#E5B85C] hover:text-[#0B0E14]"
                >
                  <Crosshair className="h-3.5 w-3.5" />
                  自動計算穿王後 3～4 壁打書角度
                </button>

                {solvedRoutes.length > 0 && (() => {
                  const cur = solvedRoutes[solvedIndex];
                  return (
                    <div className="mt-2 flex items-center justify-between gap-2 rounded border border-[#10B981]/40 bg-[#0D211B] px-2.5 py-1.5 text-[11px]">
                      <div className="min-w-0">
                        <div className="font-semibold text-[#6EE7B7]">
                          第 {solvedIndex + 1}/{solvedRoutes.length} 條 · {cur.angleDeg.toFixed(1)}°（{cur.hcwWalls} 面壁{cur.weakpointHit ? '・弱點' : ''}）
                        </div>
                        <div className="text-[10px] text-[#A7F3D0]/80 truncate">
                          目標：{cur.bookLabel} · 需 {cur.requiredBounces} 壁 · {cur.fieldMinesPicked > 0 ? `穿雷 ${cur.fieldMinesPicked} 顆` : '未穿場上雷'}{cur.eyeballAvoided ? '' : ' · 注意眼球'}
                        </div>
                      </div>
                      {solvedRoutes.length > 1 && (
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={handlePrevSolvedRoute}
                            className="rounded border border-[#10B981]/50 bg-[#10B981]/20 px-2 py-1 text-[10px] font-semibold text-[#A7F3D0] hover:bg-[#10B981]/35"
                          >
                            上一條
                          </button>
                          <button
                            type="button"
                            onClick={handleNextSolvedRoute}
                            className="rounded border border-[#10B981]/50 bg-[#10B981]/20 px-2 py-1 text-[10px] font-semibold text-[#A7F3D0] hover:bg-[#10B981]/35"
                          >
                            下一條
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {solveMessage && (
                  <p className="mt-2 rounded border border-[#F59E0B]/35 bg-[#241B0F] px-2.5 py-1.5 text-[11px] leading-relaxed text-[#FDE68A]">
                    {solveMessage}
                  </p>
                )}
              </div>
            </section>

            {/* Shooter Position & Corner Snap */}
            <section className="rounded-lg border border-[#1E2534] bg-[#121620] p-4">
              <div className="mb-2.5 flex items-center justify-between">
                <h2 className="text-xs font-semibold text-[#CBD5E1]">
                  彈珠座標（實機 640×792）
                </h2>
                <span className="font-mono-num text-[11px] text-[#64748B]">
                  R = 30px
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <label className="flex flex-col gap-1 text-[11px] text-[#94A3B8]">
                  <span>X 座標 ({activeBounds.minX}–{activeBounds.maxX})</span>
                  <input
                    type="number"
                    min={activeBounds.minX}
                    max={activeBounds.maxX}
                    value={Math.round(activeAlly.x)}
                    onChange={(e) =>
                      handleAllyMove(activeSlot, { x: Number(e.target.value) || 320, y: activeAlly.y })
                    }
                    className="rounded border border-[#252E42] bg-[#0D1119] px-2.5 py-1.5 font-mono-num text-xs text-[#F1F5F9] focus:border-[#E5B85C] focus:outline-none"
                  />
                </label>
                <label className="flex flex-col gap-1 text-[11px] text-[#94A3B8]">
                  <span>Y 座標 ({activeBounds.minY}–{activeBounds.maxY})</span>
                  <input
                    type="number"
                    min={activeBounds.minY}
                    max={activeBounds.maxY}
                    value={Math.round(activeAlly.y)}
                    onChange={(e) =>
                      handleAllyMove(activeSlot, { x: activeAlly.x, y: Number(e.target.value) || 396 })
                    }
                    className="rounded border border-[#252E42] bg-[#0D1119] px-2.5 py-1.5 font-mono-num text-xs text-[#F1F5F9] focus:border-[#E5B85C] focus:outline-none"
                  />
                </label>
              </div>

              <div className="mt-2.5">
                <div className="mb-1.5 text-[11px] text-[#94A3B8]">快速移至角落（拉角練習）</div>
                <div className="grid grid-cols-5 gap-1">
                  {(
                    [
                      { id: 'tl', label: '左上角' },
                      { id: 'tr', label: '右上角' },
                      { id: 'bl', label: '左下角' },
                      { id: 'br', label: '右下角' },
                      { id: 'center', label: '中央' },
                    ] as const
                  ).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => snapAllyToCorner(c.id)}
                      className="rounded border border-[#222B3E] bg-[#0F141F] py-1.5 text-[11px] text-[#CBD5E1] hover:border-[#E5B85C]/50 hover:text-[#E5B85C] whitespace-nowrap"
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
              </div>
            </section>

            {/* Philosophia Route Verdict & Hit Timeline */}
            <section className="rounded-lg border border-[#1E2534] bg-[#121620] p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-xs font-semibold text-[#CBD5E1]">菲洛索菲亞 路線判定</h2>
              </div>

              {/* Verdict Status Box (Icon + Explicit Text, Never Hue-Only) */}
              <div
                className={`rounded-md border p-3 ${
                  evaluation.verdict === 'optimal'
                    ? 'border-[#10B981]/50 bg-[#0D231C]'
                    : evaluation.verdict === 'good'
                    ? 'border-[#E5B85C]/50 bg-[#231D11]'
                    : evaluation.verdict === 'warning'
                    ? 'border-[#EF4444]/50 bg-[#261216]'
                    : 'border-[#252E42] bg-[#0F141F]'
                }`}
              >
                <div className="flex items-center gap-2">
                  {evaluation.verdict === 'optimal' && (
                    <CheckCircle2 className="h-4 w-4 text-[#34D399] shrink-0" />
                  )}
                  {evaluation.verdict === 'good' && (
                    <Target className="h-4 w-4 text-[#E5B85C] shrink-0" />
                  )}
                  {evaluation.verdict === 'warning' && (
                    <AlertTriangle className="h-4 w-4 text-[#F87171] shrink-0" />
                  )}
                  {evaluation.verdict === 'neutral' && (
                    <Info className="h-4 w-4 text-[#94A3B8] shrink-0" />
                  )}
                  <span className="text-xs font-bold text-[#F1F5F9]">
                    {evaluation.verdictLabel}
                  </span>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-[#CBD5E1]">
                  {evaluation.verdictReason}
                </p>
              </div>

              {/* Tabular Key Metrics */}
              <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 border-y border-[#1E2534] py-3 text-xs">
                <div>
                  <div className="text-[11px] text-[#94A3B8]">命中書本前壁面蓄力</div>
                  <div className="mt-0.5 font-mono-num font-bold text-[#E5B85C]">
                    {stage.hasHcw ? `${evaluation.bestBookHcwCount} / 4 面` : '本關無壁面蓄力'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#94A3B8]">傷害連結均分</div>
                  <div className="mt-0.5 font-mono-num font-bold text-[#F1F5F9]">
                    {evaluation.linkedEnemyIds.length > 0
                      ? `1 / ${evaluation.damageShareCount}（${evaluation.linkedEnemyIds.length}體）`
                      : '尚未連結'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#94A3B8]">命中書本持雷狀態</div>
                  <div
                    className={`mt-0.5 font-semibold ${
                      evaluation.hitsBook
                        ? evaluation.hasMineAtBook
                          ? 'text-[#34D399]'
                          : 'text-[#F87171]'
                        : 'text-[#94A3B8]'
                    }`}
                  >
                    {evaluation.hitsBook
                      ? evaluation.hasMineAtBook
                        ? `持雷命中${evaluation.hitsBookWeakpoint ? '·弱點' : ''}`
                        : '未持雷（倍率無效）'
                      : '未經過書本'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#94A3B8]">眼球閃避狀態</div>
                  <div
                    className={`mt-0.5 font-semibold ${
                      evaluation.eyeballTouchedBeforeBook ? 'text-[#F87171]' : 'text-[#34D399]'
                    }`}
                  >
                    {evaluation.eyeballTouchedBeforeBook ? '警告：提前誤觸' : '安全閃避'}
                  </div>
                </div>
              </div>

              {/* Chronological Hit Sequence Timeline */}
              <div className="mt-3">
                <div className="mb-2 flex items-center justify-between text-[11px] text-[#94A3B8]">
                  <span>路線經過紀錄（碰壁反射 {evaluation.wallBounceCount} 次）</span>
                  <span className="font-mono-num">{Math.round(evaluation.totalDistance)}px</span>
                </div>
                <div className="max-h-[210px] space-y-1 overflow-y-auto pr-1">
                  {evaluation.events.length === 0 ? (
                    <div className="py-4 text-center text-xs text-[#64748B]">
                      尚未觸及牆面或敵人
                    </div>
                  ) : (
                    evaluation.events.map((ev) => (
                      <div
                        key={ev.index}
                        className="flex items-center justify-between rounded bg-[#0E121B] px-2.5 py-1.5 text-[11px]"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`font-mono-num text-[10px] w-10 shrink-0 ${
                              ev.type === 'wall'
                                ? 'font-bold text-[#E5B85C]'
                                : ev.type === 'mine'
                                ? 'text-[#C084FC]'
                                : 'text-[#7DD3FC]'
                            }`}
                          >
                            {ev.type === 'wall'
                              ? `壁#${ev.wallBounceIndex}`
                              : ev.type === 'mine'
                              ? '拾雷'
                              : '貫通'}
                          </span>
                          <span
                            className={`truncate font-medium ${
                              ev.type === 'book_hit'
                                ? 'text-[#34D399]'
                                : ev.enemyKind === 'eyeball'
                                ? 'text-[#F87171]'
                                : ev.type === 'wall'
                                ? 'text-[#E5B85C]'
                                : ev.type === 'mine'
                                ? 'text-[#C084FC]'
                                : 'text-[#E2E8F0]'
                            }`}
                          >
                            {ev.type === 'wall' && ev.wallSide
                              ? `碰壁反射 ${getWallLabel(ev.wallSide)}`
                              : ev.type === 'mine'
                              ? `拾取 ${ev.enemyLabel}`
                              : ev.type === 'book_hit'
                              ? `貫穿 ${ev.enemyLabel}${ev.weakpointHit ? '（弱點）' : ''}`
                              : `貫穿 ${ev.enemyLabel}`}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 font-mono-num text-[10px] text-[#94A3B8] shrink-0">
                          {ev.hcwWasReset && (
                            <span className="text-[#FB923C]">HCW歸零</span>
                          )}
                          {stage.hasHcw && !ev.hcwWasReset && (
                            <span>壁{ev.hcwCountAfter}</span>
                          )}
                          <span>雷{ev.minesAfter}</span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </section>
          </aside>
          </div>

          {/* BOTTOM INFO SECTION: Moved from former Left Panel */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4 items-start">
            {/* Stage Summary */}
            <section className="rounded-lg border border-[#1E2534] bg-[#121620] p-4">
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-xs font-semibold text-[#CBD5E1]">關卡資訊</h2>
                <span className="text-[11px] text-[#94A3B8]">
                  {stage.difficulty} · {stage.hasHcw ? 'HCW 啟用' : '基礎連結'}
                </span>
              </div>
              <div className="text-sm font-bold text-[#F1F5F9]">{stage.title}</div>
              <div className="mt-0.5 text-xs text-[#E5B85C]">{stage.subtitle}</div>
              <p className="mt-2 text-xs leading-relaxed text-[#94A3B8]">{stage.summary}</p>
            </section>

            {/* Recommended Route Presets */}
            <section className="rounded-lg border border-[#1E2534] bg-[#121620] p-4">
              <div className="mb-2.5 flex items-center justify-between">
                <h2 className="text-xs font-semibold text-[#CBD5E1]">推薦練習路線</h2>
                <span className="text-[11px] text-[#64748B]">點擊套用起手與角度</span>
              </div>
              <div className="flex flex-col gap-2">
                {stage.presets.map((preset) => {
                  const isActive = activePresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyPreset(preset)}
                      className={`w-full rounded-md border p-3 text-left transition-colors ${
                        isActive
                          ? 'border-[#E5B85C]/60 bg-[#1B202D]'
                          : 'border-[#1E2534] bg-[#0F131C] hover:border-[#323D54]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#F1F5F9]">
                          {preset.name}
                        </span>
                        <span className="font-mono-num text-[11px] text-[#E5B85C] shrink-0">
                          {preset.angleDeg.toFixed(1)}°
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-[#94A3B8]">
                        {preset.description}
                      </p>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Stage Tactical Key Notes */}
            <section className="rounded-lg border border-[#1E2534] bg-[#121620] p-4">
              <h2 className="mb-2.5 text-xs font-semibold text-[#CBD5E1]">本關攻略要點</h2>
              <ul className="space-y-2 text-xs leading-relaxed text-[#94A3B8]">
                {stage.keyTips.map((tip, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="font-mono-num text-[#E5B85C] shrink-0">{idx + 1}.</span>
                    <span>{tip}</span>
                  </li>
                ))}
              </ul>
            </section>

            {/* Real-Game Screenshot Reference Overlay */}
            <section className="rounded-lg border border-[#1E2534] bg-[#121620] p-4">
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-xs font-semibold text-[#CBD5E1]">實機截圖底圖對齊</h2>
                {overlay.imageUrl && (
                  <button
                    type="button"
                    onClick={handleClearOverlay}
                    className="inline-flex items-center gap-1 text-[11px] text-[#F87171] hover:text-[#FCA5A5]"
                  >
                    <Trash2 className="h-3 w-3" />
                    清除
                  </button>
                )}
              </div>
              <p className="mb-3 text-[11px] leading-relaxed text-[#94A3B8]">
                可上傳實機戰鬥截圖疊加於盤面下方，搭配「編輯敵人」對齊實際回合位置做精準角度計算。
              </p>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleOverlayUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-[#283145] bg-[#171D2B] px-3 py-2 text-xs font-medium text-[#E2E8F0] transition-colors hover:border-[#E5B85C]/50 hover:text-[#FDE68A]"
              >
                <ImageIcon className="h-3.5 w-3.5" />
                {overlay.imageUrl ? '更換實機截圖' : '上傳實機截圖對照'}
              </button>

              {overlay.imageUrl && (
                <div className="mt-3 space-y-2.5 border-t border-[#1E2534] pt-3 text-[11px]">
                  <div>
                    <div className="mb-1 flex justify-between text-[#94A3B8]">
                      <span>透明度</span>
                      <span className="font-mono-num">{Math.round(overlay.opacity * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.1}
                      max={0.95}
                      step={0.05}
                      value={overlay.opacity}
                      onChange={(e) =>
                        setOverlay((p) => ({ ...p, opacity: Number(e.target.value) }))
                      }
                      className="tactical-slider w-full"
                    />
                  </div>
                  <div>
                    <div className="mb-1 flex justify-between text-[#94A3B8]">
                      <span>縮放比例</span>
                      <span className="font-mono-num">{overlay.scale.toFixed(2)}x</span>
                    </div>
                    <input
                      type="range"
                      min={0.6}
                      max={1.8}
                      step={0.02}
                      value={overlay.scale}
                      onChange={(e) =>
                        setOverlay((p) => ({ ...p, scale: Number(e.target.value) }))
                      }
                      className="tactical-slider w-full"
                    />
                  </div>
                  <div>
                    <div className="mb-1 flex justify-between text-[#94A3B8]">
                      <span>垂直偏移 Y</span>
                      <span className="font-mono-num">{overlay.offsetY}px</span>
                    </div>
                    <input
                      type="range"
                      min={-260}
                      max={260}
                      step={2}
                      value={overlay.offsetY}
                      onChange={(e) =>
                        setOverlay((p) => ({ ...p, offsetY: Number(e.target.value) }))
                      }
                      className="tactical-slider w-full"
                    />
                  </div>
                </div>
              )}
            </section>
          </div>

          {stage.routeGuideImages && stage.routeGuideImages.length > 0 && (
            <section className="rounded-lg border border-[#1E2534] bg-[#121620] p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-xs font-semibold text-[#CBD5E1]">
                  {stage.title} 路線圖參考
                </h2>
                <span className="text-[11px] text-[#64748B]">
                  共 {stage.routeGuideImages.length} 張參考路線
                </span>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                {stage.routeGuideImages.map((img, idx) => (
                  <figure
                    key={img.url}
                    className="overflow-hidden rounded-md border border-[#1E2534] bg-[#0B0E15]"
                  >
                    <img
                      src={img.url}
                      alt={img.label}
                      className="w-full h-auto block object-contain"
                      loading="lazy"
                    />
                    <figcaption className="border-t border-[#1E2534] px-3 py-2 text-center text-xs font-medium text-[#CBD5E1]">
                      {img.label || `路線圖 ${idx + 1}`}
                    </figcaption>
                  </figure>
                ))}
              </div>
            </section>
          )}
        </main>
      )}
    </div>
  );
}
