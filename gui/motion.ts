// Plays Clawd's SVG (clawd.ts) on a native canvas. The desktop's image loader draws only an
// SVG's still frame, so the few SMIL features clawd.ts uses are evaluated here: at time `t`
// every shape becomes one path in canvas units, transforms and opacity baked in. Pure.

/** One path to draw; colours are #RRGGBBAA. */
export type Shape = { d: string; fill?: string; stroke?: string; width?: number; dash?: number[]; dashOffset?: number }

type Attrs = Record<string, string>
type Node = { tag: string; attrs: Attrs; kids: Node[] }
type Matrix = readonly [number, number, number, number, number, number]
/** An absolute segment: move, line and close, or a cubic. */
type Seg = { c: 'M' | 'L' | 'C' | 'Z'; p: number[] }

const parsed = new Map<string, Node>()
const paths = new Map<string, Seg[]>()

function parse(svg: string): Node {
  const known = parsed.get(svg)
  if (known) return known
  const root: Node = { tag: 'root', attrs: {}, kids: [] }
  const stack = [root]
  for (const m of svg.matchAll(/<(\/?)([a-zA-Z]+)([^>]*?)(\/?)>/g)) {
    if (m[1]) {
      stack.pop()
      continue
    }
    const attrs: Attrs = {}
    for (const a of m[3]!.matchAll(/([\w:-]+)="([^"]*)"/g)) attrs[a[1]!] = a[2]!
    const node: Node = { tag: m[2]!, attrs, kids: [] }
    stack[stack.length - 1]!.kids.push(node)
    if (!m[4]) stack.push(node)
  }
  // shortcut: never evicted, there are only 14 poses x 3 moods x 2 palettes.
  parsed.set(svg, root)
  return root
}

const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
]

function matrixOf(type: string, v: number[]): Matrix {
  const [a = 0, b, c] = v
  if (type === 'translate') return [1, 0, 0, 1, a, b ?? 0]
  if (type === 'scale') return [a, 0, 0, b ?? a, 0, 0]
  const r = (a * Math.PI) / 180
  const turn: Matrix = [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]
  return b === undefined ? turn : mul(mul([1, 0, 0, 1, b, c ?? 0], turn), [1, 0, 0, 1, -b, -(c ?? 0)])
}

const numbers = (text: string): number[] => (text.match(/-?\d*\.?\d+/g) ?? []).map(Number)

function transformOf(text: string): Matrix {
  let m: Matrix = [1, 0, 0, 1, 0, 0]
  for (const t of text.matchAll(/(translate|scale|rotate)\(([^)]*)\)/g)) m = mul(m, matrixOf(t[1]!, numbers(t[2]!)))
  return m
}

/** CSS ease-in-out, cubic-bezier(.42, 0, .58, 1): the only spline clawd.ts uses. */
export function ease(x: number): number {
  let lo = 0
  let hi = 1
  for (let i = 0; i < 20; i++) {
    const s = (lo + hi) / 2
    if (3 * (1 - s) * (1 - s) * s * 0.42 + 3 * (1 - s) * s * s * 0.58 + s * s * s < x) lo = s
    else hi = s
  }
  const s = (lo + hi) / 2
  return 3 * (1 - s) * s * s + s * s * s
}

/** An animation's value at `t`, or null before it begins. */
function valueAt(a: Attrs, t: number): number[] | null {
  const local = t - parseFloat(a.begin ?? '0')
  if (local < 0) return null
  const dur = parseFloat(a.dur!)
  const p = (local % dur) / dur
  const values = a.values!.split(';').map(numbers)
  if (values.length === 1) return values[0]!
  const times = a.keyTimes ? a.keyTimes.split(';').map(Number) : values.map((_, i) => i / (values.length - 1))
  let i = 0
  while (i < times.length - 2 && p >= times[i + 1]!) i++
  const raw = Math.min(1, Math.max(0, (p - times[i]!) / (times[i + 1]! - times[i]! || 1)))
  const k = a.calcMode === 'spline' ? ease(raw) : raw
  return values[i]!.map((v, n) => v + (values[i + 1]![n]! - v) * k)
}

