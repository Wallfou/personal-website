/**
 * A text-art pond: a small boat wanders around on its own while a ripple
 * simulation spreads its wake across the water. Everything is drawn as
 * characters on a white page, so denser characters read as darker ink.
 *
 * Positions are in CSS pixels from the top-left of the drawing area; y grows
 * downward and headings are measured the same way.
 */

export type Rng = () => number;

/** Boat characters, ordered from least to most ink. None of them are used
 * for water, so the boat never blends into its own wake. */
const BOAT_INK = ":;+*xo#%@";
/** Water characters, by how far the surface is displaced. */
const WATER_GLYPHS = " .-~=";
const WATER_STEPS = [0.018, 0.035, 0.065, 0.11]; // displacement where each glyph after " " starts

// boat size and handling
const BOAT_LENGTH = 64;
const BOAT_BEAM = 24;
const CRUISE_SPEED = 70; // px per second
const MAX_TURN = 0.8; // rad per second when cruising
const ESCAPE_TURN = 2.2; // rad per second when steering away from an edge
const ARRIVE_RADIUS = 60;
const WAYPOINT_TIMEOUT = 14; // seconds before giving up on a waypoint

// water: one simulation cell per character column and two per text row,
// which makes the cells roughly square so ripples spread as circles
const SUB_ROWS = 2;
const WAVE_SPEED_SQ = 0.07; // (cells per step)^2; slower than the boat, so the wake forms a V
const DAMPING = 0.024; // fraction of wave motion lost per step
// pull back toward a flat surface, so the water always settles at rest level
const SETTLE = 0.004;
const BOAT_PRESSURE = 0.024; // how hard the hull pushes the water each step
const EDGE_FADE = 0.12; // ripples fade out over this share of the area near its edges

// sub-samples per character cell when drawing the boat, for smooth edges
const SAMPLE_X = 2;
const SAMPLE_Y = 4;

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * How much ink a point on the boat gets, or 0 if it's off the boat.
 * (lx, ly) is relative to the boat's center: lx forward, ly to the side.
 */
function boatInk(lx: number, ly: number): number {
  const t = (lx + BOAT_LENGTH / 2) / BOAT_LENGTH; // 0 at the stern, 1 at the bow
  if (t < 0 || t > 1) return 0;
  // straight sides with a slightly rounded stern, curving in to a pointed bow
  const half =
    (BOAT_BEAM / 2) *
    (t < 0.55 ? 1 - 0.18 * Math.pow(1 - t / 0.55, 2) : Math.sqrt(Math.max(0, 1 - Math.pow((t - 0.55) / 0.45, 2))));
  const side = Math.abs(ly);
  if (side > half) return 0;

  // dark outline around the hull
  if (side > half - 2.2 || t < 0.05) return 0.95;
  // cabin, with a darker windshield across its front
  if (lx > -0.2 * BOAT_LENGTH && lx < 0.1 * BOAT_LENGTH && side < BOAT_BEAM * 0.28) {
    return lx > 0.05 * BOAT_LENGTH ? 0.9 : 0.7;
  }
  return 0.38; // open deck
}

export class Pond {
  readonly cols: number;
  readonly rows: number;
  private readonly charWidth: number;
  private readonly lineHeight: number;
  private readonly simW: number;
  private readonly simH: number;
  private readonly cellH: number;
  private height: Float32Array;
  private previous: Float32Array;
  private readonly boatInkCells: Float32Array;
  private readonly line: Uint8Array;
  private readonly decoder = new TextDecoder();
  private readonly rng: Rng;

  boat = { x: 0, y: 0, heading: 0, speed: CRUISE_SPEED, targetX: 0, targetY: 0, targetAge: Infinity };
  private time = 0;

  constructor(cols: number, rows: number, charWidth: number, lineHeight: number, rng: Rng = Math.random) {
    this.cols = cols;
    this.rows = rows;
    this.charWidth = charWidth;
    this.lineHeight = lineHeight;
    this.simW = cols;
    this.simH = rows * SUB_ROWS;
    this.cellH = lineHeight / SUB_ROWS;
    this.height = new Float32Array(this.simW * this.simH);
    this.previous = new Float32Array(this.simW * this.simH);
    this.boatInkCells = new Float32Array(cols * rows);
    this.line = new Uint8Array(cols);
    this.rng = rng;

    this.boat.x = this.width / 2;
    this.boat.y = this.heightPx / 2;
    this.boat.heading = rng() * Math.PI * 2;
  }

