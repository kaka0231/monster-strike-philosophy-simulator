import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  BALL_RADIUS,
  EnemyEntity,
  RouteEvaluation,
  ShotType,
  TimelineEvent,
  TrajectorySegment,
  Vec2,
  WALL_MAX_X,
  WALL_MAX_Y,
  WALL_MIN_X,
  WALL_MIN_Y,
  WallBounds,
  WallSide,
} from '../types/simulator';

export const DEFAULT_WALL_BOUNDS: WallBounds = {
  minX: WALL_MIN_X,
  maxX: WALL_MAX_X,
  minY: WALL_MIN_Y,
  maxY: WALL_MAX_Y,
};

export function normalizeAngle(deg: number): number {
  let a = deg % 360;
  if (a < 0) a += 360;
  return a;
}

/** Convert angle in degrees (0=Right, 90=Up, 180=Left, 270=Down) to canvas unit vector */
export function angleToVector(deg: number): Vec2 {
  const rad = (deg * Math.PI) / 180;
  return {
    x: Math.cos(rad),
    y: -Math.sin(rad),
  };
}

/** Convert canvas vector (dx, dy) to angle in degrees (0=Right, 90=Up) */
export function vectorToAngle(dx: number, dy: number): number {
  const rad = Math.atan2(-dy, dx);
  return normalizeAngle((rad * 180) / Math.PI);
}

/** Clamp a ball center coordinate inside valid Monster Strike reflection bounds */
export function clampBallPosition(pos: Vec2, bounds: WallBounds = DEFAULT_WALL_BOUNDS): Vec2 {
  return {
    x: Math.max(bounds.minX, Math.min(bounds.maxX, pos.x)),
    y: Math.max(bounds.minY, Math.min(bounds.maxY, pos.y)),
  };
}

/** Compute deviation from nearest horizontal (0°/180°) and vertical (90°/270°) axis */
export function getAxisDeviations(angleDeg: number): { fromHorizontal: number; fromVertical: number } {
  const a = normalizeAngle(angleDeg);
  const fromH = Math.min(a, Math.abs(180 - a), 360 - a);
  const fromV = Math.min(Math.abs(90 - a), Math.abs(270 - a));
  return { fromHorizontal: fromH, fromVertical: fromV };
}

interface RayCircleHit {
  tEntry: number;
  tClosest: number;
  perpDist: number;
  hitPoint: Vec2;
}

function intersectRayCircle(
  origin: Vec2,
  dir: Vec2,
  maxDist: number,
  center: Vec2,
  combinedRadius: number
): RayCircleHit | null {
  const ox = origin.x - center.x;
  const oy = origin.y - center.y;
  const b = ox * dir.x + oy * dir.y;
  const c = ox * ox + oy * oy - combinedRadius * combinedRadius;

  // Ray pointing away and starting outside
  if (c > 0 && b > 0) return null;

  const disc = b * b - c;
  if (disc < 0) return null;

  const sqrtDisc = Math.sqrt(disc);
  let tEntry = -b - sqrtDisc;
  const tExit = -b + sqrtDisc;

  if (tExit < 0.001) return null;
  if (tEntry < 0) tEntry = 0;
  if (tEntry > maxDist) return null;

  const tClosest = Math.max(0, Math.min(maxDist, -b));
  const cx = origin.x + dir.x * tClosest - center.x;
  const cy = origin.y + dir.y * tClosest - center.y;
  const perpDist = Math.hypot(cx, cy);

  return {
    tEntry,
    tClosest,
    perpDist,
    hitPoint: {
      x: origin.x + dir.x * tEntry,
      y: origin.y + dir.y * tEntry,
    },
  };
}

function nextWallIntersection(
  pos: Vec2,
  dir: Vec2,
  bounds: WallBounds
): { t: number; side: WallSide; cornerSecond?: WallSide } {
  const EPS = 1e-9;
  let bestT = Infinity;
  let bestSide: WallSide = 'right';
  let cornerSecond: WallSide | undefined;

  const candidates: Array<{ t: number; side: WallSide }> = [];

  if (dir.x > EPS) {
    candidates.push({ t: (bounds.maxX - pos.x) / dir.x, side: 'right' });
  } else if (dir.x < -EPS) {
    candidates.push({ t: (bounds.minX - pos.x) / dir.x, side: 'left' });
  }

  if (dir.y > EPS) {
    candidates.push({ t: (bounds.maxY - pos.y) / dir.y, side: 'bottom' });
  } else if (dir.y < -EPS) {
    candidates.push({ t: (bounds.minY - pos.y) / dir.y, side: 'top' });
  }

  for (const cand of candidates) {
    if (cand.t >= 0 && cand.t < bestT) {
      bestT = cand.t;
      bestSide = cand.side;
    }
  }

  for (const cand of candidates) {
    if (cand.side !== bestSide && Math.abs(cand.t - bestT) < 0.05) {
      cornerSecond = cand.side;
    }
  }

  return { t: Math.max(0, bestT), side: bestSide, cornerSecond };
}

