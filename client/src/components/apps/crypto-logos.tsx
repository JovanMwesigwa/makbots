import Image from "next/image"

import { cn } from "@/lib/utils"

/** Each chain's logo, in public/assets/chains. */
const CHAIN_LOGOS: Record<string, string> = {
  celo: "/assets/chains/celo.svg",
  bnb: "/assets/chains/bnb.svg",
  base: "/assets/chains/base.svg",
  ethereum: "/assets/chains/ethereum.svg",
  arbitrum: "/assets/chains/arbitrum.svg",
  optimism: "/assets/chains/optimism.svg",
  polygon: "/assets/chains/polygon.svg",
  solana: "/assets/chains/solana.svg",
  sui: "/assets/chains/sui.svg",
  tron: "/assets/chains/tron.svg",
}

/** The built-in tokens' logos, in public/assets/tokens. */
const TOKEN_LOGOS: Record<string, string> = {
  USDC: "/assets/tokens/usdc.svg",
  USDT: "/assets/tokens/usdt.svg",
  // Each network's coin, and its wrapped token (what Uniswap trades): the chain's mark.
  ETH: CHAIN_LOGOS.ethereum,
  WETH: CHAIN_LOGOS.ethereum,
  BNB: CHAIN_LOGOS.bnb,
  tBNB: CHAIN_LOGOS.bnb,
  WBNB: CHAIN_LOGOS.bnb,
  CELO: CHAIN_LOGOS.celo,
  POL: CHAIN_LOGOS.polygon,
  WPOL: CHAIN_LOGOS.polygon,
  SOL: CHAIN_LOGOS.solana,
  TRX: CHAIN_LOGOS.tron,
  SUI: CHAIN_LOGOS.sui,
}

/** A round logo, or the name's first letter for one we don't have. */
function Logo({ src, name, className }: { src?: string; name: string; className?: string }) {
  return src ? (
    <Image
      src={src}
      alt=""
      aria-hidden="true"
      width={32}
      height={32}
      unoptimized
      className={cn("size-7 shrink-0 rounded-full object-cover", className)}
    />
  ) : (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-7 shrink-0 items-center justify-center rounded-full bg-secondary text-[11px] font-semibold text-g-1",
        className,
      )}
    >
      {name.charAt(0).toUpperCase()}
    </span>
  )
}

export function ChainLogo({ family, className }: { family: string; className?: string }) {
  return <Logo src={CHAIN_LOGOS[family]} name={family} className={className} />
}

/** A token's logo; a token of the user's own gets its chain's logo as a badge. */
export function TokenLogo({ symbol, family, className }: { symbol: string; family?: string; className?: string }) {
  return (
    <span className={cn("relative inline-flex size-7 shrink-0", className)}>
      <Logo src={TOKEN_LOGOS[symbol]} name={symbol} className="size-full" />
      {family && (
        <ChainLogo family={family} className="absolute -right-1 -bottom-1 size-3.5 ring-2 ring-background" />
      )}
    </span>
  )
}

/**
 * An address's own mark, drawn from the address itself (no image): two
 * colours and an angle from its hex, so the same address always looks the
 * same and a different one stands out.
 */
export function AddressMark({ address, className }: { address: string; className?: string }) {
  const hex = address.toLowerCase().replace(/^0x/, "").padEnd(12, "0")
  const hue = (i: number) => (parseInt(hex.slice(i, i + 4), 16) || 0) % 360
  const angle = (parseInt(hex.slice(8, 10), 16) || 0) % 360
  return (
    <span
      aria-hidden="true"
      className={cn("inline-flex size-7 shrink-0 rounded-full ring-1 ring-black/5 dark:ring-white/10", className)}
      style={{
        background: `linear-gradient(${angle}deg, oklch(0.72 0.16 ${hue(0)}), oklch(0.55 0.2 ${hue(4)}))`,
      }}
    />
  )
}
