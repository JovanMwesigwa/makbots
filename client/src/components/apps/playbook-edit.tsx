"use client"

import * as React from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { PencilIcon } from "lucide-react"

import { PlaybookBuilder } from "@/components/apps/playbook-builder"
import { FieldControl, fieldLabel, MODES, Segmented, SettingRow, SettingRows } from "@/components/apps/playbook-controls"
import { DeliveryFields, deliveryOf } from "@/components/apps/playbook-delivery"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { errorInfo } from "@/lib/api/errors"
import type { Playbook, PlaybookMode } from "@/lib/api/types"
import { useTRPC } from "@/trpc/client"

type Value = string | number | string[]

/**
 * Changing a running playbook: its name, its settings (or, for one of the
 * user's own, what it does, in the builder) and what happens after each
 * report. Saved together; settings that change start its watch afresh.
 */
export function EditPlaybookDialog({
  playbook,
  organisationId,
  agentName,
  open,
  onClose,
}: {
  playbook: Playbook
  organisationId: string
  agentName: string
  open: boolean
  onClose: () => void
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const catalog = useQuery(trpc.playbooks.catalog.queryOptions({ organisationId }))
  const info = catalog.data?.find((p) => p.key === playbook.template && !p.custom)
  const custom = playbook.template === "custom"
  const fieldsOf = React.useCallback(
    () =>
      Object.fromEntries(
        (info?.fields ?? []).map((f) => [f.key, (playbook.settings[f.key] ?? f.default) as Value]),
      ) as Record<string, Value>,
    [info, playbook.settings],
  )

  const [name, setName] = React.useState(playbook.name)
  const [mode, setMode] = React.useState<PlaybookMode>(playbook.mode)
  const trading = playbook.modes.length > 1
  const [values, setValues] = React.useState<Record<string, Value> | null>(null)
  const [steps, setSteps] = React.useState(() => deliveryOf(playbook))
  const [building, setBuilding] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  // The settings as they are, until the catalog is in and one is changed.
  const shown = values ?? fieldsOf()

  const cache = (saved: Playbook) =>
    queryClient.setQueryData(trpc.playbooks.list.queryKey({ organisationId }), (old: Playbook[] | undefined) =>
      old?.map((p) => (p.id === saved.id ? saved : p)),
    )
  const save = useMutation(
    trpc.playbooks.update.mutationOptions({
      onSuccess: (saved) => {
        cache(saved)
        toast.add({ title: "Saved", description: "From its next run.", type: "success" })
        onClose()
      },
      onError: (e) => setError(errorInfo(e).message),
    }),
  )

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    setError(null)
    const settingsChanged = values && JSON.stringify(values) !== JSON.stringify(fieldsOf())
    save.mutate({
      organisationId,
      id: playbook.id,
      steps,
      ...(name.trim() !== playbook.name && { name: name.trim() }),
      ...(settingsChanged && { settings: values }),
      ...(mode !== playbook.mode && { mode }),
    })
  }

  return (
    <>
      <Dialog open={open && !building} onOpenChange={(next) => !next && onClose()}>
        <DialogContent className="flex max-h-[min(92dvh,820px)] flex-col gap-0 p-0 sm:max-w-lg">
          <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
            <DialogHeader className="gap-1 border-b border-border/60 px-6 pt-6 pb-4">
              <DialogTitle>Edit playbook</DialogTitle>
              <DialogDescription>
                {agentName} runs it. Changes count from its next run. You can also ask {agentName} in its chat.
              </DialogDescription>
            </DialogHeader>

            <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-6 py-5">
              <label className="flex flex-col gap-1.5">
                <span className="t-label text-g-1">Name</span>
                <Input
                  maxLength={80}
                  placeholder="Its playbook's own name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
                <span className="t-meta text-g-3">Leave it empty to go back to the playbook&apos;s own name.</span>
              </label>

              <section className="flex flex-col" aria-labelledby="edit-settings">
                <h3 id="edit-settings" className="t-caption text-g-3">
                  {custom ? "What it does" : "Settings"}
                </h3>
                {custom ? (
                  <SettingRows>
                    <div className="flex items-start gap-3 py-3">
                      <p className="min-w-0 flex-1 t-body text-g-1">{playbook.sentence}</p>
                      <Button type="button" size="sm" variant="secondary" onClick={() => setBuilding(true)}>
                        <PencilIcon data-icon="inline-start" />
                        Change
                      </Button>
                    </div>
                  </SettingRows>
                ) : catalog.isPending ? (
                  <div className="flex items-center gap-2 py-3 t-meta text-g-3">
                    <Spinner /> Loading its settings
                  </div>
                ) : (
                  <SettingRows>
                    {trading && (
                      <SettingRow label="How it acts" hint={MODES[mode].hint}>
                        <Segmented
                          label="How it acts"
                          value={mode}
                          options={playbook.modes.map((m) => ({ value: m, label: MODES[m].label, icon: MODES[m].icon }))}
                          onChange={setMode}
                        />
                      </SettingRow>
                    )}
                    {info?.fields.map((field) => (
                      <SettingRow key={field.key} label={fieldLabel(field)} htmlFor={`edit-${field.key}`}>
                        <FieldControl
                          id={`edit-${field.key}`}
                          field={field}
                          value={shown[field.key]}
                          onChange={(v) => setValues({ ...shown, [field.key]: v })}
                        />
                      </SettingRow>
                    ))}
                  </SettingRows>
                )}
              </section>

              <section className="flex flex-col" aria-labelledby="edit-after">
                <h3 id="edit-after" className="t-caption text-g-3">
                  After each report
                </h3>
                <DeliveryFields organisationId={organisationId} agentName={agentName} value={steps} onChange={setSteps} />
              </section>
            </div>

            <DialogFooter className="border-t border-border/60 px-6 py-4">
              {error && <FieldError className="mr-auto self-center">{error}</FieldError>}
              <Button type="button" variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={save.isPending}>
                {save.isPending && <Spinner data-icon="inline-start" />}
                Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {building && (
        <PlaybookBuilder
          open
          editing={null}
          running={playbook}
          organisationId={organisationId}
          onClose={() => setBuilding(false)}
          onSavedRunning={(saved) => {
            cache(saved)
            if (saved.name !== playbook.name) setName(saved.name)
            toast.add({ title: "Changed", description: "From its next run.", type: "success" })
            setBuilding(false)
          }}
        />
      )}
    </>
  )
}