export interface SimulationParams {
  startPos: Vec2;
  angleDeg: number;
  maxBounces: number;
  shotType: ShotType;
  superMS: boolean;
  maxSpeedDistance: number;
  enemies: EnemyEntity[];
  hasHcw: boolean;
  wallBounds?: WallBounds;
}

export function simulateRoute(params: SimulationParams): RouteEvaluation {
  const {
    startPos,
    angleDeg,
    maxBounces,
    shotType,
    superMS,
    maxSpeedDistance,
    enemies,
    hasHcw,
    wallBounds = DEFAULT_WALL_BOUNDS,
  } = params;

  const clampedStart = clampBallPosition(startPos, wallBounds);
  let curPos: Vec2 = { ...clampedStart };
  let curDir: Vec2 = angleToVector(angleDeg);

  const segments: TrajectorySegment[] = [];
  const events: TimelineEvent[] = [];

  const collectedMineIds = new Set<string>();
  const linkedEnemySet = new Set<string>();
  const linkedEnemyOrder: string[] = [];
  const allWallsSet = new Set<WallSide>();
  const currentHcwWalls = new Set<WallSide>();

  let currentMines = superMS ? 4 : 0;
  let minesCollected = 0;
  let cumulativeDist = 0;
  let eventIndex = 0;
  let lastReflectEnemyId: string | null = null;
  let bounceCount = 0;
  let wallBounceCount = 0;
  let stepGuard = 0;

  // Tracking best Book hit for Philosophia route scoring
  let hitsBook = false;
  let hitsBookWeakpoint = false;
  let bestBookHcwCount = 0;
  let hasMineAtBook = false;
  let bestBookScore = -1;
  let wallsBeforeBestBook: WallSide[] = [];
  let damageShareAtBestBook = 0;
  let eyeballTouchedBeforeBook = false;
  let bossLinkedBeforeBook = false;
  let eyeballTouchedSoFar = false;
  let bossLinkedSoFar = false;

  // Deceleration model: Pierce slows slightly on each enemy pass
  let remainingPowerDistance = maxSpeedDistance;

  while (bounceCount <= maxBounces && stepGuard < 40) {
    stepGuard++;
    const wallHit = nextWallIntersection(curPos, curDir, wallBounds);
    if (!isFinite(wallHit.t) || wallHit.t <= 1e-4) break;

    if (shotType === 'reflect') {
      // Check earliest enemy collision before wall
      let earliestEnemy: { enemy: EnemyEntity; hit: RayCircleHit } | null = null;
      for (const enemy of enemies) {
        if (enemy.kind === 'mine' || enemy.kind === 'warp') continue;
        if (enemy.id === lastReflectEnemyId) continue;
        const hit = intersectRayCircle(curPos, curDir, wallHit.t, enemy, BALL_RADIUS + enemy.radius);
        if (hit && hit.tEntry > 0.25) {
          if (!earliestEnemy || hit.tEntry < earliestEnemy.hit.tEntry) {
            earliestEnemy = { enemy, hit };
          }
        }
      }

      // Check mine pickups before the earliest stop (either enemy or wall)
      const segLimit = earliestEnemy ? earliestEnemy.hit.tEntry : wallHit.t;
      const mineHits: Array<{ enemy: EnemyEntity; t: number; point: Vec2 }> = [];
      for (const enemy of enemies) {
        if (enemy.kind !== 'mine' || collectedMineIds.has(enemy.id)) continue;
        const hit = intersectRayCircle(curPos, curDir, segLimit, enemy, BALL_RADIUS + enemy.radius);
        if (hit) {
          mineHits.push({ enemy, t: hit.tEntry, point: hit.hitPoint });
        }
      }
      mineHits.sort((a, b) => a.t - b.t);
      for (const mh of mineHits) {
        collectedMineIds.add(mh.enemy.id);
        currentMines = Math.min(4, currentMines + 1);
        minesCollected++;
        events.push({
          index: ++eventIndex,
          type: 'mine',
          distance: cumulativeDist + mh.t,
          point: mh.point,
          enemyId: mh.enemy.id,
          enemyKind: 'mine',
          enemyLabel: mh.enemy.label,
          hcwCountAfter: currentHcwWalls.size,
          minesAfter: currentMines,
        });
      }

      if (earliestEnemy) {
        const { enemy, hit } = earliestEnemy;
        const segEnd = hit.hitPoint;
        const segLen = hit.tEntry;
        segments.push({
          start: { ...curPos },
          end: { ...segEnd },
          bounceIndex: bounceCount,
          length: segLen,
          startDistance: cumulativeDist,
          endDistance: cumulativeDist + segLen,
          hcwLevel: currentHcwWalls.size,
        });
        cumulativeDist += segLen;

        // Evaluate enemy hit
        const isBook = enemy.kind === 'book';
        const hcwBefore = currentHcwWalls.size;
        const hadMine = currentMines > 0;
        const wpHit = checkWeakpointHit(curPos, curDir, segLen, enemy);

        if (enemy.linkable && !linkedEnemySet.has(enemy.id)) {
          linkedEnemySet.add(enemy.id);
          linkedEnemyOrder.push(enemy.id);
        }
        if (enemy.kind === 'eyeball') {
          eyeballTouchedSoFar = true;
        }
        if (enemy.kind === 'boss' || enemy.kind === 'midboss') {
          bossLinkedSoFar = true;
        }

        if (isBook) {
          hitsBook = true;
          if (wpHit) hitsBookWeakpoint = true;
          const score = (hadMine ? 100 : 0) + hcwBefore * 15 + (wpHit ? 20 : 0);
          if (score > bestBookScore) {
            bestBookScore = score;
            bestBookHcwCount = hcwBefore;
            hasMineAtBook = hadMine;
            wallsBeforeBestBook = Array.from(currentHcwWalls);
            damageShareAtBestBook = Math.max(1, linkedEnemySet.size);
            eyeballTouchedBeforeBook = eyeballTouchedSoFar;
            bossLinkedBeforeBook = bossLinkedSoFar;
          }
          if (hadMine) currentMines = Math.max(0, currentMines - 1);
        } else if (enemy.mineBoosted && hadMine) {
          currentMines = Math.max(0, currentMines - 1);
        }

        const wasReset = hasHcw && enemy.resetsHcw && currentHcwWalls.size > 0;
        if (enemy.resetsHcw) {
          currentHcwWalls.clear();
        }

        events.push({
          index: ++eventIndex,
          type: isBook ? 'book_hit' : 'enemy',
          distance: cumulativeDist,
          point: { ...segEnd },
          enemyId: enemy.id,
          enemyKind: enemy.kind,
          enemyLabel: enemy.label,
          weakpointHit: wpHit,
          hcwCountAfter: currentHcwWalls.size,
          minesAfter: currentMines,
          hcwWasReset: wasReset,
        });

        // Elastic circle reflection
        const nx = segEnd.x - enemy.x;
        const ny = segEnd.y - enemy.y;
        const nLen = Math.hypot(nx, ny) || 1;
        const ux = nx / nLen;
        const uy = ny / nLen;
        const dot = curDir.x * ux + curDir.y * uy;
        curDir = {
          x: curDir.x - 2 * dot * ux,
          y: curDir.y - 2 * dot * uy,
        };
        const dLen = Math.hypot(curDir.x, curDir.y) || 1;
        curDir = { x: curDir.x / dLen, y: curDir.y / dLen };
        curPos = {
          x: Math.max(wallBounds.minX, Math.min(wallBounds.maxX, segEnd.x + ux * 0.5)),
          y: Math.max(wallBounds.minY, Math.min(wallBounds.maxY, segEnd.y + uy * 0.5)),
        };
        lastReflectEnemyId = enemy.id;
        bounceCount++;
        continue;
      }
    }

    // Standard wall segment (both Pierce full segment & Reflect wall-reaching segment)
    const segLen = wallHit.t;
    const segEnd: Vec2 = {
      x: Math.max(wallBounds.minX, Math.min(wallBounds.maxX, curPos.x + curDir.x * segLen)),
      y: Math.max(wallBounds.minY, Math.min(wallBounds.maxY, curPos.y + curDir.y * segLen)),
    };

    const segHcwStart = currentHcwWalls.size;

    if (shotType === 'pierce') {
      // Gather all enemy & mine intersections along this segment in exact chronological order
      const segHits: Array<{
        enemy: EnemyEntity;
        t: number;
        point: Vec2;
        wpHit: boolean;
      }> = [];

      for (const enemy of enemies) {
        if (enemy.kind === 'warp' || enemy.kind === 'wind') continue;
        if (enemy.kind === 'mine' && collectedMineIds.has(enemy.id)) continue;
        const hit = intersectRayCircle(curPos, curDir, segLen, enemy, BALL_RADIUS + enemy.radius);
        if (hit) {
          // Avoid duplicate immediate re-trigger at segment start (e.g. starting inside or bouncing inside hitbox)
          let prevSame = false;
          const hitDist = cumulativeDist + hit.tEntry;
          for (let ei = events.length - 1; ei >= 0; ei--) {
            const ev = events[ei];
            if (hitDist - ev.distance >= BALL_RADIUS * 1.4) break;
            if (ev.enemyId === enemy.id) {
              prevSame = true;
              break;
            }
          }
          if (!prevSame) {
            const wpHit = checkWeakpointHit(curPos, curDir, segLen, enemy);
            segHits.push({ enemy, t: hit.tEntry, point: hit.hitPoint, wpHit });
          }
        }
      }

      segHits.sort((a, b) => a.t - b.t);

      for (const sh of segHits) {
        const { enemy, t, point, wpHit } = sh;
        if (enemy.kind === 'mine') {
          if (!collectedMineIds.has(enemy.id)) {
            collectedMineIds.add(enemy.id);
            currentMines = Math.min(4, currentMines + 1);
            minesCollected++;
            events.push({
              index: ++eventIndex,
              type: 'mine',
              distance: cumulativeDist + t,
              point,
              enemyId: enemy.id,
              enemyKind: 'mine',
              enemyLabel: enemy.label,
              hcwCountAfter: currentHcwWalls.size,
              minesAfter: currentMines,
            });
          }
          continue;
        }

        // Pierce deceleration penalty per enemy
        remainingPowerDistance = Math.max(cumulativeDist + t + 140, remainingPowerDistance - 155);

        const isBook = enemy.kind === 'book';
        const hcwBefore = currentHcwWalls.size;
        const hadMine = currentMines > 0;

        if (enemy.linkable && !linkedEnemySet.has(enemy.id)) {
          linkedEnemySet.add(enemy.id);
          linkedEnemyOrder.push(enemy.id);
        }
        if (enemy.kind === 'eyeball') {
          eyeballTouchedSoFar = true;
        }
        if (enemy.kind === 'boss' || enemy.kind === 'midboss') {
          bossLinkedSoFar = true;
        }

        if (isBook) {
          hitsBook = true;
          if (wpHit) hitsBookWeakpoint = true;
          const score = (hadMine ? 100 : 0) + hcwBefore * 15 + (wpHit ? 20 : 0);
          if (score > bestBookScore) {
            bestBookScore = score;
            bestBookHcwCount = hcwBefore;
            hasMineAtBook = hadMine;
            wallsBeforeBestBook = Array.from(currentHcwWalls);
            damageShareAtBestBook = Math.max(1, linkedEnemySet.size);
            eyeballTouchedBeforeBook = eyeballTouchedSoFar;
            bossLinkedBeforeBook = bossLinkedSoFar;
          }
          if (hadMine) currentMines = Math.max(0, currentMines - 1);
        } else if (enemy.mineBoosted && hadMine) {
          currentMines = Math.max(0, currentMines - 1);
        }

        const wasReset = hasHcw && enemy.resetsHcw && currentHcwWalls.size > 0;
        if (enemy.resetsHcw) {
          currentHcwWalls.clear();
        }

        events.push({
          index: ++eventIndex,
          type: isBook ? 'book_hit' : 'enemy',
          distance: cumulativeDist + t,
          point,
          enemyId: enemy.id,
          enemyKind: enemy.kind,
          enemyLabel: enemy.label,
          weakpointHit: wpHit,
          hcwCountAfter: currentHcwWalls.size,
          minesAfter: currentMines,
          hcwWasReset: wasReset,
        });
      }
    }

    segments.push({
      start: { ...curPos },
      end: { ...segEnd },
      bounceIndex: bounceCount,
      length: segLen,
      startDistance: cumulativeDist,
      endDistance: cumulativeDist + segLen,
      wallHit: wallHit.side,
      hcwLevel: segHcwStart,
    });

    cumulativeDist += segLen;
    lastReflectEnemyId = null;

    // Register wall bounce if we haven't exceeded bounce display cap
    if (bounceCount < maxBounces) {
      wallBounceCount++;
      currentHcwWalls.add(wallHit.side);
      allWallsSet.add(wallHit.side);
      if (wallHit.cornerSecond) {
        currentHcwWalls.add(wallHit.cornerSecond);
        allWallsSet.add(wallHit.cornerSecond);
      }

      events.push({
        index: ++eventIndex,
        type: 'wall',
        distance: cumulativeDist,
        point: { ...segEnd },
        wallSide: wallHit.side,
        wallBounceIndex: wallBounceCount,
        hcwCountAfter: currentHcwWalls.size,
        minesAfter: currentMines,
      });

      // Exact Monster Strike wall reflection (incidence angle === reflection angle)
      if (wallHit.side === 'left' || wallHit.side === 'right') {
        curDir = { x: -curDir.x, y: curDir.y };
      } else {
        curDir = { x: curDir.x, y: -curDir.y };
      }
      if (wallHit.cornerSecond) {
        if (wallHit.cornerSecond === 'left' || wallHit.cornerSecond === 'right') {
          curDir = { x: -curDir.x, y: curDir.y };
        } else {
          curDir = { x: curDir.x, y: -curDir.y };
        }
      }
    }

    curPos = segEnd;
    bounceCount++;
  }

  const effectiveStopDistance = Math.min(cumulativeDist, remainingPowerDistance);
  const finalPosition = samplePositionAlongSegments(segments, effectiveStopDistance, clampedStart);

  // Count non-book, non-eyeball linked targets
  const linkedTargetCount = linkedEnemyOrder.filter((id) => {
    const e = enemies.find((item) => item.id === id);
    return (
      e &&
      e.kind !== 'book' &&
      e.kind !== 'eyeball' &&
      e.kind !== 'puyo' &&
      e.kind !== 'wind' &&
      e.kind !== 'warp'
    );
  }).length;

  const hasBookInStage = enemies.some((e) => e.kind === 'book');
  const hasBossInStage = enemies.some((e) => e.kind === 'boss' || e.kind === 'midboss');
  const hasMobsToClear = enemies.some(
    (e) => e.kind === 'zombie' || e.kind === 'fenrir' || e.kind === 'dogu'
  );
  const nonBossLinkedTargets = linkedEnemyOrder.filter((id) => {
    const e = enemies.find((item) => item.id === id);
    return e && (e.kind === 'zombie' || e.kind === 'fenrir' || e.kind === 'dogu');
  }).length;

  // Verdict computation
  let verdict: RouteEvaluation['verdict'] = 'neutral';
  let verdictLabel = '探索路線';
  let verdictReason = '拖曳彈珠或調整角度以規劃進攻路線。';

  if (hasBookInStage) {
    if (!hitsBook) {
      verdict = 'neutral';
      verdictLabel = '未命中書本';
      verdictReason = '目前軌道尚未經過「書本」，建議調整角度在連結目標後收尾貫穿書本。';
    } else if (!hasMineAtBook) {
      verdict = 'warning';
      verdictLabel = '缺少地雷';
      verdictReason = '命中書本時未持有地雷，無法打出倍率傷害；請先拾取地雷或開啟超掃雷。';
    } else if (eyeballTouchedBeforeBook && hasBossInStage) {
      verdict = 'warning';
      verdictLabel = '誤觸眼球分散';
      verdictReason = `攻擊書本之前先觸碰了眼球，傷害將被均分至 ${damageShareAtBestBook} 體，建議閃避眼球。`;
    } else if (hasBossInStage && !bossLinkedBeforeBook && !(hasMobsToClear && nonBossLinkedTargets >= 2)) {
      verdict = 'warning';
      verdictLabel = '尚未連結首領';
      verdictReason = '命中書本之前未先觸碰首領／中首領，傷害無法透過傷害連結傳導至本體。';
    } else if (hasHcw && bestBookHcwCount < 3) {
      verdict = 'good';
      verdictLabel = `壁面蓄力偏低（${bestBookHcwCount} 面）`;
      verdictReason = `已連結目標並持雷擊中書本，但命中前僅觸碰 ${bestBookHcwCount} 面牆，建議拉角多繞 3～4 面壁。`;
    } else if (linkedTargetCount === 0 && !hasBossInStage) {
      verdict = 'warning';
      verdictLabel = '未先連結小怪';
      verdictReason = '直接命中書本但未先觸碰需同時處理的敵人，請先經過小怪再打書本。';
    } else {
      verdict = 'optimal';
      verdictLabel = hasHcw
        ? `理想路線（${bestBookHcwCount} 面壁・持雷）`
        : `理想連結路線（${linkedTargetCount} 體連結）`;
      verdictReason = hasBossInStage && bossLinkedBeforeBook
        ? `成功先連結本體、閃避眼球並累積 ${bestBookHcwCount} 面壁蓄力後持雷命中書本${hitsBookWeakpoint ? '（貫穿內部弱點）' : ''}。`
        : `成功連結 ${linkedTargetCount} 體目標並持雷貫穿書本${hitsBookWeakpoint ? '內部弱點' : ''}，傷害均分 1/${damageShareAtBestBook}。`;
    }
  } else {
    // Fenrir Stage 3 (no Book, direct mine-boosted equal shave)
    if (linkedTargetCount >= 3 && (superMS || minesCollected >= 2)) {
      verdict = 'optimal';
      verdictLabel = '三體同時削血路線';
      verdictReason = '軌道貫穿全部 3 隻芬里爾，可透過傷害連結平均削血或同時擊破。';
    } else if (linkedTargetCount >= 2) {
      verdict = 'good';
      verdictLabel = `連結 ${linkedTargetCount} 體芬里爾`;
      verdictReason = '可均衡削減複數芬里爾血量，注意避免單體殘血提前擊破導致復活。';
    } else {
      verdict = 'neutral';
      verdictLabel = '調整三體路徑';
      verdictReason = '第 3 關需均勻削血並同時處理 3 隻芬里爾，請嘗試斜角串聯多體。';
    }
  }

  return {
    segments,
    events,
    wallBounceCount,
    totalDistance: cumulativeDist,
    effectiveStopDistance,
    finalPosition,
    linkedEnemyIds: linkedEnemyOrder,
    damageShareCount: hitsBook ? damageShareAtBestBook : Math.max(1, linkedEnemyOrder.length),
    bestBookHcwCount,
    hitsBook,
    hitsBookWeakpoint,
    hasMineAtBook,
    minesCollected,
    minesRemaining: currentMines,
    eyeballTouchedBeforeBook,
    bossLinkedBeforeBook,
    linkedTargetCount,
    wallsBeforeBook: wallsBeforeBestBook,
    allWallsTouched: Array.from(allWallsSet),
    verdict,
    verdictLabel,
    verdictReason,
  };
}

