"use client";

import { useEffect, useRef, type RefObject } from "react";
import { animate } from "framer-motion";

const ASSET = (id: string) =>
  `https://wbarljqnwyapytycfglm.supabase.co/storage/v1/object/public/canvas_assets/c5b084d7-d978-4942-8775-19c92226e9c1/${id}.svg`;

const PEEPS = [
  "381d6479-f5b5-49ca-82f3-474c87c62996",
  "9df39fca-20db-4273-bf7e-488d04a13321",
  "3c8ee64a-67b3-4a2c-84d5-c665c725e7c5",
  "3ccafa92-f479-4885-a6fb-0af92993b7f6",
  "735686b6-9bd5-4ab1-9fe6-59c50b5e2eb0",
  "3f775475-8920-4f55-b7c1-16bf192a0b1f",
  "b56ceaf5-7fb3-40a2-bb1a-d41c547c71ca",
  "4bd0452d-b321-4488-b57a-0c52dc73ceb1",
  "5d3553c5-a46f-4238-bcb5-02ff60b0f907",
  "6669baf9-e6d8-476b-abd4-e3d52517aee8",
  "2a2fffcb-9e4e-4610-a2ec-c2c334e29001",
  "742a5c0b-c77f-4ab3-96eb-dbca387f5ff8",
  "da0b3073-d6fd-46d2-a1f6-747fbfedf2b1",
  "d9738cd5-9685-47c4-9eab-e004c4d83776",
  "706557e0-8408-4b07-bcab-2968cf4c493e",
  "45a054f3-181d-4746-983d-12be5078e2f0",
  "38ab3806-883c-4868-9198-a1db96941d06",
  "6a165ed6-e6e5-4695-9aff-bd2cd51c4b1e",
  "c5d7e55b-3899-4297-8632-a5f6a186ac05",
  "25b3470e-e046-42f5-9b36-591d37e72d28",
].map(ASSET);

export type CampusSignal = {
  tag: string;
  tc: "issue" | "resolved" | "confession";
  signal: string;
  lab: string;
  line: string;
  rtag: string;
  rc: "issue" | "resolved" | "confession";
  reply: string;
};

const CAMPUS_SIGNALS: CampusSignal[] = [
  {
    tag: "Study",
    tc: "resolved",
    signal: "DSA notes anyone?",
    lab: "Study Hub",
    line: "DSA notes anyone?",
    rtag: "Shared",
    rc: "resolved",
    reply: "Uploaded unit-3 PDF!",
  },
  {
    tag: "Walk",
    tc: "confession",
    signal: "Photo walk at five?",
    lab: "Campus",
    line: "Photo walk at five?",
    rtag: "Joined",
    rc: "resolved",
    reply: "Meeting at Library Terrace!",
  },
  {
    tag: "Mess",
    tc: "issue",
    signal: "Vedavati mess today?",
    lab: "Hostel",
    line: "Vedavati mess today?",
    rtag: "Updated",
    rc: "resolved",
    reply: "Fresh batch at counter 2!",
  },
  {
    tag: "Break",
    tc: "confession",
    signal: "Chai break?",
    lab: "Campus",
    line: "Chai break?",
    rtag: "Joined",
    rc: "resolved",
    reply: "See you at the main gate!",
  },
];

const V2_CLOTHING = ["#F5BBFC", "#FDCDDD", "#AEFBFE", "#82EDA7", "#FDC067"];
const V2_SKIN = ["#F3C9A8", "#E0AC8B", "#C68B66", "#F7D9C4", "#AD724E"];
const _RECOLOURED_SVG_CACHE = new Map<string, string>();

