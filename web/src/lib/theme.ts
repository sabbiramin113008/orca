import { useCallback, useEffect, useState } from "react"

export type ThemePreference = "system" | "light" | "dark"
const KEY = "orca-theme"

function readPreference(): ThemePreference {
  try {
    const v = localStorage.getItem(KEY)
    if (v === "light" || v === "dark" || v === "system") return v
  } catch {
    /* storage unavailable: follow the OS */
  }
  return "system"
}

function apply(pref: ThemePreference): void {
  const dark = pref === "dark" || (pref === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches)
  document.documentElement.classList.toggle("dark", dark)
}

/** Light/dark theme, following the OS by default (§5.1). */
export function useTheme(): { preference: ThemePreference; setPreference: (p: ThemePreference) => void } {
  const [preference, setPref] = useState<ThemePreference>(readPreference)

  useEffect(() => {
    apply(preference)
    if (preference !== "system") return
    const mq = window.matchMedia("(prefers-color-scheme: dark)")
    const onChange = () => apply("system")
    mq.addEventListener("change", onChange)
    return () => mq.removeEventListener("change", onChange)
  }, [preference])

  const setPreference = useCallback((p: ThemePreference) => {
    try {
      localStorage.setItem(KEY, p)
    } catch {
      /* ignore */
    }
    setPref(p)
  }, [])

  return { preference, setPreference }
}