function checkWeakpointHit(origin: Vec2, dir: Vec2, segLen: number, enemy: EnemyEntity): boolean {
  if (!enemy.weakpointRadius) return false;
  const wpCenter: Vec2 = {
    x: enemy.x + (enemy.weakpointOffset?.x ?? 0),
    y: enemy.y + (enemy.weakpointOffset?.y ?? 0),
  };
  const hit = intersectRayCircle(origin, dir, segLen, wpCenter, BALL_RADIUS * 0.72 + enemy.weakpointRadius);
  return hit !== null;
}

export function samplePositionAlongSegments(
  segments: TrajectorySegment[],
  distance: number,
  fallback: Vec2
): Vec2 {
  if (segments.length === 0) return fallback;
  if (distance <= 0) return segments[0].start;

  for (const seg of segments) {
    if (distance <= seg.endDistance || seg === segments[segments.length - 1]) {
      const local = Math.max(0, Math.min(seg.length, distance - seg.startDistance));
      const ratio = seg.length > 0 ? local / seg.length : 0;
      return {
        x: seg.start.x + (seg.end.x - seg.start.x) * ratio,
        y: seg.start.y + (seg.end.y - seg.start.y) * ratio,
      };
    }
  }
  return segments[segments.length - 1].end;
}

export function getWallLabel(side: WallSide): string {
  switch (side) {
    case 'top':
      return '上壁';
    case 'right':
      return '右壁';
    case 'bottom':
      return '下壁';
    case 'left':
      return '左壁';
  }
}