  get width() {
    return this.cols * this.charWidth;
  }

  get heightPx() {
    return this.rows * this.lineHeight;
  }

  /** Moves the boat to the same relative spot in a resized pond. */
  carryBoatFrom(old: Pond) {
    this.boat = { ...old.boat };
    const sx = this.width / old.width;
    const sy = this.heightPx / old.heightPx;
    this.boat.x *= sx;
    this.boat.y *= sy;
    this.boat.targetX *= sx;
    this.boat.targetY *= sy;
  }

  /**
   * The region the boat wanders in: the middle of the pond, inset from the
   * edges by at least enough room for the hull to turn back without leaving.
   * In a very short pond the region collapses to a line through the middle.
   */
  private bounds() {
    const marginX = Math.min(Math.max(110, Math.min(this.width * 0.15, 160)), this.width / 2);
    const marginY = Math.min(Math.max(90, Math.min(this.heightPx * 0.22, 110)), this.heightPx / 2);
    return {
      left: marginX,
      right: this.width - marginX,
      top: marginY,
      bottom: this.heightPx - marginY,
    };
  }

  private pickWaypoint() {
    const b = this.bounds();
    const cx = (b.left + b.right) / 2;
    const cy = (b.top + b.bottom) / 2;
    const rx = (b.right - b.left) / 2;
    const ry = (b.bottom - b.top) / 2;
    // a random point in the oval, far enough away to make a real trip
    let best = { x: cx, y: cy, d: -1 };
    for (let i = 0; i < 12; i++) {
      const a = this.rng() * Math.PI * 2;
      const r = Math.sqrt(this.rng());
      const x = cx + Math.cos(a) * r * rx;
      const y = cy + Math.sin(a) * r * ry;
      const d = Math.hypot(x - this.boat.x, y - this.boat.y);
      if (d > best.d) best = { x, y, d };
      if (d > Math.min(rx, ry) * 1.1) break;
    }
    this.boat.targetX = best.x;
    this.boat.targetY = best.y;
    this.boat.targetAge = 0;
  }

  private moveBoat(dt: number) {
    const boat = this.boat;
    boat.targetAge += dt;
    if (
      boat.targetAge > WAYPOINT_TIMEOUT ||
      Math.hypot(boat.targetX - boat.x, boat.targetY - boat.y) < ARRIVE_RADIUS
    ) {
      this.pickWaypoint();
    }

    let desired = Math.atan2(boat.targetY - boat.y, boat.targetX - boat.x);
    let maxTurn = MAX_TURN;
    // look ahead; if the boat is about to leave its region, head back to the middle
    const b = this.bounds();
    const aheadX = boat.x + Math.cos(boat.heading) * boat.speed * 1.2;
    const aheadY = boat.y + Math.sin(boat.heading) * boat.speed * 1.2;
    if (aheadX < b.left || aheadX > b.right || aheadY < b.top || aheadY > b.bottom) {
      desired = Math.atan2(this.heightPx / 2 - boat.y, this.width / 2 - boat.x);
      maxTurn = ESCAPE_TURN;
    }

    const delta = wrapAngle(desired - boat.heading);
    // a slow, wandering drift so even straight runs meander a little
    const meander = 0.22 * Math.sin(this.time * 0.41) * Math.sin(this.time * 0.13 + 1.7);
    boat.heading = wrapAngle(boat.heading + (clamp(delta * 1.2, -maxTurn, maxTurn) + meander) * dt);

    // ease off in tight turns, then pick the speed back up
    const goal = CRUISE_SPEED * (1 - 0.35 * Math.min(1, Math.abs(delta) / 1.5));
    boat.speed += (goal - boat.speed) * Math.min(1, dt * 1.5);
    boat.x += Math.cos(boat.heading) * boat.speed * dt;
    boat.y += Math.sin(boat.heading) * boat.speed * dt;
  }

