import type { Metadata } from "next"
import Link from "next/link"

import { Contact, LegalPage, Section } from "@/components/legal/legal-page"
import { OPERATOR } from "@/lib/legal"

export const metadata: Metadata = { title: "Privacy policy · Makbots" }

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy policy"
      intro={
        <p>
          Makbots gives you AI agents that run your operations and act for you across your apps and wallets. This
          policy explains what we collect to do that, what we do with it, who else sees it, and how to delete it.
        </p>
      }
    >
      <Section id="who" title="1. Who we are">
        <p>
          Makbots is run by {OPERATOR} (&ldquo;we&rdquo;, &ldquo;us&rdquo;). For anything about your data, write to{" "}
          <Contact />.
        </p>
      </Section>

      <Section id="collect" title="2. What we collect">
        <ul>
          <li>
            <strong>Your account:</strong> your email address and name. If you sign up with a password, we keep
            only a one-way hash of it, never the password. If you sign in with Google, we keep your Google
            account&apos;s ID to recognise you next time.
          </li>
          <li>
            <strong>Your workspace:</strong> your organisations and their members, your agents and their settings,
            your chats with agents (including what an agent looked up or did to answer you), the actions you
            approved or declined, tasks, schedules and playbooks.
          </li>
          <li>
            <strong>Keys and connections:</strong> the AI provider API keys you add, the access tokens for apps you
            connect (Google, GitHub, Linear), the bot tokens for Telegram and Slack, your Privy app credentials, and
            the session keys your wallets grant agents. These are encrypted (AES-256-GCM) before they&apos;re stored
            and are never shown again.
          </li>
          <li>
            <strong>Wallets:</strong> the addresses of wallets you connect and the spending limits you set.
          </li>
          <li>
            <strong>Cookies:</strong> only the ones that keep you signed in and remember your current organisation,
            plus short-lived ones while you sign in with Google or use the desktop app. We don&apos;t use
            advertising or tracking cookies.
          </li>
          <li>
            <strong>Usage and errors:</strong> which pages you open and what you click, known by your Makbots account
            id (not your name or email), kept in your browser&apos;s storage rather than a cookie; and reports of
            errors, with what was happening on the page. No recordings of your screen, and nothing you type into
            fields, your chats, keys or wallet addresses. We use it to see what works and fix what breaks.
          </li>
        </ul>
      </Section>

      <Section id="use" title="3. How we use it">
        <p>
          Only to run Makbots for you: to sign you in, to have your agents answer you and do what you ask (asking
          your approval first where you&apos;ve set that up), to run your schedules and playbooks, and to keep the
          service secure and working. We don&apos;t sell your data, we don&apos;t show ads, and we don&apos;t use
          your data to train AI models.
        </p>
      </Section>

      <Section id="google" title="4. Data from your Google account">
        <p>Makbots asks Google only for what each feature needs, and only when you turn it on:</p>
        <ul>
          <li>
            <strong>Sign in with Google</strong> (your name, email address and Google account ID): to create and
            sign in to your Makbots account.
          </li>
          <li>
            <strong>Gmail</strong> (send email only, <code className="t-meta">gmail.send</code>): so an agent can
            send an email you asked for, from your address. Makbots can&apos;t read your inbox.
          </li>
          <li>
            <strong>Google Calendar</strong> (events, <code className="t-meta">calendar.events</code>): so an agent
            can look at your events and free times, and create, change or delete events you ask for.
          </li>
        </ul>
        <p>
          What an agent reads from Google is used to answer you and do what you asked: it&apos;s shown in your chat,
          kept in that chat&apos;s history, and sent to the AI model provider you chose (with your own API key) so it
          can write the reply. It isn&apos;t used for advertising, isn&apos;t sold, isn&apos;t used to train AI
          models, and no person reads it unless you ask us to (for support), it&apos;s needed for security, or the
          law requires it.
        </p>
        <p>
          Makbots&apos; use and transfer of information received from Google APIs to any other app will adhere to
          the{" "}
          <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noreferrer">
            Google API Services User Data Policy
          </a>
          , including the Limited Use requirements.
        </p>
        <p>
          Disconnecting Gmail or Calendar in Makbots revokes our access at Google and deletes its tokens. You can
          also remove access any time at{" "}
          <a href="https://myaccount.google.com/permissions" target="_blank" rel="noreferrer">
            myaccount.google.com/permissions
          </a>
          .
        </p>
      </Section>

      <Section id="share" title="5. Who else sees it">
        <p>We share data only with the services Makbots runs on, and with the ones you choose to use:</p>
        <ul>
          <li>
            <strong>Hosting:</strong> Cloudflare (our API), Vercel (the web app), our managed PostgreSQL database
            provider, and Inngest (scheduled and background jobs).
          </li>
          <li>
            <strong>Analytics and error reports:</strong> PostHog (how the app is used, and when it breaks), as
            described above.
          </li>
          <li>
            <strong>AI model providers you connect</strong>, such as Anthropic, OpenAI, Google (Gemini), Mistral, xAI,
            DeepSeek, Groq, OpenRouter or Together AI: your messages, your agent&apos;s instructions and what its
            tools return are sent to the provider you picked, under your own API key and their terms.
          </li>
          <li>
            <strong>Apps you connect:</strong> Google, GitHub, Linear, Slack and Telegram, to do what you ask there.
          </li>
          <li>
            <strong>Wallet and onchain services</strong> your agents use when you ask them to (for example Privy,
            Altana, Uniswap, CoW Protocol, 0x, Jupiter, Relay, Aave and Textile). Transactions on a blockchain are
            public and permanent; we can&apos;t change or delete them.
          </li>
          <li>
            <strong>When the law requires it</strong>, or to protect people, Makbots or its users from harm.
          </li>
        </ul>
      </Section>

      <Section id="keep" title="6. How long we keep it, and deleting it">
        <p>
          We keep your data while you have an account. You can delete your account any time in{" "}
          <Link href="/settings/account">Settings → Account</Link>: that deletes your account, your chats, your
          connections and keys, and any organisation where you&apos;re the only member. Disconnecting an app deletes
          its tokens straight away. Onchain transactions stay on their blockchain.
        </p>
      </Section>

      <Section id="security" title="7. Security">
        <p>
          Everything travels over HTTPS. Passwords are hashed, and keys and tokens are encrypted before they&apos;re
          stored. Agents act only with the access you&apos;ve given them, within the limits you set, and ask before
          actions you&apos;ve marked for approval. No system is perfectly secure; if something goes wrong that
          affects your data, we&apos;ll tell you.
        </p>
      </Section>

      <Section id="rights" title="8. Your choices">
        <p>
          You can see and change your details in Settings, disconnect any app, and delete your account. To get a copy
          of your data, or for anything else about it, write to <Contact />.
        </p>
      </Section>

      <Section id="children" title="9. Children">
        <p>Makbots isn&apos;t meant for anyone under 18, and we don&apos;t knowingly collect their data.</p>
      </Section>

      <Section id="changes" title="10. Changes">
        <p>
          If we change this policy, we&apos;ll update the date at the top, and tell you in Makbots or by email
          before a change that matters takes effect.
        </p>
      </Section>

      <Section id="contact" title="11. Contact">
        <p>
          Makbots is run by {OPERATOR}. Write to <Contact /> about this policy or your data.
        </p>
      </Section>
    </LegalPage>
  )
}
