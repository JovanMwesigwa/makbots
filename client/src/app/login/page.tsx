import { redirect } from "next/navigation"

/** Old address: sign-in lives at /signin. */
export default function LoginRedirect() {
  redirect("/signin")
}
