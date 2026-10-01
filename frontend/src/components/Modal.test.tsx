import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { Modal } from './ui'

function Harness({ onClose = () => {} }: { onClose?: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button onClick={() => setOpen(true)}>open</button>
      {open && (
        <Modal title="Edit thing" onClose={() => { onClose(); setOpen(false) }}>
          <input aria-label="first" />
          <button>last</button>
        </Modal>
      )}
    </>
  )
}

describe('Modal', () => {
  it('is a labelled, modal dialog', async () => {
    render(<Harness />)
    await userEvent.click(screen.getByText('open'))
    const dialog = screen.getByRole('dialog', { name: 'Edit thing' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
  })

  it('moves focus in, traps Tab/Shift+Tab, closes on Escape and restores focus to the opener', async () => {
    const onClose = vi.fn()
    render(<Harness onClose={onClose} />)
    const opener = screen.getByText('open')
    opener.focus()
    await userEvent.click(opener)

    const close = screen.getByLabelText('Close')
    expect(close).toHaveFocus()
    await userEvent.tab()
    expect(screen.getByLabelText('first')).toHaveFocus()
    await userEvent.tab()
    expect(screen.getByText('last')).toHaveFocus()
    await userEvent.tab() // wraps around instead of leaving the dialog
    expect(close).toHaveFocus()
    await userEvent.tab({ shift: true })
    expect(screen.getByText('last')).toHaveFocus()

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(opener).toHaveFocus()
  })
})