/** An SVG elliptical arc as cubics (the W3C endpoint-to-centre conversion). */
function arc(x1: number, y1: number, rx: number, ry: number, rotation: number, large: number, sweep: number, x2: number, y2: number): Seg[] {
  if ((x1 === x2 && y1 === y2) || !rx || !ry) return [{ c: 'L', p: [x2, y2] }]
  const phi = (rotation * Math.PI) / 180
  const cos = Math.cos(phi)
  const sin = Math.sin(phi)
  const dx = (x1 - x2) / 2
  const dy = (y1 - y2) / 2
  const x = cos * dx + sin * dy
  const y = -sin * dx + cos * dy
  const grow = Math.sqrt(Math.max(1, (x * x) / (rx * rx) + (y * y) / (ry * ry)))
  rx *= grow
  ry *= grow
  const den = rx * rx * y * y + ry * ry * x * x
  const f = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rx * rx * ry * ry - den) / den))
  const cx = (f * rx * y) / ry
  const cy = (-f * ry * x) / rx
  const from = Math.atan2((y - cy) / ry, (x - cx) / rx)
  let span = Math.atan2((-y - cy) / ry, (-x - cx) / rx) - from
  if (sweep && span < 0) span += 2 * Math.PI
  if (!sweep && span > 0) span -= 2 * Math.PI
  const n = Math.ceil(Math.abs(span) / (Math.PI / 2) - 1e-9)
  const step = span / n
  const h = (4 / 3) * Math.tan(step / 4)
  const mx = (x1 + x2) / 2
  const my = (y1 + y2) / 2
  const at = (u: number, v: number) => [mx + cos * (cx + rx * u) - sin * (cy + ry * v), my + sin * (cx + rx * u) + cos * (cy + ry * v)]
  const out: Seg[] = []
  for (let i = 0; i < n; i++) {
    const a = from + step * i
    const b = a + step
    out.push({ c: 'C', p: [...at(Math.cos(a) - h * Math.sin(a), Math.sin(a) + h * Math.cos(a)), ...at(Math.cos(b) + h * Math.sin(b), Math.sin(b) - h * Math.cos(b)), ...at(Math.cos(b), Math.sin(b))] })
  }
  return out
}

const ARGS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, Q: 4, C: 6, A: 7, Z: 0 }

/** Path data as absolute moves, lines and cubics. */
export function segments(d: string): Seg[] {
  const known = paths.get(d)
  if (known) return known
  const out: Seg[] = []
  let x = 0
  let y = 0
  let sx = 0
  let sy = 0
  for (const m of d.matchAll(/([a-zA-Z])([^a-zA-Z]*)/g)) {
    let cmd = m[1]!
    const args = numbers(m[2]!)
    const size = ARGS[cmd.toUpperCase()]
    if (size === undefined) throw new Error(`Unsupported path command ${cmd}`)
    for (let i = 0; i === 0 || i < args.length; i += size) {
      const rel = cmd !== cmd.toUpperCase()
      const v = args.slice(i, i + size)
      const X = (n: number) => v[n]! + (rel ? x : 0)
      const Y = (n: number) => v[n]! + (rel ? y : 0)
      const up = cmd.toUpperCase()
      if (up === 'Z') {
        out.push({ c: 'Z', p: [] })
        x = sx
        y = sy
        break
      }
      if (up === 'M' || up === 'L') out.push({ c: up, p: [X(0), Y(1)] })
      else if (up === 'H') out.push({ c: 'L', p: [X(0), y] })
      else if (up === 'V') out.push({ c: 'L', p: [x, Y(0)] })
      else if (up === 'C') out.push({ c: 'C', p: [X(0), Y(1), X(2), Y(3), X(4), Y(5)] })
      else if (up === 'Q') {
        const [qx, qy, ex, ey] = [X(0), Y(1), X(2), Y(3)]
        out.push({ c: 'C', p: [x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), ex + (2 / 3) * (qx - ex), ey + (2 / 3) * (qy - ey), ex, ey] })
      } else out.push(...arc(x, y, v[0]!, v[1]!, v[2]!, v[3]!, v[4]!, X(5), Y(6)))
      const p = out[out.length - 1]!.p
      x = p[p.length - 2]!
      y = p[p.length - 1]!
      if (up === 'M') {
        sx = x
        sy = y
        cmd = rel ? 'l' : 'L'
      }
    }
  }
  if (paths.size > 500) paths.clear()
  paths.set(d, out)
  return out
}

