"use client"

import * as React from "react"
import { encode } from "uqr"

import { cn } from "@/lib/utils"

/** uqr's module type for the three corner squares (QrCodeDataType.Position). */
const POSITION = 2

/**
 * A QR code drawn as an SVG: round dots, rounded corner squares, and room
 * in the middle for a logo (`children`), which the highest error correction
 * reads through. Always dark on white, light or dark theme: scanners need
 * the contrast.
 */
export function QrCode({
  value,
  label,
  children,
  className,
}: {
  value: string
  /** What it encodes, for screen readers. */
  label: string
  /** A logo in the middle. */
  children?: React.ReactNode
  className?: string
}) {
  const qr = React.useMemo(() => encode(value, { ecc: "H", border: 0 }), [value])
  const n = qr.size
  // The middle left clear for the logo: odd, so it's centred on a module.
  let hole = children ? Math.floor(n * 0.26) : 0
  if (hole && hole % 2 === 0) hole += 1
  const start = (n - hole) / 2
  const cleared = (x: number, y: number) => x >= start && x < start + hole && y >= start && y < start + hole

  const dots: React.ReactNode[] = []
  qr.data.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark && qr.types[y][x] !== POSITION && !(hole && cleared(x, y)))
        dots.push(<circle key={`${x}-${y}`} cx={x + 0.5} cy={y + 0.5} r={0.43} />)
    }),
  )
  const corners = [
    [0, 0],
    [n - 7, 0],
    [0, n - 7],
  ]

  return (
    <div className={cn("relative aspect-square", className)}>
      <svg viewBox={`0 0 ${n} ${n}`} role="img" aria-label={label} className="size-full fill-[#121217]">
        {dots}
        {corners.map(([x, y]) => (
          <g key={`${x}-${y}`}>
            <rect x={x + 0.5} y={y + 0.5} width={6} height={6} rx={1.9} fill="none" stroke="#121217" strokeWidth={1} />
            <rect x={x + 2} y={y + 2} width={3} height={3} rx={0.95} />
          </g>
        ))}
      </svg>
      {children && (
        <span
          className="absolute top-1/2 left-1/2 flex -translate-1/2 items-center justify-center"
          style={{ width: `${((hole - 1) / n) * 100}%`, height: `${((hole - 1) / n) * 100}%` }}
        >
          {children}
        </span>
      )}
    </div>
  )
}
