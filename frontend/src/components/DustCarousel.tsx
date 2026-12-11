/* eslint-disable */
// Dust Carousel — Originkit (Adapted for DLink 8 Core Pillars)

"use client"

import { useEffect, useMemo, useRef } from "react"
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent } from "react"

const REF_W = 728
const REF_H = 754

const CARD_W = 296
const CARD_H = 372

const TEX_W = 1024
const TEX_H = 1280
const LOD_BIAS = "-0.5"
const TILT_CAM = 1400
const NOISE_SIZE = 256

const DUST_X = 156
const DUST_Y = 196
const DUST_COUNT = DUST_X * DUST_Y

const DRAG_OMEGA = 34
const SNAP_OMEGA = 9.5
const STEP = 1 / 120

const CARD_FONT = '"Inter", -apple-system, "Helvetica Neue", Arial, sans-serif'
const FOCUS_RING = "[data-carousel-root],[data-carousel-root]:focus,[data-carousel-root]:focus-visible,[data-carousel-root]:active,[data-carousel-root] canvas{outline:none!important;box-shadow:none!important;border:none!important}"

export interface CarouselPlacement {
    x?: number
    y?: number
    angle?: number
    tilt?: number
}

const DEFAULT_PLACEMENT = { x: 0, y: 0, angle: 0, tilt: 0 }
const DEFAULT_DUST = { size: 2.3, density: 5.5, reach: 5.2, fan: 5 }
const DEFAULT_ADVANCED = {
    pitch: 540,
    depthPower: 1.45,
    speckle: 0.2,
    fadeOut: 1.35,
}

type Advanced = Partial<typeof DEFAULT_ADVANCED>

export interface CardImage {
    image?: unknown
    offsetY?: number
}

export interface DustCarouselProps {
    images?: Array<CardImage | string>
    background?: string
    spacing?: number
    cardWidth?: number
    cardHeight?: number
    radius?: number
    placement?: CarouselPlacement
    sideDepth?: number
    dissolve?: number
    ragged?: number
    dust?: Partial<typeof DEFAULT_DUST>
    autoplay?: boolean
    delay?: number
    dragSensitivity?: number
    scrollSensitivity?: number
    advanced?: Advanced
    style?: CSSProperties
}

function imageOf(item: CardImage | string | null | undefined): string {
    if (!item) return ""
    if (typeof item === "string") return item
    const inner = (item as CardImage).image ?? item
    if (typeof inner === "string") return inner
    const src = (inner as { src?: unknown }).src
    return typeof src === "string" ? src : ""
}

function offsetOf(item: CardImage | string | null | undefined): number {
    if (!item || typeof item === "string") return 0
    const v = (item as CardImage).offsetY
    return typeof v === "number" ? v : 0
}

type Blob = readonly [number, number, number, number, number, number, number, number]

interface FeatureCard {
    index: string
    pillar: string
    subtitle: string
    description: readonly [string, string, string]
    foot: string
    badge: string
    base: readonly [number, number, number]
    blobs: readonly Blob[]
    mark: "feed" | "communities" | "spaces" | "chat" | "study" | "discover" | "profile" | "control"
}

// 8 Major DLink Pillars — Monochrome Noir & Silver Palette
const DLINK_FEATURES: readonly FeatureCard[] = [
    {
        index: "01",
        pillar: "DLink Feed",
        subtitle: "Campus Timeline",
        description: [
            "Real-time campus discussions, polls,",
            "and trending student perspectives—filtered",
            "by Trending, Latest, and Opinions.",
        ],
        foot: "Moderated · Zero Spam",
        badge: "Core",
        base: [18, 18, 20],
        blobs: [
            [240, 60, 140, 120, 75, 75, 82, 0.45],
            [40, 320, 150, 110, 45, 45, 50, 0.55],
        ],
        mark: "feed",
    },
    {
        index: "02",
        pillar: "DLink Communities",
        subtitle: "Hostels, Clubs & Depts",
        description: [
            "Dedicated spaces for Vedavati, Ganga,",
            "CSE, and student groups with organized",
            "channels for Mess, Events & Lost/Found.",
        ],
        foot: "Public & Verified Private",
        badge: "Heart of DLink",
        base: [22, 22, 25],
        blobs: [
            [60, 70, 140, 130, 85, 85, 92, 0.42],
            [250, 310, 140, 120, 50, 50, 56, 0.5],
        ],
        mark: "communities",
    },
    {
        index: "03",
        pillar: "DLink Spaces",
        subtitle: "Live Audio Rooms",
        description: [
            "Host and join live campus audio rooms",
            "for placement prep, senior AMAs, and",
            "open debates with raise-hand controls.",
        ],
        foot: "Instant & Scheduled",
        badge: "Live Audio",
        base: [16, 16, 18],
        blobs: [
            [150, 180, 150, 140, 90, 90, 98, 0.38],
            [260, 340, 120, 100, 40, 40, 45, 0.5],
        ],
        mark: "spaces",
    },
    {
        index: "04",
        pillar: "DLink Chat",
        subtitle: "Private & Group DMs",
        description: [
            "Fast student-to-student messaging and",
            "real-time community chats with message",
            "requests and privacy controls built in.",
        ],
        foot: "Spam-Protected Inbox",
        badge: "Messaging",
        base: [20, 20, 22],
        blobs: [
            [230, 90, 130, 120, 80, 80, 88, 0.42],
            [50, 300, 140, 120, 42, 42, 46, 0.52],
        ],
        mark: "chat",
    },
    {
        index: "05",
        pillar: "DLink Study",
        subtitle: "Academic Doubt Hub",
        description: [
            "Post semester doubts, upvote verified",
            "peer solutions, mark accepted answers,",
            "and access shared course PDF notes.",
        ],
        foot: "Semester-Filtered",
        badge: "Academics",
        base: [24, 24, 27],
        blobs: [
            [70, 80, 145, 120, 88, 88, 95, 0.4],
            [240, 320, 135, 110, 48, 48, 52, 0.5],
        ],
        mark: "study",
    },
    {
        index: "06",
        pillar: "DLink Discover",
        subtitle: "Explore Campus",
        description: [
            "Discover active communities, trending",
            "campus conversations, academic calendar",
            "events, and DLink Lounge highlights.",
        ],
        foot: "Curated for SRM AP",
        badge: "Explore",
        base: [17, 17, 19],
        blobs: [
            [150, 100, 150, 120, 82, 82, 90, 0.4],
            [60, 330, 140, 110, 44, 44, 48, 0.52],
        ],
        mark: "discover",
    },
    {
        index: "07",
        pillar: "DLink Profile",
        subtitle: "Custom & Safe Identity",
        description: [
            "Express yourself with a custom display",
            "name or post anonymously—while your",
            "real registration stays strictly private.",
        ],
        foot: "3 Posting Modes",
        badge: "Privacy First",
        base: [21, 21, 24],
        blobs: [
            [240, 110, 140, 130, 86, 86, 94, 0.42],
            [50, 310, 140, 110, 45, 45, 50, 0.5],
        ],
        mark: "profile",
    },
    {
        index: "08",
        pillar: "DLink Control",
        subtitle: "3-Slip Moderation",
        description: [
            "Fair, student-first campus governance",
            "with human report review, Pink Slip",
            "warnings, and accountable safety.",
        ],
        foot: "Verified Students Only",
        badge: "Governance",
        base: [19, 19, 21],
        blobs: [
            [80, 90, 140, 120, 84, 84, 92, 0.42],
            [230, 320, 145, 115, 46, 46, 50, 0.52],
        ],
        mark: "control",
    },
]

