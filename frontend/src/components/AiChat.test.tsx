import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import AiChat from './AiChat'
import api from '../lib/axios'

vi.mock('../lib/axios', () => ({ default: { get: vi.fn(), post: vi.fn() } }))

const get = vi.mocked(api.get)
const post = vi.mocked(api.post)

function renderChat() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}><AiChat /></QueryClientProvider>)
}

const reply = { data: { reply: 'Hi there', session_id: 's1', model: 'ollama:qwen', agent: 'invoice', agents_used: ['invoice'], tools_used: [], trace: [], tokens_used: null } }

describe('AiChat', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    get.mockResolvedValue({ data: { checks: { llm_provider: 'ollama:llama3' } } })
    post.mockResolvedValue(reply)
  })

  it('does not scroll the page or the list on mount', async () => {
    const pageScroll = vi.fn()
    const listScroll = vi.fn()
    Element.prototype.scrollIntoView = pageScroll
    Element.prototype.scrollTo = listScroll
    renderChat()
    await screen.findByText(/ollama:llama3/)
    expect(pageScroll).not.toHaveBeenCalled()
    expect(listScroll).not.toHaveBeenCalled()
  })

  it('scrolls only the message list after sending, never the page', async () => {
    const pageScroll = vi.fn()
    const listScroll = vi.fn()
    Element.prototype.scrollIntoView = pageScroll
    Element.prototype.scrollTo = listScroll
    renderChat()
    await userEvent.type(screen.getByLabelText(/message to the ai assistant/i), 'hello{Enter}')
    await screen.findByText('Hi there')
    expect(listScroll).toHaveBeenCalled()
    expect(pageScroll).not.toHaveBeenCalled()
  })

  it('shows the model from /ai/health before any answer, then the answer model', async () => {
    renderChat()
    expect(await screen.findByText('ollama:llama3')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText(/message to the ai assistant/i), 'hello{Enter}')
    expect((await screen.findAllByText('ollama:qwen')).length).toBeGreaterThan(0)
    expect(screen.queryByText('ollama:llama3')).not.toBeInTheDocument()
  })

  it('falls back to mock:rules when health is unavailable', async () => {
    get.mockRejectedValue(new Error('down'))
    renderChat()
    expect(await screen.findByText('mock:rules')).toBeInTheDocument()
  })

  it('hides the suggestions after the first message', async () => {
    renderChat()
    const suggestion = screen.getByRole('button', { name: 'Spend by vendor' })
    await userEvent.click(suggestion)
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Spend by vendor' })).not.toBeInTheDocument())
    expect(post).toHaveBeenCalledWith('/ai/chat', expect.objectContaining({ message: 'Spend by vendor' }), expect.anything())
  })

  it('sends on Enter and keeps a newline on Shift+Enter', async () => {
    renderChat()
    const box = screen.getByLabelText(/message to the ai assistant/i) as HTMLTextAreaElement
    await userEvent.type(box, 'line one{Shift>}{Enter}{/Shift}line two')
    expect(post).not.toHaveBeenCalled()
    expect(box.value).toBe('line one\nline two')
    await userEvent.type(box, '{Enter}')
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    expect(post.mock.calls[0][1]).toMatchObject({ message: 'line one\nline two' })
  })
})
