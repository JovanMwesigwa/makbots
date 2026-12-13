import { CONTACT_EMAIL, LEGAL_UPDATED } from "@/lib/legal"

/** A legal page's title and date, then its sections. */
export function LegalPage({ title, intro, children }: { title: string; intro: React.ReactNode; children: React.ReactNode }) {
  return (
    <article className="flex flex-col gap-8">
      <header className="flex flex-col gap-2">
        <h1 className="t-display-sm text-g-1">{title}</h1>
        <p className="t-meta text-g-4">Last updated {LEGAL_UPDATED}</p>
        <div className="t-read text-g-2">{intro}</div>
      </header>
      {children}
    </article>
  )
}

/** One numbered part of a legal page. */
export function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="flex scroll-mt-6 flex-col gap-3 t-read text-g-2 [&_a]:text-(--g-accent-text) [&_a]:underline-offset-3 [&_a:hover]:underline [&_li]:pl-1 [&_strong]:font-[550] [&_strong]:text-g-1 [&_ul]:flex [&_ul]:list-disc [&_ul]:flex-col [&_ul]:gap-1.5 [&_ul]:pl-5">
      <h2 className="t-heading text-g-1">{title}</h2>
      {children}
    </section>
  )
}

/** "us at <address>", as a mail link; just "us" until an address is set (src/lib/legal.ts). */
export function Contact() {
  if (!CONTACT_EMAIL) return <>us</>
  return (
    <>
      us at <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
    </>
  )
}
