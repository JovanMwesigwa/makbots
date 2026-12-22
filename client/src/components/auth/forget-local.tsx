"use client"

import * as React from "react"

import { clearLocal } from "@/lib/local-cache"

/** On the sign-in pages: what an earlier account saved on this device goes (lib/local-cache.ts). */
export function ForgetLocal() {
  React.useEffect(() => {
    void clearLocal()
  }, [])
  return null
}
