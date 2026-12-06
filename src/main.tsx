import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import '@fontsource-variable/roboto-flex';
import './styles/icons.css';
import './styles/tokens.css';
import './styles/global.css';
import './styles/components.css';
import './styles/tools.css';
import App from './app/App';
import ErrorBoundary from './app/ErrorBoundary';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <HashRouter>
        <App />
      </HashRouter>
    </ErrorBoundary>
  </React.StrictMode>
);
