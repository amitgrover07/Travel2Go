import React from 'react';
import { Link, useNavigate } from 'react-router-dom';

const Navbar = () => {
  const navigate = useNavigate();

  const getTokenPayload = () => {
    const token = localStorage.getItem('token');
    if (!token) return null;
    try {
      const base64Url = token.split('.')[1];
      const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
      const jsonPayload = decodeURIComponent(window.atob(base64).split('').map(function(c) {
          return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
      }).join(''));
      return JSON.parse(jsonPayload);
    } catch (e) {
      return null;
    }
  };

  const userProfile = getTokenPayload();

  const handleLogout = () => {
    localStorage.removeItem('token');
    navigate('/login');
  };

  return (
    <nav className="bg-paper/90 backdrop-blur-sm border-b border-line sticky top-0 z-40">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex justify-between h-16 items-center">
          <div className="flex-shrink-0 flex items-center">
            <Link to="/" className="flex items-center">
              <img src="/logo.svg" alt="Travel2Go.in" className="h-11 w-auto object-contain flex-shrink-0" />
            </Link>
          </div>
          <div className="flex items-center gap-5">
            <Link to="/trust" className="text-ink-soft hover:text-peacock text-sm font-medium transition-colors">
              Trust &amp; waitlist
            </Link>
            {userProfile ? (
              <>
                <div className="flex items-center gap-2">
                  {userProfile.picture && (
                    <img src={userProfile.picture} alt={userProfile.name} className="w-8 h-8 rounded-full border border-line object-cover flex-shrink-0" />
                  )}
                  <span className="text-sm font-medium text-ink hidden md:block">
                    {userProfile.name || userProfile.sub}
                  </span>
                </div>
                {userProfile.role === 'ADMIN' && (
                  <Link to="/admin" className="text-peacock hover:text-ink text-sm font-medium transition-colors">
                    Dashboard
                  </Link>
                )}
                <button onClick={handleLogout} className="text-muted hover:text-ink text-sm font-medium transition-colors">
                  Log out
                </button>
              </>
            ) : (
              <Link to="/login" className="border border-ink text-ink hover:bg-ink hover:text-paper px-4 py-1.5 rounded-full text-sm font-medium transition-colors">
                Sign in
              </Link>
            )}
          </div>
        </div>
      </div>
    </nav>
  );
};

export default Navbar;