const GAUSS_STOPS = [0, 0.3, 0.6, 0.9, 1.2, 1.5, 1.8, 2.1, 2.4, 2.8, 3.2]

function fillBlob(ctx: CanvasRenderingContext2D, b: Blob): void {
    const [cx, cy, sx, sy, r, g, b2, a] = b
    ctx.save()
    ctx.translate(cx, cy)
    ctx.scale(sx, sy)
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 3.2)
    for (const t of GAUSS_STOPS) {
        const al = t >= 3.2 ? 0 : a * Math.exp(-0.5 * t * t)
        grad.addColorStop(t / 3.2, `rgba(${r},${g},${b2},${al.toFixed(4)})`)
    }
    ctx.fillStyle = grad
    ctx.fillRect(-3.2, -3.2, 6.4, 6.4)
    ctx.restore()
}

function setSpacing(ctx: CanvasRenderingContext2D, value: string): void {
    const c = ctx as CanvasRenderingContext2D & { letterSpacing?: string }
    if ("letterSpacing" in c) c.letterSpacing = value
}

function roundBox(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, radius: number): void {
    const r = Math.min(radius, w / 2, h / 2)
    ctx.beginPath()
    ctx.moveTo(x + r, y)
    ctx.arcTo(x + w, y, x + w, y + h, r)
    ctx.arcTo(x + w, y + h, x, y + h, r)
    ctx.arcTo(x, y + h, x, y, r)
    ctx.arcTo(x, y, x + w, y, r)
    ctx.closePath()
}

function drawFeatureGraphic(ctx: CanvasRenderingContext2D, mark: FeatureCard["mark"]): void {
    ctx.save()
    ctx.strokeStyle = "rgba(255,255,255,0.22)"
    ctx.fillStyle = "rgba(255,255,255,0.08)"
    ctx.lineWidth = 1.4

    if (mark === "feed") {
        // Minimal feed bars & pulse
        for (let i = 0; i < 3; i++) {
            const y = 148 + i * 24
            roundBox(ctx, 24, y, 248, 16, 6)
            ctx.fill()
            ctx.fillStyle = i === 0 ? "rgba(255,255,255,0.75)" : "rgba(255,255,255,0.3)"
            roundBox(ctx, 32, y + 5, i === 0 ? 130 : 95, 6, 3)
            ctx.fill()
            ctx.fillStyle = "rgba(255,255,255,0.08)"
        }
    } else if (mark === "communities") {
        // Overlapping community nodes
        const circles = [[108, 180, 26], [148, 180, 30], [188, 180, 26]]
        circles.forEach(([cx, cy, r], idx) => {
            ctx.beginPath()
            ctx.arc(cx, cy, r, 0, Math.PI * 2)
            ctx.fillStyle = idx === 1 ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.06)"
            ctx.fill()
            ctx.stroke()
        })
    } else if (mark === "spaces") {
        // Audio equalizer bars
        const heights = [18, 36, 54, 28, 62, 44, 24, 50, 32, 16]
        heights.forEach((h, i) => {
            const x = 68 + i * 17
            const y = 182 - h / 2
            ctx.fillStyle = i === 4 ? "rgba(255,255,255,0.9)" : "rgba(255,255,255,0.35)"
            roundBox(ctx, x, y, 6, h, 3)
            ctx.fill()
        })
    } else if (mark === "chat") {
        // Two sleek chat bubbles
        roundBox(ctx, 28, 148, 165, 26, 12)
        ctx.fillStyle = "rgba(255,255,255,0.14)"
        ctx.fill()
        roundBox(ctx, 102, 184, 165, 26, 12)
        ctx.fillStyle = "rgba(255,255,255,0.85)"
        ctx.fill()
    } else if (mark === "study") {
        // Stacked study sheets with checkmark badge
        roundBox(ctx, 48, 146, 200, 64, 10)
        ctx.fill()
        ctx.stroke()
        ctx.fillStyle = "rgba(255,255,255,0.85)"
        roundBox(ctx, 64, 162, 90, 7, 3.5)
        ctx.fill()
        ctx.fillStyle = "rgba(255,255,255,0.32)"
        roundBox(ctx, 64, 178, 145, 6, 3)
        ctx.fill()
    } else if (mark === "discover") {
        // Concentric radar / compass rings
        ;[20, 36, 52].forEach((r, i) => {
            ctx.beginPath()
            ctx.arc(148, 180, r, 0, Math.PI * 2)
            ctx.strokeStyle = `rgba(255,255,255,${0.45 - i * 0.12})`
            ctx.stroke()
        })
        ctx.beginPath()
        ctx.arc(148, 180, 5, 0, Math.PI * 2)
        ctx.fillStyle = "#FFFFFF"
        ctx.fill()
    } else if (mark === "profile") {
        // Masked dual identity card
        roundBox(ctx, 44, 148, 208, 62, 12)
        ctx.fill()
        ctx.beginPath()
        ctx.arc(76, 179, 16, 0, Math.PI * 2)
        ctx.fillStyle = "rgba(255,255,255,0.85)"
        ctx.fill()
        roundBox(ctx, 104, 169, 92, 8, 4)
        ctx.fill()
        ctx.fillStyle = "rgba(255,255,255,0.3)"
        roundBox(ctx, 104, 183, 64, 6, 3)
        ctx.fill()
    } else if (mark === "control") {
        // 3-Slip horizontal step indicators
        for (let i = 0; i < 3; i++) {
            const x = 44 + i * 72
            roundBox(ctx, x, 162, 62, 34, 8)
            ctx.fillStyle = i === 0 ? "rgba(255,255,255,0.85)" : "rgba(255,255,255,0.12)"
            ctx.fill()
        }
    }
    ctx.restore()
}

