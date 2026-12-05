/**
 * Full-screen setup after sign-up (app/(setup)/layout.tsx): its own look,
 * not the sign-in screen. No header: the content starts at the top of the
 * page, flat, in one column; the page itself is the only thing that scrolls.
 */
export function SetupShell({ children, footer }: { children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[680px] flex-col px-5 pt-6 pb-10 sm:px-8 sm:pt-8">
      {children}
      {footer && <div className="mt-auto flex justify-center pt-10">{footer}</div>}
    </main>
  )
}
