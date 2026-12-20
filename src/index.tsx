import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import { registerServiceWorker } from './serviceWorker';
import { hideBootSplash } from './bootSplash';
import { LocaleRouter } from './routes/LocaleRouter';
import { ToastProvider } from './contexts/ToastContext';

const root = ReactDOM.createRoot(document.getElementById('root') as HTMLElement);

registerServiceWorker();

root.render(
  <React.StrictMode>
    {/*
      LocaleRouter owns the router and the language together: the language is
      the URL's (`/en/...` or the Georgian root), so both come from one
      location. It sits above <App/> rather than inside it — App calls
      useAppData() in its own body, and a hook that runs there is outside any
      provider App itself renders, so the data layer could not otherwise reach
      the language or toast contexts.
    */}
    <LocaleRouter>
      <ToastProvider>
        <App />
      </ToastProvider>
    </LocaleRouter>
  </React.StrictMode>
);

hideBootSplash();