/** Paints one DLink feature card into TEX_W × TEX_H canvas. */
function paintFeatureCard(
    ctx: CanvasRenderingContext2D,
    card: FeatureCard,
    w: number,
    h: number,
    family: string
): void {
    const sx = TEX_W / w
    const sy = TEX_H / h
    const ox = (w - CARD_W) / 2
    const oy = (h - CARD_H) / 2

    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = "source-over"
    ctx.fillStyle = `rgb(${card.base[0]},${card.base[1]},${card.base[2]})`
    ctx.fillRect(0, 0, TEX_W, TEX_H)
    ctx.setTransform(sx, 0, 0, sy, 0, 0)

    ctx.save()
    ctx.scale(w / CARD_W, h / CARD_H)
    for (const blob of card.blobs) fillBlob(ctx, blob)
    ctx.restore()

    // Subtle crisp border inside card
    ctx.save()
    ctx.strokeStyle = "rgba(255,255,255,0.16)"
    ctx.lineWidth = 1.2
    roundBox(ctx, 1, 1, w - 2, h - 2, 16)
    ctx.stroke()
    ctx.restore()

    // Top Index & Badge
    ctx.textBaseline = "alphabetic"
    ctx.textAlign = "left"
    ctx.font = `600 11px ${family}`
    setSpacing(ctx, "0.08em")
    ctx.fillStyle = "rgba(255,255,255,0.45)"
    ctx.fillText(`PILLAR ${card.index}`, 24, 38)

    ctx.font = `500 10px ${family}`
    setSpacing(ctx, "0.02em")
    const badgeW = ctx.measureText(card.badge).width + 16
    const bx = w - 24 - badgeW
    ctx.fillStyle = "rgba(255,255,255,0.1)"
    roundBox(ctx, bx, 24, badgeW, 20, 10)
    ctx.fill()
    ctx.fillStyle = "rgba(255,255,255,0.88)"
    ctx.fillText(card.badge, bx + 8, 37.5)

    // Main Pillar Title
    ctx.font = `700 26px ${family}`
    setSpacing(ctx, "-0.03em")
    ctx.fillStyle = "#FFFFFF"
    ctx.fillText(card.pillar, 24, 78)

    // Subtitle
    ctx.font = `500 13.5px ${family}`
    setSpacing(ctx, "-0.01em")
    ctx.fillStyle = "rgba(255,255,255,0.55)"
    ctx.fillText(card.subtitle, 24, 100)

    // Center minimalist UI graphic
    ctx.save()
    ctx.translate(ox, oy)
    drawFeatureGraphic(ctx, card.mark)
    ctx.restore()

    // Description lines
    ctx.font = `400 12.5px ${family}`
    setSpacing(ctx, "-0.01em")
    ctx.fillStyle = "rgba(255,255,255,0.78)"
    card.description.forEach((line, i) => {
        ctx.fillText(line, 24, h - 88 + i * 18)
    })

    // Bottom Divider & Footer Tag
    ctx.strokeStyle = "rgba(255,255,255,0.1)"
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(24, h - 38)
    ctx.lineTo(w - 24, h - 38)
    ctx.stroke()

    ctx.font = `500 11px ${family}`
    setSpacing(ctx, "0.02em")
    ctx.fillStyle = "rgba(255,255,255,0.48)"
    ctx.fillText(card.foot, 24, h - 18)

    setSpacing(ctx, "0px")
    ctx.setTransform(1, 0, 0, 1, 0, 0)
}

const VS_HEAD = `#version 300 es
precision highp float;
precision highp int;
uniform vec2 uView;
uniform vec2 uCentre;
uniform vec4 uPlace;
uniform vec2 uShift;
vec4 toClip(vec2 p) {
    vec2 q = vec2(uPlace.x * p.x - uPlace.y * p.y, uPlace.y * p.x + uPlace.x * p.y);
    float w = 1.0 - q.y * uPlace.z / ${TILT_CAM.toFixed(1)};
    q.y *= uPlace.w;
    vec2 o = uCentre + uShift;
    return vec4(2.0 * (q.x + o.x * w) / uView.x - w, w - 2.0 * (q.y + o.y * w) / uView.y, 0.0, w);
}
`

