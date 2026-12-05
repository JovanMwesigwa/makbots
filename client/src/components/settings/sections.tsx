"use client"

import { HireAgentButton } from "@/components/agents/hire-agent-button"
import { AccountSection } from "@/components/settings/account-section"
import { AgentsSection } from "@/components/settings/agents-section"
import { AppearanceSection } from "@/components/settings/appearance-section"
import { AiAccountsSection, ModelsSection } from "@/components/settings/ai-section"
import { MembersSection } from "@/components/settings/members-section"
import { OrganisationSection } from "@/components/settings/organisation-section"
import { OrganisationsSection } from "@/components/settings/organisations-section"
import { useSettings } from "@/components/settings/settings-context"
import { SettingsPage } from "@/components/settings/settings-page"
import { SpendingSection } from "@/components/settings/spending-section"

/** One component per settings route, reading the shared settings state. */

export function AiAccountsPage() {
  return (
    <SettingsPage title="AI accounts" description="The providers your agents call, with your organisation's own keys.">
      <AiAccountsSection />
    </SettingsPage>
  )
}

export function ModelsPage() {
  return (
    <SettingsPage title="Models" description="Pick a default model for every agent, or give one agent its own.">
      <ModelsSection />
    </SettingsPage>
  )
}

export function AgentsPage() {
  return (
    <SettingsPage
      title="Agents"
      description="Every agent in your organisation. Open one to change its settings, or delete it."
      action={<HireAgentButton />}
    >
      <AgentsSection />
    </SettingsPage>
  )
}

export function OrganisationPage() {
  const { organisation, canManage } = useSettings()
  return (
    <SettingsPage title="Organisation" description="Who your agents work for. Every agent reads this.">
      <OrganisationSection key={organisation.id} organisation={organisation} canManage={canManage} />
    </SettingsPage>
  )
}

export function MembersPage() {
  const { me, organisation, canManage } = useSettings()
  return (
    <SettingsPage title="Members" description="People in your organisation and what they can change.">
      <MembersSection organisationId={organisation.id} meId={me.id} canManage={canManage} />
    </SettingsPage>
  )
}

export function AccountPage() {
  const { me, organisation } = useSettings()
  return (
    <SettingsPage title="Account" description="Your profile, and your account.">
      <AccountSection me={me} organisationName={organisation.name} />
    </SettingsPage>
  )
}

export function OrganisationsPage() {
  return (
    <SettingsPage title="Organisations" description="Switch between the organisations you belong to, or start a new one.">
      <OrganisationsSection />
    </SettingsPage>
  )
}

export function AppearancePage() {
  return (
    <SettingsPage title="Appearance" description="How Makbots looks on this device.">
      <AppearanceSection />
    </SettingsPage>
  )
}

export function SpendingPage() {
  return (
    <SettingsPage title="Spending" description="The most each agent may send in one payment from your wallet.">
      <SpendingSection />
    </SettingsPage>
  )
}
