import { useEffect } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { Icon, IconButton } from '../components/ui';
import { useUiStore } from './uiStore';
import { DialogHost } from './Dialogs';

const navItems = [
  { to: '/', label: 'Home', icon: 'home', end: true, className: '' },
  { to: '/merge', label: 'Merge', icon: 'merge_type', className: 'nav-item--merge' },
  { to: '/word', label: 'Word', icon: 'description', className: 'nav-item--word' },
  { to: '/optimize', label: 'Optimize', icon: 'bolt', className: 'nav-item--optimize' },
  { to: '/booklet', label: 'Booklet', icon: 'menu_book', className: 'nav-item--impose' },
  { to: '/poster', label: 'Poster', icon: 'wallpaper', className: 'nav-item--poster' }
];

function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <img src={new URL('icons/bindery.svg', document.baseURI).href} alt="" />
    </span>
  );
}

export default function Shell() {
  const location = useLocation();
  const theme = useUiStore((state) => state.theme);
  const toggleTheme = useUiStore((state) => state.toggleTheme);
  const setHelpOpen = useUiStore((state) => state.setHelpOpen);
  const helpOpen = useUiStore((state) => state.helpOpen);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [location.pathname]);

  return (
    <div className="app-shell">
      <a
        className="skip-link"
        href="#main-content"
        onClick={(event) => {
          event.preventDefault();
          const main = document.getElementById('main-content');
          main?.focus();
          main?.scrollIntoView({ block: 'start' });
        }}
      >
        Skip to content
      </a>
      <aside className="nav-rail" aria-label="Primary navigation">
        <Link to="/" className="nav-rail__brand" aria-label="Bindery home">
          <BrandMark />
        </Link>
        <nav className="nav-rail__items">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `nav-item ${item.className} ${isActive ? 'is-active' : ''}`.trim()}
            >
              <Icon name={item.icon} />
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="nav-rail__foot">
          <IconButton
            icon={helpOpen ? 'close' : 'help'}
            label="How Bindery works"
            onClick={() => setHelpOpen(!helpOpen)}
          />
          <IconButton
            icon={theme === 'dark' ? 'light_mode' : 'dark_mode'}
            label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            onClick={toggleTheme}
          />
        </div>
      </aside>

      <header className="topbar">
        <Link to="/" className="brand-word" style={{ textDecoration: 'none', color: 'inherit' }}>
          Bindery
        </Link>
        <span className="topbar__spacer" />
        <div className="topbar__actions">
          <span className="privacy-pill" title="Documents never leave this device">
            <span className="status-dot" />
            <Icon name="shield_lock" />
            <span>On-device</span>
          </span>
          <IconButton
            icon="help"
            label="How Bindery works"
            onClick={() => setHelpOpen(true)}
            className="topbar__help"
          />
          <IconButton
            icon={theme === 'dark' ? 'light_mode' : 'dark_mode'}
            label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            onClick={toggleTheme}
            className="topbar__theme"
          />
        </div>
      </header>

      <main className="app-main" id="main-content" tabIndex={-1}>
        <Outlet />
      </main>

      <nav className="mobile-nav" aria-label="Primary navigation">
        {navItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              `mobile-nav__item ${item.className.replace('nav-item--', 'mobile-nav__item--')} ${isActive ? 'is-active' : ''}`.trim()
            }
          >
            <Icon name={item.icon} />
            <span>{item.label}</span>
          </NavLink>
        ))}
      </nav>

      <DialogHost />
    </div>
  );
}
