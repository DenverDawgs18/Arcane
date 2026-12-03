// One Euro filter (Casiez et al. 2012): low jitter when slow, low lag when fast.

function alpha(cutoff: number, dt: number): number {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
}

export class OneEuroFilter {
  private x: number | null = null;
  private dx = 0;
  private lastT = 0;

  constructor(
    public minCutoff = 1.0,
    public beta = 0.01,
    public dCutoff = 1.0,
  ) {}

  reset(): void {
    this.x = null;
    this.dx = 0;
  }

  get value(): number {
    return this.x ?? 0;
  }

  /** @param t timestamp in seconds */
  filter(value: number, t: number): number {
    if (this.x === null) {
      this.x = value;
      this.dx = 0;
      this.lastT = t;
      return value;
    }
    let dt = t - this.lastT;
    if (dt <= 0) dt = 1 / 120; // duplicate timestamps: assume a tiny step rather than divide by zero
    this.lastT = t;
    const rawDx = (value - this.x) / dt;
    this.dx += alpha(this.dCutoff, dt) * (rawDx - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += alpha(cutoff, dt) * (value - this.x);
    return this.x;
  }
}

export class OneEuroFilter2D {
  readonly fx: OneEuroFilter;
  readonly fy: OneEuroFilter;
  constructor(minCutoff = 1.0, beta = 0.01, dCutoff = 1.0) {
    this.fx = new OneEuroFilter(minCutoff, beta, dCutoff);
    this.fy = new OneEuroFilter(minCutoff, beta, dCutoff);
  }
  setParams(minCutoff: number, beta: number): void {
    this.fx.minCutoff = this.fy.minCutoff = minCutoff;
    this.fx.beta = this.fy.beta = beta;
  }
  reset(): void {
    this.fx.reset();
    this.fy.reset();
  }
  filter(x: number, y: number, t: number, out: { x: number; y: number }): void {
    out.x = this.fx.filter(x, t);
    out.y = this.fy.filter(y, t);
  }
}
