import { Monitor, Moon, Sun } from 'lucide-react'
import { NEXT_MODE, useThemeStore, type ThemeMode } from '../../lib/theme'

const ICON = { system: Monitor, light: Sun, dark: Moon } as const
const NAME: Record<ThemeMode, string> = { system: 'system', light: 'light', dark: 'dark' }

export default function ThemeToggle() {
  const mode = useThemeStore((s) => s.mode)
  const setMode = useThemeStore((s) => s.setMode)
  const Icon = ICON[mode]
  return (
    <button
      type="button"
      onClick={() => setMode(NEXT_MODE[mode])}
      aria-label={`Theme: ${NAME[mode]}. Switch to ${NAME[NEXT_MODE[mode]]}.`}
      title={`Theme: ${NAME[mode]}`}
      className="grid h-9 w-9 place-items-center rounded-xl text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
    >
      <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
    </button>
  )
}