export const ARENA_DIMENSIONS = {
  width: ARENA_WIDTH,
  height: ARENA_HEIGHT,
  ballRadius: BALL_RADIUS,
};

export type AutoSolveWallTarget = 'any' | 3 | 4;
export type AutoSolveMineMode = 'any' | 'require';

export interface AutoSolveParams {
  startPos: Vec2;
  enemies: EnemyEntity[];
  hasHcw: boolean;
  superMS: boolean;
  maxSpeedDistance: number;
  maxBounces: number;
  wallBounds?: WallBounds;
  targetWalls?: AutoSolveWallTarget;
  mineMode?: AutoSolveMineMode;
}

export interface AutoSolvedRoute {
  angleDeg: number;
  hcwWalls: 3 | 4;
  requiredBounces: number;
  bookLabel: string;
  weakpointHit: boolean;
  hasMine: boolean;
  fieldMinesPicked: number;
  cleanFirstBook: boolean;
  eyeballAvoided: boolean;
  distanceToBook: number;
  score: number;
}

function pointToSegmentDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-6) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function eventTouchesDrawnCircle(
  evSegments: TrajectorySegment[],
  enemyMap: Map<string, EnemyEntity>,
  enemyId: string | undefined,
  eventDistance: number
): boolean {
  if (!enemyId) return false;
  const enemy = enemyMap.get(enemyId);
  if (!enemy) return false;

  // Find segment containing this event distance and verify the trajectory centerline touches enemy.radius
  for (const seg of evSegments) {
    if (eventDistance >= seg.startDistance - 1 && eventDistance <= seg.endDistance + 1) {
      const d = pointToSegmentDistance(
        enemy.x,
        enemy.y,
        seg.start.x,
        seg.start.y,
        seg.end.x,
        seg.end.y
      );
      if (d <= enemy.radius) return true;
    }
  }
  return false;
}

