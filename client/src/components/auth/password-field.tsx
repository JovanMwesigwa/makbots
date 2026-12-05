"use client"

import * as React from "react"

import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group"

/** Password input with a Show/Hide toggle. */
export function PasswordField({
  id,
  label = "Password",
  value,
  onChange,
  autoComplete,
  hint,
  placeholder,
  error,
}: {
  id: string
  label?: string
  value: string
  onChange: (value: string) => void
  autoComplete: "current-password" | "new-password"
  hint?: string
  placeholder?: string
  error?: string
}) {
  const [shown, setShown] = React.useState(false)
  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <InputGroup data-auth-field>
        <InputGroupInput
          id={id}
          type={shown ? "text" : "password"}
          autoComplete={autoComplete}
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={!!error}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            size="xs"
            onClick={() => setShown((s) => !s)}
            aria-label={shown ? "Hide password" : "Show password"}
            aria-pressed={shown}
          >
            {shown ? "Hide" : "Show"}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      {error ? <FieldError>{error}</FieldError> : hint ? <FieldDescription>{hint}</FieldDescription> : null}
    </Field>
  )
}