async function getRecolouredPeepUrl(src: string, idx: number): Promise<string> {
  const cloth = V2_CLOTHING[idx % V2_CLOTHING.length];
  const skin = V2_SKIN[idx % V2_SKIN.length];
  const key = `${src}|${cloth}|${skin}`;
  const cached = _RECOLOURED_SVG_CACHE.get(key);
  if (cached) return cached;
  try {
    const res = await fetch(src);
    if (!res.ok) return src;
    let svg = await res.text();
    if (!svg.includes("<svg")) return src;
    // Recolour outlines/black to deep teal #03594E and white fills to skin/clothing/cream
    svg = svg
      .replace(/#000000|#000(?![0-9a-fA-F])|rgb\(0,\s*0,\s*0\)/gi, "#03594E")
      .replace(/fill="black"/gi, 'fill="#03594E"')
      .replace(/stroke="black"/gi, 'stroke="#03594E"');
    let whiteCount = 0;
    svg = svg.replace(/fill="#(?:ffffff|fff)"|fill="white"/gi, () => {
      whiteCount += 1;
      if (whiteCount === 1) return `fill="${skin}"`;
      if (whiteCount === 2) return `fill="${cloth}"`;
      return 'fill="#FAF8F4"';
    });
    const blobUrl = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    _RECOLOURED_SVG_CACHE.set(key, blobUrl);
    return blobUrl;
  } catch {
    return src;
  }
}

const CROWD_CSS = `
.dl-crowd{--base:#0A0A0A;--lime:184,255,59;--lime-hex:#B8FF3B;--panel:rgba(22,22,25,0.92);--ink:#F4F4F6;--muted:#A1A1AA}
.dl-crowd,.dl-crowd *{box-sizing:border-box}
.dl-crowd{position:relative;width:100%;height:100%;min-height:100%;overflow:hidden;background:transparent;color:var(--ink);font-family:Inter,ui-sans-serif,system-ui,sans-serif;user-select:none}
.dl-crowd .bg-glow{position:absolute;inset:0;pointer-events:none;background:radial-gradient(ellipse 65% 45% at 50% 85%,rgba(var(--lime),0.09) 0%,rgba(139,92,246,0.04) 45%,transparent 80%)}
.dl-crowd .text-vignette{position:absolute;inset:0;z-index:7;pointer-events:none;background:transparent}
.dl-crowd .top-fade{position:absolute;top:0;left:0;right:0;height:64px;z-index:8;pointer-events:none;background:transparent}
.dl-crowd .bottom-fade{position:absolute;bottom:0;left:0;right:0;height:48px;z-index:8;pointer-events:none;background:linear-gradient(to top,#0A0A0A,transparent)}
.dl-crowd .fx{position:absolute;z-index:4;left:0;top:0;width:100%;height:100%;pointer-events:none}
.dl-crowd .compose{position:absolute;z-index:15;left:50%;top:calc(36% + 38px);pointer-events:none}
.dl-crowd .cen{position:absolute;left:0;top:0;transform:translateX(-50%);width:max-content}
.dl-crowd .cbox{display:flex;align-items:center;gap:8px;height:32px;padding:0 14px 0 6px;border-radius:999px;background:var(--panel);border:1px solid rgba(255,255,255,0.14);backdrop-filter:blur(12px);box-shadow:0 14px 32px -10px rgba(0,0,0,0.75);font-size:12.5px;color:#E4E4E7;white-space:nowrap;transform:scale(0);transform-origin:50% 0}
.dl-crowd .cbox .lab{height:20px;padding:0 9px;border-radius:999px;background:rgba(var(--lime),0.15);color:var(--lime-hex);font:600 10.5px/20px ui-monospace,monospace}
.dl-crowd .caret{width:1.5px;height:13px;margin-left:-4px;background:var(--lime-hex);animation:dl-blink 1s steps(1) infinite}
@keyframes dl-blink{50%{opacity:0}}
.dl-crowd .crowd{position:absolute;z-index:2;left:0;right:0;top:52%;height:48%;pointer-events:none}
.dl-crowd .pw{position:absolute;left:0}
.dl-crowd .pe{width:100%;height:100%;will-change:transform;transform-origin:50% 88%}
.dl-crowd .hp{position:relative;width:100%;height:100%}
.dl-crowd .pw img{display:block;width:100%;height:100%;transition:filter .45s,transform .5s cubic-bezier(.3,1.6,.5,1)}
.dl-crowd .ok{position:absolute;left:64%;top:8%;width:22px;height:22px;border-radius:50%;background:var(--lime-hex);box-shadow:0 0 0 2.5px #0A0A0A,0 6px 14px rgba(var(--lime),0.55);display:grid;place-items:center;transform:scale(0);transition:transform .45s cubic-bezier(.3,1.7,.5,1)}
.dl-crowd .ok svg{width:12px;height:12px}
.dl-crowd .pw.done .ok{transform:scale(1)}
.dl-crowd .tip{position:absolute;z-index:5;left:0;top:0;pointer-events:none;will-change:transform}
.dl-crowd .tip .cen{top:auto;bottom:0}
.dl-crowd .tbox{position:relative;display:flex;align-items:center;gap:8px;height:36px;padding:0 13px 0 7px;border-radius:11px;background:var(--panel);border:1px solid rgba(255,255,255,0.14);backdrop-filter:blur(12px);box-shadow:0 18px 40px -12px rgba(0,0,0,0.85);font-size:12.5px;font-weight:500;color:#F4F4F6;white-space:nowrap;transform:scale(0);transform-origin:50% 100%}
.dl-crowd .tbox::after{content:"";position:absolute;left:50%;bottom:-5px;width:9px;height:9px;margin-left:-5px;background:#161619;border-right:1px solid rgba(255,255,255,0.14);border-bottom:1px solid rgba(255,255,255,0.14);transform:rotate(45deg)}
.dl-crowd .tg{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:6px;font-size:11.5px;font-weight:600}
.dl-crowd .tg.issue{color:#FCA5A5;background:rgba(239,68,68,0.18)}
.dl-crowd .tg.resolved{color:#B8FF3B;background:rgba(184,255,59,0.16)}
.dl-crowd .tg.confession{color:#C4B5FD;background:rgba(139,92,246,0.18)}
.dl-crowd.dl-crowd-mint .bg-glow,.dl-crowd.dl-crowd-mint .bottom-fade{display:none}
.dl-crowd.dl-crowd-mint .cbox{background:#FAF8F4;border:1px solid #03594E;box-shadow:-3px 3px 0 #03594E;color:#03594E;backdrop-filter:none;font-weight:700}
.dl-crowd.dl-crowd-mint .cbox .lab{background:#AEFBFE;color:#03594E;border:1px solid #03594E}
.dl-crowd.dl-crowd-mint .caret{background:#03594E}
.dl-crowd.dl-crowd-mint .tbox{background:#FAF8F4;border:1px solid #03594E;box-shadow:-3px 3px 0 #03594E;color:#03594E;backdrop-filter:none;font-weight:700}
.dl-crowd.dl-crowd-mint .tbox::after{background:#FAF8F4;border-right:1px solid #03594E;border-bottom:1px solid #03594E}
.dl-crowd.dl-crowd-mint .tg.issue{color:#03594E;background:#FDCDDD;border:1px solid #03594E}
.dl-crowd.dl-crowd-mint .tg.resolved{color:#03594E;background:#FFFF95;border:1px solid #03594E}
.dl-crowd.dl-crowd-mint .tg.confession{color:#03594E;background:#AEFBFE;border:1px solid #03594E}
.dl-crowd.dl-crowd-mint .ok{background:#FFFF95;box-shadow:0 0 0 2px #03594E}
@media (prefers-reduced-motion:reduce){.dl-crowd *{animation:none!important;transition:none!important}}
`;

export function CampusCrowdCanvas({
  data = CAMPUS_SIGNALS,
  hubRef,
  theme = "dark",
  paused = false,
}: {
  data?: CampusSignal[];
  hubRef?: RefObject<HTMLElement | null>;
  theme?: "dark" | "dlink-mint";
  paused?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const $ = (s: string) => root.querySelector(s) as HTMLElement;
    const frozen = paused || matchMedia("(prefers-reduced-motion: reduce)").matches;
    const A = frozen ? null : animate;

    let seed = (Math.random() * 1e9) | 0;
    const rnd = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

    const fx = $(".fx") as HTMLCanvasElement;
    const composeEl = $(".compose");
    const g = fx.getContext("2d")!;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    let W = root.clientWidth;
    let H = root.clientHeight;
    const syncComposePosition = () => {
      const hubEl = hubRef?.current;
      if (!hubEl || !composeEl) return;
      const rRoot = root.getBoundingClientRect();
      const rHub = hubEl.getBoundingClientRect();
      if (rHub.width > 0 && rHub.height > 0) {
        composeEl.style.top = `${(rHub.bottom - rRoot.top + 14).toFixed(1)}px`;
      }
    };
    const size = () => {
      W = root.clientWidth;
      H = root.clientHeight;
      fx.width = W * dpr;
      fx.height = H * dpr;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      syncComposePosition();
    };
    size();
    const ro = new ResizeObserver(size);
    ro.observe(root);
    if (hubRef?.current) ro.observe(hubRef.current);

    const AC = theme === "dlink-mint" ? "3,89,78" : "184,255,59";
    const COL = `rgb(${AC})`;
    const al = (o: number) => `rgba(${AC},${o})`;
    const getHubCenter = () => {
      const hubEl = hubRef?.current;
      if (hubEl) {
        const rRoot = root.getBoundingClientRect();
        const rHub = hubEl.getBoundingClientRect();
        if (rHub.width > 0 && rHub.height > 0) {
          return {
            x: rHub.left + rHub.width / 2 - rRoot.left,
            y: rHub.top + rHub.height / 2 - rRoot.top,
          };
        }
      }
      return { x: W / 2, y: H * 0.36 };
    };
    const getTOP = () => H * 0.52;
    const getBH = () => H * 0.48;

    const crowd = $(".crowd");
    const P: any[] = [];
    crowd.innerHTML = "";

    const fade = (p: any) =>
      theme === "dlink-mint"
        ? "opacity(1)"
        : `invert(1) blur(${Math.max(0, (72 - p.t) * 0.035).toFixed(2)}px) opacity(${(0.28 + 0.52 * p.depth).toFixed(2)})`;

    const isMint = theme === "dlink-mint";
    const count = isMint ? (W < 640 ? 5 : W < 1024 ? 8 : 14) : (W < 640 ? 22 : 36);
    const mobileSingleLane = isMint && W < 640;

    function place(p: any, anywhere: boolean, idx = 0) {
      const lane = mobileSingleLane ? 1 : idx % 2;
      p.t = isMint ? (lane === 0 ? 34 + (idx % 3) * 4 : 62 + (idx % 3) * 4) : 28 + rnd() * 56;
      p.depth = (p.t - 28) / 56;
      p.w = (isMint ? 132 : 135) + (p.t - 28) * (isMint ? 1.8 : 2.3);
      p.h = p.w * 1.35;
      p.dir = isMint ? (lane === 0 ? -1 : 1) : rnd() < 0.5 ? 1 : -1;
      // V2 speeds: ~18 px/s and ~27 px/s converted to percentage of width
      const pxPerSec = lane === 0 ? 18 : 27;
      p.speed = isMint ? (pxPerSec / Math.max(320, W)) * 100 : 95 / (14 + rnd() * 24);
      p.x = anywhere
        ? isMint
          ? ((idx + 0.5) / count) * 96 + 2
          : -4 + rnd() * 108
        : p.dir > 0
          ? -10
          : 110;
      p.v = 1;
      p.state = "walk";
      p.reached = false;
      p.ph = rnd() * 6.283;
      p.f = 1.4 + p.speed * 0.2;
      p.bob = 0;
      p.px = (p.x / 100) * W;
      p.el.className = "pw";
      p.el.style.cssText = `top:${p.t.toFixed(2)}%;width:${p.w.toFixed(1)}px;height:${p.h.toFixed(1)}px;z-index:${p.t | 0}`;
      const rawSrc = PEEPS[(isMint ? idx : (rnd() * PEEPS.length) | 0) % PEEPS.length];
      p.img.src = rawSrc;
      if (isMint) {
        void getRecolouredPeepUrl(rawSrc, idx).then((recoloured) => {
          if (p.img && p.img.isConnected) p.img.src = recoloured;
        });
      }
      p.img.style.filter = fade(p);
      p.img.style.transform = `scaleX(${p.dir})`;
    }

    for (let i = 0; i < count; i++) {
      const el = document.createElement("div");
      el.innerHTML =
        '<div class="pe"><div class="hp"><img alt="" draggable="false" decoding="async"><i class="ok"><svg viewBox="0 0 24 24"><path fill="none" stroke="#03594E" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" d="M5 12.5l4.5 4.5L19 7.5"/></svg></i></div></div>';
      crowd.appendChild(el);
      const p = {
        el,
        pe: el.firstChild as HTMLElement,
        hp: el.firstChild!.firstChild as HTMLElement,
        img: el.querySelector("img")!,
      };
      place(p, true, i);
      P.push(p);
    }

    const head = (p: any) => [p.px, getTOP() + (getBH() * p.t) / 100 - p.h / 2 + p.h * 0.3 + p.bob];

    const tipSlots = isMint ? (W < 640 ? [0] : [0, 1]) : [0, 1, 2];
    const S: any[] = tipSlots.map(() => {
      const tip = document.createElement("div");
      tip.className = "tip";
      tip.innerHTML = '<div class="cen"><div class="tbox"></div></div>';
      root.appendChild(tip);
      return { tip, box: tip.querySelector(".tbox"), p: null };
    });

    const cbox = $(".cbox");
    const clab = $(".cbox .lab");
    const ctxt = $(".cbox .txt");
    let comp: any = null;

    const pop = (el: HTMLElement, on: boolean) => {
      if (A) {
        A(
          el,
          { scale: on ? [0, 1] : [1, 0], opacity: on ? [0, 1] : [1, 0] },
          on ? { type: "spring", stiffness: 420, damping: 22 } : { duration: 0.2 }
        );
      } else {
        el.style.transform = `scale(${on ? 1 : 0})`;
        el.style.opacity = on ? "1" : "0";
      }
    };

    const flip = (s: any) => {
      const d = s.d;
      const set = () => {
        s.box.className = "tbox reply";
        s.box.innerHTML = `<span class="tg ${d.rc}">${d.rtag}</span>“${d.reply}”`;
      };
      if (A) {
        A(s.box, { rotateX: [0, 90] }, { duration: 0.14, ease: "easeIn" }).then(() => {
          set();
          A(s.box, { rotateX: [-90, 0] }, { type: "spring", stiffness: 480, damping: 20 });
        });
      } else set();
    };

    const hop = (p: any) => {
      if (A) A(p.hp, { y: [0, -22, 0], scale: [1, 1.06, 1] }, { duration: 0.55, ease: [0.3, 0, 0.3, 1] });
    };
    const bump = (k: number) => {
      const hubEl = hubRef?.current;
      if (A && hubEl) A(hubEl, { scale: [1, k, 1] }, { duration: 0.42, ease: [0.3, 0, 0.2, 1] });
    };

    let side = 1;
    let di = 0;
    let nextAt = 0.5;

    function pick() {
      const act = S.filter((s) => s.p).map((s) => s.p.px);
      const cx = W / 2;
      const ok = (p: any) => {
        if (p.state !== "walk" || p.reached || p.t < 44) return false;
        const f = p.px + ((p.dir * p.speed) / 100) * W * 2.2;
        return (
          p.px > W * 0.14 &&
          p.px < W * 0.86 &&
          f > W * 0.1 &&
          f < W * 0.9 &&
          Math.abs(p.px - cx) > 100 &&
          act.every((a) => Math.abs(a - p.px) > 340)
        );
      };
      let c = P.filter(ok);
      const pref = c.filter((p) => (p.px - cx) * side > 0);
      if (pref.length) c = pref;
      if (!c.length) return null;
      side = -side;
      return c[(rnd() * c.length) | 0];
    }

    function start(now: number) {
      const s = S.find((s) => !s.p);
      if (!s) {
        nextAt = now + 0.2;
        return;
      }
      const p = pick();
      if (!p) {
        nextAt = now + 0.3;
        return;
      }
      s.p = p;
      s.d = data[di++ % data.length];
      s.t0 = now;
      s.st = 0;
      s.ly = 0;
      nextAt = now + 2.5;
      p.state = "locked";
      p.el.style.zIndex = 200;
      p.img.style.filter = "invert(1) brightness(1.15)";
      p.img.style.transform = `scaleX(${p.dir}) scale(1.07)`;
    }

    const envelope = (x: number, y: number, rot: number, sc: number) => {
      g.save();
      g.translate(x, y);
      g.rotate(rot);
      g.scale(sc, sc);
      g.globalAlpha = 1;
      g.setLineDash([]);
      g.shadowColor = al(0.6);
      g.shadowBlur = 16;
      g.fillStyle = "#141417";
      g.strokeStyle = COL;
      g.lineWidth = 2;
      g.lineJoin = "round";
      g.beginPath();
      g.roundRect(-14, -10, 28, 20, 4);
      g.fill();
      g.shadowBlur = 0;
      g.stroke();
      g.beginPath();
      g.moveTo(-11.5, -7);
      g.lineTo(0, 2.5);
      g.lineTo(11.5, -7);
      g.stroke();
      g.restore();
    };

    function drawReach(s: any, a: number, now: number, hx: number, hy: number) {
      const p = s.p;
      const hub = getHubCenter();
      const by = hub.y;
      const P0 = [hub.x, by];
      const P1 = [(P0[0] + hx) / 2, Math.min(by, hy) - (24 + Math.abs(hx - P0[0]) * 0.06)];
      const B = (u: number) => {
        const v = 1 - u;
        return [v * v * P0[0] + 2 * v * u * P1[0] + u * u * hx, v * v * P0[1] + 2 * v * u * P1[1] + u * u * hy];
      };
      const seg = (u0: number, u1: number, n: number) => {
        g.beginPath();
        for (let i = 0; i <= n; i++) {
          const q = B(u0 + ((u1 - u0) * i) / n);
          i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]);
        }
        g.stroke();
      };
      g.strokeStyle = COL;
      g.lineCap = "round";

      if (a < 3.75) {
        const R = p.w * 0.26;
        const k = Math.min(1, a / 0.5);
        const e = 1 - Math.pow(1 - k, 3);
        g.save();
        g.translate(hx, hy);
        g.rotate(now * 1.2);
        g.globalAlpha = 0.85 * k;
        g.lineWidth = 1.8;
        g.setLineDash([R * 0.5, R * 0.285]);
        g.beginPath();
        g.arc(0, 0, R * (2.1 - 1.1 * e), 0, 6.2832);
        g.stroke();
        g.restore();
      }
      if (a < 6.2) {
        g.save();
        g.lineWidth = 1.2;
        if (a < 3.75) {
          g.globalAlpha = 0.5;
          g.setLineDash([3, 6]);
          g.lineDashOffset = -now * 24;
          seg(0, Math.min(1, a / 0.6), 28);
        } else {
          g.globalAlpha = 0.32 * Math.min(1, (6.2 - a) / 0.4);
          seg(0, 1, 28);
        }
        g.restore();
      }
      if (a >= 2.9 && a < 3.75) {
        const u = ease((a - 2.9) / 0.85);
        g.save();
        g.shadowColor = al(0.75);
        g.shadowBlur = 14;
        for (let i = 0; i < 12; i++) {
          const u1 = u - (0.42 * i) / 12;
          const u0 = u - (0.42 * (i + 1)) / 12;
          if (u1 <= 0) break;
          const f = 1 - i / 12;
          g.globalAlpha = f * 0.2;
          g.lineWidth = 14 * f;
          seg(Math.max(0, u0), u1, 3);
          g.globalAlpha = f * 0.9;
          g.lineWidth = 5 * f + 1;
          seg(Math.max(0, u0), u1, 3);
        }
        g.restore();
        const q = B(u);
        const q2 = B(Math.min(1, u + 0.02));
        const dx = q2[0] - q[0];
        envelope(
          q[0],
          q[1],
          Math.atan2(q2[1] - q[1], Math.abs(dx) || 1e-6) * (dx >= 0 ? 1 : -1) * 0.6,
          Math.min(1, (a - 2.9) / 0.15)
        );
      }
      if (a >= 3.75 && a < 4.4) {
        const k = (a - 3.75) / 0.65;
        const e = 1 - Math.pow(1 - k, 3);
        g.save();
        g.globalAlpha = 1 - k;
        g.lineWidth = 2.2;
        g.beginPath();
        g.arc(hx, hy, p.w * 0.2 + e * p.w * 0.3, 0, 6.2832);
        g.stroke();
        g.restore();
      }
      if (a >= 5.3 && a < 6) {
        const u = 1 - ease((a - 5.3) / 0.7);
        g.save();
        for (let i = 0; i < 8; i++) {
          const u0 = u + (0.22 * i) / 8;
          const u1 = u + (0.22 * (i + 1)) / 8;
          if (u0 >= 1) break;
          g.globalAlpha = (1 - i / 8) * 0.7;
          g.lineWidth = 3 * (1 - i / 10);
          seg(u0, Math.min(1, u1), 3);
        }
        const q = B(u);
        g.globalAlpha = 1;
        g.shadowColor = al(0.8);
        g.shadowBlur = 12;
        g.fillStyle = COL;
        g.beginPath();
        g.arc(q[0], q[1], 5.5, 0, 6.2832);
        g.fill();
        g.restore();
      }
    }

    let mx = 0;
    let tmx = 0;
    const onMove = (e: PointerEvent) => {
      tmx = (e.clientX - root.getBoundingClientRect().left) / W - 0.5;
    };
    window.addEventListener("pointermove", onMove, { passive: true });

    function tick(now: number, dt: number, draw: boolean) {
      mx += (tmx - mx) * Math.min(1, dt * 4);
      for (const p of P) {
        const tv = p.state === "walk" ? 1 : p.state === "locked" ? 0.45 : 0;
        p.v += (tv - p.v) * Math.min(1, dt * 5);
        p.x += p.dir * p.speed * p.v * dt;
        if ((p.x > 111 || p.x < -11) && p.state === "walk") place(p, false);
        const s = Math.sin(now * Math.PI * p.f + p.ph);
        p.bob = -Math.abs(s) * (1.5 + 2.2 * p.depth) * p.v;
        p.px = (p.x / 100) * W - mx * p.depth * W * 0.02;
        if (draw) {
          p.pe.style.transform = `translate3d(${(p.px - p.w / 2).toFixed(1)}px,${(-p.h / 2 + p.bob).toFixed(
            1
          )}px,0) rotate(${(s * 0.7 * p.v).toFixed(2)}deg)`;
        }
      }
      if (now >= nextAt) start(now);
      if (draw) {
        syncComposePosition();
        g.clearRect(0, 0, W, H);
      }

      for (const s of S) {
        if (!s.p) continue;
        const a = now - s.t0;
        const p = s.p;
        const d = s.d;
        if (s.st < 1 && a >= 0.9) {
          s.st = 1;
          s.box.className = "tbox";
          s.box.innerHTML = `<span class="tg ${d.tc}">${d.tag}</span>${d.signal}`;
          pop(s.box, true);
        }
        if (s.st < 2 && a >= 1.8) {
          s.st = 2;
          comp = { d, t0: now, n: -1 };
          clab.textContent = d.lab;
          ctxt.textContent = "";
          pop(cbox, true);
        }
        if (s.st < 3 && a >= 2.9) {
          s.st = 3;
          if (comp && comp.d === d) {
            pop(cbox, false);
            comp = null;
          }
          bump(1.15);
        }
        if (s.st < 4 && a >= 3.75) {
          s.st = 4;
          p.state = "read";
          p.reached = true;
          p.img.style.filter = `invert(1) drop-shadow(0 0 12px ${al(0.55)})`;
          hop(p);
        }
        if (s.st < 5 && a >= 4.45) {
          s.st = 5;
          flip(s);
        }
        if (s.st < 6 && a >= 6) {
          s.st = 6;
          bump(1.08);
          p.el.classList.add("done");
        }
        if (s.st < 7 && a >= 6.7) {
          s.st = 7;
          pop(s.box, false);
          p.state = "walk";
          p.el.style.zIndex = p.t | 0;
          p.img.style.transform = `scaleX(${p.dir})`;
          p.img.style.filter = `invert(1) drop-shadow(0 0 8px ${al(0.35)})`;
        }
        if (a >= 7.1) {
          s.p = null;
          continue;
        }
        if (draw) {
          const [hx, hy] = head(p);
          s.hx = hx;
          s.ty = hy - p.h * 0.21 - 14;
          let lift = 0;
          for (const o of S) {
            if (o !== s && o.p && o.t0 < s.t0 && Math.abs(o.hx - hx) < 340 && Math.abs(o.ty - s.ty) < 46) {
              lift = -46;
            }
          }
          s.ly += (lift - s.ly) * Math.min(1, dt * 8);
          s.tip.style.transform = `translate(${hx.toFixed(1)}px,${(s.ty + s.ly).toFixed(1)}px)`;
          drawReach(s, a, now, hx, hy);
        }
      }
      if (comp) {
        const L = comp.d.line;
        const n = Math.ceil(Math.min(1, (now - comp.t0) / 0.8) * L.length);
        if (n !== comp.n) {
          comp.n = n;
          ctxt.textContent = L.slice(0, n);
        }
      }
    }

    let raf = 0;
    let last = performance.now();
    let now = 0;
    let isVisible = true;
    const loop = (ms: number) => {
      const dt = Math.min(0.25, Math.max(0, (ms - last) / 1000));
      last = ms;
      if (isVisible) {
        now += dt;
        tick(now, dt, true);
      }
      raf = requestAnimationFrame(loop);
    };
    const visObs = new IntersectionObserver(
      ([entry]) => {
        isVisible = entry.isIntersecting;
      },
      { threshold: 0.01 }
    );
    visObs.observe(root);
    if (!frozen) raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      visObs.disconnect();
      ro.disconnect();
      window.removeEventListener("pointermove", onMove);
      S.forEach((s) => s.tip.remove());
      crowd.innerHTML = "";
    };
  }, [data, hubRef, theme, paused]);

  return (
    <div ref={ref} className={`dl-crowd ${theme === "dlink-mint" ? "dl-crowd-mint" : ""}`} aria-hidden="true">
      <style>{CROWD_CSS}</style>
      <div className="bg-glow" />
      <div className="text-vignette" />
      <div className="top-fade" />
      <div className="bottom-fade" />
      <div className="crowd" />
      <canvas className="fx" />
      <div className="compose">
        <div className="cen">
          <div className="cbox">
            <span className="lab" />
            <span className="txt" />
            <i className="caret" />
          </div>
        </div>
      </div>
    </div>
  );
}