function evaluateAngleForBossWallBook(
  angleDeg: number,
  params: AutoSolveParams,
  searchBounces: number,
  enemyMap: Map<string, EnemyEntity>
): AutoSolvedRoute | null {
  const {
    startPos,
    enemies,
    hasHcw,
    superMS,
    maxSpeedDistance,
    wallBounds,
    targetWalls = 'any',
    mineMode = 'any',
  } = params;

  const ev = simulateRoute({
    startPos,
    angleDeg,
    maxBounces: searchBounces,
    shotType: 'pierce',
    superMS,
    maxSpeedDistance,
    enemies,
    hasHcw,
    wallBounds,
  });

  let bossTouched = false;
  let eyeballTouched = false;
  let bookHitsAfterBoss = 0;
  let fieldMinesPicked = 0;
  let lastHcwCount = 0;
  let lastWallBounceIdx = 0;
  let prevMines = superMS ? 4 : 0;

  let bestHit: AutoSolvedRoute | null = null;

  for (const e of ev.events) {
    if (e.type === 'wall') {
      lastWallBounceIdx = e.wallBounceIndex ?? lastWallBounceIdx + 1;
      lastHcwCount = e.hcwCountAfter;
      prevMines = e.minesAfter;
      continue;
    }

    if (e.type === 'mine') {
      if (eventTouchesDrawnCircle(ev.segments, enemyMap, e.enemyId, e.distance)) {
        fieldMinesPicked++;
      }
      lastHcwCount = e.hcwCountAfter;
      prevMines = e.minesAfter;
      continue;
    }

    if (e.type === 'enemy') {
      if (e.enemyKind === 'boss' || e.enemyKind === 'midboss') {
        if (eventTouchesDrawnCircle(ev.segments, enemyMap, e.enemyId, e.distance)) {
          bossTouched = true;
        }
      } else if (e.enemyKind === 'eyeball') {
        eyeballTouched = true;
      }
      lastHcwCount = e.hcwCountAfter;
      prevMines = e.minesAfter;
      continue;
    }

    if (e.type === 'book_hit') {
      const wallsCharged = lastHcwCount;
      const hadMine = prevMines > 0;
      const touchesBookCircle = eventTouchesDrawnCircle(
        ev.segments,
        enemyMap,
        e.enemyId,
        e.distance
      );

      if (bossTouched && touchesBookCircle && (wallsCharged === 3 || wallsCharged === 4)) {
        const matchesWallTarget =
          targetWalls === 'any' || wallsCharged === targetWalls;
        const matchesMineMode =
          mineMode === 'any' || (mineMode === 'require' && fieldMinesPicked > 0);

        if (matchesWallTarget && matchesMineMode) {
          const cleanFirstBook = bookHitsAfterBoss === 0;
          const eyeballAvoided = !eyeballTouched;
          const weakpointHit = Boolean(e.weakpointHit);
          const withinSpeed = e.distance <= maxSpeedDistance * 1.2;

          const score =
            (eyeballAvoided ? 10000 : 0) +
            (hadMine ? 6000 : 0) +
            (wallsCharged === 4 ? 3000 : 1500) +
            (weakpointHit ? 2000 : 0) +
            (withinSpeed ? 1500 : 0) +
            (cleanFirstBook ? 1200 : 0) +
            (mineMode === 'require' ? Math.min(3, fieldMinesPicked) * 400 : 0) -
            lastWallBounceIdx * 240 -
            e.distance * 0.12;

          const candidate: AutoSolvedRoute = {
            angleDeg: normalizeAngle(Number(angleDeg.toFixed(1))),
            hcwWalls: wallsCharged,
            requiredBounces: Math.max(1, lastWallBounceIdx),
            bookLabel: e.enemyLabel ?? '書本',
            weakpointHit,
            hasMine: hadMine,
            fieldMinesPicked,
            cleanFirstBook,
            eyeballAvoided,
            distanceToBook: Math.round(e.distance),
            score,
          };

          if (!bestHit || candidate.score > bestHit.score) {
            bestHit = candidate;
          }
        }
      }

      if (bossTouched) {
        bookHitsAfterBoss++;
      }
      lastHcwCount = e.hcwCountAfter;
      prevMines = e.minesAfter;
    }
  }

  return bestHit;
}

