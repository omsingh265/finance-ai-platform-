import { create } from 'zustand'
import { persist } from 'zustand/middleware'

interface ShellState {
  /** Desktop: icon-only sidebar. Remembered across visits. */
  collapsed: boolean
  /** Mobile drawer. Never persisted. */
  mobileOpen: boolean
  toggleCollapsed: () => void
  setMobileOpen: (open: boolean) => void
}

export const useShellStore = create<ShellState>()(
  persist(
    (set) => ({
      collapsed: false,
      mobileOpen: false,
      toggleCollapsed: () => set((s) => ({ collapsed: !s.collapsed })),
      setMobileOpen: (mobileOpen) => set({ mobileOpen }),
    }),
    { name: 'fap-sidebar', partialize: (s) => ({ collapsed: s.collapsed }) },
  ),
)
