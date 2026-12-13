import Image from "next/image"

import { cn } from "@/lib/utils"

/** Makbots' logo: Mak's avatar. */
export function BrandMark({ className }: { className?: string }) {
  return <Image src="/avators/mak.png" alt="" width={64} height={64} priority className={cn("size-8 shrink-0", className)} />
}
