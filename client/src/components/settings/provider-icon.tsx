import type { IconType } from "react-icons"
import { RiOpenaiFill } from "react-icons/ri"
import { SiClaude, SiDeepseek, SiGooglegemini, SiMistralai, SiOpenrouter } from "react-icons/si"

import { cn } from "@/lib/utils"
import type { AiProvider } from "@/lib/api/types"

/**
 * Provider marks in their brand colour (black/white ones follow the text).
 * Providers without a mark in react-icons get their initials instead.
 */
const PROVIDER_ICONS: Partial<Record<AiProvider, { Icon: IconType; className: string }>> = {
  ANTHROPIC: { Icon: SiClaude, className: "text-[#D97757]" },
  OPENAI: { Icon: RiOpenaiFill, className: "text-g-1" },
  GOOGLE: { Icon: SiGooglegemini, className: "text-[#8E75B2]" },
  MISTRAL: { Icon: SiMistralai, className: "text-[#FA520F]" },
  DEEPSEEK: { Icon: SiDeepseek, className: "text-[#4D6BFE]" },
  OPENROUTER: { Icon: SiOpenrouter, className: "text-g-1" },
}

const INITIALS: Partial<Record<AiProvider, string>> = { XAI: "xAI", GROQ: "G", TOGETHER: "T", CEREBRAS: "C" }

/** Just the provider's logo, no tile (beside text, e.g. in the chat's model selector). */
export function ProviderMark({ provider, className }: { provider: AiProvider; className?: string }) {
  const icon = PROVIDER_ICONS[provider]
  if (icon) return <icon.Icon aria-hidden="true" className={cn("size-3.5", icon.className, className)} />
  return (
    <span aria-hidden="true" className={cn("text-[9px] leading-none font-semibold text-g-2", className)}>
      {INITIALS[provider] ?? provider.charAt(0)}
    </span>
  )
}

/** A provider's logo on a soft tile, sized like the other settings media. */
export function ProviderIcon({ provider, className }: { provider: AiProvider; className?: string }) {
  const icon = PROVIDER_ICONS[provider]
  return (
    <span
      aria-hidden="true"
      className={cn("flex size-9 shrink-0 items-center justify-center rounded-[30%] bg-secondary", className)}
    >
      {icon ? (
        <icon.Icon className={cn("size-5", icon.className)} />
      ) : (
        <span className="text-[11px] leading-none font-semibold tracking-tight text-g-1">
          {INITIALS[provider] ?? provider.charAt(0)}
        </span>
      )}
    </span>
  )
}