/**
 * Automatically sweeps 0°..360° from the current ball position to find Pierce routes
 * that pierce the Boss/Midboss circle first, then accumulate 3 or 4 wall touches (without
 * resetting on enemies) before striking inside a Book circle.
 */
export function findBossWallBookRoutes(params: AutoSolveParams): AutoSolvedRoute[] {
  const hasBoss = params.enemies.some((e) => e.kind === 'boss' || e.kind === 'midboss');
  const hasBook = params.enemies.some((e) => e.kind === 'book');
  if (!hasBoss || !hasBook) return [];

  const enemyMap = new Map<string, EnemyEntity>(params.enemies.map((e) => [e.id, e]));
  const searchBounces = Math.min(16, Math.max(params.maxBounces, 6));

  // 1. Coarse sweep at 0.25° resolution (1440 angles) so narrow 4-wall windows are never missed
  const coarseHits: AutoSolvedRoute[] = [];
  for (let i = 0; i < 1440; i++) {
    const deg = i * 0.25;
    const hit = evaluateAngleForBossWallBook(deg, params, searchBounces, enemyMap);
    if (hit) coarseHits.push(hit);
  }

  if (coarseHits.length === 0) return [];

  // 2. Group contiguous angles into clusters (within 2.0° & same wall count / book)
  const clusters: AutoSolvedRoute[][] = [];
  for (const hit of coarseHits) {
    const lastCluster = clusters[clusters.length - 1];
    if (
      lastCluster &&
      hit.angleDeg - lastCluster[lastCluster.length - 1].angleDeg <= 2.0 &&
      hit.hcwWalls === lastCluster[0].hcwWalls &&
      hit.bookLabel === lastCluster[0].bookLabel
    ) {
      lastCluster.push(hit);
    } else {
      clusters.push([hit]);
    }
  }

  // Merge wrap-around cluster across 359.5° -> 0°
  if (clusters.length > 1) {
    const first = clusters[0];
    const last = clusters[clusters.length - 1];
    if (
      360 - last[last.length - 1].angleDeg + first[0].angleDeg <= 2.0 &&
      first[0].hcwWalls === last[0].hcwWalls &&
      first[0].bookLabel === last[0].bookLabel
    ) {
      clusters[0] = [...last, ...first];
      clusters.pop();
    }
  }

  // 3. Refine each cluster at exact 0.1° steps and verify at the exact displayed angle
  const refined: AutoSolvedRoute[] = [];
  for (const cluster of clusters) {
    const midIdx = Math.floor(cluster.length / 2);
    const seed = cluster.reduce((acc, item) => (item.score > acc.score ? item : acc), cluster[midIdx]);

    let bestInCluster: AutoSolvedRoute | null = null;
    let bestTieScore = -Infinity;

    const refineSpan = Math.min(3.0, cluster.length * 0.5 + 0.6);
    const steps = Math.round((refineSpan * 2) / 0.1);
    const startDeg = seed.angleDeg - refineSpan;

    for (let s = 0; s <= steps; s++) {
      const deg = normalizeAngle(Number((startDeg + s * 0.1).toFixed(1)));
      const hit = evaluateAngleForBossWallBook(deg, params, searchBounces, enemyMap);
      if (!hit) continue;
      // Slight preference toward cluster center for wider real-game tolerance
      const distFromMid = Math.abs(((deg - cluster[midIdx].angleDeg + 540) % 360) - 180);
      const tieScore = hit.score - distFromMid * 15;
      if (tieScore > bestTieScore) {
        bestTieScore = tieScore;
        bestInCluster = hit;
      }
    }
    if (bestInCluster) {
      refined.push(bestInCluster);
    }
  }

  // 4. Sort descending by quality and deduplicate close angles (< 2.5°)
  refined.sort((a, b) => b.score - a.score);
  const distinct: AutoSolvedRoute[] = [];
  for (const cand of refined) {
    const tooClose = distinct.some((d) => {
      const diff = Math.abs(((cand.angleDeg - d.angleDeg + 540) % 360) - 180);
      return diff < 2.5 && cand.hcwWalls === d.hcwWalls;
    });
    if (!tooClose) {
      distinct.push(cand);
      if (distinct.length >= 10) break;
    }
  }

  return distinct;
}