  /**
   * Pushes water along the hull: a crest builds at the bow and a trough at
   * the stern. The pushes net out to zero, so the pond's level never drifts.
   */
  private disturbWater() {
    const { x, y, heading } = this.boat;
    const c = Math.cos(heading);
    const s = Math.sin(heading);
    for (const [along, weight] of [
      [-0.45, -1],
      [-0.25, -0.5],
      [0.25, 0.5],
      [0.45, 1],
    ]) {
      const px = x + c * along * BOAT_LENGTH;
      const py = y + s * along * BOAT_LENGTH;
      const i = Math.floor(px / this.charWidth);
      const j = Math.floor(py / this.cellH);
      if (i < 1 || i >= this.simW - 1 || j < 1 || j >= this.simH - 1) continue;
      this.height[j * this.simW + i] -= BOAT_PRESSURE * weight;
    }
  }

  /** One step of the ripple simulation (a damped wave equation on the grid). */
  private stepWater() {
    const w = this.simW;
    const h = this.height;
    const p = this.previous;
    for (let j = 1; j < this.simH - 1; j++) {
      for (let i = 1; i < w - 1; i++) {
        const k = j * w + i;
        const lap = h[k - 1] + h[k + 1] + h[k - w] + h[k + w] - 4 * h[k];
        // write the next height over the previous one, then swap the buffers
        p[k] = h[k] + (h[k] - p[k]) * (1 - DAMPING) + WAVE_SPEED_SQ * lap - SETTLE * h[k];
      }
    }
    this.previous = h;
    this.height = p;
  }

  /** Advances the boat and the water by one frame (the water runs one step per frame). */
  step(dt: number) {
    this.time += dt;
    this.moveBoat(dt);
    this.disturbWater();
    this.stepWater();
  }

  /** Draws the boat into per-cell ink, averaging sub-samples for smooth edges. */
  private drawBoat() {
    const ink = this.boatInkCells;
    ink.fill(0);
    const { x, y, heading } = this.boat;
    const c = Math.cos(heading);
    const s = Math.sin(heading);
    const reach = BOAT_LENGTH / 2 + 2;
    const c0 = Math.max(0, Math.floor((x - reach) / this.charWidth));
    const c1 = Math.min(this.cols - 1, Math.floor((x + reach) / this.charWidth));
    const r0 = Math.max(0, Math.floor((y - reach) / this.lineHeight));
    const r1 = Math.min(this.rows - 1, Math.floor((y + reach) / this.lineHeight));
    for (let r = r0; r <= r1; r++) {
      for (let col = c0; col <= c1; col++) {
        let sum = 0;
        for (let sj = 0; sj < SAMPLE_Y; sj++) {
          for (let si = 0; si < SAMPLE_X; si++) {
            const dx = (col + (si + 0.5) / SAMPLE_X) * this.charWidth - x;
            const dy = (r + (sj + 0.5) / SAMPLE_Y) * this.lineHeight - y;
            sum += boatInk(dx * c + dy * s, -dx * s + dy * c);
          }
        }
        ink[r * this.cols + col] = sum / (SAMPLE_X * SAMPLE_Y);
      }
    }
  }

  toString() {
    this.drawBoat();
    const fadeX = this.cols * EDGE_FADE;
    const fadeY = this.rows * EDGE_FADE;
    const lines: string[] = [];
    for (let r = 0; r < this.rows; r++) {
      const fy = clamp(Math.min(r + 0.5, this.rows - r - 0.5) / fadeY, 0, 1);
      for (let col = 0; col < this.cols; col++) {
        const boat = this.boatInkCells[r * this.cols + col];
        if (boat > 0.02) {
          this.line[col] = BOAT_INK.charCodeAt(Math.min(BOAT_INK.length - 1, Math.floor(boat * BOAT_INK.length)));
          continue;
        }
        // the deepest displacement among the cell's sub-rows decides its glyph
        let v = 0;
        for (let sr = 0; sr < SUB_ROWS; sr++) {
          const d = Math.abs(this.height[(r * SUB_ROWS + sr) * this.simW + col]);
          if (d > v) v = d;
        }
        const fx = clamp(Math.min(col + 0.5, this.cols - col - 0.5) / fadeX, 0, 1);
        v *= fx * fy;
        let g = 0;
        while (g < WATER_STEPS.length && v >= WATER_STEPS[g]) g++;
        this.line[col] = WATER_GLYPHS.charCodeAt(g);
      }
      lines.push(this.decoder.decode(this.line));
    }
    return lines.join("\n");
  }
}
