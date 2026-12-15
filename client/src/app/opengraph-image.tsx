import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { ImageResponse } from "next/og"

/**
 * The card a shared link shows (X, Slack, WhatsApp, LinkedIn…): the front
 * page's look, its headline, and a swap waiting for approval, so it reads
 * as onchain at a glance. Made at build time. Literal colours: the image
 * renderer has no CSS variables (they're the light theme's, globals.css).
 */

export const alt = "Makbots: AI agents for Web3 teams. A swap on Uniswap waits for approval."
export const size = { width: 1200, height: 630 }
export const contentType = "image/png"

const PRIMARY = "#8639ac"
const TEXT = "#191e27"
const TEXT_2 = "#3f4550"
const TEXT_3 = "#535963"

/** A file from public/, as a data URL the renderer can draw. */
async function asset(path: string, type: string) {
  const data = await readFile(join(process.cwd(), "public", path))
  return `data:${type};base64,${data.toString("base64")}`
}

export default async function Image() {
  const [mak, koko, boki, tiko, uniswap, usdc, eth, base, solana, arbitrum, polygon, celo] = await Promise.all([
    asset("avators/mak.png", "image/png"),
    asset("avators/koko.png", "image/png"),
    asset("avators/boki.png", "image/png"),
    asset("avators/tiko.png", "image/png"),
    asset("assets/uniswap.svg", "image/svg+xml"),
    asset("assets/tokens/usdc.svg", "image/svg+xml"),
    asset("assets/chains/ethereum.svg", "image/svg+xml"),
    asset("assets/chains/base.svg", "image/svg+xml"),
    asset("assets/chains/solana.svg", "image/svg+xml"),
    asset("assets/chains/arbitrum.svg", "image/svg+xml"),
    asset("assets/chains/polygon.svg", "image/svg+xml"),
    asset("assets/chains/celo.svg", "image/svg+xml"),
  ])

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0 72px",
          color: TEXT,
          backgroundColor: "#e8eef8",
          backgroundImage:
            "radial-gradient(circle at 6% 0%, #adccfccc, #adccfc00 45%), radial-gradient(circle at 96% 4%, #cde1ff, #cde1ff00 40%), radial-gradient(circle at 80% 95%, #c7b5f066, #c7b5f000 45%), radial-gradient(circle at 12% 100%, #ffefd1aa, #ffefd100 40%)",
        }}
      >
        {/* Left: who and what. */}
        <div style={{ display: "flex", flexDirection: "column", width: 600 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <img src={mak} width={52} height={52} alt="" />
            <span style={{ fontSize: 30, fontWeight: 700, letterSpacing: "-0.02em" }}>Makbots</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", marginTop: 34, fontSize: 74, fontWeight: 700, lineHeight: 1.04, letterSpacing: "-0.035em" }}>
            <span>AI agents for</span>
            <span
              style={{
                backgroundImage: "linear-gradient(90deg, #4371d0, #7c64d8)",
                backgroundClip: "text",
                color: "transparent",
              }}
            >
              Web3 teams.
            </span>
          </div>
          <div style={{ display: "flex", marginTop: 26, fontSize: 27, lineHeight: 1.4, color: TEXT_2 }}>
            Pay, swap, lend and bridge across dApps from wallets you control. You approve what matters.
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 34 }}>
            {[base, eth, solana, arbitrum, polygon, celo].map((src, i) => (
              <img key={i} src={src} width={34} height={34} alt="" style={{ borderRadius: 999 }} />
            ))}
            <span style={{ marginLeft: 8, fontSize: 21, color: TEXT_3, whiteSpace: "nowrap" }}>and more networks</span>
          </div>
        </div>

        {/* Right: an agent asking to approve a swap, as in the app. */}
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 18 }}>
          <div style={{ display: "flex", alignItems: "flex-end", gap: 6 }}>
            {[koko, boki, tiko].map((src, i) => (
              <img key={i} src={src} width={46} height={46} alt="" />
            ))}
          </div>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              width: 430,
              padding: 26,
              gap: 18,
              borderRadius: 24,
              backgroundColor: "#ffffff",
              boxShadow: "0 2px 4px #1e3c8c14, 0 24px 56px -16px #1e3c8c55",
              border: "1px solid #16224012",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <img src={mak} width={36} height={36} alt="" />
              <span style={{ fontSize: 22, fontWeight: 600 }}>Mak</span>
              <span style={{ fontSize: 18, color: TEXT_3 }}>· Chief of staff</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 22, fontWeight: 600 }}>
                <img src={uniswap} width={28} height={28} alt="" />
                Swap on Uniswap
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 18, color: TEXT_3 }}>
                <img src={base} width={22} height={22} alt="" style={{ borderRadius: 999 }} />
                Base
              </div>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: 18, borderRadius: 16, backgroundColor: "#f2f5fa" }}>
              {[
                { label: "You pay", amount: "500 USDC", logo: usdc },
                { label: "You get at least", amount: "0.1987 WETH", logo: eth },
              ].map((row) => (
                <div key={row.label} style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <span style={{ fontSize: 19, color: TEXT_3 }}>{row.label}</span>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 21, fontWeight: 600 }}>
                    <img src={row.logo} width={24} height={24} alt="" style={{ borderRadius: 999 }} />
                    {row.amount}
                  </div>
                </div>
              ))}
            </div>
            <div style={{ display: "flex", gap: 12 }}>
              <div
                style={{
                  display: "flex",
                  flex: 1,
                  height: 50,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: 12,
                  backgroundColor: PRIMARY,
                  color: "#ffffff",
                  fontSize: 20,
                  fontWeight: 600,
                }}
              >
                Approve
              </div>
              <div
                style={{
                  display: "flex",
                  flex: 1,
                  height: 50,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: 12,
                  border: "1px solid #16224024",
                  color: TEXT,
                  fontSize: 20,
                  fontWeight: 600,
                }}
              >
                Decline
              </div>
            </div>
          </div>
        </div>
      </div>
    ),
    size,
  )
}
