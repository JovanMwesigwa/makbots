import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { ImageResponse } from "next/og"

/**
 * The card a shared link shows (X, Slack, WhatsApp, LinkedIn…): the front
 * page's night look and headline, and the live view's picture of a crew at
 * work (the brain in the middle, the four seats around it). Made at build
 * time. Literal colours: the image renderer has no CSS variables.
 */

export const alt =
  "Makbots: an AI trading desk that works as one. A scout, an analyst, a risk manager and a trader trade Hyperliquid together, within limits code enforces."
export const size = { width: 1200, height: 630 }
export const contentType = "image/png"

const TEXT = "#f4f5fa"
const TEXT_2 = "#b9bccb"
const TEXT_3 = "#868a9c"

/** The orb's box, and where the seats sit around its middle. */
const ORB = 470
const MID = ORB / 2
const RADIUS = 170

/** A file from public/, as a data URL the renderer can draw. */
async function asset(path: string, type: string) {
  const data = await readFile(join(process.cwd(), "public", path))
  return `data:${type};base64,${data.toString("base64")}`
}

/** The lines from the middle to each seat, and the specks drifting along them. */
function web(points: { x: number; y: number; colour: string }[]) {
  const lines = points
    .map(
      (p) =>
        `<line x1="${MID}" y1="${MID}" x2="${p.x}" y2="${p.y}" stroke="${p.colour}" stroke-opacity="0.55" stroke-width="2" stroke-dasharray="2 7" stroke-linecap="round"/>`,
    )
    .join("")
  const ring = points
    .map((p, i) => {
      const next = points[(i + 1) % points.length]
      return `<line x1="${p.x}" y1="${p.y}" x2="${next.x}" y2="${next.y}" stroke="#ffffff" stroke-opacity="0.07" stroke-width="1.5"/>`
    })
    .join("")
  const specks = points
    .flatMap((p) =>
      [0.32, 0.58, 0.8].map((t, j) => {
        const x = MID + (p.x - MID) * t
        const y = MID + (p.y - MID) * t
        return `<circle cx="${x}" cy="${y}" r="${j === 1 ? 3.5 : 2.2}" fill="${p.colour}" fill-opacity="${j === 1 ? 0.95 : 0.6}"/>`
      }),
    )
    .join("")
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${ORB}" height="${ORB}" viewBox="0 0 ${ORB} ${ORB}">${ring}${lines}${specks}</svg>`
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`
}

export default async function Image() {
  const [mak, koko, boki, tiko] = await Promise.all([
    asset("avators/mak.png", "image/png"),
    asset("avators/koko.png", "image/png"),
    asset("avators/boki.png", "image/png"),
    asset("avators/tiko.png", "image/png"),
  ])
  // The crew, clockwise from the top, as the live view seats them.
  const crew = [
    { src: tiko, name: "Tiko", role: "Scout", colour: "#60a5fa", angle: -90 },
    { src: koko, name: "Koko", role: "Analyst", colour: "#c084fc", angle: 0 },
    { src: boki, name: "Boki", role: "Risk", colour: "#f472b6", angle: 90 },
    { src: mak, name: "Mak", role: "Trader", colour: "#34d399", angle: 180 },
  ].map((m) => ({
    ...m,
    x: MID + RADIUS * Math.cos((m.angle * Math.PI) / 180),
    y: MID + RADIUS * Math.sin((m.angle * Math.PI) / 180),
  }))

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0 64px 0 72px",
          color: TEXT,
          backgroundColor: "#06070d",
          backgroundImage:
            "radial-gradient(circle at 78% 50%, #7c5cff40, #7c5cff00 38%), radial-gradient(circle at 4% 0%, #3b82f633, #3b82f600 40%), radial-gradient(circle at 96% 100%, #34d39922, #34d39900 38%), radial-gradient(circle at 10% 100%, #c084fc22, #c084fc00 40%)",
        }}
      >
        {/* Left: who and what. */}
        <div style={{ display: "flex", flexDirection: "column", width: 590 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <img src={mak} width={52} height={52} alt="" />
            <span style={{ fontSize: 30, fontWeight: 700, letterSpacing: "-0.02em" }}>Makbots</span>
          </div>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              marginTop: 34,
              fontSize: 70,
              fontWeight: 700,
              lineHeight: 1.05,
              letterSpacing: "-0.035em",
            }}
          >
            <span>An AI trading desk</span>
            <div style={{ display: "flex", gap: 18 }}>
              <span>that</span>
              <span
                style={{
                  backgroundImage: "linear-gradient(90deg, #60a5fa, #c084fc 55%, #34d399)",
                  backgroundClip: "text",
                  color: "transparent",
                }}
              >
                works as one.
              </span>
            </div>
          </div>
          <div style={{ display: "flex", marginTop: 26, fontSize: 26, lineHeight: 1.4, color: TEXT_2 }}>
            A crew of agents trades Hyperliquid together for hours, within limits code enforces. Watch it live.
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 32 }}>
            {["Paper or live", "Risk meter", "Steer any time"].map((label) => (
              <span
                key={label}
                style={{
                  display: "flex",
                  padding: "8px 16px",
                  borderRadius: 999,
                  fontSize: 19,
                  color: TEXT_2,
                  backgroundColor: "#ffffff0f",
                  border: "1px solid #ffffff1a",
                }}
              >
                {label}
              </span>
            ))}
          </div>
        </div>

        {/* Right: the live view: the brain, its crew, the signals between them. */}
        <div style={{ display: "flex", position: "relative", width: ORB, height: ORB }}>
          {/* Rings. */}
          {[RADIUS * 2 + 40, RADIUS * 2 - 60, 150].map((d, i) => (
            <div
              key={d}
              style={{
                position: "absolute",
                left: MID - d / 2,
                top: MID - d / 2,
                width: d,
                height: d,
                borderRadius: 999,
                border: `1.5px solid ${i === 2 ? "#a78bfa55" : "#ffffff14"}`,
              }}
            />
          ))}
          <img src={web(crew)} width={ORB} height={ORB} alt="" style={{ position: "absolute", left: 0, top: 0 }} />
          {/* The brain. */}
          <div
            style={{
              position: "absolute",
              left: MID - 110,
              top: MID - 110,
              width: 220,
              height: 220,
              borderRadius: 999,
              backgroundImage: "radial-gradient(circle, #8b5cf680, #6366f133 45%, #6366f100 70%)",
            }}
          />
          <div
            style={{
              position: "absolute",
              left: MID - 48,
              top: MID - 48,
              width: 96,
              height: 96,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              borderRadius: 999,
              backgroundColor: "#14122a",
              border: "2px solid #a78bfa88",
              boxShadow: "0 0 48px #8b5cf6aa",
            }}
          >
            <img src={mak} width={66} height={66} alt="" />
          </div>
          {/* The seats. */}
          {crew.map((m) => (
            <div
              key={m.role}
              style={{
                position: "absolute",
                left: m.x - 60,
                top: m.y - 34,
                width: 120,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 6,
              }}
            >
              <div
                style={{
                  display: "flex",
                  width: 68,
                  height: 68,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: 999,
                  backgroundColor: "#0d0e18",
                  border: `2.5px solid ${m.colour}`,
                  boxShadow: `0 0 28px ${m.colour}88`,
                }}
              >
                <img src={m.src} width={54} height={54} alt="" />
              </div>
              <span
                style={{
                  display: "flex",
                  padding: "3px 10px",
                  borderRadius: 999,
                  fontSize: 15,
                  fontWeight: 600,
                  color: m.colour,
                  backgroundColor: "#06070dcc",
                  border: `1px solid ${m.colour}55`,
                }}
              >
                {m.role}
              </span>
            </div>
          ))}
          {/* The session, as the live view says it. */}
          <div
            style={{
              position: "absolute",
              right: -8,
              bottom: -4,
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "6px 14px",
              borderRadius: 999,
              fontSize: 16,
              color: TEXT_3,
              backgroundColor: "#ffffff0d",
              border: "1px solid #ffffff14",
            }}
          >
            <div style={{ display: "flex", width: 8, height: 8, borderRadius: 999, backgroundColor: "#34d399" }} />
            <span style={{ color: TEXT_2 }}>Trading</span>
            <span>· +$12.40</span>
          </div>
        </div>
      </div>
    ),
    size,
  )
}