/** A shape element as path data. */
function outline(tag: string, a: Attrs): string | null {
  const n = (name: string) => parseFloat(a[name] ?? '0')
  if (tag === 'path') return a.d ?? null
  if (tag === 'circle' || tag === 'ellipse') {
    const rx = tag === 'circle' ? n('r') : n('rx')
    const ry = tag === 'circle' ? rx : n('ry')
    return `M${n('cx') - rx} ${n('cy')}a${rx} ${ry} 0 1 1 ${2 * rx} 0a${rx} ${ry} 0 1 1 ${-2 * rx} 0Z`
  }
  if (tag !== 'rect') return null
  const [x, y, w, h] = [n('x'), n('y'), n('width'), n('height')]
  const r = Math.min(n('rx'), w / 2, h / 2)
  if (!r) return `M${x} ${y}h${w}v${h}h${-w}Z`
  return `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}Z`
}

const round = (n: number) => Math.round(n * 1000) / 1000

function place(d: string, m: Matrix): string {
  return segments(d)
    .map(s => {
      const out: number[] = []
      for (let i = 0; i < s.p.length; i += 2) out.push(round(m[0] * s.p[i]! + m[2] * s.p[i + 1]! + m[4]), round(m[1] * s.p[i]! + m[3] * s.p[i + 1]! + m[5]))
      return s.c + out.join(' ')
    })
    .join('')
}

const paint = (color: string | undefined, alpha: number): string | undefined =>
  !color || color === 'none' || alpha <= 0.004 ? undefined : color + Math.round(Math.min(1, alpha) * 255).toString(16).padStart(2, '0')

/** Every shape of `svg` at `t` seconds, in units of its viewBox moved to the origin. */
export function frame(svg: string, t: number, alpha = 1): Shape[] {
  const root = parse(svg).kids[0]!
  const [vx = 0, vy = 0] = numbers(root.attrs.viewBox ?? '')
  const shapes: Shape[] = []
  const walk = (node: Node, m: Matrix, inherited: number): void => {
    const a = { ...node.attrs }
    if (a.transform) m = mul(m, transformOf(a.transform))
    for (const k of node.kids) {
      if (k.tag !== 'animate' && k.tag !== 'animateTransform') continue
      const v = valueAt(k.attrs, t)
      if (!v) continue
      if (k.tag === 'animate') a[k.attrs.attributeName!] = String(v[0])
      else m = mul(m, matrixOf(k.attrs.type!, v))
    }
    const opacity = inherited * parseFloat(a.opacity ?? '1')
    if (opacity <= 0.004) return
    const d = outline(node.tag, a)
    if (d) {
      const fill = paint(a.fill, opacity * parseFloat(a['fill-opacity'] ?? '1'))
      const stroke = paint(a.stroke, opacity)
      if (fill || stroke) {
        const scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]))
        shapes.push({
          d: place(d, m),
          ...(fill ? { fill } : {}),
          ...(stroke ? { stroke, width: round(parseFloat(a['stroke-width'] ?? '1') * scale) } : {}),
          ...(stroke && a['stroke-dasharray'] ? { dash: [parseFloat(a['stroke-dasharray']), parseFloat(a['stroke-dasharray'])], dashOffset: parseFloat(a['stroke-dashoffset'] ?? '0') } : {}),
        })
      }
    }
    for (const k of node.kids) walk(k, m, opacity)
  }
  walk({ ...root, attrs: {} }, [1, 0, 0, 1, -vx, -vy], alpha)
  return shapes
}