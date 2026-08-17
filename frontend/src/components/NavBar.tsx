import { Link, useNavigate } from 'react-router-dom'
import { useAuthStore } from '../store/authStore'

export default function NavBar() {
  const { user, clearAuth } = useAuthStore()
  const navigate = useNavigate()

  function logout() {
    clearAuth()
    navigate('/login')
  }

  return (
    <nav className="bg-white border-b px-6 py-3 flex items-center justify-between">
      <div className="flex items-center gap-6">
        <span className="font-bold text-gray-900 text-sm">Finance AI</span>
        <Link to="/" className="text-sm text-gray-600 hover:text-gray-900">Dashboard</Link>
        <Link to="/vendors" className="text-sm text-gray-600 hover:text-gray-900">Vendors</Link>
      </div>
      {user && (
        <div className="flex items-center gap-3">
          <span className="text-xs text-gray-500">{user.email}</span>
          <span className="text-xs bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full font-medium">
            {user.role}
          </span>
          <button onClick={logout} className="text-xs text-gray-500 hover:text-gray-800">
            Sign out
          </button>
        </div>
      )}
    </nav>
  )
}
