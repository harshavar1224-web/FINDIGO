import { useState } from 'react';
import { Menu, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { FindigoLogo } from '../ui/BrandLogo.tsx';

export type AppRoute =
  | '/'
  | '/explore'
  | '/auth'
  | '/report/lost'
  | '/dashboard'
  | '/admin';

interface TopNavProps {
  currentPath: string;
  onNavigate: (path: string) => void;
}

export function TopNav({ currentPath, onNavigate }: TopNavProps) {
  const { user } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleLink = (path: string) => {
    setMobileOpen(false);
    if (path.startsWith('#')) {
      if (currentPath !== '/') {
        onNavigate('/');
        setTimeout(() => {
          document.getElementById(path.slice(1))?.scrollIntoView({ behavior: 'smooth' });
        }, 120);
      } else {
        document.getElementById(path.slice(1))?.scrollIntoView({ behavior: 'smooth' });
      }
      return;
    }
    onNavigate(path);
  };

  return (
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-sm border-b border-[#C5CDD1]">
      <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Clean single-line brand lockup (authenticated -> dashboard, public -> landing) */}
        <button
          type="button"
          aria-label={user ? 'FINDIGO Explore' : 'FINDIGO Home'}
          onClick={() => handleLink(user ? '/explore' : '/')}
          className="hover:opacity-90 transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
        >
          <FindigoLogo variant="light" />
        </button>

        {/* Zone 2: Concise single-line nav links (Report Found removed) */}
        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#64717D]" aria-label="Primary navigation">
          <button
            type="button"
            onClick={() => handleLink('#how-it-works')}
            className="hover:text-[#1A2D42] transition-colors whitespace-nowrap shrink-0"
          >
            How It Works
          </button>
          <button
            type="button"
            onClick={() => handleLink('/report/lost')}
            className={`hover:text-[#1A2D42] transition-colors whitespace-nowrap shrink-0 ${
              currentPath === '/report/lost' ? 'text-[#1A2D42] font-semibold' : ''
            }`}
          >
            Report Lost
          </button>
          <button
            type="button"
            onClick={() => handleLink('/explore')}
            className={`hover:text-[#1A2D42] transition-colors whitespace-nowrap shrink-0 ${
              currentPath === '/explore' ? 'text-[#1A2D42] font-semibold' : ''
            }`}
          >
            Explore
          </button>
          {!user && (
            <button
              type="button"
              onClick={() => handleLink('/auth')}
              className={`hover:text-[#1A2D42] transition-colors whitespace-nowrap shrink-0 ${
                currentPath === '/auth' ? 'text-[#1A2D42] font-semibold' : ''
              }`}
            >
              Sign In
            </button>
          )}
        </nav>

        {/* Zone 3: 1 primary action + mobile menu button */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => handleLink(user ? '/dashboard' : '/auth?mode=register')}
            className="hidden md:inline-flex items-center justify-center px-4 py-2 rounded-[10px] bg-[#1A2D42] text-white text-sm font-semibold hover:bg-[#2E4156] transition-colors whitespace-nowrap shrink-0"
          >
            {user ? 'Open Dashboard' : 'Get Started'}
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen((o) => !o)}
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
            className="md:hidden p-2 rounded-[10px] border border-[#C5CDD1] bg-[#D4D8DD]/60 text-[#1A2D42] hover:bg-[#C0C8CA]"
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <div className="md:hidden border-t border-[#C5CDD1] bg-white px-6 py-4 space-y-2 shadow-lg">
          <button
            type="button"
            onClick={() => handleLink('#how-it-works')}
            className="block w-full text-left py-2.5 text-sm font-medium text-[#64717D] hover:text-[#1A2D42]"
          >
            How It Works
          </button>
          <button
            type="button"
            onClick={() => handleLink('/report/lost')}
            className="block w-full text-left py-2.5 text-sm font-medium text-[#64717D] hover:text-[#1A2D42]"
          >
            Report Lost
          </button>
          <button
            type="button"
            onClick={() => handleLink('/explore')}
            className="block w-full text-left py-2.5 text-sm font-medium text-[#64717D] hover:text-[#1A2D42]"
          >
            Explore
          </button>
          {!user && (
            <button
              type="button"
              onClick={() => handleLink('/auth')}
              className="block w-full text-left py-2.5 text-sm font-medium text-[#64717D] hover:text-[#1A2D42]"
            >
              Sign In
            </button>
          )}
          <button
            type="button"
            onClick={() => handleLink(user ? '/dashboard' : '/auth?mode=register')}
            className="mt-2 w-full py-2.5 px-4 rounded-[10px] bg-[#1A2D42] text-white text-sm font-semibold text-center hover:bg-[#2E4156]"
          >
            {user ? 'Open Dashboard' : 'Get Started'}
          </button>
        </div>
      )}
    </header>
  );
}
