import type { Metadata } from "next"
import Link from "next/link"

import { Contact, LegalPage, Section } from "@/components/legal/legal-page"
import { OPERATOR } from "@/lib/legal"

export const metadata: Metadata = { title: "Terms of service · Makbots" }

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of service"
      intro={
        <p>
          These terms cover your use of Makbots, run by {OPERATOR} (&ldquo;we&rdquo;, &ldquo;us&rdquo;). By creating
          an account or using Makbots, you agree to them. Our <Link href="/privacy">privacy policy</Link> explains
          how we handle your data.
        </p>
      }
    >
      <Section id="accounts" title="1. Your account">
        <p>
          You need to be at least 18 to use Makbots. Give accurate details, keep your sign-in secure, and tell{" "}
          <Contact /> if you think someone else has used your account. You&apos;re responsible for what happens in
          your account and your organisations, including what people you invite do there.
        </p>
      </Section>

      <Section id="agents" title="2. What agents do">
        <p>
          Makbots agents use AI models to answer you and to act for you in the apps and wallets you connect: sending
          email, changing calendar events, posting messages, and moving or swapping funds onchain. That means:
        </p>
        <ul>
          <li>
            <strong>AI can be wrong.</strong> Agents can misunderstand you or make mistakes. Check what an agent
            proposes before you approve it, and don&apos;t rely on its answers alone for decisions that matter.
          </li>
          <li>
            <strong>You&apos;re responsible for your instructions and approvals</strong>, and for the access and
            spending limits you give each agent. Actions you approve, or allow without asking, are yours.
          </li>
          <li>
            <strong>Nothing in Makbots is financial, legal or tax advice.</strong>
          </li>
        </ul>
      </Section>

      <Section id="keys" title="3. Your keys, apps and wallets">
        <ul>
          <li>
            You bring your own AI provider keys and your own accounts with other services (Google, GitHub, Linear,
            Slack, Telegram, Privy and others). Their terms, limits and charges apply to your use of them through
            Makbots.
          </li>
          <li>
            Wallets stay yours: in your own Privy app or your own passkey wallet. When you give Makbots a wallet&apos;s
            keys or let agents use it, agents can move its funds within the networks and limits you set. Keep those
            limits to what you&apos;re willing to have spent.
          </li>
          <li>
            <strong>Onchain transactions are permanent.</strong> We can&apos;t reverse, cancel or refund them. Prices
            move, networks fail and smart contracts can have bugs; using crypto through Makbots is at your own risk.
          </li>
        </ul>
      </Section>

      <Section id="use" title="4. Acceptable use">
        <p>Don&apos;t use Makbots to:</p>
        <ul>
          <li>break the law, or help anyone else break it (including sanctions, fraud and money laundering);</li>
          <li>send spam, or harass, deceive or harm people;</li>
          <li>get into accounts, wallets or systems you aren&apos;t allowed to use;</li>
          <li>disrupt, overload or probe Makbots, or get around its limits and security;</li>
          <li>break the terms of the services you connect to it.</li>
        </ul>
      </Section>

      <Section id="content" title="5. Your content">
        <p>
          What you put into Makbots, and what your agents produce for you, is yours. You let us store and process it
          only to run Makbots for you, as the <Link href="/privacy">privacy policy</Link> describes.
        </p>
      </Section>

      <Section id="others" title="6. Other services">
        <p>
          Makbots works with services we don&apos;t run (AI model providers, apps, wallet providers, blockchains and
          onchain protocols). We aren&apos;t responsible for them, for their availability, or for what they do with
          what you send them.
        </p>
      </Section>

      <Section id="service" title="7. Changes and availability">
        <p>
          Makbots is still young: we add, change and remove features, and it can be unavailable at times. We&apos;ll
          give notice before changes that take something important away where we can.
        </p>
      </Section>

      <Section id="ending" title="8. Ending">
        <p>
          You can stop any time and delete your account in <Link href="/settings/account">Settings → Account</Link>.
          We may suspend or close an account that breaks these terms or puts others at risk, and will tell you why
          unless the law or safety stops us.
        </p>
      </Section>

      <Section id="warranty" title="9. No warranty">
        <p>
          Makbots is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo;, without warranties of any kind,
          including that it&apos;s accurate, uninterrupted, error-free, or fit for a particular purpose, to the
          extent the law allows.
        </p>
      </Section>

      <Section id="liability" title="10. Limits on liability">
        <p>
          To the extent the law allows, we aren&apos;t liable for indirect or consequential losses, lost profits or
          data, or for losses from actions you or your agents took (including onchain transactions and lost funds),
          from AI mistakes, or from other services. Nothing here limits liability that the law doesn&apos;t allow to be
          limited.
        </p>
      </Section>

      <Section id="changes" title="11. Changes to these terms">
        <p>
          If we change these terms, we&apos;ll update the date at the top, and tell you in Makbots or by email before
          a change that matters takes effect. Using Makbots after that means you accept the new terms.
        </p>
      </Section>

      <Section id="contact" title="12. Contact">
        <p>
          Makbots is run by {OPERATOR}. Write to <Contact /> about these terms.
        </p>
      </Section>
    </LegalPage>
  )
}
