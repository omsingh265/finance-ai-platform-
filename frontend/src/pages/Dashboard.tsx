import { useQuery } from '@tanstack/react-query'
import axios from 'axios'

async function checkHealth() {
  const res = await axios.get('/api/actuator/health')
  return res.data
}

export default function Dashboard() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['gateway-health'],
    queryFn: checkHealth,
    retry: false,
  })

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col items-center justify-center gap-6">
      <div className="text-center">
        <h1 className="text-4xl font-bold text-gray-900">Finance AI Platform</h1>
        <p className="mt-2 text-gray-500">Enterprise-grade AI-powered finance automation</p>
      </div>

      <div className="bg-white rounded-xl shadow-sm border p-6 w-full max-w-sm">
        <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">
          Gateway Status
        </h2>
        {isLoading && (
          <div className="flex items-center gap-2 text-gray-400">
            <span className="inline-block w-2 h-2 rounded-full bg-gray-300 animate-pulse" />
            Checking...
          </div>
        )}
        {isError && (
          <div className="flex items-center gap-2 text-red-500">
            <span className="inline-block w-2 h-2 rounded-full bg-red-500" />
            API Gateway offline
          </div>
        )}
        {data && (
          <div className="flex items-center gap-2 text-green-600">
            <span className="inline-block w-2 h-2 rounded-full bg-green-500" />
            {data.status ?? 'UP'}
          </div>
        )}
      </div>

      <p className="text-xs text-gray-400">Milestone 1 — Foundation</p>
    </div>
  )
}