const FS_HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DArray;
uniform sampler2DArray uTex;
uniform float uLayer;
uniform vec4 uCrop;
uniform vec2 uSize;
uniform float uRadius;
uniform float uAlpha;
out vec4 outColor;
float rrect(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + r;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
vec2 cropUv(vec2 uv) { return uCrop.xy + uv * uCrop.zw; }
float cardCover(vec2 uv) {
    float d = rrect((uv - 0.5) * uSize, uSize * 0.5, uRadius);
    float w = max(length(vec2(dFdx(d), dFdy(d))), 1e-4);
    return clamp(-d / w, 0.0, 1.0);
}
`

const CLOUD = `
uniform sampler2D uNoise;
float vnoise(vec2 c) {
    vec2 i = floor(c), f = c - i;
    f = f * f * (3.0 - 2.0 * f);
    return textureLod(uNoise, (i + f + 0.5) / ${NOISE_SIZE.toFixed(1)}, 0.0).r;
}
float cloud(vec2 p) {
    return 0.62 * vnoise(p * 0.028) + 0.38 * vnoise(p * 0.071 + 19.0);
}
`

const DUST_BODY_VS = VS_HEAD + `
in vec2 aP;
uniform vec2 uSize;
uniform vec4 uFlat;
out vec2 vUv;
void main() {
    vUv = aP + 0.5;
    gl_Position = toClip(aP * uSize * uFlat.y + vec2(uFlat.x, 0.0));
}
`

const DUST_BODY_FS = FS_HEAD + CLOUD + `
in vec2 vUv;
uniform vec4 uFront;
void main() {
    float cover = cardCover(vUv);
    if (cover <= 0.0) discard;
    float q = uFront.x > 0.0 ? vUv.x : 1.0 - vUv.x;
    float gone = q + uFront.z * (cloud(vUv * uSize + uLayer * 41.0) - 0.5) - uFront.y;
    ivec2 cell = ivec2(vUv * vec2(${DUST_X}.0, ${DUST_Y}.0));
    int id = cell.y * ${DUST_X} + cell.x;
    float speck = texelFetch(uNoise, ivec2(id & 255, (id >> 8) & 255), 0).g;
    if (gone + uFront.w * (speck - 0.5) > 0.0) discard;
    vec3 col = texture(uTex, vec3(cropUv(vUv), uLayer), ${LOD_BIAS}).rgb;
    float a = cover * uAlpha;
    outColor = vec4(col * a, a);
}
`

const DUST_VS = VS_HEAD + `
precision highp sampler2DArray;
uniform sampler2DArray uTex;
uniform float uLayer;
uniform vec4 uCrop;
uniform vec2 uSize;
uniform vec4 uFlat;
uniform vec4 uFront;
uniform vec4 uDust;
uniform float uThin;
uniform float uDust2;
uniform float uAlpha;
out vec3 vCol;
out float vA;
` + CLOUD + `
void main() {
    int id = gl_VertexID;
    int ix = id % ${DUST_X};
    int iy = id / ${DUST_X};
    vec4 r = texelFetch(uNoise, ivec2(id & 255, (id >> 8) & 255), 0);
    vec2 uv = (vec2(ix, iy) + 0.25 + 0.5 * r.xy) / vec2(${DUST_X}.0, ${DUST_Y}.0);
    float q = uFront.x > 0.0 ? uv.x : 1.0 - uv.x;
    float gone = q + uFront.z * (cloud(uv * uSize + uLayer * 41.0) - 0.5) - uFront.y;
    gone += uFront.w * (r.g - 0.5);
    if (gone < 0.0 || r.b < gone * uThin || r.a > uDust.w) {
        gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
        gl_PointSize = 0.0;
        vCol = vec3(0.0);
        vA = 0.0;
        return;
    }
    float g = max(gone, 0.0);
    float side = uFront.x > 0.0 ? 1.0 : -1.0;
    vec2 s = (uv - 0.5) * uSize;
    float fan = (uv.y - 0.5) * g * uDust.y + (r.g - 0.5) * g * 0.42;
    vec2 p = s + vec2(side * g * uDust.x * (0.6 + 0.8 * r.r), fan * uSize.y);
    gl_Position = toClip(p * uFlat.y + vec2(uFlat.x, 0.0));
    gl_PointSize = uDust.z;
    vCol = textureLod(uTex, vec3(uCrop.xy + uv * uCrop.zw, uLayer), 1.0).rgb;
    float away = 1.0 - smoothstep(0.3, uDust2, g);
    vA = mix(0.96, 0.34 + 0.56 * r.a, smoothstep(0.0, 0.38, g)) * away * uAlpha;
}
`

const DUST_FS = `#version 300 es
precision highp float;
in vec3 vCol;
in float vA;
out vec4 outColor;
void main() {
    vec2 c = gl_PointCoord - 0.5;
    float a = vA * clamp((0.5 - length(c)) * 3.2, 0.0, 1.0);
    if (a <= 0.003) discard;
    outColor = vec4(vCol * a, a);
}
`

type Uniforms = Record<string, WebGLUniformLocation | null>

interface Prog {
    id: WebGLProgram
    loc: Uniforms
    last: Record<string, Float64Array>
}

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
    const s = gl.createShader(type)
    if (!s) return null
    gl.shaderSource(s, src)
    gl.compileShader(s)
    return s
}

function makeProgram(
    gl: WebGL2RenderingContext,
    vs: string,
    fs: string,
    defines: string,
    attribs: string[]
): Prog | null {
    const inject = (src: string) => src.replace("precision highp float;", `precision highp float;\n${defines}`)
    const v = compile(gl, gl.VERTEX_SHADER, inject(vs))
    const f = compile(gl, gl.FRAGMENT_SHADER, inject(fs))
    const id = gl.createProgram()
    if (!v || !f || !id) return null
    gl.attachShader(id, v)
    gl.attachShader(id, f)
    attribs.forEach((a, i) => gl.bindAttribLocation(id, i, a))
    gl.linkProgram(id)
    if (!gl.getProgramParameter(id, gl.LINK_STATUS)) return null
    gl.deleteShader(v)
    gl.deleteShader(f)
    return { id, loc: {}, last: {} }
}

function slot(gl: WebGL2RenderingContext, p: Prog, name: string): Float64Array {
    let s = p.last[name]
    if (!s) {
        p.loc[name] = gl.getUniformLocation(p.id, name)
        s = p.last[name] = new Float64Array(4).fill(NaN)
    }
    return s
}

function set1(gl: WebGL2RenderingContext, p: Prog, name: string, a: number): void {
    const s = slot(gl, p, name)
    if (s[0] === a) return
    s[0] = a
    gl.uniform1f(p.loc[name], a)
}

function set2(gl: WebGL2RenderingContext, p: Prog, name: string, a: number, b: number): void {
    const s = slot(gl, p, name)
    if (s[0] === a && s[1] === b) return
    s[0] = a
    s[1] = b
    gl.uniform2f(p.loc[name], a, b)
}

function set4(gl: WebGL2RenderingContext, p: Prog, name: string, a: number, b: number, c: number, d: number): void {
    const s = slot(gl, p, name)
    if (s[0] === a && s[1] === b && s[2] === c && s[3] === d) return
    s[0] = a
    s[1] = b
    s[2] = c
    s[3] = d
    gl.uniform4f(p.loc[name], a, b, c, d)
}

function seti(gl: WebGL2RenderingContext, p: Prog, name: string, a: number): void {
    const s = slot(gl, p, name)
    if (s[0] === a) return
    s[0] = a
    gl.uniform1i(p.loc[name], a)
}

function parseColour(input: string): [number, number, number, number] {
    if (typeof document === "undefined") return [0.04, 0.04, 0.04, 1]
    const c = document.createElement("canvas").getContext("2d")
    if (!c) return [0.04, 0.04, 0.04, 1]
    c.fillStyle = "#000"
    c.fillStyle = input
    c.fillRect(0, 0, 1, 1)
    const d = c.getImageData(0, 0, 1, 1).data
    return [d[0] / 255, d[1] / 255, d[2] / 255, d[3] / 255]
}

const FONT_SHEET = "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap"

function whenFontReady(): Promise<void> {
    if (typeof document === "undefined" || !document.fonts) return Promise.resolve()
    const sheet = () =>
        new Promise<void>((resolve) => {
            let link = document.querySelector<HTMLLinkElement>(`link[href="${FONT_SHEET}"]`)
            if (link && (link as HTMLLinkElement & { dataset: DOMStringMap }).dataset.ready) return resolve()
            if (!link) {
                link = document.createElement("link")
                link.rel = "stylesheet"
                link.href = FONT_SHEET
                document.head.appendChild(link)
            }
            const held = link
            const done = () => {
                held.dataset.ready = "1"
                resolve()
            }
            held.addEventListener("load", done, { once: true })
            held.addEventListener("error", () => resolve(), { once: true })
        })
    const load = async () => {
        await sheet()
        await Promise.all([document.fonts.load("700 26px Inter"), document.fonts.load("400 13px Inter")])
    }
    const timeout = new Promise<void>((r) => window.setTimeout(r, 1500))
    return Promise.race([load().catch(() => undefined), timeout]).then(() => undefined)
}

function mulberry(seed: number): () => number {
    let a = seed >>> 0
    return () => {
        a = (a + 0x6d2b79f5) >>> 0
        let t = Math.imul(a ^ (a >>> 15), 1 | a)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

function clamp01(v: number): number {
    return v < 0 ? 0 : v > 1 ? 1 : v
}

function flatScale(a: number, depth: number, power: number): number {
    return a <= 1 ? 1 - depth * Math.pow(a, power) : 1 - depth - 0.1 * (a - 1)
}

function flatReach(a: number, depth: number, power: number): number {
    if (a <= 1) return a - (depth * Math.pow(a, power + 1)) / (power + 1)
    const one = 1 - depth / (power + 1)
    const t = a - 1
    return one + (1 - depth) * t - 0.05 * t * t
}

function sideFall(v: number): number {
    return v <= 5 ? 0.339 * (v / 5) : 0.339 + 0.161 * ((v - 5) / 5)
}

function resolveFx(
    sideDepth: number,
    dissolve: number,
    ragged: number,
    dust: Partial<typeof DEFAULT_DUST> | undefined,
    advanced: Advanced | undefined
) {
    const d = { ...DEFAULT_DUST, ...dust }
    const adv = { ...DEFAULT_ADVANCED, ...advanced }
    return {
        depth: sideFall(sideDepth),
        depthPower: adv.depthPower,
        pitch: adv.pitch,
        dissolve: dissolve / 5,
        ragged: 0.55 * (ragged / 5),
        size: d.size,
        keep: Math.min(1, d.density / 5),
        thin: d.density > 5 ? Math.pow(5 / d.density, 2.4) : 1,
        strength: 1 + 0.5 * Math.max(0, d.density - 5) / 5,
        reach: 260 * (d.reach / 5),
        fan: 0.62 * (d.fan / 5),
        speckle: adv.speckle,
        fadeOut: Math.max(adv.fadeOut, 0.4),
    }
}

type Fx = ReturnType<typeof resolveFx>

interface LiveProps {
    cards: number
    spacing: number
    cardWidth: number
    cardHeight: number
    radius: number
    placement: Required<CarouselPlacement>
    dragSensitivity: number
    scrollSensitivity: number
    autoplay: boolean
    delay: number
    offsets: number[]
    bg: [number, number, number, number]
    fx: Fx
}

export default function DustCarousel({
    images = [],
    background = "transparent",
    spacing = 1.1,
    cardWidth = 340,
    cardHeight = 430,
    radius = 18,
    placement,
    sideDepth = 5,
    dissolve = 5,
    ragged = 5,
    dust,
    autoplay = true,
    delay = 3,
    dragSensitivity = 5,
    scrollSensitivity = 5,
    advanced,
    style,
}: DustCarouselProps) {
    const rootRef = useRef<HTMLDivElement>(null)
    const canvasRef = useRef<HTMLCanvasElement>(null)
    const wakeRef = useRef<() => void>(() => undefined)

    const place = { ...DEFAULT_PLACEMENT, ...placement }
    const urls = images.map(imageOf).filter(Boolean)
    const offsets = images.filter((i) => imageOf(i)).map(offsetOf)
    const urlKey = urls.join("\n")
    const count = urls.length || DLINK_FEATURES.length
    const bg = useMemo(() => parseColour(background), [background])
    const fx = resolveFx(sideDepth, dissolve, ragged, dust, advanced)

    const live = useRef<LiveProps | null>(null)
    live.current = {
        cards: count,
        spacing,
        cardWidth,
        cardHeight,
        radius,
        placement: place,
        dragSensitivity,
        scrollSensitivity,
        autoplay,
        delay,
        offsets,
        bg,
        fx,
    }

    const liveKey = JSON.stringify([count, spacing, cardWidth, cardHeight, radius, place, offsets, bg, fx])
    useEffect(() => wakeRef.current(), [liveKey])

    const paintRef = useRef<{ urlKey: string; w: number; h: number } | null>(null)
    paintRef.current = { urlKey, w: cardWidth, h: cardHeight }
    const repaintRef = useRef<() => void>(() => undefined)
    useEffect(() => repaintRef.current(), [urlKey, cardWidth, cardHeight])

    useEffect(() => {
        const canvasEl = canvasRef.current
        const rootEl = rootRef.current
        if (!canvasEl || !rootEl) return
        const canvas: HTMLCanvasElement = canvasEl
        const root: HTMLDivElement = rootEl

        const glOrNull = canvas.getContext("webgl2", {
            alpha: true,
            premultipliedAlpha: true,
            antialias: false,
            depth: false,
            stencil: false,
            powerPreference: "low-power",
            preserveDrawingBuffer: false,
        })
        if (!glOrNull) return
        const gl = glOrNull

        const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")
        const stillMotion = () => !!reduced?.matches

        let pos = 0
        let vel = 0
        let target = 0
        let dragging = false
        let dragStartX = 0
        let dragStartY = 0
        let dragStartPos = 0
        let dragNowX = 0
        let dragNowY = 0
        let dragScale = 1
        let downAt = 0
        let restedAt = performance.now()
        let lastInput = 0
        let lastWheel = 0
        let wheelActive = false
        let visible = true
        let hidden = document.hidden
        let viewW = 1
        let viewH = 1
        let cssK = 1
        let cssW = 1
        let cssH = 1
        let shown = 1
        let pendingSize = true
        let lost = false

        let tex: WebGLTexture | null = null
        let progs: Record<string, Prog | null> = {}
        let noise: WebGLTexture | null = null
        let quadVao: WebGLVertexArrayObject | null = null
        let dustVao: WebGLVertexArrayObject | null = null

        const layerReady: boolean[] = []
        const imageAspect: number[] = []

        const scratch = document.createElement("canvas")
        scratch.width = TEX_W
        scratch.height = TEX_H
        const scratchCtx = scratch.getContext("2d", { willReadFrequently: true })

        function buildGL(): boolean {
            gl.disable(gl.DEPTH_TEST)
            gl.disable(gl.CULL_FACE)
            gl.enable(gl.BLEND)
            gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
            gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)

            progs = {
                dustBody: makeProgram(gl, DUST_BODY_VS, DUST_BODY_FS, "", ["aP"]),
                dust: makeProgram(gl, DUST_VS, DUST_FS, "", []),
            }
            if (Object.values(progs).some((p) => !p)) return false

            quadVao = gl.createVertexArray()
            gl.bindVertexArray(quadVao)
            gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]), gl.STATIC_DRAW)
            gl.enableVertexAttribArray(0)
            gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)

            dustVao = gl.createVertexArray()

            noise = gl.createTexture()
            gl.bindTexture(gl.TEXTURE_2D, noise)
            const rnd = mulberry(4242)
            const px = new Uint8Array(NOISE_SIZE * NOISE_SIZE * 4)
            for (let i = 0; i < px.length; i++) px[i] = Math.floor(rnd() * 256)
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, NOISE_SIZE, NOISE_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, px)
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT)

            gl.bindVertexArray(null)
            allocateCards()
            return true
        }

        let layers = 0
        function allocateCards(): void {
            const want = Math.max(1, live.current?.cards ?? DLINK_FEATURES.length)
            if (tex) gl.deleteTexture(tex)
            tex = gl.createTexture()
            layers = want
            gl.activeTexture(gl.TEXTURE0)
            gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex)
            const levels = Math.floor(Math.log2(Math.max(TEX_W, TEX_H))) + 1
            gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels, gl.RGBA8, TEX_W, TEX_H, want)
            gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
            gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
            gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
            gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
            const aniso = gl.getExtension("EXT_texture_filter_anisotropic")
            if (aniso) gl.texParameterf(gl.TEXTURE_2D_ARRAY, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8)
            layerReady.length = 0
            for (let i = 0; i < want; i++) layerReady.push(false)
        }

        function upload(source: TexImageSource, layer: number, width: number, height: number): void {
            gl.activeTexture(gl.TEXTURE0)
            gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex)
            gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, width, height, 1, gl.RGBA, gl.UNSIGNED_BYTE, source)
            gl.generateMipmap(gl.TEXTURE_2D_ARRAY)
            layerReady[layer] = true
        }

        let paintQueue: number[] = []
        let paintedKey = ""
        let fontReady = false
        const imageCache = new Map<string, HTMLImageElement>()

        function queueAll(): void {
            const cur = paintRef.current
            const props = live.current
            if (!cur || !props) return
            const n = cur.urlKey ? cur.urlKey.split("\n").length : DLINK_FEATURES.length
            if (n !== layers) allocateCards()
            paintedKey = `${cur.urlKey}|${cur.w}|${cur.h}`
            paintQueue = []
            const start = ((Math.round(pos) % n) + n) % n
            for (let i = 0; i < n; i++) {
                const a = Math.ceil(i / 2) * (i % 2 ? 1 : -1)
                paintQueue.push(((start + a) % n + n) % n)
            }
            wake()
        }

        function paintNext(): void {
            const cur = paintRef.current
            if (!cur || !scratchCtx) return
            const layer = paintQueue.shift()
            if (layer === undefined) return
            if (cur.urlKey) {
                const url = cur.urlKey.split("\n")[layer]
                const cached = imageCache.get(url)
                const blit = (img: HTMLImageElement) => {
                    if (lost || !tex || layer >= layers) return
                    imageAspect[layer] = img.naturalWidth / Math.max(1, img.naturalHeight)
                    scratchCtx.setTransform(1, 0, 0, 1, 0, 0)
                    scratchCtx.clearRect(0, 0, TEX_W, TEX_H)
                    scratchCtx.drawImage(img, 0, 0, TEX_W, TEX_H)
                    upload(scratch, layer, TEX_W, TEX_H)
                    wake()
                }
                if (cached?.complete && cached.naturalWidth) {
                    blit(cached)
                } else {
                    const img = cached ?? new window.Image()
                    if (!cached) {
                        img.crossOrigin = "anonymous"
                        imageCache.set(url, img)
                        img.src = url
                    }
                    img.addEventListener("load", () => blit(img), { once: true })
                }
            } else {
                imageAspect[layer] = 0
                paintFeatureCard(scratchCtx, DLINK_FEATURES[layer % DLINK_FEATURES.length], cur.w, cur.h, CARD_FONT)
                upload(scratch, layer, TEX_W, TEX_H)
            }
        }

        function measure(): void {
            const cw = root.clientWidth
            const ch = root.clientHeight
            if (cw < 1 || ch < 1) return
            cssW = cw
            cssH = ch
            cssK = Math.min(cw / REF_W, ch / REF_H)
            const r = root.getBoundingClientRect()
            const ratio = r.width / cw
            const next = Math.min(2, Math.max(1, ratio))
            if (Math.abs(next - shown) / shown > 0.05) shown = next
            pendingSize = true
            wake()
        }

        const QUALITY = [1, 0.85, 0.72, 0.6]
        const DUST_LEVELS = [1, 0.8, 0.6, 0.45]
        let quality = 0

        function applySize(): void {
            pendingSize = false
            let pr = Math.max(2, Math.min(window.devicePixelRatio || 1, 2) * shown) * QUALITY[quality]
            const cap = 4.2e6
            const area = cssW * cssH * pr * pr
            if (area > cap) pr *= Math.sqrt(cap / area)
            const bw = Math.max(1, Math.round(cssW * pr))
            const bh = Math.max(1, Math.round(cssH * pr))
            if (canvas.width !== bw || canvas.height !== bh) {
                canvas.width = bw
                canvas.height = bh
            }
            gl.viewport(0, 0, bw, bh)
            viewW = cssW / cssK
            viewH = cssH / cssK
        }

        function bindCommon(p: Prog, props: LiveProps, cw: number, ch: number): void {
            gl.useProgram(p.id)
            const pl = props.placement
            const ang = (pl.angle * Math.PI) / 180
            const tilt = (pl.tilt * Math.PI) / 180
            set2(gl, p, "uView", viewW, viewH)
            set2(gl, p, "uCentre", viewW / 2, viewH / 2)
            set4(gl, p, "uPlace", Math.cos(ang), Math.sin(ang), Math.sin(tilt), Math.cos(tilt))
            set2(gl, p, "uShift", (pl.x / 100) * viewW, (pl.y / 100) * viewH)
            set2(gl, p, "uSize", cw, ch)
            set1(gl, p, "uRadius", Math.min(props.radius, Math.min(cw, ch) / 2))
        }

        function bindCard(p: Prog, layer: number, cw: number, ch: number, props: LiveProps): void {
            set1(gl, p, "uLayer", layer)
            const na = imageAspect[layer] || 0
            if (!na) {
                set4(gl, p, "uCrop", 0, 0, 1, 1)
                return
            }
            const box = cw / ch
            let sx = 1
            let sy = 1
            if (na > box) sx = box / na
            else sy = na / box
            const off = props.offsets[layer] ?? 0
            const oy = (1 - sy) * (0.5 - (off / 250) * 0.5)
            set4(gl, p, "uCrop", (1 - sx) / 2, oy, sx, sy)
        }

        function bindTex(p: Prog): void {
            seti(gl, p, "uTex", 0)
            gl.activeTexture(gl.TEXTURE1)
            gl.bindTexture(gl.TEXTURE_2D, noise)
            gl.activeTexture(gl.TEXTURE0)
            seti(gl, p, "uNoise", 1)
        }

        function drawScene(props: LiveProps): void {
            const fx = props.fx
            const cw = props.cardWidth
            const ch = props.cardHeight
            const sp = props.spacing / 5
            const n = Math.max(1, layers)
            const spread = Math.max(1, viewW / REF_W)
            const base = Math.round(pos)
            const gap = Math.max(0, fx.pitch - CARD_W) * sp * spread
            const bodyP = progs.dustBody as Prog
            const dotP = progs.dust as Prog
            const pixel = canvas.width / viewW
            const dotSize = Math.max(1, fx.size * pixel)
            for (let a = 2; a >= 0; a--) {
                for (let s = -1; s <= 1; s += 2) {
                    if (a === 0 && s > 0) continue
                    const i = base + a * s
                    const d = i - pos
                    const ad = Math.abs(d)
                    if (ad > 2.2) continue
                    const layer = ((i % n) + n) % n
                    if (!layerReady[layer]) continue
                    const sc = flatScale(ad, fx.depth, fx.depthPower)
                    const cx = Math.sign(d) * cw * flatReach(ad, fx.depth, fx.depthPower) + gap * d * sc
                    const reachIn = Math.pow(ad * fx.dissolve, 0.5)
                    const front = 1.46 - 1.48 * Math.min(reachIn, 1.3)
                    const side = d >= 0 ? 1 : -1

                    bindCommon(bodyP, props, cw, ch)
                    bindTex(bodyP)
                    set1(gl, bodyP, "uAlpha", 1)
                    bindCard(bodyP, layer, cw, ch, props)
                    set4(gl, bodyP, "uFlat", cx, sc, 0, 0)
                    set4(gl, bodyP, "uFront", side, front, fx.ragged, fx.speckle)
                    gl.bindVertexArray(quadVao)
                    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)

                    if (ad < 0.012 || fx.keep <= 0) continue
                    bindCommon(dotP, props, cw, ch)
                    bindTex(dotP)
                    bindCard(dotP, layer, cw, ch, props)
                    set4(gl, dotP, "uFlat", cx, sc, 0, 0)
                    set4(gl, dotP, "uFront", side, front, fx.ragged, fx.speckle)
                    const settled = clamp01((ad - 0.3) / 0.7)
                    set1(gl, dotP, "uThin", (0.5 + 0.6 * settled) * fx.thin)
                    set1(gl, dotP, "uDust2", fx.fadeOut)
                    set1(gl, dotP, "uAlpha", Math.min(1, (1 - 0.3 * settled) * fx.strength))
                    set4(gl, dotP, "uDust", fx.reach, fx.fan, dotSize, DUST_LEVELS[quality] * fx.keep)
                    gl.bindVertexArray(dustVao)
                    gl.drawArrays(gl.POINTS, 0, DUST_COUNT)
                }
            }
        }

        let raf = 0
        let running = false
        let lastTick = 0
        let lastMotion = 0
        let carry = 0
        let dirty = true

        const gaps = new Float64Array(9)
        let gapAt = 0
        let gapN = 0
        let tick = 0
        let every = 1
        let bench = 0
        let slowSince = 0
        let probeAt = 0
        let probeBase = 0
        let bannedUntil = 0
        let banLength = 30000
        let quickSince = 0
        let climbedAt = 0
        let drawnAt = 0
        const medianScratch = new Float64Array(9)

        function median(): number {
            const c = Math.min(gapN, gaps.length)
            if (!c) return 16.7
            const tmp = medianScratch
            for (let i = 0; i < c; i++) tmp[i] = gaps[i]
            for (let i = 1; i < c; i++) {
                const v = tmp[i]
                let j = i - 1
                while (j >= 0 && tmp[j] > v) {
                    tmp[j + 1] = tmp[j]
                    j--
                }
                tmp[j + 1] = v
            }
            return tmp[c >> 1]
        }

        function ladder(now: number, gap: number): void {
            const late = gap > Math.min(every * bench, 33.4) * 1.3
            if (probeAt && now > probeAt) {
                if (gap > probeBase * 0.87 && quality > 0) {
                    quality -= 1
                    pendingSize = true
                    bannedUntil = now + 30000
                }
                probeAt = 0
                slowSince = 0
                return
            }
            if (!late) {
                slowSince = 0
                if (!quickSince) quickSince = now
                if (quality > 0 && now > bannedUntil && now - quickSince > 4000) {
                    quality -= 1
                    pendingSize = true
                    quickSince = 0
                    climbedAt = now
                }
                return
            }
            quickSince = 0
            if (now < bannedUntil || quality >= QUALITY.length - 1) return
            if (!slowSince) slowSince = now
            if (now - slowSince > 500 && !probeAt) {
                if (climbedAt && now - climbedAt < 3000) {
                    bannedUntil = now + banLength
                    banLength *= 2
                }
                probeBase = gap
                quality += 1
                pendingSize = true
                probeAt = now + 1500
            }
        }

        function dragPosition(props: LiveProps): number {
            const ang = (props.placement.angle * Math.PI) / 180
            const along = (dragNowX - dragStartX) * Math.cos(ang) + (dragNowY - dragStartY) * Math.sin(ang)
            return dragStartPos - along * dragScale * (props.dragSensitivity / 5)
        }

        function stepMotion(dt: number, props: LiveProps): boolean {
            if (stillMotion()) {
                pos = dragging ? dragPosition(props) : target
                vel = 0
                return dragging
            }
            carry = Math.min(carry + dt, 0.1)
            const follow = dragging ? DRAG_OMEGA : SNAP_OMEGA
            while (carry >= STEP) {
                carry -= STEP
                if (dragging) target = dragPosition(props)
                const force = follow * follow * (target - pos) - 2 * follow * vel
                vel += force * STEP
                pos += vel * STEP
            }
            if (!dragging && !wheelActive && Math.abs(target - pos) < 4e-4 && Math.abs(vel) < 4e-3) {
                if (pos !== target || vel !== 0) restedAt = performance.now()
                pos = target
                vel = 0
                return false
            }
            return true
        }

        function frame(now: number): void {
            raf = 0
            if (!running) return
            const props = live.current
            if (!props || lost || !visible || hidden) {
                running = false
                return
            }
            raf = requestAnimationFrame(frame)

            const rawGap = lastTick ? now - lastTick : 16.7
            lastTick = now
            if (rawGap > 0 && rawGap < 250) {
                gaps[gapAt] = rawGap
                gapAt = (gapAt + 1) % gaps.length
                gapN++
            }
            const period = median()
            if (!bench || period < bench) bench = period
            bench += (period - bench) * 0.02
            const x = 16.7 / Math.max(bench, 1)
            if (x < every - 0.1 || x >= every + 1.1) every = Math.max(1, Math.floor(x + 0.1))
            tick = (tick + 1) % every
            const onBeat = tick === 0

            const dt = lastMotion ? Math.min((now - lastMotion) / 1000, 0.05) : 1 / 60
            lastMotion = now

            if (wheelActive && now - lastWheel > 140) {
                wheelActive = false
                target = Math.round(target)
            }

            const active = stepMotion(dt, props)
            const painting = paintQueue.length > 0

            if (painting) {
                paintNext()
                dirty = true
            }

            const due = dirty || pendingSize || active
            if ((active ? onBeat : true) && due) {
                if (pendingSize) applySize()
                gl.clearColor(0, 0, 0, 0)
                gl.clear(gl.COLOR_BUFFER_BIT)
                drawScene(props)

                dirty = false
                if (active && drawnAt) ladder(now, now - drawnAt)
                drawnAt = now
            }

            if (!active && !painting && !dirty && !pendingSize) {
                running = false
                lastMotion = 0
                drawnAt = 0
                cancelAnimationFrame(raf)
                raf = 0
            }
        }

        function wake(): void {
            dirty = true
            if (running || lost || !visible || hidden) return
            running = true
            lastTick = 0
            if (!raf) raf = requestAnimationFrame(frame)
        }
        wakeRef.current = wake

        const onDown = (e: PointerEvent) => {
            if (e.button !== 0) return
            const props = live.current
            if (!props) return
            if (e.pointerType === "mouse") e.preventDefault()
            const r = root.getBoundingClientRect()
            const worldPerPx = viewW / Math.max(1, r.width)
            dragScale = worldPerPx / 300
            dragging = true
            downAt = performance.now()
            lastInput = downAt
            dragStartX = dragNowX = e.clientX
            dragStartY = dragNowY = e.clientY
            dragStartPos = pos
            target = pos
            root.setPointerCapture?.(e.pointerId)
            root.focus({ preventScroll: true })
            root.style.cursor = "grabbing"
            wake()
        }
        const onMove = (e: PointerEvent) => {
            if (!dragging) return
            if (e.pointerType === "mouse" && e.buttons === 0) {
                onUp()
                return
            }
            dragNowX = e.clientX
            dragNowY = e.clientY
            wake()
        }
        const noNativeDrag = (e: Event) => e.preventDefault()
        const clickAlong = (clientX: number, clientY: number, props: LiveProps): number => {
            const r = root.getBoundingClientRect()
            const k = viewW / Math.max(1, r.width)
            const pl = props.placement
            const px = (clientX - r.left) * k - viewW / 2 - (pl.x / 100) * viewW
            const py = (clientY - r.top) * k - viewH / 2 - (pl.y / 100) * viewH
            const ang = (pl.angle * Math.PI) / 180
            return px * Math.cos(ang) + py * Math.sin(ang)
        }
        const onUp = (e?: Event) => {
            if (!dragging) return
            dragging = false
            root.style.cursor = "grab"
            const props = live.current
            const moved = Math.hypot(dragNowX - dragStartX, dragNowY - dragStartY)
            if (props && e?.type === "pointerup" && moved < 6 && performance.now() - downAt < 500) {
                const pe = e as PointerEvent
                const along = clickAlong(pe.clientX, pe.clientY, props)
                const half = props.cardWidth / 2
                const settled = Math.round(target)
                if (along > half) target = settled + 1
                else if (along < -half) target = settled - 1
                else target = Math.round(pos)
                wake()
                return
            }
            target = Math.round(pos + vel * 0.14)
            wake()
        }
        const onWheel = (e: WheelEvent) => {
            const props = live.current
            if (!props || props.scrollSensitivity <= 0) return
            const horizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY)
            if (horizontal) e.preventDefault()
            const delta = horizontal ? e.deltaX : e.deltaY
            target += (delta / 420) * (props.scrollSensitivity / 5)
            wheelActive = true
            lastWheel = performance.now()
            lastInput = lastWheel
            wake()
        }
        const onLost = (e: Event) => {
            e.preventDefault()
            lost = true
            running = false
            if (raf) cancelAnimationFrame(raf)
            raf = 0
        }
        const onRestored = () => {
            lost = false
            tex = null
            if (buildGL()) {
                pendingSize = true
                queueAll()
            }
        }
        const onVisibility = () => {
            hidden = document.hidden
            if (!hidden) wake()
        }

        root.addEventListener("pointerdown", onDown)
        root.addEventListener("pointermove", onMove)
        root.addEventListener("pointerup", onUp)
        root.addEventListener("pointercancel", onUp)
        root.addEventListener("lostpointercapture", onUp)
        root.addEventListener("wheel", onWheel, { passive: false })
        root.addEventListener("dragstart", noNativeDrag)
        root.addEventListener("selectstart", noNativeDrag)
        canvas.addEventListener("webglcontextlost", onLost)
        canvas.addEventListener("webglcontextrestored", onRestored)
        document.addEventListener("visibilitychange", onVisibility)

        const keyTarget = root as HTMLElement & { carouselStep?: (dir: number) => void }
        keyTarget.carouselStep = (dir: number) => {
            lastInput = performance.now()
            target = Math.round(target) + dir
            wake()
        }

        const autoTimer = window.setInterval(() => {
            const props = live.current
            if (!props || !props.autoplay || stillMotion()) return
            if (dragging || wheelActive || lost || !visible || hidden) return
            if (Math.abs(target - pos) > 1e-3 || Math.abs(vel) > 1e-2) return
            const now = performance.now()
            if (now - Math.max(restedAt, lastInput) < Math.max(1, props.delay) * 1000) return
            restedAt = now
            target = Math.round(target) + 1
            wake()
        }, 100)

        const ro = new ResizeObserver(measure)
        ro.observe(root)
        const io = new IntersectionObserver((entries) => {
            visible = entries[entries.length - 1].isIntersecting
            if (visible) wake()
        })
        io.observe(root)

        let cancelled = false
        if (buildGL()) {
            measure()
            whenFontReady().then(() => {
                if (cancelled) return
                fontReady = true
                queueAll()
            })
        }

        let repaint = 0
        repaintRef.current = () => {
            const cur = paintRef.current
            if (!cur || !fontReady) return
            if (`${cur.urlKey}|${cur.w}|${cur.h}` === paintedKey) return
            window.clearTimeout(repaint)
            repaint = window.setTimeout(() => {
                if (!cancelled) queueAll()
            }, 120)
        }

        return () => {
            cancelled = true
            running = false
            if (raf) cancelAnimationFrame(raf)
            window.clearTimeout(repaint)
            window.clearInterval(autoTimer)
            repaintRef.current = () => undefined
            ro.disconnect()
            io.disconnect()
            root.removeEventListener("pointerdown", onDown)
            root.removeEventListener("pointermove", onMove)
            root.removeEventListener("pointerup", onUp)
            root.removeEventListener("pointercancel", onUp)
            root.removeEventListener("lostpointercapture", onUp)
            root.removeEventListener("wheel", onWheel)
            root.removeEventListener("dragstart", noNativeDrag)
            root.removeEventListener("selectstart", noNativeDrag)
            canvas.removeEventListener("webglcontextlost", onLost)
            canvas.removeEventListener("webglcontextrestored", onRestored)
            document.removeEventListener("visibilitychange", onVisibility)
            wakeRef.current = () => undefined
        }
    }, [])

    const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return
        e.preventDefault()
        const step = (rootRef.current as (HTMLDivElement & { carouselStep?: (dir: number) => void }) | null)?.carouselStep
        step?.(e.key === "ArrowLeft" ? -1 : 1)
    }

    return (
        <div
            ref={rootRef}
            data-carousel-root=""
            tabIndex={0}
            onKeyDown={onKeyDown}
            role="region"
            aria-roledescription="carousel"
            aria-label="DLink 8 Core Pillars carousel. Drag, scroll or use the arrow keys."
            style={{
                position: "relative",
                width: "100%",
                height: "100%",
                overflow: "hidden",
                outline: "none",
                background,
                cursor: "grab",
                touchAction: "pan-y",
                userSelect: "none",
                WebkitUserSelect: "none",
                ...style,
            }}
        >
            <style>{FOCUS_RING}</style>
            <canvas
                ref={canvasRef}
                style={{ position: "absolute", inset: 0, width: "100%", height: "100%", display: "block" }}
            />
        </div>
    )
}
