import Link from "next/link"

/**
 * The privacy policy and terms: public pages anyone can read, signed in or
 * not (Google links to them from its consent screen). The wordmark on the
 * sky, then one reading sheet.
 */
export default function LegalLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="min-h-dvh px-4 pb-16 sm:px-8">
      <header className="mx-auto flex max-w-[760px] items-center justify-between pt-5 pb-4 sm:pt-8 sm:pb-6">
        <Link href="/" className="flex w-fit items-center gap-2.5" aria-label="Makbots home">
          <span className="flex size-8 items-center justify-center rounded-[30%] bg-primary t-wordmark text-primary-foreground">
            M
          </span>
          <span className="t-wordmark text-g-1">Makbots</span>
        </Link>
        <nav className="flex items-center gap-4 t-label text-g-3">
          <Link href="/privacy" className="hover:text-g-1">
            Privacy
          </Link>
          <Link href="/terms" className="hover:text-g-1">
            Terms
          </Link>
        </nav>
      </header>
      <main className="mx-auto max-w-[760px] rounded-(--g-r-xl) bg-(--g-canvas) px-5 py-8 shadow-(--g-sh-shell) sm:px-12 sm:py-12">
        {children}
      </main>
    </div>
  )
}
